"use client";

import * as systemDialogs from "@/app/utils/systemNotifications";
import layoutStyles from "./page.styles.module.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import HeaderSidebarLayout from "@/app/components/HeaderSidebarLayout";
import { useAuth } from "@/app/context/authContext";
import VehicleCategorySettingsModal from "@/app/components/VehicleCategorySettingsModal";
import {
  clearPagePermissionDenied,
  isPermissionDeniedError,
} from "@/app/utils/pageAccessEvents";
import {
  dataAccessKey,
  handleFirestoreAccessError,
  reportDataAccessBlocked,
  resolveDataAccess,
  tenantCollectionQuery,
  tenantPayload,
} from "@/app/utils/firestoreAccess";
import { normalizeVehicleRecord } from "@/app/utils/vehicleCompat";
import { isVehicleOutOfUse, normalizeVehicleOperatingStatus } from "@/app/utils/maintenanceSchema";
import {
  countUniqueVehiclesByDeadlineState,
  getRegisterAdditionalMaintenanceDate,
  getRegisterComplianceState,
  isRetentionPlateRecord,
  RETENTION_PLATE_CATEGORY,
} from "@/app/utils/vehicleRegisterPresentation";
import {
  DEFAULT_VEHICLE_COMPLIANCE_SETTINGS,
  loadVehicleFleetSettings,
  uniqueVehicleCategoryNames,
} from "@/app/utils/vehicleCategorySettings";
import { auth, db } from "../../../firebaseConfig";
import {
  collection,
  getDocs,
  addDoc,
  doc,
  getDoc,
  updateDoc,
} from "firebase/firestore";
import Papa from "papaparse";
import { ArrowLeft, Download, FilePlus2, Plus, RotateCcw, Search, Settings } from "lucide-react";
import { UI_TOKENS } from "@/app/utils/uiTokens";
import { useSessionState } from "@/app/utils/useSessionState";
import { SERVICE_WARNING_DAYS } from "@/app/utils/servicePresentation";
import { MOT_WARNING_DAYS } from "@/app/utils/motPresentation";

/* UI tokens */
const UI = UI_TOKENS;
const MOT_SYNC_REQUEST_TIMEOUT_MS = 180_000;

const pageWrap = { padding: "10px 18px 18px", background: UI.bg, minHeight: "100vh" };
const headerBar = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4, flexWrap: "wrap", marginBottom: 4 };
const h1 = { margin: 0, fontSize: 24, lineHeight: 1.08, fontWeight: 850, color: UI.text, letterSpacing: 0 };

const card = { background: UI.card, borderRadius: UI.radius, border: UI.border, boxShadow: UI.shadowSm };
const panel = { ...card, padding: 6 };

const btn = (kind = "primary") => {
  if (kind === "ghost") {
    return {
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      padding: "5px 8px",
      borderRadius: UI.radiusSm,
      border: `1px solid ${UI.brandBorder}`,
      background: "linear-gradient(180deg, var(--color-surface) 0%, var(--color-surface-subtle) 100%)",
      color: UI.text,
      fontWeight: 800,
      cursor: "pointer",
      whiteSpace: "nowrap",
      boxShadow: "0 4px 10px rgba(15,23,42,0.05), inset 0 1px 0 rgba(255,255,255,0.75)",
      fontSize: 12,
      lineHeight: 1.2,
    };
  }
  return {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    padding: "5px 8px",
    borderRadius: UI.radiusSm,
    border: `1px solid ${UI.brand}`,
    background: "var(--button-primary-background)",
    color: "var(--color-white)",
    fontWeight: 800,
    cursor: "pointer",
    whiteSpace: "nowrap",
    boxShadow: "0 8px 18px rgba(31,75,122,0.18), inset 0 1px 0 rgba(255,255,255,0.16)",
    fontSize: 12,
    lineHeight: 1.2,
  };
};

const input = {
  width: "100%",
  minHeight: 30,
  padding: "5px 8px",
  borderRadius: UI.radiusSm,
  border: UI.border,
  outline: "none",
  fontSize: 13,
  background: "var(--color-surface)",
  color: UI.text,
};

const smallLabel = { fontSize: 11, color: UI.muted, fontWeight: 900, textTransform: "uppercase", letterSpacing: 0, marginBottom: 1 };

const chip = (bg, fg) => ({
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  padding: "3px 8px",
  borderRadius: 999,
  fontSize: 12,
  fontWeight: 900,
  background: bg,
  color: fg,
  border: UI.border,
  whiteSpace: "nowrap",
});

/* Helpers */
const safeDate = (v) => {
  if (!v) return null;
  if (typeof v === "string") {
    const m = v.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  if (typeof v?.toDate === "function") return v.toDate();
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
};

const daysUntil = (d) => {
  if (!d) return null;
  const today = new Date();
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const t1 = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.floor((t1 - t0) / (1000 * 60 * 60 * 24));
};

const formatDateWithStyle = (raw, options = {}) => {
  const { soonDays = 21, suppressStatus = false } = options;
  const d = safeDate(raw);
  if (!d) return { text: "-", style: { color: UI.muted } };

  const diff = daysUntil(d);
  let style = {};
  if (!suppressStatus) {
    if (diff < 0) style = { color: "var(--color-danger)", fontWeight: 950 };
    else if (diff <= soonDays) style = { color: UI.amber, fontWeight: 950 };
  } else {
    style = { color: UI.muted, fontWeight: 800 };
  }

  const text = d.toLocaleDateString("en-GB");
  return { text, style, diff };
};

const norm = (s) => String(s || "").trim().toLowerCase();
const categorySort = (a, b) => {
  const aRetention = norm(a) === norm(RETENTION_PLATE_CATEGORY);
  const bRetention = norm(b) === norm(RETENTION_PLATE_CATEGORY);
  if (aRetention && !bRetention) return 1;
  if (!aRetention && bRetention) return -1;
  return String(a || "").localeCompare(String(b || ""));
};

const taxStatusRank = (value) => {
  if (!String(value || "").trim()) return 0;
  const v = norm(value);
  if (v === "taxed") return 0;
  if (v === "sorn") return 1;
  if (v === "n/a") return 2;
  return 3;
};

const getVehicleOdometerValue = (vehicle) => {
  const candidates = [vehicle?.odometer, vehicle?.serviceOdometer, vehicle?.mileage];

  for (const candidate of candidates) {
    const numeric = Number(String(candidate ?? "").replace(/[^\d.]/g, ""));
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
  }

  return null;
};

const formatOdometer = (vehicle) => {
  const numeric = getVehicleOdometerValue(vehicle);
  if (numeric == null) return "-";
  return numeric.toLocaleString("en-GB");
};

const formatSyncDateTime = (value) => {
  if (!value) return "";
  const d = typeof value?.toDate === "function" ? value.toDate() : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const getInsuredUntil = (vehicle) =>
  vehicle?.insuredUntil || vehicle?.insuranceExpiry || vehicle?.insuranceExpiryDate || vehicle?.insuranceUntil || "";

const getTaxedUntil = (vehicle) => vehicle?.nextRFL || "";

const clearTaxDateFields = {
  nextRFL: "",
  taxedUntil: "",
  taxExpiry: "",
  taxExpiryDate: "",
  rflDueDate: "",
};

const normalizeTaxStatusValue = (value) => {
  const clean = String(value || "").trim();
  return clean.toLowerCase() === "sorn" ? "Sorn" : clean;
};

const getInsuranceStatus = (vehicle) => {
  const status = String(vehicle?.insuranceStatus || "").trim() || "Insured";
  const expiry = safeDate(getInsuredUntil(vehicle));
  if (expiry && daysUntil(expiry) < 0) return "Not Insured";
  return status;
};

const isInsuranceExpired = (vehicle) => {
  const expiry = safeDate(getInsuredUntil(vehicle));
  return Boolean(expiry && daysUntil(expiry) < 0);
};

const handlePageFirestoreError = (error, { collectionName = "", operation = "Firestore access" } = {}) => {
  if (handleFirestoreAccessError(error, { collectionName, operation })) {
    console.warn(`${operation} denied for ${collectionName || "Firestore"}:`, error);
    return true;
  }
  return false;
};

const reportSettledPermissionFailures = (results, context) => {
  const denied = results.find(
    (result) => result.status === "rejected" && isPermissionDeniedError(result.reason)
  );
  if (denied) handlePageFirestoreError(denied.reason, context);
};

/* columns count (IMPORTANT for colSpan) */
const COLS = 15;

export default function VehicleMaintenancePage() {
  const router = useRouter();
  const authAccess = useAuth() || {};
  const dataAccessState = useMemo(
    () => ({
      user: authAccess.user,
      userDoc: authAccess.userDoc,
      isEnabled: authAccess.isEnabled,
      accessReady: authAccess.accessReady,
    }),
    [authAccess.accessReady, authAccess.isEnabled, authAccess.user, authAccess.userDoc]
  );
  const accessKey = useMemo(() => dataAccessKey(dataAccessState), [dataAccessState]);

  const [vehicles, setVehicles] = useState([]);
  const [expandedCategories, setExpandedCategories] = useState({});
  const [vehicleFleetSettings, setVehicleFleetSettings] = useState({
    categories: [],
    categoryMeta: {},
    compliance: DEFAULT_VEHICLE_COMPLIANCE_SETTINGS,
  });
  const [categorySettingsOpen, setCategorySettingsOpen] = useState(false);
  const [search, setSearch] = useSessionState("vehicles:search", "");
  const [sort, setSort] = useSessionState("vehicles:sort", "none"); // none | service | mot | mileage | az
  const [categoryFilter, setCategoryFilter] = useSessionState("vehicles:categoryFilter", "All");
  const [showArchive, setShowArchive] = useState(false);
  const [savingKey, setSavingKey] = useState(null);
  const [importing, setImporting] = useState(false);
  const [syncingMotHistory, setSyncingMotHistory] = useState(false);
  const [motSyncMeta, setMotSyncMeta] = useState(null);
  const [insuranceDatePrompt, setInsuranceDatePrompt] = useState(null);
  const [taxDatePrompt, setTaxDatePrompt] = useState(null);
  const lastAllMotFetchedAt = motSyncMeta?.lastAllFetchFinishedAt || motSyncMeta?.lastAllFetchedAt;
  const lastAllMotFetchLabel = lastAllMotFetchedAt
    ? `Last all MOT fetch: ${formatSyncDateTime(lastAllMotFetchedAt)}${
        motSyncMeta.lastAllFetchUpdated != null ? ` - ${motSyncMeta.lastAllFetchUpdated} updated` : ""
      }`
    : "Last all MOT fetch: Not run yet";

  const toggleCategory = (category) => {
    setExpandedCategories((prev) => ({ ...prev, [category]: !prev[category] }));
  };

  const fetchVehicles = useCallback(async () => {
    clearPagePermissionDenied();
    const snapshot = await getDocs(tenantCollectionQuery(db, "vehicles", dataAccessState));
    const list = snapshot.docs.map((d) => normalizeVehicleRecord({ id: d.id, ...d.data() }));
    const normalisedList = list.map((vehicle) => {
      let next = vehicle;
      if (isInsuranceExpired(next) && next.insuranceStatus !== "Not Insured") {
        next = { ...next, insuranceStatus: "Not Insured" };
      }
      if (norm(next.taxStatus) === "sorn" && getTaxedUntil(next)) {
        next = { ...next, taxStatus: "Sorn", ...clearTaxDateFields };
      }
      return next;
    });
    setVehicles(normalisedList);

    const expiredInsuranceUpdates = list.filter(
      (vehicle) => isInsuranceExpired(vehicle) && vehicle.insuranceStatus !== "Not Insured"
    );
    if (expiredInsuranceUpdates.length) {
      Promise.allSettled(
        expiredInsuranceUpdates.map((vehicle) =>
          updateDoc(doc(db, "vehicles", vehicle.id), { insuranceStatus: "Not Insured" })
        )
      )
        .then((results) =>
          reportSettledPermissionFailures(results, {
            collectionName: "vehicles",
            operation: "auto-update expired insurance",
          })
        )
        .catch((err) => {
          if (!handlePageFirestoreError(err, { collectionName: "vehicles", operation: "auto-update expired insurance" })) {
            console.error("Failed to sync expired insurance statuses:", err);
          }
        });
    }

    const sornTaxDateUpdates = list.filter((vehicle) => norm(vehicle.taxStatus) === "sorn" && getTaxedUntil(vehicle));
    if (sornTaxDateUpdates.length) {
      Promise.allSettled(
        sornTaxDateUpdates.map((vehicle) =>
          updateDoc(doc(db, "vehicles", vehicle.id), { taxStatus: "Sorn", ...clearTaxDateFields })
        )
      )
        .then((results) =>
          reportSettledPermissionFailures(results, {
            collectionName: "vehicles",
            operation: "auto-clear SORN tax dates",
          })
        )
        .catch((err) => {
          if (!handlePageFirestoreError(err, { collectionName: "vehicles", operation: "auto-clear SORN tax dates" })) {
            console.error("Failed to clear SORN tax dates:", err);
          }
        });
    }

    const categories = Array.from(new Set(normalisedList.map((v) => v.category).filter(Boolean))).sort(categorySort);
    const initialExpanded = {};
    categories.forEach((cat) => (initialExpanded[cat] = true));
    setExpandedCategories((prev) => (Object.keys(prev).length ? prev : initialExpanded));
  }, [dataAccessState]);

  const fetchMotSyncMeta = async () => {
    const snap = await getDoc(doc(db, "settings", "motHistorySync"));
    setMotSyncMeta(snap.exists() ? snap.data() : null);
  };

  const fetchVehicleCategorySettings = useCallback(async () => {
    try {
      const settings = await loadVehicleFleetSettings(db);
      setVehicleFleetSettings(settings);
    } catch (err) {
      if (!handlePageFirestoreError(err, { collectionName: "settings/vehicleCategories", operation: "read vehicle category settings" })) {
        console.warn("Vehicle category settings unavailable:", err);
      }
      setVehicleFleetSettings({
        categories: [],
        categoryMeta: {},
        compliance: DEFAULT_VEHICLE_COMPLIANCE_SETTINGS,
      });
    }
  }, []);

  useEffect(() => {
    clearPagePermissionDenied();
    fetchVehicles().catch((err) => {
      if (!handlePageFirestoreError(err, { collectionName: "vehicles", operation: "read vehicles" })) {
        console.error("Failed to fetch vehicles:", err);
      }
    });
    fetchMotSyncMeta().catch((err) => {
      console.warn("MOT sync metadata unavailable:", err);
      setMotSyncMeta(null);
    });
    fetchVehicleCategorySettings();
  }, [accessKey, fetchVehicleCategorySettings, fetchVehicles]);

  // Persist dropdown changes
  const handleSelectChange = async (id, field, value, extraUpdates = {}) => {
    const key = `${id}:${field}`;
    setSavingKey(key);

    const updates = { [field]: value, ...extraUpdates };
    setVehicles((prev) => prev.map((v) => (v.id === id ? { ...v, ...updates } : v)));
    try {
      await updateDoc(doc(db, "vehicles", id), updates);
    } catch (err) {
      const denied = handlePageFirestoreError(err, {
        collectionName: "vehicles",
        operation: `update ${field}`,
      });
      if (!denied) console.error("Failed to update vehicle:", err);
      systemDialogs.showSystemNotification(denied ? "Permission denied. This user cannot update vehicles." : "Could not save. Please try again.");
      // rollback not attempted (optional)
    } finally {
      setSavingKey(null);
    }
  };

  const handleInsuranceStatusChange = async (vehicle, value) => {
    if (!vehicle?.id) return;

    if (value !== "Insured") {
      await handleSelectChange(vehicle.id, "insuranceStatus", value, {
        insuredUntil: "",
        insuranceExpiry: "",
        insuranceExpiryDate: "",
        insuranceUntil: "",
      });
      return;
    }

    setInsuranceDatePrompt({
      vehicle,
      date: getInsuredUntil(vehicle),
    });
  };

  const saveInsuranceDatePrompt = async () => {
    const vehicle = insuranceDatePrompt?.vehicle;
    const insuredUntil = String(insuranceDatePrompt?.date || "").trim();

    if (!vehicle?.id) {
      setInsuranceDatePrompt(null);
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(insuredUntil) || !safeDate(insuredUntil)) {
      systemDialogs.showSystemNotification("Select an insured until date before marking this vehicle as insured.");
      return;
    }

    setInsuranceDatePrompt(null);
    await handleSelectChange(vehicle.id, "insuranceStatus", "Insured", {
      insuredUntil,
      insuranceExpiry: insuredUntil,
      insuranceExpiryDate: insuredUntil,
    });
  };

  const handleTaxStatusChange = async (vehicle, value) => {
    if (!vehicle?.id) return;
    const nextValue = normalizeTaxStatusValue(value);

    if (nextValue !== "Taxed") {
      await handleSelectChange(vehicle.id, "taxStatus", nextValue, clearTaxDateFields);
      return;
    }

    setTaxDatePrompt({
      vehicle,
      date: getTaxedUntil(vehicle),
    });
  };

  const saveTaxDatePrompt = async () => {
    const vehicle = taxDatePrompt?.vehicle;
    const taxedUntil = String(taxDatePrompt?.date || "").trim();

    if (!vehicle?.id) {
      setTaxDatePrompt(null);
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(taxedUntil) || !safeDate(taxedUntil)) {
      systemDialogs.showSystemNotification("Select a road tax date before marking this vehicle as taxed.");
      return;
    }

    setTaxDatePrompt(null);
    await handleSelectChange(vehicle.id, "taxStatus", "Taxed", {
      nextRFL: taxedUntil,
    });
  };

  const handleSyncAllMotHistory = async () => {
    const ok = await systemDialogs.confirmSystem(
      "Fetch DVSA MOT data for all vehicles now?\n\nThis will update MOT dates and odometer readings where newer DVSA data is found."
    );
    if (!ok) return;

    const currentUser = auth.currentUser;
    if (!currentUser) {
      systemDialogs.showSystemNotification("You need to be signed in to fetch MOT data.");
      return;
    }

    setSyncingMotHistory(true);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), MOT_SYNC_REQUEST_TIMEOUT_MS);
    try {
      const idToken = await currentUser.getIdToken();
      const res = await fetch("/api/dvla/mot-history/sync", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(data?.details || data?.error || "Could not fetch MOT data.");
      }

      await fetchVehicles();
      await fetchMotSyncMeta();
      systemDialogs.showSystemNotification(
        `DVSA MOT sync complete.\n\nChecked: ${data.checked || 0}\nUpdated: ${data.updated || 0}\nSkipped: ${
          data.skipped || 0
        }\nFailed: ${data.failed || 0}`
      );
    } catch (err) {
      console.error("Failed to sync MOT history:", err);
      systemDialogs.showSystemNotification(
        err?.name === "AbortError"
          ? "The MOT fetch took longer than 3 minutes and was stopped. Please try again."
          : err.message || "Could not fetch MOT data."
      );
    } finally {
      window.clearTimeout(timeoutId);
      setSyncingMotHistory(false);
    }
  };

  const categoryMeta = useMemo(
    () => vehicleFleetSettings.categoryMeta || {},
    [vehicleFleetSettings.categoryMeta]
  );
  const categoryMetaByKey = useMemo(
    () =>
      Object.entries(categoryMeta || {}).reduce((acc, [category, meta]) => {
        acc[norm(category)] = meta || {};
        return acc;
      }, {}),
    [categoryMeta]
  );
  const getCategoryColor = useCallback(
    (category) => categoryMeta[category]?.color || categoryMetaByKey[norm(category)]?.color || "",
    [categoryMeta, categoryMetaByKey]
  );
  const complianceSettings = useMemo(
    () => ({
      ...DEFAULT_VEHICLE_COMPLIANCE_SETTINGS,
      ...(vehicleFleetSettings.compliance || {}),
    }),
    [vehicleFleetSettings.compliance]
  );
  const compareVehicleCategories = useCallback(
    (a, b) => {
      const aOrder = Number(categoryMeta[a]?.order ?? categoryMetaByKey[norm(a)]?.order);
      const bOrder = Number(categoryMeta[b]?.order ?? categoryMetaByKey[norm(b)]?.order);
      const aHasOrder = Number.isFinite(aOrder);
      const bHasOrder = Number.isFinite(bOrder);
      if (aHasOrder && bHasOrder && aOrder !== bOrder) return aOrder - bOrder;
      if (aHasOrder && !bHasOrder) return -1;
      if (!aHasOrder && bHasOrder) return 1;
      return categorySort(a, b);
    },
    [categoryMeta, categoryMetaByKey]
  );

  // Category list for filter UI
  const categories = useMemo(() => {
    return uniqueVehicleCategoryNames([
      ...(vehicleFleetSettings.categories || []),
      ...vehicles.map((v) => v.category).filter(Boolean),
      RETENTION_PLATE_CATEGORY,
    ]).sort(compareVehicleCategories);
  }, [compareVehicleCategories, vehicleFleetSettings.categories, vehicles]);

  // Filter + sort
  const filteredVehicles = useMemo(() => {
    let list = vehicles.filter((vehicle) =>
      (normalizeVehicleOperatingStatus(vehicle) === "Archive") === showArchive
    );

    // search
    const q = norm(search);
    if (q) {
      list = list.filter((v) => {
        const hay = [
          v.name,
          v.registration,
          v.reg,
          v.manufacturer,
          v.model,
          v.category,
          v.retentionExpiry,
          getInsuredUntil(v),
        ]
          .filter(Boolean)
          .join(" ");
        return norm(hay).includes(q);
      });
    }

    // category filter
    if (categoryFilter !== "All") {
      list = list.filter((v) => v.category === categoryFilter);
    }

    // sort
    switch (sort) {
      case "service":
        list.sort((a, b) => (safeDate(a.nextService)?.getTime() || 0) - (safeDate(b.nextService)?.getTime() || 0));
        break;
      case "mot":
        list.sort((a, b) => (safeDate(a.nextMOT)?.getTime() || 0) - (safeDate(b.nextMOT)?.getTime() || 0));
        break;
      case "mileage":
        list.sort((a, b) => (getVehicleOdometerValue(b) || 0) - (getVehicleOdometerValue(a) || 0));
        break;
      case "az":
        list.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
        break;
      default:
        // keep as-is (Firestore order)
        break;
    }

    return list;
  }, [vehicles, search, categoryFilter, sort, showArchive]);

  // Group by category
  const groupedByCategory = useMemo(() => {
    const acc = {};
    filteredVehicles.forEach((v) => {
      if (isRetentionPlateRecord(v)) return;
      const cat = v.category || "Uncategorised";
      if (!acc[cat]) acc[cat] = [];
      acc[cat].push(v);
    });
    Object.keys(acc).forEach((cat) =>
      acc[cat].sort((a, b) => {
        const statusDiff = taxStatusRank(a.taxStatus) - taxStatusRank(b.taxStatus);
        if (statusDiff !== 0) return statusDiff;
        return String(a.name || "").localeCompare(String(b.name || ""));
      })
    );
    return acc;
  }, [filteredVehicles]);

  const retentionPlates = useMemo(
    () => filteredVehicles.filter((vehicle) => isRetentionPlateRecord(vehicle)),
    [filteredVehicles]
  );

  const orderedCategorySections = useMemo(
    () =>
      [
        ...Object.entries(groupedByCategory),
        ...(retentionPlates.length ? [[RETENTION_PLATE_CATEGORY, retentionPlates]] : []),
      ].sort(([a], [b]) => compareVehicleCategories(a, b)),
    [compareVehicleCategories, groupedByCategory, retentionPlates]
  );

  // KPIs (overdue/soon)
  const kpis = useMemo(() => {
    let overdue = 0;
    let soon = 0;
    let insured = 0;
    let taxed = 0;
    let count = 0;
    let retainedPlates = 0;
    let motMissing = 0;
    let serviceMissing = 0;
    const vehicleDeadlines = [];

    const fields = [
      { field: "inspectionDate", warningDays: 21 },
      { field: "nextRFL", warningDays: complianceSettings.taxRflWarningDays },
      { maintenanceType: "tacho_inspection", warningDays: 21 },
      { maintenanceType: "brake_test", warningDays: 21 },
      { maintenanceType: "pmi", warningDays: 21 },
      { maintenanceType: "tacho_download", warningDays: 21 },
    ];

    for (const v of filteredVehicles) {
      if (isRetentionPlateRecord(v)) {
        retainedPlates++;
        continue;
      }

      count++;
      if (getInsuranceStatus(v) === "Insured") insured++;
      if ((normalizeTaxStatusValue(v.taxStatus) || "Taxed") === "Taxed") taxed++;

      const serviceState = getRegisterComplianceState(v, "service");
      const motState = getRegisterComplianceState(v, "mot");
      if (motState.status === "missing") motMissing++;
      if (serviceState.status === "missing") serviceMissing++;

      if (isVehicleOutOfUse(v)) continue;

      vehicleDeadlines.push({
        deadlines: [
          {
            value: getInsuredUntil(v),
            warningDays: complianceSettings.insuranceWarningDays,
          },
          { value: serviceState.value, warningDays: SERVICE_WARNING_DAYS },
          ...fields.map(({ field, maintenanceType, warningDays }) => ({
            value: maintenanceType
              ? getRegisterAdditionalMaintenanceDate(v, maintenanceType)
              : v[field],
            warningDays,
          })),
          { value: motState.value, warningDays: MOT_WARNING_DAYS },
        ],
      });
    }

    ({ overdue, soon } = countUniqueVehiclesByDeadlineState(vehicleDeadlines));
    return {
      count,
      retainedPlates,
      overdue,
      soon,
      insured,
      taxed,
      motMissing,
      serviceMissing,
    };
  }, [complianceSettings, filteredVehicles]);

  return (
    <HeaderSidebarLayout>
      <style jsx global>{`
        input:focus, select:focus, button:focus {
          outline: none;
          box-shadow: 0 0 0 4px rgba(31,75,122,0.14);
          border-color: var(--shell-muted) !important;
        }
        .vehicles-action:hover { transform: translateY(-1px); box-shadow: ${UI.shadowHover} !important; }
        .vehicles-filter-grid {
          display: grid;
          grid-template-columns: minmax(280px, 1.2fr) 210px 220px auto;
          gap: 3px;
          align-items: end;
        }
        .vh-sticky thead th { position: sticky; top: 0; z-index: 5; }
        .vh-sticky .catRow { position: sticky; top: 29px; z-index: 4; }
        .vehicleDataRow td:nth-child(2) {
          width: 168px;
          max-width: 168px;
          font-weight: 400 !important;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .vehicleDataRow:hover td { background: rgba(31,75,122,0.04); }
        @media (max-width: 1120px) {
          .vehicles-filter-grid { grid-template-columns: 1fr 1fr !important; }
        }
        @media (max-width: 720px) {
          .vehicles-filter-grid { grid-template-columns: 1fr !important; }
        }
      `}</style>

      <div style={pageWrap}>
        {/* Header */}
        <div className={layoutStyles.extracted1}>
          <div>
            <h1 style={h1}>{showArchive ? "Archived Vehicles" : "Vehicle Maintenance Overview"}</h1>
            <button
              type="button"
              onClick={() => router.push("/mot-history-sync")}
              className="vehicles-action"
              style={{
                marginTop: 3,
                padding: 0,
                border: "none",
                background: "transparent",
                color: UI.brand,
                fontSize: 12,
                fontWeight: 850,
                cursor: "pointer",
                textDecoration: "underline",
                textUnderlineOffset: 2,
              }}
              title="View MOT fetch summary and errors"
            >
              {lastAllMotFetchLabel}
            </button>
          </div>

          <div className={layoutStyles.extracted2}>
            <button
              type="button"
              className="vehicles-action"
              onClick={() => setShowArchive((previous) => !previous)}
              style={btn("ghost")}
              aria-pressed={showArchive}
            >
              {showArchive ? "Show current vehicles" : "Show archive"}
            </button>
            <button type="button" className="vehicles-action" onClick={() => router.push("/vehicle-home")} style={btn("ghost")}>
              <ArrowLeft size={15} />
              Back
            </button>
            <button type="button" className="vehicles-action" onClick={() => router.push("/add-vehicle")} style={btn()}>
              <Plus size={15} />
              Add Vehicle
            </button>
            <button
              type="button"
              className="vehicles-action"
              onClick={handleSyncAllMotHistory}
              style={btn("ghost")}
              disabled={syncingMotHistory}
              title="Fetch latest DVSA MOT dates and odometer readings for all vehicles"
            >
              <Download size={15} />
              {syncingMotHistory ? "Fetching MOT..." : "Fetch All MOT"}
            </button>
            <button type="button" className="vehicles-action" onClick={() => router.push("/add-vehicle?type=number-plate")} style={btn("ghost")}>
              <FilePlus2 size={15} />
              Add Retention Plate
            </button>
            <button
              type="button"
              className="vehicles-action"
              onClick={() => setCategorySettingsOpen(true)}
              style={{ ...btn("ghost"), width: 32, padding: 0 }}
              title="Fleet Settings"
              aria-label="Fleet Settings"
            >
              <Settings size={15} />
            </button>
          </div>
        </div>

        {/* Controls */}
        <div style={{ ...card, padding: 6, marginBottom: UI.gap }}>
          <div className="vehicles-filter-grid">
            <div className={layoutStyles.extracted3}>
              <div style={smallLabel}>Search</div>
              <Search size={14} style={{ position: "absolute", left: 9, bottom: 8, color: UI.muted }} />
              <input
                type="text"
                placeholder="Search by name, reg, manufacturer, model..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ ...input, paddingLeft: 28 }}
              />
            </div>

            <div>
              <div style={smallLabel}>Category</div>
              <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} style={input}>
                <option value="All">All</option>
                {categories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div>
              <div style={smallLabel}>Sort</div>
              <select value={sort} onChange={(e) => setSort(e.target.value)} style={input}>
                <option value="none">None</option>
                <option value="service">Next Service (soonest)</option>
                <option value="mot">Next MOT (soonest)</option>
                <option value="mileage">Odometer (highest)</option>
                <option value="az">Vehicle (A-Z)</option>
              </select>
            </div>

            <div className={layoutStyles.extracted4}>
              <span style={chip("var(--color-surface-raised)", UI.text)}>{kpis.count} vehicles</span>
              {kpis.retainedPlates ? (
                <span style={chip("var(--color-surface-raised)", UI.text)}>
                  {kpis.retainedPlates} retained {kpis.retainedPlates === 1 ? "plate" : "plates"}
                </span>
              ) : null}
              <span style={chip("var(--color-warning-soft)", "var(--color-warning)")}>Vehicles due soon: {kpis.soon}</span>
              <span style={chip("var(--color-danger-soft)", "var(--color-danger)")}>Vehicles overdue: {kpis.overdue}</span>
              <span style={chip("var(--color-warning-soft)", "var(--color-warning)")}>MOT missing: {kpis.motMissing}</span>
              <span style={chip("var(--color-warning-soft)", "var(--color-warning)")}>Service missing: {kpis.serviceMissing}</span>

              <button
                type="button"
                className="vehicles-action"
                style={btn("ghost")}
                onClick={() => {
                  setSearch("");
                  setCategoryFilter("All");
                  setSort("none");
                }}
              >
                <RotateCcw size={14} />
                Reset
              </button>
            </div>
          </div>

          {/* CSV import */}
          <div className={layoutStyles.extracted5}>
            <VehicleCSVImport
              disabled={importing}
              dataAccessState={dataAccessState}
              onImportStart={() => setImporting(true)}
              onImportComplete={async () => {
                setImporting(false);
                await fetchVehicles();
              }}
            />
            {importing ? <span style={{ fontSize: 12, color: UI.muted }}>Importing...</span> : null}
          </div>

          {categories.some((category) => getCategoryColor(category)) ? (
            <div
              className={layoutStyles.extracted6}
            >
              <span style={{ fontSize: 11, color: UI.muted, fontWeight: 900, textTransform: "uppercase" }}>
                Fleet colours
              </span>
              {categories
                .filter((category) => getCategoryColor(category))
                .map((category) => {
                  const color = getCategoryColor(category);
                  return (
                    <span
                      key={category}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        padding: "3px 7px",
                        borderRadius: 999,
                        border: UI.border,
                        background: "var(--color-surface)",
                        color: UI.text,
                        fontSize: 11.5,
                        fontWeight: 850,
                        whiteSpace: "nowrap",
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: 9,
                          height: 9,
                          borderRadius: 3,
                          background: color,
                          flexShrink: 0,
                        }}
                      />
                      {category}
                    </span>
                  );
                })}
            </div>
          ) : null}
        </div>

        {/* Vehicle compliance table */}
        {orderedCategorySections.length ? (
        <div style={{ ...card, overflow: "hidden" }}>
          <div className={layoutStyles.extracted7}>
            <div className="vh-sticky">
              <table className={layoutStyles.extracted8}>
                <thead>
                  <tr>
                    {[
                      { label: "Registration" },
                      { label: "Vehicle" },
                      { label: "Manufacturer" },
                      { label: "Model" },
                      { label: "Tax Status", count: `${kpis.taxed} taxed` },
                      { label: "Taxed Until" },
                      { label: "Insurance Status", count: `${kpis.insured} insured` },
                      { label: "Insured Until" },
                      { label: "MOT" },
                      { label: "Service" },
                      { label: "PMI" },
                      { label: "Brake Test" },
                      { label: "Tacho Insp." },
                      { label: "Tacho DL" },
                      { label: "Odometer" },
                    ].map((header) => (
                      <th
                        key={header.label}
                        style={{
                          padding: "5px 10px",
                          background: "var(--color-surface-raised)",
                          color: UI.text,
                          borderBottom: "1px solid var(--color-border-strong)",
                          whiteSpace: "nowrap",
                          textAlign: "left",
                          fontWeight: 900,
                          fontSize: 11.5,
                          letterSpacing: 0,
                          ...(header.label === "Vehicle" ? { width: 168, maxWidth: 168 } : {}),
                          ...(header.label === "Model" ? { width: 150, maxWidth: 150 } : {}),
                          ...(header.label === "Taxed Until" ? { width: 118 } : {}),
                          ...(header.label === "Insurance Status" ? { width: 132 } : {}),
                          ...(header.label === "Insured Until" ? { width: 118 } : {}),
                        }}
                      >
                        <span className={layoutStyles.extracted9}>
                          <span>{header.label}</span>
                          {header.count ? (
                            <span className={layoutStyles.extracted10}>
                              {header.count}
                            </span>
                          ) : null}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>

                {orderedCategorySections.map(([category, list]) => {
                  const categoryColor = getCategoryColor(category);
                  const categoryBackground = categoryColor ? `${categoryColor}18` : "var(--color-brand-soft)";
                  const retentionSection = norm(category) === norm(RETENTION_PLATE_CATEGORY);
                  return (
                  <tbody key={category}>
                    <tr
                      onClick={() => toggleCategory(category)}
                      className="catRow"
                      style={{
                        background: categoryBackground,
                        cursor: "pointer",
                        borderTop: UI.border,
                        borderBottom: UI.border,
                        ...(categoryColor ? { borderLeft: `6px solid ${categoryColor}` } : {}),
                      }}
                      title="Click to expand/collapse"
                    >
                      <td
                        colSpan={COLS}
                        style={{
                          padding: "3px 10px",
                          fontWeight: 900,
                          fontSize: 12,
                          lineHeight: 1.1,
                          color: UI.text,
                          verticalAlign: "middle",
                        }}
                      >
                        {expandedCategories[category] ? "v" : ">"}{" "}
                        {categoryColor ? (
                          <span
                            style={{
                              display: "inline-block",
                              width: 10,
                              height: 10,
                              borderRadius: 3,
                              background: categoryColor,
                              margin: "0 6px 0 2px",
                              verticalAlign: "middle",
                            }}
                          />
                        ) : null}
                        {category}{" "}
                        <span style={{ color: UI.muted, fontWeight: 800 }}>({list.length})</span>
                      </td>
                    </tr>

                    {expandedCategories[category] &&
                      (retentionSection ? (
                        <tr>
                          <td colSpan={COLS} className={layoutStyles.retentionTableCell}>
                            <table className={layoutStyles.retentionTable}>
                              <thead>
                                <tr>
                                  <th>Registration</th>
                                  <th>Description</th>
                                  <th>Retention Expiry</th>
                                </tr>
                              </thead>
                              <tbody>
                                {list.map((plate, index) => {
                                  const retentionCell = {
                                    padding: "5px 10px",
                                    borderBottom: "1px solid var(--color-border)",
                                    whiteSpace: "nowrap",
                                  };
                                  return (
                                    <tr
                                      key={plate.id}
                                      onClick={() => router.push(`/vehicle-edit/${plate.id}`)}
                                      style={{
                                        background:
                                          index % 2 === 0
                                            ? "var(--color-surface)"
                                            : "var(--color-surface-subtle)",
                                        cursor: "pointer",
                                      }}
                                    >
                                      <td style={{ ...retentionCell, fontWeight: 900 }}>
                                        {plate.registration || plate.reg || "-"}
                                      </td>
                                      <td style={retentionCell}>
                                        {plate.name || "Retained number plate"}
                                      </td>
                                      {renderDateCell(plate.retentionExpiry, retentionCell, {
                                        soonDays: complianceSettings.retentionPlateWarningDays,
                                      })}
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      ) : list.map((v, i) => {
                        const zebra = i % 2 === 0 ? "var(--color-surface)" : "var(--table-alternate-bg)";
                        const retentionPlate = isRetentionPlateRecord(v);
                        const outOfUse = isVehicleOutOfUse(v);
                        const reg = v.registration || v.reg || "-";

                        const rowTd = {
                          padding: "4px 10px",
                          borderBottom: "1px solid var(--color-border)",
                          whiteSpace: "nowrap",
                          verticalAlign: "middle",
                        };
                        const regCell = { ...rowTd, fontWeight: 900 };
                        const vehicleCell = { ...rowTd, fontWeight: 400 };
                        const vehicleNameCell = {
                          ...vehicleCell,
                          width: 168,
                          maxWidth: 168,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        };
                        const modelCell = {
                          ...rowTd,
                          paddingRight: 5,
                          width: 150,
                          maxWidth: 150,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        };
                        const taxCell = { ...rowTd, paddingLeft: 5 };
                        const insuranceCell = { ...rowTd, width: 118, maxWidth: 118 };
                        const insuranceStatus = outOfUse ? v.insuranceStatus || "N/A" : getInsuranceStatus(v);
                        const dateOptions = outOfUse ? { suppressStatus: true } : undefined;
                        const motDateOptions = {
                          soonDays: MOT_WARNING_DAYS,
                          suppressStatus: outOfUse,
                        };
                        const taxDateOptions = outOfUse ? { suppressStatus: true } : { soonDays: complianceSettings.taxRflWarningDays };
                        const insuranceDateOptions = {
                          soonDays: complianceSettings.insuranceWarningDays,
                          suppressStatus: outOfUse,
                        };
                        const serviceDateOptions = {
                          soonDays: SERVICE_WARNING_DAYS,
                          suppressStatus: outOfUse,
                        };
                        const rowBackground = outOfUse ? "var(--color-surface-hover)" : zebra;

                        return (
                          <tr
                            key={v.id}
                            className="vehicleDataRow"
                            title={outOfUse ? "Vehicle marked VOR" : retentionPlate ? "Number plate on retention" : "Vehicle"}
                            onClick={() => router.push(`/vehicle-edit/${v.id}`)}
                            style={{ background: rowBackground, cursor: "pointer", opacity: outOfUse ? 0.78 : 1 }}
                          >
                            <td style={regCell}>{reg}</td>
                            <td style={vehicleNameCell}>
                              {v.name || "-"}
                              {normalizeVehicleOperatingStatus(v) === "Archive" ? (
                                <span style={{ marginLeft: 6, color: UI.muted, fontWeight: 900 }}>Archived</span>
                              ) : null}
                              {outOfUse ? (
                                <span style={{ marginLeft: 6, color: UI.muted, fontWeight: 900 }}>
                                  VOR
                                </span>
                              ) : null}
                            </td>
                            <td style={rowTd}>{v.manufacturer || "-"}</td>
                            <td style={modelCell}>{v.model || "-"}</td>

                            {/* Tax Status */}
                            {retentionPlate ? (
                              <td style={taxCell}>N/A</td>
                            ) : (
                              <td style={taxCell} onClick={(e) => e.stopPropagation()}>
                                <select
                                  className={layoutStyles.extracted11}
                                  value={v.taxStatus || "Taxed"}
                                  onChange={(e) => handleTaxStatusChange(v, e.target.value)}
                                  disabled={savingKey === `${v.id}:taxStatus`}
                                >
                                  <option value="Taxed">Taxed</option>
                                  <option value="Sorn">Sorn</option>
                                  <option value="N/A">N/A</option>
                                </select>
                              </td>
                            )}

                            {retentionPlate ? <td style={rowTd}>N/A</td> : renderDateCell(v.nextRFL, rowTd, taxDateOptions)}

                            {/* Insurance Status */}
                            {retentionPlate ? (
                              <td style={insuranceCell}>N/A</td>
                            ) : (
                              <td style={insuranceCell} onClick={(e) => e.stopPropagation()}>
                                <select
                                  style={{
                                    ...miniSelect,
                                    ...(insuranceStatus === "Not Insured" && !outOfUse ? { color: "var(--color-text)" } : {}),
                                  }}
                                  value={insuranceStatus}
                                  onChange={(e) => handleInsuranceStatusChange(v, e.target.value)}
                                  disabled={savingKey === `${v.id}:insuranceStatus`}
                                >
                                  <option value="Insured">Insured</option>
                                  <option value="Not Insured">Not Insured</option>
                                  <option value="N/A">N/A</option>
                                </select>
                              </td>
                            )}

                            {/* Dates with colour-coded status */}
                            {retentionPlate ? <td style={rowTd}>N/A</td> : renderDateCell(getInsuredUntil(v), rowTd, insuranceDateOptions)}
                            {renderComplianceDateCell(v, "mot", rowTd, motDateOptions)}
                            {renderComplianceDateCell(v, "service", rowTd, serviceDateOptions)}
                            {renderDateCell(getRegisterAdditionalMaintenanceDate(v, "pmi"), rowTd, dateOptions)}
                            {renderDateCell(getRegisterAdditionalMaintenanceDate(v, "brake_test"), rowTd, dateOptions)}
                            {renderDateCell(getRegisterAdditionalMaintenanceDate(v, "tacho_inspection"), rowTd, dateOptions)}
                            {renderDateCell(getRegisterAdditionalMaintenanceDate(v, "tacho_download"), rowTd, dateOptions)}
                            <td style={rowTd}>{formatOdometer(v)}</td>
                          </tr>
                        );
                      }))}
                  </tbody>
                  );
                })}

              </table>
            </div>
          </div>
        </div>
        ) : retentionPlates.length === 0 ? (
          <div style={{ ...card, padding: 14, textAlign: "center", color: UI.muted }}>
            No vehicles found. Try clearing filters.
          </div>
        ) : null}

        <div style={{ marginTop: 4, color: UI.muted, fontSize: 12 }}>
          Row colours: <span style={{ color: UI.amber, fontWeight: 900 }}>orange</span> = due within saved warning days,{" "}
          <span className={layoutStyles.extracted19}>red</span> = overdue.{" "}
          <span style={{ color: UI.muted, fontWeight: 900 }}>-</span> = no date or exemption recorded;{" "}
          <strong>N/A</strong> = deliberately marked not applicable.
        </div>

        {categorySettingsOpen ? (
          <VehicleCategorySettingsModal
            categories={categories}
            settings={vehicleFleetSettings}
            vehicles={vehicles}
            onClose={() => setCategorySettingsOpen(false)}
            onSaved={async (nextSettings) => {
              setVehicleFleetSettings(nextSettings);
              const nextCategories = nextSettings.categories || [];
              if (categoryFilter !== "All" && !nextCategories.some((category) => norm(category) === norm(categoryFilter))) {
                setCategoryFilter("All");
              }
              await fetchVehicles();
            }}
          />
        ) : null}

        {insuranceDatePrompt ? (
          <div
            className={layoutStyles.extracted12}
            onClick={() => setInsuranceDatePrompt(null)}
          >
            <div
              style={{
                ...card,
                width: "min(420px, 100%)",
                padding: 16,
                boxShadow: "0 24px 60px rgba(15,23,42,0.22)",
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className={layoutStyles.extracted13}>
                <div style={{ fontSize: 16, fontWeight: 900, color: UI.text }}>Set insured until date</div>
                <div style={{ marginTop: 4, fontSize: 12.5, color: UI.muted }}>
                  {insuranceDatePrompt.vehicle?.name || insuranceDatePrompt.vehicle?.registration || "Vehicle"}
                </div>
              </div>

              <label style={smallLabel}>Insured Until</label>
              <input
                type="date"
                value={insuranceDatePrompt.date || ""}
                onChange={(e) =>
                  setInsuranceDatePrompt((prev) => (prev ? { ...prev, date: e.target.value } : prev))
                }
                style={input}
                autoFocus
              />

              <div className={layoutStyles.extracted14}>
                <button type="button" className="vehicles-action" style={btn("ghost")} onClick={() => setInsuranceDatePrompt(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="vehicles-action"
                  style={btn()}
                  onClick={saveInsuranceDatePrompt}
                  disabled={savingKey === `${insuranceDatePrompt.vehicle?.id}:insuranceStatus`}
                >
                  Save insured
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {taxDatePrompt ? (
          <div
            className={layoutStyles.extracted15}
            onClick={() => setTaxDatePrompt(null)}
          >
            <div
              style={{
                ...card,
                width: "min(420px, 100%)",
                padding: 16,
                boxShadow: "0 24px 60px rgba(15,23,42,0.22)",
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className={layoutStyles.extracted16}>
                <div style={{ fontSize: 16, fontWeight: 900, color: UI.text }}>Set road tax date</div>
                <div style={{ marginTop: 4, fontSize: 12.5, color: UI.muted }}>
                  {taxDatePrompt.vehicle?.name || taxDatePrompt.vehicle?.registration || "Vehicle"}
                </div>
              </div>

              <label style={smallLabel}>Taxed Until</label>
              <input
                type="date"
                value={taxDatePrompt.date || ""}
                onChange={(e) =>
                  setTaxDatePrompt((prev) => (prev ? { ...prev, date: e.target.value } : prev))
                }
                style={input}
                autoFocus
              />

              <div className={layoutStyles.extracted17}>
                <button type="button" className="vehicles-action" style={btn("ghost")} onClick={() => setTaxDatePrompt(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="vehicles-action"
                  style={btn()}
                  onClick={saveTaxDatePrompt}
                  disabled={savingKey === `${taxDatePrompt.vehicle?.id}:taxStatus`}
                >
                  Save taxed
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </HeaderSidebarLayout>
  );
}

/* CSV import */
function VehicleCSVImport({ onImportComplete, onImportStart, disabled, dataAccessState }) {
  const handleFileUpload = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    onImportStart?.();

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: async (results) => {
        try {
          for (const vehicle of results.data || []) {
            if (!vehicle.name || !vehicle.category) continue;
            const registration = vehicle.registration || vehicle.reg || vehicle.registrationNumber || "";
            const manufacturer = vehicle.manufacturer || vehicle.make || "";
            const odometer = Number(vehicle.odometer || vehicle.serviceOdometer || vehicle.mileage || 0);
            const nextService = vehicle.nextService || vehicle.nextServiceDate || vehicle.serviceDueDate || "";
            const lastMot = vehicle.lastMOT || vehicle.lastMot || "";
            const nextMot = vehicle.nextMOT || vehicle.nextMot || vehicle.nextMotDate || vehicle.motDueDate || "";
            const insuredUntil = vehicle.insuredUntil || vehicle.insuranceExpiry || vehicle.insuranceExpiryDate || vehicle.insuranceUntil || "";

            await addDoc(collection(db, "vehicles"), tenantPayload(dataAccessState, {
              name: vehicle.name,
              category: vehicle.category,
              registration,
              reg: registration,
              registrationNumber: registration,
              manufacturer,
              make: manufacturer,
              model: vehicle.model || "",
              mileage: odometer,
              odometer,
              serviceOdometer: odometer,
              lastService: vehicle.lastService || "",
              nextService,
              nextServiceDate: nextService,
              serviceDueDate: nextService,
              lastMOT: lastMot,
              lastMot,
              nextMOT: nextMot,
              nextMot,
              nextMotDate: nextMot,
              motDueDate: nextMot,
              insuredUntil,
              insuranceExpiry: insuredUntil,
              insuranceExpiryDate: insuredUntil,
              insuranceStatus: vehicle.insuranceStatus || (safeDate(insuredUntil) && daysUntil(safeDate(insuredUntil)) < 0 ? "Not Insured" : "Insured"),
              notes: vehicle.notes || "",
            }));
          }

          systemDialogs.showSystemNotification(" Vehicle data imported successfully!");
          await onImportComplete?.();
        } catch (err) {
          console.error(" Error importing vehicles:", err);
          systemDialogs.showSystemNotification("Import failed. Check console for details.");
        } finally {
          // reset file input so same file can be re-uploaded
          event.target.value = "";
        }
      },
      error: (err) => {
        console.error("Papa parse error:", err);
        systemDialogs.showSystemNotification("Could not read CSV file.");
        event.target.value = "";
      },
    });
  };

  return (
    <div className={layoutStyles.extracted18}>


    </div>
  );
}

/* Small helpers */
function renderDateCell(raw, baseStyle, options) {
  const { text, style } = formatDateWithStyle(raw, options);
  return <td style={{ ...baseStyle, ...style }}>{text}</td>;
}

function renderComplianceDateCell(vehicle, type, baseStyle, options) {
  const state = getRegisterComplianceState(vehicle, type);
  if (state.status === "not-applicable") {
    return (
      <td style={{ ...baseStyle, color: UI.muted, fontWeight: 800 }} title={state.reason}>
        N/A
      </td>
    );
  }
  if (state.status === "missing") {
    return (
      <td
        style={{ ...baseStyle, color: UI.muted }}
        title={`No ${String(type).toUpperCase()} date or exemption recorded`}
      >
        -
      </td>
    );
  }
  return renderDateCell(state.value, baseStyle, options);
}

const miniSelect = {
  width: "100%",
  padding: "3px 8px",
  border: "1px solid var(--color-border)",
  borderRadius: 10,
  background: "var(--color-surface)",
  fontSize: 12,
  cursor: "pointer",
};
