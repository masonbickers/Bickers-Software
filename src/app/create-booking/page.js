"use client";

import * as systemDialogs from "@/app/utils/systemNotifications";
import { sendBookingNotification } from "@/app/utils/bookingNotificationClient";
import layoutStyles from "./page.styles.module.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import HeaderSidebarLayout from "@/app/components/HeaderSidebarLayout";
import EnquiryActionJobSheet from "@/app/components/EnquiryActionJobSheet";
import LinkedBookingContinuationFields from "@/app/components/LinkedBookingContinuationFields";
import SavedContactPicker from "@/app/components/SavedContactPicker";
import { useAuth } from "@/app/context/authContext";
import { auth, db, getFirebaseStorageTools } from "@/app/utils/firebaseClient";
import { datePickerValues } from "@/app/utils/dateDisplay";
import { collection, addDoc, getDocs, doc, setDoc } from "firebase/firestore";
import {
  buildExistingJobDetailsLookup,
  canSaveEnquiryWithoutContact,
  contactIdFromEmail,
  employeesKey,
  findMismatchedQuoteAttachments,
  hasBookingContactDetails,
  hasBookingProductionIdentity,
  mergeBookingContacts,
  normalizeJobNumberForLookup,
  normalizeVehicleKeysListForLookup,
  uniqEmpObjects,
} from "@/app/utils/bookingFormShared";
import {
  loadBookingFormReferenceData,
  loadSavedContacts,
} from "@/app/utils/bookingFormReferenceData";
import {
  holidayDateKeysFromRecord,
  loadBookingAvailabilityForDates,
  loadVehicleChecksForVehicles,
} from "@/app/utils/bookingAvailability";
import {
  getCanonicalDueDate,
  ymd as toYmd,
} from "@/app/utils/maintenanceSchema";
import {
  buildBookingDerivedFields,
  buildInitialLifecycle,
  buildInitialStatusHistory,
  buildSynchronizedVehicleStatus,
  isInactiveBookingStatus,
} from "@/app/utils/bookingLifecycle";
import { requestGuardedNavigation, useUnsavedChangesGuard } from "@/app/utils/unsavedChanges";
import {
  dataAccessKey,
  handleFirestoreAccessError,
  reportDataAccessBlocked,
  resolveDataAccess,
  tenantCollectionQuery,
  tenantPayload,
} from "@/app/utils/firestoreAccess";
import { companyStoragePath } from "@/app/utils/storageAccess";
import {
  buildUCraneArmFittedForSave,
  isUCraneArmFitted,
  isUCraneVehicle,
  normalizeUCraneArmFitted,
} from "@/app/utils/uCraneBookingConfiguration";
import {
  canAutoAssignVehicleAsSecondPencil,
  existingVehicleStatusesConflictWithRequested,
} from "@/app/utils/bookingVehiclePriority";
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  FileText,
  Package,
  Printer,
  Save,
  Search,
  Truck,
  Users,
  X,
} from "lucide-react";
import { UI_TOKENS } from "@/app/utils/uiTokens";
import { getFixedJobStatusStyle } from "@/app/utils/jobStatusColors";
import { hasMeaningfulCreateBookingDraft } from "@/app/utils/createBookingDraft";
import { buildBookingCallTimePayload } from "@/app/utils/bookingCallTimes";
import {
  buildLinkedContinuationPayload,
  linkedContinuationAllowsResourceOverlap,
  normaliseLinkedContinuation,
  overlappingBookingDateKeys,
} from "@/app/utils/linkedBookingContinuation";

const DRAFTS_STORAGE_KEY = "create-booking:drafts:v1";
/* ────────────────────────────────────────────────────────────────────────────
   Visual tokens + shared styles
──────────────────────────────────────────────────────────────────────────── */
// This screen's original `bg` token meant a white card surface, while the
// shared token set uses `bg` for the page canvas. Preserve the local meaning
// so form sections remain visually separate from the surrounding page.
const UI = UI_TOKENS;
const SPACE = Object.freeze({ xs: 4, sm: 8, md: 12, lg: 16, xl: 24 });
const jobStatusBadgeStyle = (status) => {
  const tone = getFixedJobStatusStyle(status);
  return { background: tone.bg, color: tone.text, borderColor: tone.border };
};

const pageWrap = {
  minHeight: "100%",
  boxSizing: "border-box",
  fontFamily: "Inter, system-ui, Arial, sans-serif",
  background: UI.page,
  padding: `${SPACE.lg}px ${SPACE.lg}px ${SPACE.xl * 2}px`,
};

const mainWrap = {
  color: UI.text,
  width: "100%",
};

const h1Style = {
  color: UI.text,
  marginBottom: 0,
  fontSize: 22,
  lineHeight: 1.08,
  fontWeight: 750,
  letterSpacing: 0,
};

const pageHeader = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: SPACE.md,
  marginBottom: SPACE.md,
  flexWrap: "wrap",
};

const headerChecks = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
  gap: SPACE.md,
  marginBottom: 12,
};

const headerChecksBox = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: SPACE.md,
  flexWrap: "wrap",
  padding: SPACE.md,
  border: UI.border,
  borderRadius: UI.radiusSm,
  background: UI.bg,
  boxShadow: UI.shadow,
};

const sectionGrid = {
  display: "grid",
  gridTemplateColumns: "minmax(280px, 0.78fr) minmax(420px, 1.1fr) minmax(420px, 1.12fr)",
  gap: SPACE.md,
  marginTop: SPACE.md,
};

const card = {
  background: UI.bg,
  borderRadius: UI.radius,
  border: UI.border,
  boxShadow: UI.shadow,
  padding: SPACE.md,
};
const formShell = {
  display: "grid",
  gap: SPACE.md,
};
const seamlessSection = {
  ...card,
};
const cardTitle = {
  margin: 0,
  fontSize: 15,
  fontWeight: 800,
  color: UI.text,
  letterSpacing: 0,
};

const field = {
  label: {
    display: "block",
    fontWeight: 800,
    marginTop: SPACE.md,
    marginBottom: SPACE.xs,
    color: UI.muted,
    fontSize: 11.5,
    textTransform: "uppercase",
    letterSpacing: "0.04em",
  },
  input: {
    width: "100%",
    height: 36,
    padding: SPACE.sm,
    fontSize: 13,
    borderRadius: UI.radiusXs,
    border: UI.border,
    background: "var(--color-surface)",
    color: UI.text,
    boxSizing: "border-box",
  },
  textarea: {
    width: "100%",
    minHeight: 80,
    padding: SPACE.sm,
    fontSize: 13,
    borderRadius: UI.radiusXs,
    border: UI.border,
    background: "var(--color-surface)",
    color: UI.text,
    boxSizing: "border-box",
  },
  checkboxRow: {
    display: "flex",
    alignItems: "center",
    gap: SPACE.sm,
    fontWeight: 700,
    fontSize: 13,
    marginBottom: SPACE.sm,
  },
};

const accordionBtn = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  width: "100%",
  padding: `${SPACE.sm}px ${SPACE.md}px`,
  borderRadius: UI.radiusSm,
  border: UI.border,
  background: "linear-gradient(180deg, var(--color-surface) 0%, var(--color-surface-subtle) 100%)",
  cursor: "pointer",
  fontWeight: 800,
  fontSize: 12.5,
  color: UI.text,
};

const pill = {
  display: "inline-flex",
  alignItems: "center",
  gap: SPACE.sm,
  padding: `${SPACE.xs}px ${SPACE.sm}px`,
  fontSize: 12,
  borderRadius: 999,
  background: UI.brandSoft,
  border: `1px solid ${UI.brandBorder}`,
  color: UI.brand,
  fontWeight: 700,
};

const divider = { height: 1, background: "var(--color-border)", margin: `${SPACE.md}px 0` };

const checkboxGrid = {
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(160px, 210px))",
  gap: `${SPACE.sm}px ${SPACE.lg}px`,
  alignItems: "start",
};

const driverCheckboxGrid = {
  ...checkboxGrid,
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: `${SPACE.sm}px ${SPACE.lg}px`,
};

const personCheckboxLabel = {
  display: "inline-flex",
  alignItems: "center",
  gap: SPACE.sm,
  marginBottom: SPACE.xs,
  fontSize: 13.5,
  lineHeight: 1.25,
};

const actionsRow = {
  display: "flex",
  gap: SPACE.sm,
  justifyContent: "flex-end",
  marginTop: SPACE.lg,
};

const subCard = {
  padding: SPACE.md,
  borderRadius: UI.radiusSm,
  background: UI.bgAlt,
  border: "1px solid var(--color-border)",
};

const DatePicker = dynamic(() => import("react-multi-date-picker"), {
  ssr: false,
  loading: () => <div style={{ ...field.input, color: UI.muted }}>Loading dates...</div>,
});

const btn = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: SPACE.sm,
  padding: `${SPACE.sm}px ${SPACE.md}px`,
  borderRadius: UI.radiusXs,
  border: `1px solid ${UI.brand}`,
  cursor: "pointer",
  fontWeight: 800,
  fontSize: 13,
};
const btnPrimary = {
  ...btn,
  background: UI.brand,
  color: "var(--color-white)",
  boxShadow: "0 8px 18px rgba(31,75,122,0.16)",
};
const btnGhost = {
  ...btn,
  background: "var(--color-surface)",
  color: UI.text,
  border: `1px solid ${UI.brandBorder}`,
};

const summaryCard = {
  ...subCard,
  background: UI.bg,
  color: UI.text,
  border: UI.border,
  boxShadow: UI.shadow,
};

const summaryRow = {
  display: "grid",
  gridTemplateColumns: "150px 1fr",
  gap: SPACE.md,
  padding: `${SPACE.sm}px 0`,
  borderBottom: "1px dashed var(--color-border)",
};
const summaryGrid = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
  gap: SPACE.sm,
};
const summarySection = {
  border: UI.border,
  borderRadius: UI.radiusSm,
  background: "var(--color-surface-subtle)",
  padding: `${SPACE.sm}px ${SPACE.md}px`,
};
const summarySectionTitle = {
  margin: `0 0 ${SPACE.xs}px`,
  fontSize: 11,
  fontWeight: 900,
  color: UI.muted,
  textTransform: "uppercase",
  letterSpacing: 0,
};
const summaryCompactRow = {
  ...summaryRow,
  gridTemplateColumns: "82px 1fr",
  gap: SPACE.sm,
  padding: `${SPACE.xs}px 0`,
  borderBottom: "none",
  fontSize: 12.5,
};
const summaryLabel = { color: UI.muted, fontWeight: 800 };
const summaryValue = { color: UI.text, fontWeight: 600, minWidth: 0 };
const summaryPill = {
  display: "inline-flex",
  alignItems: "center",
  gap: SPACE.xs,
  border: UI.border,
  background: UI.bgAlt,
  borderRadius: 999,
  padding: `${SPACE.xs}px ${SPACE.sm}px`,
  marginRight: SPACE.xs,
  marginBottom: SPACE.xs,
  fontSize: 12,
};
const SummaryRow = ({ label, children }) => (
  <div className={layoutStyles.extracted1}>
    <div style={summaryLabel}>{label}</div>
    <div style={summaryValue}>{children || "-"}</div>
  </div>
);
const formatSummaryDate = (date) => {
  if (!date) return "";
  const parsed = new Date(`${date}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric" });
};
const formatSummaryDates = (dates) => dates.map(formatSummaryDate).filter(Boolean).join(", ");
const formatSummaryCallTimes = (dates, times, fallback = "") => {
  const picked = dates
    .map((date) => [formatSummaryDate(date), times?.[date]])
    .filter(([, time]) => time)
    .map(([date, time]) => `${date} ${time}`);
  return picked.length ? picked.join(", ") : fallback || "-";
};

const iconBox = (color = UI.brand, bg = UI.brandSoft, border = UI.brandBorder) => ({
  width: 32,
  height: 32,
  borderRadius: 8,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  background: bg,
  color,
  border: `1px solid ${border}`,
  flex: "0 0 auto",
});

const pageSub = { color: UI.muted, fontSize: 13.5, lineHeight: 1.45, marginTop: SPACE.xs };
const sectionTitleRow = { display: "flex", alignItems: "center", gap: SPACE.sm, marginBottom: SPACE.md };
const focusCss = `
  input:focus, select:focus, textarea:focus, button:focus {
    outline: none;
    box-shadow: 0 0 0 4px rgba(29,78,216,0.15);
    border-color: var(--color-info-border) !important;
  }
  @media (max-width: 1080px) {
    .create-booking-grid { grid-template-columns: 1fr !important; }
  }
  @media (max-width: 760px) {
    .create-booking-two,
    .create-booking-assets,
    .create-booking-crew-box,
    .create-booking-hotel { grid-template-columns: 1fr !important; }
  }
`;

/* ────────────────────────────────────────────────────────────────────────────
   Status + blocking
──────────────────────────────────────────────────────────────────────────── */
const VEHICLE_STATUSES = [
  "Confirmed",
  "Bickers",
  "First Pencil",
  "Second Pencil",
  "Third Pencil",
  "Enquiry",
  "Stunt",
  "Maintenance",
  "DNH",
  "Lost",
  "Postponed",
  "Cancelled",
  "Complete",
];

const SECOND_PENCIL_STATUS = "Second Pencil";
const BLOCKING_STATUSES = ["Confirmed", "First Pencil", SECOND_PENCIL_STATUS, "Third Pencil"];
const doesBlockBooking = (b) => BLOCKING_STATUSES.includes((b.status || "").trim());
const isVehicleBlockingStatus = (status) => {
  const s = (status || "").trim();
  return BLOCKING_STATUSES.includes(s) || s === "Maintenance";
};
const existingVehicleStatusConflictsWithRequested = (existingStatuses = [], requestedStatus = "") => {
  return existingVehicleStatusesConflictWithRequested(existingStatuses, requestedStatus);
};

const OFF_ROAD_ALLOWED_GROUPS = new Set([
  "bike",
  "electric tracking vehicles",
  "small tracking vehicles",
]);
const isOffRoadAllowedGroup = (group) =>
  OFF_ROAD_ALLOWED_GROUPS.has(String(group || "").trim().toLowerCase());

/* ────────────────────────────────────────────────────────────────────────────
   UTC day helpers
──────────────────────────────────────────────────────────────────────────── */
const parseYMD_UTC = (ymd) => {
  const [y, m, d] = (ymd || "").split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(Date.UTC(y, m - 1, d));
};
const formatYMD_UTC = (dt) => dt.toISOString().slice(0, 10);
const addDaysUTC = (dt, n) => {
  const copy = new Date(dt.getTime());
  copy.setUTCDate(copy.getUTCDate() + n);
  return copy;
};
const enumerateDaysYMD_UTC = (startYMD, endYMD) => {
  const start = parseYMD_UTC(startYMD);
  const end = parseYMD_UTC(endYMD);
  if (!start || !end) return [];
  const out = [];
  let cur = start;
  while (cur <= end) {
    out.push(formatYMD_UTC(cur));
    cur = addDaysUTC(cur, 1);
  }
  return out;
};

const expandBookingDates = (b) => {
  if (Array.isArray(b.bookingDates) && b.bookingDates.length) return b.bookingDates;
  const one = (b.date || "").slice(0, 10);
  const s = (b.startDate || "").slice(0, 10);
  const e = (b.endDate || "").slice(0, 10);
  if (one) return [one];
  if (s && e) return enumerateDaysYMD_UTC(s, e);
  return [];
};

const expandMaintenanceBookingDates = (b) => {
  if (Array.isArray(b.bookingDates) && b.bookingDates.length) return b.bookingDates;

  const appointmentISO = String(b.appointmentDateISO || "").slice(0, 10);
  const startISO = String(b.startDateISO || "").slice(0, 10);
  const endISO = String(b.endDateISO || "").slice(0, 10);
  if (appointmentISO) return [appointmentISO];
  if (startISO && endISO) return enumerateDaysYMD_UTC(startISO, endISO);

  const toYMD = (v) => {
    const d = toJsDate(v);
    return d ? formatYMD_UTC(d) : "";
  };
  const one = toYMD(b.appointmentDate || b.date);
  const s = toYMD(b.startDate || b.date || b.start);
  const e = toYMD(b.endDate || b.end || b.startDate || b.date);
  if (one) return [one];
  if (s && e) return enumerateDaysYMD_UTC(s, e);
  return [];
};

const isActiveMaintenanceBooking = (booking = {}) =>
  !["completed", "complete", "cancelled", "canceled", "failed", "archived"].includes(
    String(booking.status || booking.bookingStatus || "booked").trim().toLowerCase()
  );

const anyDateOverlap = (datesA, datesB) => {
  if (!Array.isArray(datesA) || !Array.isArray(datesB)) return false;
  if (!datesA.length || !datesB.length) return false;
  const setA = new Set(datesA);
  return datesB.some((d) => setA.has(d));
};

/* ────────────────────────────────────────────────────────────────────────────
   Travel + time options
──────────────────────────────────────────────────────────────────────────── */
const buildTravelDurationOptions = () => {
  const out = [];
  for (let mins = 15; mins <= 360; mins += 15) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    const label = h > 0 ? `${h}h${m ? ` ${m}m` : ""}` : `${m}m`;
    out.push({ value: String(mins), label });
  }
  return out;
};
const TRAVEL_DURATION_OPTIONS = buildTravelDurationOptions();

const buildTimeOptions = () => {
  const out = [];
  for (let h = 0; h < 24; h++) {
    for (const m of [0, 15, 30, 45]) {
      out.push(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
    }
  }
  return out;
};
const TIME_OPTIONS = buildTimeOptions();

const createDraftId = () => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `draft-${Date.now()}`;
};

const readDraftMap = () => {
  try {
    const raw = window.localStorage.getItem(DRAFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
};

const writeDraftMap = (map) => {
  try {
    window.localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(map || {}));
  } catch {
    // noop
  }
};

const removeDraftEntry = (draftId) => {
  if (!draftId || typeof window === "undefined") return;
  const next = { ...readDraftMap() };
  delete next[draftId];
  writeDraftMap(next);
};

/* ────────────────────────────────────────────────────────────────────────────
   Contacts helpers
──────────────────────────────────────────────────────────────────────────── */
const FILM_DEPARTMENTS = [
  "Production",
  "Director",
  "Assistant Director",
  "Locations",
  "Art Department",
  "Camera",
  "Grip",
  "Electric",
  "Costume",
  "Makeup & Hair",
  "Stunts",
  "Sound",
  "Post-Production",
  "Other",
];

/* ────────────────────────────────────────────────────────────────────────────
   Employee helpers
──────────────────────────────────────────────────────────────────────────── */
const uniq = (arr) => Array.from(new Set((arr || []).filter(Boolean)));

const normalizeQuoteNumbers = (value) =>
  Array.from(
    new Set(
      (Array.isArray(value) ? value : String(value || "").split(/[\n,]+/))
        .map((item) => String(item || "").trim())
        .filter(Boolean)
    )
  );

const quoteNumberInputValue = (booking = {}) => {
  const quoteNumbers = normalizeQuoteNumbers(booking.quoteNumbers);
  if (quoteNumbers.length) return quoteNumbers.join("\n");
  return String(booking.quoteNumber || "");
};

/* ────────────────────────────────────────────────────────────────────────────
   Vehicle lookup: id / reg / name
──────────────────────────────────────────────────────────────────────────── */
const toJsDate = (raw) => {
  if (!raw) return null;
  if (raw instanceof Date) return raw;
  if (typeof raw?.toDate === "function") return raw.toDate();
  const d = new Date(String(raw));
  return isNaN(d.getTime()) ? null : d;
};

/* ────────────────────────────────────────────────────────────────────────────
   Create Booking Page
──────────────────────────────────────────────────────────────────────────── */
function CreateBookingForm({ initialStatus }) {
  const router = useRouter();
  const searchParams = useSearchParams();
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
  const draftIdFromQuery = searchParams.get("draft") || "";
  const statusFromQuery = searchParams.get("status") === "Enquiry" ? "Enquiry" : initialStatus;
  const hydratedDraftRef = useRef(false);

  // Core fields
  const [quoteNumber, setQuoteNumber] = useState("");
  const [jobNumber, setJobNumber] = useState("");
  const [client, setClient] = useState("");
  const [production, setProduction] = useState("");
  const [location, setLocation] = useState("");
  const [showInvoicingDetails, setShowInvoicingDetails] = useState(false);
  const [po, setPo] = useState("");
  const [invoiceContactName, setInvoiceContactName] = useState("");
  const [invoiceContactEmail, setInvoiceContactEmail] = useState("");
  const [invoiceContactPhone, setInvoiceContactPhone] = useState("");
  const [invoiceDocumentFile, setInvoiceDocumentFile] = useState(null);

  const [status, setStatus] = useState(statusFromQuery);
  const [shootType, setShootType] = useState("Day");

  const [statusReasons, setStatusReasons] = useState([]);
  const [statusReasonOther, setStatusReasonOther] = useState("");

  // Dates
  const [isRange, setIsRange] = useState(false);
  const [useCustomDates, setUseCustomDates] = useState(false);
  const [enquiryDatesEnabled, setEnquiryDatesEnabled] = useState(statusFromQuery !== "Enquiry");
  const [customDates, setCustomDates] = useState([]);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [linkedContinuation, setLinkedContinuation] = useState(null);

  // Notes per day
  const [notesByDate, setNotesByDate] = useState({});
  const [notes, setNotes] = useState("");

  // Call times
  const [callTime, setCallTime] = useState("");
  const [callTimesByDate, setCallTimesByDate] = useState({});

  // Hotel / rigging
  const [hasHotel, setHasHotel] = useState(false);
  const [hotelPaidBy, setHotelPaidBy] = useState("");
  const [hotelNights, setHotelNights] = useState("");
  const [hotelPricePerNight, setHotelPricePerNight] = useState("");
  const [hasRiggingAddress, setHasRiggingAddress] = useState(false);
  const [riggingAddress, setRiggingAddress] = useState("");

  // Flags
  const [isSecondPencil, setIsSecondPencil] = useState(false);
  const [isCrewed, setIsCrewed] = useState(false);
  const [hasHS, setHasHS] = useState(false);
  const [hasRiskAssessment, setHasRiskAssessment] = useState(false);
  const [offRoadTracking, setOffRoadTracking] = useState(false);

  // Crew requirement is guidance only. "Crewed" is controlled manually.
  const [requiredCrewCount, setRequiredCrewCount] = useState(1);

  // Employees
  const [employees, setEmployees] = useState([]); // [{role,name}]
  const [employeesByDate, setEmployeesByDate] = useState({});
  const [customEmployee, setCustomEmployee] = useState("");

  // Vehicles
  const [vehicles, setVehicles] = useState([]); // vehicleIds
  const [vehicleStatus, setVehicleStatus] = useState({}); // {vehicleId: status}
  const [uCraneArmFitted, setUCraneArmFitted] = useState({});

  // Equipment
  const [equipment, setEquipment] = useState([]);
  const [assetSearch, setAssetSearch] = useState("");
  const [resourceTab, setResourceTab] = useState("vehicles");

  // Data lists
  const [allBookings, setAllBookings] = useState([]);
  const [holidayBookings, setHolidayBookings] = useState([]);
  const [unavailableNotes, setUnavailableNotes] = useState([]);

  const [employeeList, setEmployeeList] = useState([]); // [{id,name}]
  const [freelancerList, setFreelancerList] = useState([]); // [{id,name}]
  const [referenceDataLoading, setReferenceDataLoading] = useState(true);
  const [existingJobDetailsByNumber, setExistingJobDetailsByNumber] = useState({});
  const [dismissedExistingJobNumber, setDismissedExistingJobNumber] = useState("");

  const [vehicleGroups, setVehicleGroups] = useState({});
  const [openGroups, setOpenGroups] = useState({});

  const [equipmentGroups, setEquipmentGroups] = useState({});
  const [openEquipGroups, setOpenEquipGroups] = useState({});

  // Lookups
  const [vehicleLookup, setVehicleLookup] = useState({ byId: {}, byReg: {}, byName: {} });

  // Maintenance bookings
  const [maintenanceBookings, setMaintenanceBookings] = useState([]);
  const [vehicleChecks, setVehicleChecks] = useState([]);

  // Employee code map
  const [nameToCode, setNameToCode] = useState({});

  // Contacts block (only)
  const [additionalContacts, setAdditionalContacts] = useState([]);
  const [contactsExpanded, setContactsExpanded] = useState(false);
  const [savedContacts, setSavedContacts] = useState([]);
  const [savedContactsLoaded, setSavedContactsLoaded] = useState(false);
  const [savedContactsLoading, setSavedContactsLoading] = useState(false);
  const [savedContactSearch, setSavedContactSearch] = useState("");

  // Files
  const [attachments, setAttachments] = useState([]);
  const [newFiles, setNewFiles] = useState([]);
  const [pdfProgress, setPdfProgress] = useState(0);
  const [activeDraftId, setActiveDraftId] = useState(draftIdFromQuery);

  const isMaintenance = status === "Maintenance";
  const isBickersJob = status === "Bickers";
  const dateEntryEnabled = status !== "Enquiry" || enquiryDatesEnabled;

  // Derived dates
  const selectedDates = useMemo(() => {
    if (!dateEntryEnabled) return [];
    if (useCustomDates) return customDates;
    if (!startDate) return [];
    if (isRange && endDate) return enumerateDaysYMD_UTC(startDate, endDate);
    return [startDate];
  }, [dateEntryEnabled, useCustomDates, customDates, startDate, isRange, endDate]);
  const availabilityDateKey = useMemo(
    () => [...selectedDates].filter(Boolean).sort().join("|"),
    [selectedDates]
  );
  const selectedVehicleKey = useMemo(
    () => [...vehicles].filter(Boolean).sort().join("|"),
    [vehicles]
  );

  const hasProductionIdentity = hasBookingProductionIdentity({ client, production });
  const coreFilled = isMaintenance
    ? Boolean((location || "").trim())
    : isBickersJob
    ? hasProductionIdentity
    : Boolean(hasProductionIdentity && (location || "").trim());

  const hasRequiredContact = hasBookingContactDetails(additionalContacts);
  const contactRequirementSatisfied =
    hasRequiredContact ||
    canSaveEnquiryWithoutContact({
      status,
      userEmail: authAccess.realUser?.email || authAccess.user?.email,
    });

  const saveTooltip = isMaintenance
    ? !coreFilled
      ? "Fill Location to save"
      : !contactRequirementSatisfied
      ? "Add a contact name with an email or phone number"
      : ""
    : isBickersJob
    ? !coreFilled
      ? "Fill Production or Production Company to save"
      : !contactRequirementSatisfied
      ? "Add a contact name with an email or phone number"
      : ""
    : !coreFilled
    ? "Fill Production or Production Company, and Location to save"
    : !contactRequirementSatisfied
    ? "Add a contact name with an email or phone number"
    : "";

  const hotelTotal =
    hasHotel && Number.isFinite(Number(hotelNights)) && Number.isFinite(Number(hotelPricePerNight))
      ? Number(hotelNights || 0) * Number(hotelPricePerNight || 0)
      : 0;
  const quoteNumbers = useMemo(() => normalizeQuoteNumbers(quoteNumber), [quoteNumber]);
  const quoteNumberFieldIsMulti = vehicles.length > 1 || quoteNumbers.length > 1;
  const quoteNumberSummary = quoteNumbers.length ? quoteNumbers.join(", ") : "-";
  const normalizedJobNumber = normalizeJobNumberForLookup(jobNumber);
  const existingJobDetails = existingJobDetailsByNumber[normalizedJobNumber] || null;
  const shouldOfferExistingJobDetails = Boolean(
    existingJobDetails &&
      dismissedExistingJobNumber !== normalizedJobNumber &&
      (String(client || "").trim() !== existingJobDetails.client ||
        String(production || "").trim() !== existingJobDetails.production ||
        (existingJobDetails.additionalContacts.length > 0 && additionalContacts.length === 0))
  );

  const draftData = useMemo(
    () => ({
      quoteNumber,
      quoteNumbers,
      jobNumber,
      client,
      production,
      location,
      showInvoicingDetails,
      po,
      invoiceContactName,
      invoiceContactEmail,
      invoiceContactPhone,
      status,
      shootType,
      statusReasons,
      statusReasonOther,
      enquiryDatesEnabled,
      isRange,
      useCustomDates,
      customDates,
      startDate,
      endDate,
      linkedContinuation,
      notesByDate,
      notes,
      callTime,
      callTimesByDate,
      hasHotel,
      hotelPaidBy,
      hotelNights,
      hotelPricePerNight,
      hasRiggingAddress,
      riggingAddress,
      isSecondPencil,
      isCrewed,
      hasHS,
      hasRiskAssessment,
      offRoadTracking,
      requiredCrewCount,
      employees,
      employeesByDate,
      customEmployee,
      vehicles,
      vehicleStatus,
      uCraneArmFitted,
      equipment,
      additionalContacts,
    }),
    [
      quoteNumber,
      quoteNumbers,
      jobNumber,
      client,
      production,
      location,
      showInvoicingDetails,
      po,
      invoiceContactName,
      invoiceContactEmail,
      invoiceContactPhone,
      status,
      shootType,
      statusReasons,
      statusReasonOther,
      enquiryDatesEnabled,
      isRange,
      useCustomDates,
      customDates,
      startDate,
      endDate,
      linkedContinuation,
      notesByDate,
      notes,
      callTime,
      callTimesByDate,
      hasHotel,
      hotelPaidBy,
      hotelNights,
      hotelPricePerNight,
      hasRiggingAddress,
      riggingAddress,
      isSecondPencil,
      isCrewed,
      hasHS,
      hasRiskAssessment,
      offRoadTracking,
      requiredCrewCount,
      employees,
      employeesByDate,
      customEmployee,
      vehicles,
      vehicleStatus,
      uCraneArmFitted,
      equipment,
      additionalContacts,
    ]
  );

  const hasMeaningfulDraft = useMemo(
    () => hasMeaningfulCreateBookingDraft(draftData, { initialStatus: statusFromQuery }),
    [draftData, statusFromQuery]
  );

  const draftTitle = useMemo(() => {
    const parts = [jobNumber, client, location]
      .map((value) => String(value || "").trim())
      .filter(Boolean);
    return parts.length ? parts.join(" - ") : "Untitled Draft";
  }, [client, jobNumber, location]);

  const selectedVehicleDetails = useMemo(() => {
    return (vehicles || [])
      .map((vehicleId) => vehicleLookup?.byId?.[vehicleId] || null)
      .filter(Boolean);
  }, [vehicles, vehicleLookup]);

  const offRoadEligibility = useMemo(() => {
    if (!Array.isArray(vehicles) || vehicles.length === 0) {
      return {
        eligible: false,
        reason: "Select at least one vehicle first.",
        ineligible: [],
      };
    }

    const eligible = selectedVehicleDetails.filter((v) => isOffRoadAllowedGroup(v.group));
    const ineligible = selectedVehicleDetails.filter((v) => !isOffRoadAllowedGroup(v.group));

    if (!eligible.length) {
      const names = ineligible
        .map((v) => v.name || v.registration || "Vehicle")
        .slice(0, 3)
        .join(", ");
      return {
        eligible: false,
        reason: `Select a Bike / Electric Tracking Vehicle / Small Tracking Vehicle first. Selected: ${names}`,
        eligibleVehicles: [],
        ineligible,
      };
    }

    if (ineligible.length) {
      const names = ineligible
        .map((v) => v.name || v.registration || "Vehicle")
        .slice(0, 3)
        .join(", ");
      return {
        eligible: true,
        reason: `Applies to eligible off-road vehicles only. Still checking road legality for: ${names}`,
        eligibleVehicles: eligible,
        ineligible,
      };
    }

    return { eligible: true, reason: "", eligibleVehicles: eligible, ineligible: [] };
  }, [selectedVehicleDetails, vehicles]);

  /* ────────────────────────────────────────────────────────────
      Allocated crew count is display-only; crewed is always manual.
  ───────────────────────────────────────────────────────────── */
  const allocatedCrewCount = useMemo(() => {
    const selectedCount = employees.filter((e) => e?.name && e.name !== "Other").length;

    const customNames = customEmployee
      ? customEmployee
          .split(",")
          .map((n) => n.trim())
          .filter(Boolean)
      : [];

    // Note: custom names are only intended if "Other" was selected, but counting them is fine either way.
    return selectedCount + customNames.length;
  }, [employees, customEmployee]);

  /* ────────────────────────────────────────────────────────────
     Load all data
  ───────────────────────────────────────────────────────────── */
  useEffect(() => {
    try {
      if (window.localStorage.getItem("debugBookingLoads") === "1") {
        console.log("[booking-load] create route mounted");
      }
    } catch {
      // Debug logging is optional.
    }
  }, []);

  useEffect(() => {
    const loadData = async () => {
      const gate = resolveDataAccess(dataAccessState);
      if (gate.checking) return;
      if (!gate.allowed) {
        reportDataAccessBlocked(gate, { collectionName: "bookings", operation: "load booking form data" });
        setReferenceDataLoading(false);
        return;
      }

      setReferenceDataLoading(true);
      try {
        const latestBookingPromise = getDocs(tenantCollectionQuery(db, "bookings", dataAccessState)).catch((err) => {
          console.warn("Failed loading latest booking number:", err);
          return null;
        });

        const [latestBookingSnap, referenceData] = await Promise.all([
          latestBookingPromise,
          loadBookingFormReferenceData(db, { accessState: dataAccessState }),
        ]);

        const max = (latestBookingSnap?.docs || []).reduce((currentMax, docSnap) => {
          const raw = docSnap.data()?.jobNumber;
          const value = /^\d+$/.test(String(raw || "")) ? parseInt(raw, 10) : 0;
          return Math.max(currentMax, value);
        }, 0);
        setExistingJobDetailsByNumber(
          buildExistingJobDetailsLookup((latestBookingSnap?.docs || []).map((docSnap) => docSnap.data()))
        );
        if (!draftIdFromQuery || !hydratedDraftRef.current) {
          setJobNumber(String(max + 1).padStart(4, "0"));
        }

        setEmployeeList(referenceData.employeeList || []);
        setFreelancerList(referenceData.freelancerList || []);
        setNameToCode(referenceData.nameToCode || {});
        setVehicleGroups(referenceData.vehicleGroups || {});
        setVehicleLookup(referenceData.vehicleLookup || { byId: {}, byReg: {}, byName: {} });
        setEquipmentGroups(referenceData.equipmentGroups || {});
        setOpenEquipGroups(referenceData.openEquipGroups || {});
      } catch (err) {
        if (!handleFirestoreAccessError(err, { collectionName: "bookings", operation: "load booking form data" })) {
          console.error("Failed loading booking form reference data:", err);
        }
      } finally {
        setReferenceDataLoading(false);
      }
    };

    loadData();
  }, [accessKey, dataAccessState, draftIdFromQuery]);

  useEffect(() => {
    const dates = availabilityDateKey.split("|").filter(Boolean);
    if (!dates.length) {
      setAllBookings([]);
      setHolidayBookings([]);
      setUnavailableNotes([]);
      setMaintenanceBookings([]);
      return undefined;
    }
    const gate = resolveDataAccess(dataAccessState);
    if (gate.checking) return undefined;
    if (!gate.allowed) {
      reportDataAccessBlocked(gate, { collectionName: "bookings", operation: "read booking availability" });
      return undefined;
    }

    let cancelled = false;
    loadBookingAvailabilityForDates(db, dates, { accessState: dataAccessState })
      .then((availability) => {
        if (cancelled) return;
        setAllBookings(availability.bookings || []);
        setHolidayBookings(availability.holidays || []);
        setUnavailableNotes(availability.unavailableNotes || []);
        setMaintenanceBookings(availability.maintenanceBookings || []);
      })
      .catch((err) => {
        if (!cancelled && !handleFirestoreAccessError(err, { collectionName: "bookings", operation: "read booking availability" })) {
          console.error("Failed loading booking availability data:", err);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [accessKey, availabilityDateKey, dataAccessState]);

  useEffect(() => {
    const vehicleIds = selectedVehicleKey.split("|").filter(Boolean);
    if (!vehicleIds.length) {
      setVehicleChecks([]);
      return undefined;
    }
    const gate = resolveDataAccess(dataAccessState);
    if (gate.checking) return undefined;
    if (!gate.allowed) {
      reportDataAccessBlocked(gate, { collectionName: "vehicleChecks", operation: "read vehicle checks" });
      return undefined;
    }

    let cancelled = false;
    loadVehicleChecksForVehicles(db, vehicleIds, { accessState: dataAccessState })
      .then((checks) => {
        if (!cancelled) setVehicleChecks(checks || []);
      })
      .catch((err) => {
        if (!cancelled && !handleFirestoreAccessError(err, { collectionName: "vehicleChecks", operation: "read vehicle checks" })) {
          console.error("Failed loading vehicle check data:", err);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [accessKey, dataAccessState, selectedVehicleKey]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!draftIdFromQuery) {
      hydratedDraftRef.current = true;
      return;
    }

    const draft = readDraftMap()[draftIdFromQuery];
    if (!draft?.data) {
      hydratedDraftRef.current = true;
      return;
    }

    const saved = draft.data;
    setActiveDraftId(draftIdFromQuery);
    setQuoteNumber(quoteNumberInputValue(saved));
    setJobNumber(saved.jobNumber || "");
    setClient(saved.client || "");
    setProduction(saved.production || "");
    setLocation(saved.location || "");
    setShowInvoicingDetails(Boolean(saved.showInvoicingDetails || saved.po || saved.invoiceContactName || saved.invoiceContactEmail || saved.invoiceContactPhone));
    setPo(saved.po || "");
    setInvoiceContactName(saved.invoiceContactName || "");
    setInvoiceContactEmail(saved.invoiceContactEmail || "");
    setInvoiceContactPhone(saved.invoiceContactPhone || "");
    const savedStatus = saved.status || "Confirmed";
    setStatus(savedStatus);
    setEnquiryDatesEnabled(
      saved.enquiryDatesEnabled ??
        (savedStatus !== "Enquiry" ||
          Boolean(saved.startDate || saved.endDate || (Array.isArray(saved.customDates) && saved.customDates.length)))
    );
    setShootType(saved.shootType || "Day");
    setStatusReasons(Array.isArray(saved.statusReasons) ? saved.statusReasons : []);
    setStatusReasonOther(saved.statusReasonOther || "");
    setIsRange(Boolean(saved.isRange));
    setUseCustomDates(Boolean(saved.useCustomDates));
    setCustomDates(Array.isArray(saved.customDates) ? saved.customDates : []);
    setStartDate(saved.startDate || "");
    setEndDate(saved.endDate || "");
    setLinkedContinuation(normaliseLinkedContinuation(saved.linkedContinuation));
    setNotesByDate(saved.notesByDate && typeof saved.notesByDate === "object" ? saved.notesByDate : {});
    setNotes(saved.notes || "");
    setCallTime(saved.callTime || "");
    setCallTimesByDate(
      saved.callTimesByDate && typeof saved.callTimesByDate === "object" ? saved.callTimesByDate : {}
    );
    setHasHotel(Boolean(saved.hasHotel));
    setHotelPaidBy(saved.hotelPaidBy || "");
    setHotelNights(saved.hotelNights ?? "");
    setHotelPricePerNight(saved.hotelPricePerNight ?? "");
    setHasRiggingAddress(Boolean(saved.hasRiggingAddress));
    setRiggingAddress(saved.riggingAddress || "");
    setIsSecondPencil(Boolean(saved.isSecondPencil));
    setIsCrewed(Boolean(saved.isCrewed));
    setHasHS(Boolean(saved.hasHS));
    setHasRiskAssessment(Boolean(saved.hasRiskAssessment));
    setOffRoadTracking(Boolean(saved.offRoadTracking));
    setRequiredCrewCount(Number.isFinite(Number(saved.requiredCrewCount)) ? Number(saved.requiredCrewCount) : 1);
    setEmployees(Array.isArray(saved.employees) ? saved.employees : []);
    setEmployeesByDate(saved.employeesByDate && typeof saved.employeesByDate === "object" ? saved.employeesByDate : {});
    setCustomEmployee(saved.customEmployee || "");
    setVehicles(Array.isArray(saved.vehicles) ? saved.vehicles : []);
    setVehicleStatus(saved.vehicleStatus && typeof saved.vehicleStatus === "object" ? saved.vehicleStatus : {});
    setUCraneArmFitted(normalizeUCraneArmFitted(saved.uCraneArmFitted));
    setEquipment(Array.isArray(saved.equipment) ? saved.equipment : []);
    setAdditionalContacts(Array.isArray(saved.additionalContacts) ? saved.additionalContacts : []);
    hydratedDraftRef.current = true;
  }, [draftIdFromQuery]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!hydratedDraftRef.current) return;

    if (!hasMeaningfulDraft) {
      if (activeDraftId) removeDraftEntry(activeDraftId);
      return;
    }

    const draftId = activeDraftId || createDraftId();
    if (!activeDraftId) setActiveDraftId(draftId);

    const nextMap = readDraftMap();
    nextMap[draftId] = {
      id: draftId,
      title: draftTitle,
      updatedAt: new Date().toISOString(),
      data: draftData,
    };
    writeDraftMap(nextMap);
  }, [activeDraftId, draftData, draftTitle, hasMeaningfulDraft]);

  const saveDraftAndStaySafe = async () => {
    if (typeof window === "undefined") return true;

    if (!hasMeaningfulDraft) {
      if (activeDraftId) removeDraftEntry(activeDraftId);
      return true;
    }

    const draftId = activeDraftId || createDraftId();
    if (!activeDraftId) setActiveDraftId(draftId);

    const nextMap = readDraftMap();
    nextMap[draftId] = {
      id: draftId,
      title: draftTitle,
      updatedAt: new Date().toISOString(),
      data: draftData,
    };
    writeDraftMap(nextMap);
    return true;
  };

  useUnsavedChangesGuard({
    enabled: true,
    isDirty: hydratedDraftRef.current && hasMeaningfulDraft,
    message: "You have unsaved booking changes. Save the draft before leaving?",
    saveLabel: "Save Draft & Leave",
    onSave: saveDraftAndStaySafe,
  });

  useEffect(() => {
    if (!isBickersJob) return;
    setHasHS(false);
    setHasRiskAssessment(false);
  }, [isBickersJob]);

  useEffect(() => {
    if (!offRoadTracking) return;
    if (offRoadEligibility.eligible) return;
    setOffRoadTracking(false);
  }, [offRoadEligibility.eligible, offRoadTracking]);

  const bookingWindowEnd = useMemo(() => {
    const sorted = [...(selectedDates || [])].map((d) => String(d || "").trim()).filter(Boolean).sort();
    return sorted[sorted.length - 1] || toYmd(new Date());
  }, [selectedDates]);



  /* ────────────────────────────────────────────────────────────
     Conflicts
  ───────────────────────────────────────────────────────────── */
  const overlapping = useMemo(() => {
    if (!selectedDates.length) return [];
    return allBookings.filter((b) => anyDateOverlap(expandBookingDates(b), selectedDates));
  }, [allBookings, selectedDates]);

  const allowsLinkedResourceOverlap = useCallback(
    (booking, resourceType, resourceKey, dates = selectedDates) =>
      linkedContinuationAllowsResourceOverlap({
        currentContinuation: linkedContinuation,
        otherBooking: booking,
        overlapDates: overlappingBookingDateKeys(expandBookingDates(booking), dates),
        resourceType,
        resourceKey,
      }),
    [linkedContinuation, selectedDates]
  );

  const { bookedVehicleIds, heldVehicleIds, vehicleBlockingStatusById, vehicleBlockingStatusesById } = useMemo(() => {
    const blockingById = {};
    const blockingStatusesById = {};
    const booked = [];
    const held = [];

    overlapping.forEach((b) => {
      const keys = normalizeVehicleKeysListForLookup(b.vehicles || [], vehicleLookup);
      const vmap = b.vehicleStatus || {};

      keys.forEach((vid) => {
        if (allowsLinkedResourceOverlap(b, "vehicle", vid)) return;
        const itemStatus = (vmap[vid] ?? b.status) || "";
        if (!itemStatus) return;

        if (isVehicleBlockingStatus(itemStatus)) {
          if (!blockingStatusesById[vid]) blockingStatusesById[vid] = [];
          if (!blockingStatusesById[vid].includes(itemStatus)) {
            blockingStatusesById[vid].push(itemStatus);
          }
          if (!blockingById[vid]) {
            blockingById[vid] = itemStatus;
            booked.push(vid);
          }
        } else {
          if (!held.includes(vid)) held.push(vid);
        }
      });
    });

    return {
      bookedVehicleIds: booked,
      heldVehicleIds: held,
      vehicleBlockingStatusById: blockingById,
      vehicleBlockingStatusesById: blockingStatusesById,
    };
  }, [overlapping, vehicleLookup, allowsLinkedResourceOverlap]);

  const bookedEquipment = useMemo(() => {
    return overlapping
      .filter(doesBlockBooking)
      .flatMap((b) => (Array.isArray(b.equipment) ? b.equipment : []))
      .map((x) => (typeof x === "string" ? x : x?.name))
      .map((s) => String(s || "").trim())
      .filter(Boolean);
  }, [overlapping]);

  const heldEquipment = useMemo(() => {
    return overlapping
      .filter((b) => !doesBlockBooking(b))
      .flatMap((b) => (Array.isArray(b.equipment) ? b.equipment : []))
      .map((x) => (typeof x === "string" ? x : x?.name))
      .map((s) => String(s || "").trim())
      .filter(Boolean);
  }, [overlapping]);

  const bookedEmployeeNames = useMemo(() => {
    return overlapping
      .filter(doesBlockBooking)
      .flatMap((b) =>
        (Array.isArray(b.employees) ? b.employees : []).filter((employee) => {
          const name = typeof employee === "string" ? employee : employee?.name;
          return !allowsLinkedResourceOverlap(b, "employee", name);
        })
      )
      .map((e) => (typeof e === "string" ? e : e?.name))
      .map((s) => String(s || "").trim())
      .filter(Boolean);
  }, [overlapping, allowsLinkedResourceOverlap]);

  const heldEmployeeNames = useMemo(() => {
    return overlapping
      .filter((b) => !doesBlockBooking(b))
      .flatMap((b) => (Array.isArray(b.employees) ? b.employees : []))
      .map((e) => (typeof e === "string" ? e : e?.name))
      .map((s) => String(s || "").trim())
      .filter(Boolean);
  }, [overlapping]);

  const maintenanceVehicleBlocking = useMemo(() => {
    const ids = new Set();
    const reasonById = {};
    const reasonFromType = (booking) => {
      const t = String(
        booking?.maintenanceTypeLabel || booking?.maintenanceTypeOther || booking?.type || booking?.maintenanceType || ""
      )
        .trim()
        .toUpperCase();
      if (t === "MOT") return "MOT";
      if (t === "SERVICE") return "Service";
      return "Maintenance";
    };

    maintenanceBookings.filter(isActiveMaintenanceBooking).forEach((b) => {
      const overlaps = anyDateOverlap(expandMaintenanceBookingDates(b), selectedDates);
      if (!overlaps) return;
      const reason = reasonFromType(b);

      if (Array.isArray(b.vehicles) && b.vehicles.length) {
        b.vehicles.forEach((v) => {
          const resolved = normalizeVehicleKeysListForLookup([v], vehicleLookup);
          resolved.forEach((id) => {
            ids.add(id);
            if (!reasonById[id]) reasonById[id] = reason;
          });
        });
      } else {
        const candidate = b.vehicleId || b.vehicle || b.vehicleName || b.registration || b.reg;
        const resolved = normalizeVehicleKeysListForLookup([candidate], vehicleLookup);
        resolved.forEach((id) => {
          ids.add(id);
          if (!reasonById[id]) reasonById[id] = reason;
        });
      }
    });

    return { ids, reasonById };
  }, [maintenanceBookings, selectedDates, vehicleLookup]);

  const maintenanceEquipmentBlocking = useMemo(() => {
    const names = new Set();
    const reasonByName = {};
    const reasonFromType = (booking) => {
      const t = String(
        booking?.maintenanceTypeLabel || booking?.maintenanceTypeOther || booking?.type || booking?.maintenanceType || ""
      )
        .trim()
        .toUpperCase();
      if (t === "MOT") return "MOT";
      if (t === "SERVICE") return "Service";
      return "Maintenance";
    };

    maintenanceBookings.filter(isActiveMaintenanceBooking).forEach((b) => {
      const overlaps = anyDateOverlap(expandMaintenanceBookingDates(b), selectedDates);
      if (!overlaps) return;
      const reason = reasonFromType(b);

      (Array.isArray(b.equipment) ? b.equipment : [])
        .map((item) => (typeof item === "string" ? item : item?.name))
        .map((item) => String(item || "").trim())
        .filter(Boolean)
        .forEach((name) => {
          names.add(name);
          if (!reasonByName[name]) reasonByName[name] = reason;
        });
    });

    return { names, reasonByName };
  }, [maintenanceBookings, selectedDates]);

  const complianceVehicleBlocking = useMemo(() => {
    const ids = new Set();
    const reasonById = {};
    const refDate = new Date(`${bookingWindowEnd}T00:00:00`);

    Object.values(vehicleLookup?.byId || {}).forEach((vehicle) => {
      const id = String(vehicle?.id || "").trim();
      if (!id) return;

      const taxStatus = String(vehicle?.taxStatus || "").trim().toLowerCase();
      if (taxStatus === "sorn" || taxStatus === "untaxed" || taxStatus === "no tax") {
        ids.add(id);
        reasonById[id] = taxStatus === "sorn" ? "SORN / off road" : taxStatus.toUpperCase();
        return;
      }

      const motDue = getCanonicalDueDate(vehicle, "mot");
      const serviceDue = getCanonicalDueDate(vehicle, "service");
      const overdueMatch = [
        ["MOT overdue", motDue],
        ["Service overdue", serviceDue],
      ].find(([, due]) => due instanceof Date && !Number.isNaN(due.getTime()) && due < refDate);

      if (overdueMatch) {
        ids.add(id);
        reasonById[id] = overdueMatch[0];
      }
    });

    return { ids, reasonById };
  }, [bookingWindowEnd, vehicleLookup]);

  const defectVehicleBlocking = useMemo(() => {
    const ids = new Set();
    const reasonById = {};

    (vehicleChecks || []).forEach((check) => {
      if (!Array.isArray(check?.items)) return;

      const hasImmediateDefect = check.items.some((item) => {
        const review = item?.review || {};
        const category = String(review.category || review.route || review.bucket || "").trim().toLowerCase();
        const maintenanceStatus = String(item?.maintenance?.status || "").trim().toLowerCase();
        return item?.status === "defect" && review.status === "approved" && category === "immediate" && maintenanceStatus !== "resolved";
      });

      if (!hasImmediateDefect) return;

      const candidates = [check.vehicleId, check.vehicle, check.registration, check.reg];
      const resolved = normalizeVehicleKeysListForLookup(candidates, vehicleLookup);
      resolved.forEach((id) => {
        ids.add(id);
        if (!reasonById[id]) reasonById[id] = "Open safety defect";
      });
    });

    return { ids, reasonById };
  }, [vehicleChecks, vehicleLookup]);

  /* ────────────────────────────────────────────────────────────
     Holiday checks
  ───────────────────────────────────────────────────────────── */
  const isEmployeeOnHolidayForDates = (employeeName, dates) => {
    const target = String(employeeName || "").trim().toLowerCase();
    const dateSet = new Set((dates || []).map((d) => String(d || "").slice(0, 10)));
    if (!target || !dateSet.size) return false;
    return holidayBookings.some((h) => {
      const holidayEmployee = String(h.employee || h.employeeName || "").trim().toLowerCase();
      return holidayEmployee === target && holidayDateKeysFromRecord(h).some((dateKey) => dateSet.has(dateKey));
    });
  };

  const getEmployeeUnavailableNoteForDates = (employeeName, dates) => {
    const target = String(employeeName || "").trim().toLowerCase();
    if (!target || !dates?.length) return null;
    const dateSet = new Set((dates || []).map((d) => String(d || "").slice(0, 10)));

    return (
      unavailableNotes.find((note) => {
        const noteEmployee = String(note.employee || note.employeeName || "").trim().toLowerCase();
        if (noteEmployee !== target) return false;
        const noteDate = String(note.date || note.startDate || "").slice(0, 10);
        return noteDate && dateSet.has(noteDate);
      }) || null
    );
  };

  const isEmployeeUnavailableByNoteForDates = (employeeName, dates) =>
    Boolean(getEmployeeUnavailableNoteForDates(employeeName, dates));

  const buildVehicleBlockingMapsFromBookings = (
    bookingRows = [],
    dates = selectedDates,
    continuation = linkedContinuation
  ) => {
    const blockingById = {};
    const blockingStatusesById = {};

    (bookingRows || [])
      .filter((booking) => anyDateOverlap(expandBookingDates(booking), dates))
      .forEach((booking) => {
        const keys = normalizeVehicleKeysListForLookup(booking.vehicles || [], vehicleLookup);
        const vmap = booking.vehicleStatus || {};

        keys.forEach((vid) => {
          const overlapDates = overlappingBookingDateKeys(expandBookingDates(booking), dates);
          if (linkedContinuationAllowsResourceOverlap({
            currentContinuation: continuation,
            otherBooking: booking,
            overlapDates,
            resourceType: "vehicle",
            resourceKey: vid,
          })) return;
          const itemStatus = (vmap[vid] ?? booking.status) || "";
          if (!isVehicleBlockingStatus(itemStatus)) return;
          if (!blockingStatusesById[vid]) blockingStatusesById[vid] = [];
          if (!blockingStatusesById[vid].includes(itemStatus)) {
            blockingStatusesById[vid].push(itemStatus);
          }
          if (!blockingById[vid]) blockingById[vid] = itemStatus;
        });
      });

    return { blockingById, blockingStatusesById };
  };

  /* ────────────────────────────────────────────────────────────
     Options that include custom “Other” names so they stay selectable
  ───────────────────────────────────────────────────────────── */
  const uniqStrings = (arr) =>
    Array.from(new Set((arr || []).map((s) => String(s || "").trim()).filter(Boolean)));

  const selectedNamesByRole = (role) =>
    uniqStrings(
      employees
        .filter((e) => e?.role === role)
        .map((e) => e?.name)
        .filter((n) => n && n !== "Other")
    );

  const driverOptions = useMemo(() => {
    const base = employeeList.map((e) => e?.name).filter(Boolean);
    const selected = selectedNamesByRole("Precision Driver");
    const customSelected = selected.filter((n) => !base.includes(n));
    return uniqStrings([...base, ...customSelected]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employeeList, employees]);

  const freelancerOptions = useMemo(() => {
    const base = freelancerList.map((e) => e?.name).filter(Boolean);
    const selected = selectedNamesByRole("Freelancer");
    const customSelected = selected.filter((n) => !base.includes(n));
    return [...uniqStrings([...base, ...customSelected]), "Other"];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freelancerList, employees]);

  const normalizedAssetSearch = assetSearch.trim().toLowerCase();

  const filteredVehicleGroups = useMemo(() => {
    const entries = Object.entries(vehicleGroups);
    if (!normalizedAssetSearch) return entries;

    return entries
      .map(([group, items]) => {
        const filteredItems = items.filter((vehicle) => {
          const haystack = [group, vehicle?.name, vehicle?.registration].filter(Boolean).join(" ").toLowerCase();
          return haystack.includes(normalizedAssetSearch);
        });
        return [group, filteredItems];
      })
      .filter(([, items]) => items.length);
  }, [vehicleGroups, normalizedAssetSearch]);

  const filteredEquipmentGroups = useMemo(() => {
    const entries = Object.entries(equipmentGroups);
    if (!normalizedAssetSearch) return entries;

    return entries
      .map(([group, items]) => {
        const filteredItems = items.filter((rawName) => {
          const name = String(rawName || "").trim();
          return `${group} ${name}`.toLowerCase().includes(normalizedAssetSearch);
        });
        return [group, filteredItems];
      })
      .filter(([, items]) => items.length);
  }, [equipmentGroups, normalizedAssetSearch]);

  const sortedSavedContacts = useMemo(() => {
    return [...savedContacts].sort((a, b) => {
      const aLabel = `${String(a?.name || "").trim()} ${String(a?.department || "").trim()}`.trim().toLowerCase();
      const bLabel = `${String(b?.name || "").trim()} ${String(b?.department || "").trim()}`.trim().toLowerCase();
      return aLabel.localeCompare(bLabel);
    });
  }, [savedContacts]);

  const filteredSavedContacts = useMemo(() => {
    const query = savedContactSearch.trim().toLowerCase();
    if (!query) return sortedSavedContacts;
    return sortedSavedContacts.filter((contact) => {
      const haystack = [
        contact?.name,
        contact?.department,
        contact?.email,
        contact?.phone,
        contact?.number,
      ]
        .map((value) => String(value || "").trim().toLowerCase())
        .join(" ");
      return haystack.includes(query);
    });
  }, [sortedSavedContacts, savedContactSearch]);

  /* ────────────────────────────────────────────────────────────
     Employee schedule helpers (per-day)
  ───────────────────────────────────────────────────────────── */
  const upsertEmployeeDates = (role, name, add) => {
    setEmployeesByDate((prev) => {
      const next = { ...prev };
      if (add) {
        selectedDates.forEach((d) => {
          if (!d) return;
          const list = Array.isArray(next[d]) ? next[d] : [];
          const exists = list.some((e) => e.name === name && e.role === role);
          if (!exists) next[d] = [...list, { role, name }];
        });
      } else {
        Object.keys(next).forEach((d) => {
          const list = Array.isArray(next[d]) ? next[d] : [];
          const filtered = list.filter((e) => !(e.name === name && e.role === role));
          if (filtered.length) next[d] = filtered;
          else delete next[d];
        });
      }
      return next;
    });
  };

  // Auto-open groups containing selected equipment
  useEffect(() => {
    setOpenEquipGroups((prev) => {
      let changed = false;
      const next = { ...prev };
      Object.entries(equipmentGroups).forEach(([group, items]) => {
        const hasSelected = items?.some((name) => equipment.includes(name));
        if (hasSelected && !next[group]) {
          next[group] = true;
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [equipmentGroups, equipment]);

  /* ────────────────────────────────────────────────────────────
     Contacts actions
  ───────────────────────────────────────────────────────────── */
  const handleAddContactRow = () => {
    setAdditionalContacts((prev) => [
      ...prev,
      { department: "", departmentOther: "", name: "", email: "", phone: "" },
    ]);
  };

  const handleUpdateContactRow = (index, key, value) => {
    setAdditionalContacts((prev) =>
      prev.map((row, i) => (i === index ? { ...row, [key]: value } : row))
    );
  };

  const handleRemoveContactRow = (index) => {
    setAdditionalContacts((prev) => prev.filter((_, i) => i !== index));
  };

  const ensureSavedContactsLoaded = async () => {
    if (savedContactsLoaded || savedContactsLoading) return;
    setSavedContactsLoading(true);
    try {
      const contacts = await loadSavedContacts(db, { accessState: dataAccessState, force: true });
      setSavedContacts(contacts || []);
      setSavedContactsLoaded(true);
    } catch (err) {
      if (!handleFirestoreAccessError(err, { collectionName: "contacts", operation: "load saved contacts" })) {
        console.error("Failed loading saved contacts:", err);
      }
    } finally {
      setSavedContactsLoading(false);
    }
  };

  const handleQuickAddSavedContact = (id) => {
    if (!id) return;
    const found = savedContacts.find((c) => c.id === id);
    if (!found) return;
    setAdditionalContacts((prev) => [
      ...prev,
      {
        department: found.department || "",
        departmentOther: "",
        name: found.name || "",
        email: found.email || "",
        phone: found.phone || found.number || "",
      },
    ]);
  };

  /* ────────────────────────────────────────────────────────────
     Vehicle toggle
  ───────────────────────────────────────────────────────────── */
  const toggleVehicle = (vehicleId, checked, selectedStatus = "") => {
    setVehicles((prev) => (checked ? uniq([...prev, vehicleId]) : prev.filter((v) => v !== vehicleId)));
    setVehicleStatus((prev) => {
      const next = { ...prev };
      if (checked) {
        if (selectedStatus) next[vehicleId] = selectedStatus;
        else if (!next[vehicleId]) next[vehicleId] = status;
      } else {
        delete next[vehicleId];
      }
      return next;
    });
    if (!checked) {
      setUCraneArmFitted((prev) => {
        const next = { ...prev };
        delete next[vehicleId];
        return next;
      });
    }
  };

  /* ────────────────────────────────────────────────────────────
     Submit (contacts-only: remove contactEmail/contactNumber)
  ───────────────────────────────────────────────────────────── */
  const selectedVehicleConflictLabels = (
    selectedIds,
    statuses,
    blockingStatuses = vehicleBlockingStatusesById,
    blockingStatus = vehicleBlockingStatusById
  ) =>
    (selectedIds || [])
      .filter((vehicleId) =>
        existingVehicleStatusConflictsWithRequested(
          blockingStatuses[vehicleId] || [],
          statuses?.[vehicleId] || status
        )
      )
      .map((vehicleId) => {
        const vehicle = vehicleLookup?.byId?.[vehicleId] || {};
        const label = [vehicle.name, vehicle.registration].filter(Boolean).join(" - ") || "Unknown vehicle";
        const existingStatus = (blockingStatuses[vehicleId] || [blockingStatus[vehicleId] || "booked"]).join(", ");
        return `${label} (${existingStatus})`;
      });

  const handleSubmit = async ({ openQuote = false } = {}) => {
    if (dateEntryEnabled) {
      if (useCustomDates) {
        if (!customDates.length) return systemDialogs.showSystemNotification("Please select at least one date.");
      } else {
        if (!startDate) return systemDialogs.showSystemNotification("Please select a start date.");
        if (isRange && !endDate) return systemDialogs.showSystemNotification("Please select an end date.");
      }
    }

    if (!coreFilled) {
      const missing = [];
      if (!isMaintenance && !hasProductionIdentity) missing.push("Production or Production Company");
      if (!isBickersJob && !(location || "").trim()) missing.push("Location");
      return systemDialogs.showSystemNotification("Please provide: " + missing.join(", ") + ".");
    }

    if (!contactRequirementSatisfied) {
      setContactsExpanded(true);
      ensureSavedContactsLoaded();
      return systemDialogs.showSystemNotification(
        "Please add a contact name with either an email address or phone number."
      );
    }

    const mismatchedQuoteAttachments = findMismatchedQuoteAttachments(jobNumber, [
      ...(attachments || []),
      ...(newFiles || []),
    ]);
    if (mismatchedQuoteAttachments.length) {
      const quoteJobs = Array.from(
        new Set(mismatchedQuoteAttachments.map(({ quoteJobNumber }) => quoteJobNumber))
      ).join(", ");
      return systemDialogs.showSystemNotification(
        `${mismatchedQuoteAttachments.length} quote ${
          mismatchedQuoteAttachments.length === 1 ? "file belongs" : "files belong"
        } to another job (${quoteJobs}). Remove ${
          mismatchedQuoteAttachments.length === 1 ? "it" : "them"
        } or correct the job number before saving.`
      );
    }

    const needsReason = ["Lost", "Postponed", "Cancelled"].includes(status);
    if (needsReason) {
      if (!statusReasons.length) return systemDialogs.showSystemNotification("Please choose at least one reason.");
      if (statusReasons.includes("Other") && !statusReasonOther.trim())
        return systemDialogs.showSystemNotification("Please enter the 'Other' reason.");
    }

    const customNames = customEmployee
      ? customEmployee.split(",").map((n) => n.trim()).filter(Boolean)
      : [];

    const selectedEmployees = uniqEmpObjects([
      ...employees.filter((e) => e?.name && e.name !== "Other"),
      ...customNames.map((n) => ({ role: "Precision Driver", name: n })),
    ]);
    const inactiveBooking = isInactiveBookingStatus(status);
    const cleanedEmployees = inactiveBooking ? [] : selectedEmployees;
    const vehicleStatusForSave = inactiveBooking
      ? buildSynchronizedVehicleStatus({ vehicles, vehicleStatus }, status)
      : vehicleStatus;
    const uCraneArmFittedForSave = buildUCraneArmFittedForSave({
      vehicleIds: vehicles,
      vehicleLookup,
      configuration: uCraneArmFitted,
    });

    const bookingDates = dateEntryEnabled ? selectedDates : [];
    let availabilityForSave = null;
    if (bookingDates.length) {
      try {
        availabilityForSave = await loadBookingAvailabilityForDates(db, bookingDates, {
          accessState: dataAccessState,
        });
        setAllBookings(availabilityForSave.bookings || []);
        setHolidayBookings(availabilityForSave.holidays || []);
        setUnavailableNotes(availabilityForSave.unavailableNotes || []);
        setMaintenanceBookings(availabilityForSave.maintenanceBookings || []);
      } catch (err) {
        console.error("Failed checking booking availability before save:", err);
        return systemDialogs.showSystemNotification("Could not check availability for the selected dates. Please try saving again.");
      }
    }

    const previousBookingForSave = linkedContinuation
      ? (availabilityForSave?.bookings || allBookings || []).find(
          (booking) => booking?.id === linkedContinuation.fromBookingId
        )
      : null;
    const linkedContinuationResult = buildLinkedContinuationPayload({
      formValue: isMaintenance ? null : linkedContinuation,
      previousBooking: previousBookingForSave
        ? {
            ...previousBookingForSave,
            vehicles: normalizeVehicleKeysListForLookup(
              previousBookingForSave.vehicles || [],
              vehicleLookup
            ),
          }
        : null,
      bookingDates,
      vehicles,
      employees: cleanedEmployees,
    });
    if (linkedContinuationResult.error) {
      return systemDialogs.showSystemNotification(linkedContinuationResult.error);
    }
    const linkedContinuationForSave = linkedContinuationResult.value;

    const freshVehicleBlocking = availabilityForSave
      ? buildVehicleBlockingMapsFromBookings(
          availabilityForSave.bookings || [],
          bookingDates,
          linkedContinuationForSave
        )
      : null;

    const vehicleConflicts = selectedVehicleConflictLabels(
      vehicles,
      vehicleStatusForSave,
      freshVehicleBlocking?.blockingStatusesById || vehicleBlockingStatusesById,
      freshVehicleBlocking?.blockingById || vehicleBlockingStatusById
    );
    if (bookingDates.length && vehicleConflicts.length) {
      return systemDialogs.showSystemNotification(
        `One or more selected vehicles already have a booking that conflicts with the selected vehicle status on the selected date(s):\n\n${vehicleConflicts.join(
          "\n"
        )}\n\nUse Second Pencil behind Confirmed or First Pencil, or Third Pencil behind Second Pencil. Two holds at the same pencil level cannot share a vehicle on those date(s).`
      );
    }

    const filteredNotesByDate = {};
    bookingDates.forEach((d) => {
      filteredNotesByDate[d] = notesByDate[d] || "";
      if (typeof notesByDate[`${d}-other`] !== "undefined")
        filteredNotesByDate[`${d}-other`] = notesByDate[`${d}-other`];
      if (typeof notesByDate[`${d}-travelMins`] !== "undefined")
        filteredNotesByDate[`${d}-travelMins`] = notesByDate[`${d}-travelMins`];
    });

    const cleanedSet = new Set(cleanedEmployees.map(employeesKey));
    let employeesByDatePayload = {};

    if (bookingDates.length && cleanedEmployees.length) {
      bookingDates.forEach((date) => {
        const fromState = employeesByDate[date];
        const baseList = Array.isArray(fromState) && fromState.length ? fromState : cleanedEmployees;
        const filtered = baseList.filter((e) => cleanedSet.has(employeesKey(e)));
        if (filtered.length) employeesByDatePayload[date] = filtered;
      });

      if (!Object.keys(employeesByDatePayload).length) {
        bookingDates.forEach((date) => {
          employeesByDatePayload[date] = [...cleanedEmployees];
        });
      }
    }

    const holidaysForSave = availabilityForSave?.holidays || holidayBookings;
    const unavailableNotesForSave = availabilityForSave?.unavailableNotes || unavailableNotes;
    const isEmployeeOnHolidayForSave = (employeeName, dates) => {
      const target = String(employeeName || "").trim().toLowerCase();
      const dateSet = new Set((dates || []).map((d) => String(d || "").slice(0, 10)));
      if (!target || !dateSet.size) return false;
      return (holidaysForSave || []).some((holiday) => {
        const holidayEmployee = String(holiday.employee || holiday.employeeName || "").trim().toLowerCase();
        return (
          holidayEmployee === target &&
          holidayDateKeysFromRecord(holiday).some((dateKey) => dateSet.has(dateKey))
        );
      });
    };
    const getEmployeeUnavailableNoteForSave = (employeeName, dates) => {
      const target = String(employeeName || "").trim().toLowerCase();
      const dateSet = new Set((dates || []).map((d) => String(d || "").slice(0, 10)));
      if (!target || !dateSet.size) return null;
      return (
        (unavailableNotesForSave || []).find((note) => {
          const noteEmployee = String(note.employee || note.employeeName || "").trim().toLowerCase();
          const noteDate = String(note.date || note.startDate || "").slice(0, 10);
          return noteEmployee === target && noteDate && dateSet.has(noteDate);
        }) || null
      );
    };

    for (const employee of cleanedEmployees) {
      const datesForEmp = bookingDates.filter((d) => {
        const list = employeesByDatePayload[d] || [];
        return list.some((e) => e.name === employee.name && e.role === employee.role);
      });
      if (datesForEmp.length && isEmployeeOnHolidayForSave(employee.name, datesForEmp)) {
        systemDialogs.showSystemNotification(`${employee.name} is on holiday for one or more selected dates.`);
        return;
      }
      const unavailableNote = getEmployeeUnavailableNoteForSave(employee.name, datesForEmp);
      if (datesForEmp.length && unavailableNote) {
        systemDialogs.showSystemNotification(
          `${employee.name} is marked unavailable on a note for one or more selected dates.${unavailableNote.text ? `\n\nNote: ${unavailableNote.text}` : ""}`
        );
        return;
      }
    }

    const employeeCodes = cleanedEmployees
      .map((e) => nameToCode[String(e?.name || "").trim().toLowerCase()])
      .filter(Boolean);

    const callTimePayload = buildBookingCallTimePayload({
      bookingDates,
      callTimesByDate,
      isRange,
      useCustomDates,
    });

    let nextAttachments = [...(attachments || [])];
    let nextInvoiceDocument = null;

    if (newFiles.length > 0 || invoiceDocumentFile) {
      const uploaded = [];
      const { storage, ref, uploadBytesResumable, getDownloadURL } =
        await getFirebaseStorageTools();
      for (const file of newFiles) {
        const safeName = `${jobNumber || "nojob"}_${file.name}`.replace(/\s+/g, "_");
        const folder = file.name.toLowerCase().endsWith(".pdf") ? "booking_pdfs" : "quotes";
        const storageRef = ref(storage, companyStoragePath(dataAccessState, `${folder}/${safeName}`));

        const contentType =
          file.type ||
          (safeName.toLowerCase().endsWith(".pdf")
            ? "application/pdf"
            : safeName.toLowerCase().endsWith(".xlsx")
            ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            : safeName.toLowerCase().endsWith(".xls")
            ? "application/vnd.ms-excel"
            : safeName.toLowerCase().endsWith(".csv")
            ? "text/csv"
            : safeName.toLowerCase().endsWith(".jpg") || safeName.toLowerCase().endsWith(".jpeg")
            ? "image/jpeg"
            : "application/octet-stream");

        const task = uploadBytesResumable(storageRef, file, { contentType });

        await new Promise((resolve, reject) => {
          task.on(
            "state_changed",
            (snap) => setPdfProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100)),
            (err) => reject(err),
            async () => {
              const url = await getDownloadURL(task.snapshot.ref);
              uploaded.push({
                url,
                name: file.name,
                contentType,
                size: file.size,
                folder,
              });
              resolve();
            }
          );
        });
      }

      nextAttachments = [...nextAttachments, ...uploaded];

      if (invoiceDocumentFile) {
        const safeName = `${jobNumber || "nojob"}_invoice_${invoiceDocumentFile.name}`.replace(/\s+/g, "_");
        const storagePath = companyStoragePath(dataAccessState, `invoice_documents/${safeName}`);
        const storageRef = ref(storage, storagePath);
        const contentType =
          invoiceDocumentFile.type ||
          (safeName.toLowerCase().endsWith(".pdf")
            ? "application/pdf"
            : safeName.toLowerCase().endsWith(".docx")
            ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            : safeName.toLowerCase().endsWith(".doc")
            ? "application/msword"
            : safeName.toLowerCase().endsWith(".xlsx")
            ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            : safeName.toLowerCase().endsWith(".xls")
            ? "application/vnd.ms-excel"
            : safeName.toLowerCase().endsWith(".csv")
            ? "text/csv"
            : safeName.toLowerCase().endsWith(".jpg") || safeName.toLowerCase().endsWith(".jpeg")
            ? "image/jpeg"
            : safeName.toLowerCase().endsWith(".png")
            ? "image/png"
            : "application/octet-stream");

        const task = uploadBytesResumable(storageRef, invoiceDocumentFile, { contentType });

        await new Promise((resolve, reject) => {
          task.on(
            "state_changed",
            (snap) => setPdfProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100)),
            (err) => reject(err),
            async () => {
              const url = await getDownloadURL(task.snapshot.ref);
              nextInvoiceDocument = {
                url,
                name: invoiceDocumentFile.name,
                contentType,
                size: invoiceDocumentFile.size,
                storagePath,
                uploadedAt: new Date().toISOString(),
                purpose: "invoice-details",
              };
              resolve();
            }
          );
        });
      }
    }

    const firstUrl = nextAttachments[0]?.url || null;

    const additionalContactsToSave = (additionalContacts || [])
      .map((c) => ({
        department:
          c.department === "Other" && c.departmentOther ? c.departmentOther : c.department || "",
        name: (c.name || "").trim(),
        email: (c.email || "").trim(),
        phone: (c.phone || "").trim(),
      }))
      .filter((c) => c.name || c.email || c.phone || c.department);

    const user = auth.currentUser;

    const req = Number(requiredCrewCount);
    const allocatedAtSave = cleanedEmployees.length; // cleaned employees already includes custom names
    const hotelPaidByClean = hasHotel ? String(hotelPaidBy || "").trim() : "";
    const hotelNightsNum = hasHotel ? Number(String(hotelNights || "").trim()) : 0;
    const hotelPricePerNightNum = hasHotel ? Number(String(hotelPricePerNight || "").trim()) : 0;

    const nowIso = new Date().toISOString();
    const initialStatusHistory = buildInitialStatusHistory(status, nowIso, {
      email: user?.email || "Unknown",
      uid: user?.uid || "",
    });
    const initialLifecycle = buildInitialLifecycle(status, nowIso);

    const derivedFields = buildBookingDerivedFields({
      status,
      bookingDates,
      createdAt: nowIso,
      employees: cleanedEmployees,
      vehicles,
      equipment,
      additionalContacts: additionalContactsToSave,
      attachments: nextAttachments,
      requiredCrewCount: Number.isFinite(req) ? req : 0,
      allocatedCrewCount: allocatedAtSave,
    });

    const quoteNumbersForSave = normalizeQuoteNumbers(quoteNumber);
    const primaryQuoteNumber = quoteNumbersForSave[0] || "";

    const payload = {
      quoteNumber: primaryQuoteNumber,
      quoteNumbers: quoteNumbersForSave,
      jobNumber,
      client,
      production,
      location,
      po: String(po || "").trim(),
      invoiceContactName: String(invoiceContactName || "").trim(),
      invoiceContactEmail: String(invoiceContactEmail || "").trim(),
      invoiceContactPhone: String(invoiceContactPhone || "").trim(),
      invoiceDocument: nextInvoiceDocument,

      employees: cleanedEmployees,
      employeesByDate: employeesByDatePayload,
      employeeCodes,
      ...(inactiveBooking && {
        crew: [],
        crewMembers: [],
        staff: [],
        assignedEmployeeCodes: [],
        employeeAssignmentsByDate: {},
        employeeCodesByDate: {},
        assignedEmployeeCodesByDate: {},
      }),

      vehicles,
      vehicleStatus: vehicleStatusForSave,
      uCraneArmFitted: uCraneArmFittedForSave,
      equipment,
      linkedContinuation: linkedContinuationForSave,

      isSecondPencil,
      isCrewed: inactiveBooking ? false : Boolean(isCrewed),
      hasHS,
      hasRiskAssessment,
      offRoadTracking,
      notes,

      //  NEW fields stored
      requiredCrewCount: Number.isFinite(req) ? req : 0,
      allocatedCrewCount: allocatedAtSave,

      notesByDate: filteredNotesByDate,
      status,
      enquiryDatesEnabled: dateEntryEnabled,
      bookingDates,
      shootType,

      attachments: nextAttachments,
      quoteUrl: firstUrl || null,
      pdfURL: firstUrl || null,

      hasHotel,
      hotelPaidBy: hotelPaidByClean,
      hotelNights: Number.isFinite(hotelNightsNum) ? hotelNightsNum : 0,
      hotelPricePerNight: Number.isFinite(hotelPricePerNightNum) ? hotelPricePerNightNum : 0,
      hotelTotal:
        hasHotel && Number.isFinite(hotelNightsNum) && Number.isFinite(hotelPricePerNightNum)
          ? hotelNightsNum * hotelPricePerNightNum
          : 0,
      ...callTimePayload,

      hasRiggingAddress,
      riggingAddress: hasRiggingAddress ? riggingAddress || "" : "",

      ...(needsReason && {
        statusReasons,
        statusReasonOther: statusReasons.includes("Other") ? statusReasonOther.trim() : "",
      }),

      additionalContacts: additionalContactsToSave,

      ...(dateEntryEnabled && !useCustomDates
        ? isRange
          ? {
              startDate: new Date(startDate).toISOString(),
              endDate: new Date(endDate).toISOString(),
              date: null,
            }
          : { date: new Date(startDate).toISOString(), startDate: null, endDate: null }
        : { date: null, startDate: null, endDate: null }),

      createdBy: user?.email || "Unknown",
      createdByUid: user?.uid || "",
      lastEditedBy: user?.email || "Unknown",
      lastEditedByUid: user?.uid || "",
      createdAt: nowIso,
      updatedAt: nowIso,
      statusChangedAt: nowIso,
      statusHistory: initialStatusHistory,
      lifecycle: initialLifecycle,
      ...derivedFields,
      history: [
        {
          action: "Created",
          user: user?.email || "Unknown",
          timestamp: nowIso,
        },
      ],
    };
    payload.employeeNames = cleanedEmployees.map((emp) => (typeof emp === "string" ? emp : emp?.name)).filter(Boolean);
    payload.dayNotes = filteredNotesByDate;
    payload.startDateISO = payload.startDate ? String(payload.startDate).slice(0, 10) : "";
    payload.endDateISO = payload.endDate ? String(payload.endDate).slice(0, 10) : "";
    payload.dateISO = payload.date ? String(payload.date).slice(0, 10) : "";

    try {
      const bookingRef = await addDoc(collection(db, "bookings"), tenantPayload(dataAccessState, payload));

      sendBookingNotification({
        user: authAccess.realUser || authAccess.user,
        bookingId: bookingRef.id,
        event: "created",
      }).catch((notificationError) => {
        console.warn("Booking assignment notification was not created:", notificationError);
      });

      for (const c of additionalContactsToSave) {
        const id = contactIdFromEmail(c.email);
        if (!id) continue;
        await setDoc(
          doc(db, "contacts", id),
          tenantPayload(dataAccessState, {
            name: c.name,
            email: c.email,
            phone: c.phone,
            number: c.phone,
            department: c.department,
            updatedAt: new Date().toISOString(),
          }),
          { merge: true }
        );
      }

      setPdfProgress(0);
      setNewFiles([]);
      setInvoiceDocumentFile(null);
      if (activeDraftId) {
        removeDraftEntry(activeDraftId);
        setActiveDraftId("");
      }
      systemDialogs.showSystemNotification("Booking Saved");
      router.push(openQuote ? `/quote/${bookingRef.id}` : "/dashboard?saved=true");
    } catch (err) {
      console.error(" Error saving booking:", err);
      systemDialogs.showSystemNotification("Failed to save booking \n\n" + err.message);
    }
  };

  const isEmployeeBooked = (name) => bookedEmployeeNames.includes(name);
  const isEmployeeHeld = (name) => heldEmployeeNames.includes(name);

  return (
    <HeaderSidebarLayout>
      <style>{focusCss}</style>
      <div className={layoutStyles.pageShell} style={pageWrap}>
        <div className={layoutStyles.workspaceMain} style={mainWrap}>
          <div className={`${layoutStyles.extracted2} ${layoutStyles.compactPageHeader}`}>
            <div className={layoutStyles.compactTitleBlock}>
              <div className={layoutStyles.compactTitleLine}>
                <h1 style={h1Style}>Create Booking</h1>
                <span className={layoutStyles.jobReference}><ClipboardList size={13} /> Job {jobNumber || "Draft"}</span>
              </div>
              <div style={pageSub}>
                {client || "Production company"} · {production || "Production"} · {selectedDates.length || 0} day{selectedDates.length === 1 ? "" : "s"}
              </div>
            </div>
            <button
              type="button"
              className={layoutStyles.primaryAction}
              disabled={!coreFilled}
              title={saveTooltip || "Save booking and open quote page"}
              onClick={() => handleSubmit({ openQuote: true })}
              style={{ ...btnPrimary, opacity: coreFilled ? 1 : 0.5, cursor: coreFilled ? "pointer" : "not-allowed", whiteSpace: "nowrap" }}
            >
              <FileText size={14} /> Save & Open Quote
            </button>
          </div>
          {referenceDataLoading && (
            <div style={{ ...subCard, color: UI.muted, fontSize: 12, marginBottom: 12 }}>
              Loading employees, vehicles and equipment...
            </div>
          )}

          <div className={layoutStyles.compactControlBar}>
            {!isBickersJob && (
              <>
                  <label className={layoutStyles.compactControl}>
                    <input type="checkbox" checked={hasHS} onChange={(e) => setHasHS(e.target.checked)} />
                    Health & Safety
                  </label>
                  <label className={layoutStyles.compactControl}>
                    <input type="checkbox" checked={hasRiskAssessment} onChange={(e) => setHasRiskAssessment(e.target.checked)} />
                    Risk Assessment
                  </label>
                  <span className={layoutStyles.controlDivider} aria-hidden="true" />
              </>
            )}
                <label className={layoutStyles.compactControl} title={offRoadEligibility.reason || ""}>
                  <input
                    type="checkbox"
                    checked={offRoadTracking}
                    disabled={!offRoadEligibility.eligible}
                    onChange={(e) => setOffRoadTracking(e.target.checked)}
                  />
                  <Truck size={14} /> Off Road Tracking
                </label>
                <span className={layoutStyles.compactControlHint}>
                  {offRoadEligibility.reason || "Skips tax/SORN compliance only. Insurance is still required."}
                </span>
          </div>

          <form
            className={layoutStyles.workspaceForm}
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmit();
            }}
          >
            <div className={layoutStyles.extracted6}>
            <div className={`create-booking-grid ${layoutStyles.extracted7} ${layoutStyles.bookingColumns}`}>
              {/* Column 1: Job Info */}
              <div style={seamlessSection}>
                <div className={layoutStyles.extracted8}>
                  <span style={iconBox()}><FileText size={17} /></span>
                  <h3 style={cardTitle}>Job Info</h3>
                </div>

                <div className={`create-booking-two ${layoutStyles.extracted9}`} >
                  <div>
                    <label style={field.label}>Job Number</label>
                    <input
                      value={jobNumber}
                      onChange={(e) => {
                        setJobNumber(e.target.value);
                        setDismissedExistingJobNumber("");
                      }}
                      required
                      style={field.input}
                    />
                  </div>

                  <div>
                    <label style={field.label}>{quoteNumberFieldIsMulti ? "Quote Numbers" : "Quote Number"}</label>
                    {quoteNumberFieldIsMulti ? (
                      <textarea
                        value={quoteNumber}
                        onChange={(e) => setQuoteNumber(e.target.value)}
                        rows={Math.max(2, Math.min(5, Math.max(vehicles.length, quoteNumbers.length)))}
                        placeholder="One quote number per line"
                        style={{ ...field.textarea, minHeight: 36, height: "auto", resize: "vertical" }}
                      />
                    ) : (
                      <input
                        value={quoteNumber}
                        onChange={(e) => setQuoteNumber(e.target.value)}
                        placeholder={vehicles.length > 1 ? "One quote number per line" : ""}
                        style={field.input}
                      />
                    )}
                  </div>
                </div>

                {shouldOfferExistingJobDetails && (
                  <div
                    role="status"
                    aria-live="polite"
                    style={{
                      marginTop: SPACE.sm,
                      padding: SPACE.md,
                      borderRadius: UI.radiusSm,
                      border: `1px solid ${UI.brandBorder}`,
                      background: UI.brandSoft,
                      color: UI.text,
                    }}
                  >
                    <div className={layoutStyles.extracted69}>
                      Job {jobNumber.trim()} already has {existingJobDetails.bookingCount}{" "}
                      {existingJobDetails.bookingCount === 1 ? "booking" : "bookings"}.
                    </div>
                    <div style={{ marginTop: SPACE.xs, color: UI.muted, fontSize: 12 }}>
                      Use Production Company: {existingJobDetails.client || "Not set"} · Production:{" "}
                      {existingJobDetails.production || "Not set"}
                      {existingJobDetails.additionalContacts.length > 0
                        ? ` · ${existingJobDetails.additionalContacts.length} ${
                            existingJobDetails.additionalContacts.length === 1 ? "contact" : "contacts"
                          }`
                        : ""}
                      ?
                    </div>
                    <div style={{ display: "flex", gap: SPACE.sm, marginTop: SPACE.sm }}>
                      <button
                        type="button"
                        onClick={() => {
                          if (existingJobDetails.client) setClient(existingJobDetails.client);
                          if (existingJobDetails.production) setProduction(existingJobDetails.production);
                          if (existingJobDetails.additionalContacts.length) {
                            setAdditionalContacts((current) =>
                              mergeBookingContacts(existingJobDetails.additionalContacts, current)
                            );
                          }
                          setDismissedExistingJobNumber(normalizedJobNumber);
                        }}
                        style={{ ...btnPrimary, padding: "6px 10px", fontSize: 12 }}
                      >
                        Use details & contacts
                      </button>
                      <button
                        type="button"
                        onClick={() => setDismissedExistingJobNumber(normalizedJobNumber)}
                        style={{ ...btn, padding: "6px 10px", fontSize: 12 }}
                      >
                        Keep my details
                      </button>
                    </div>
                  </div>
                )}

                <div className={`create-booking-two ${layoutStyles.extracted9}`}>
                  <div>
                    <label style={field.label}>Status</label>
                    <select
                      value={status}
                      onChange={(e) => {
                        const next = e.target.value;
                        setStatus(next);
                        setEnquiryDatesEnabled(next !== "Enquiry");
                        if (!["Lost", "Postponed", "Cancelled"].includes(next)) {
                          setStatusReasons([]);
                          setStatusReasonOther("");
                        }
                      }}
                      style={field.input}
                    >
                      {VEHICLE_STATUSES.filter((s) => s !== "Complete").map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label style={field.label}>Shoot Type</label>
                    <select value={shootType} onChange={(e) => setShootType(e.target.value)} style={field.input}>
                      <option value="Day">Day</option>
                      <option value="Night">Night</option>
                    </select>
                  </div>
                </div>

                {["Lost", "Postponed", "Cancelled"].includes(status) && (
                  <div
                    style={{
                      border: UI.border,
                      borderRadius: UI.radiusSm,
                      padding: 12,
                      marginTop: 10,
                      background: UI.bgAlt,
                    }}
                  >
                    <h4 className={layoutStyles.extracted10}>Reason</h4>
                    {["Cost", "Weather", "Competitor", "DNH", "Other"].map((r) => (
                      <label
                        key={r}
                        className={layoutStyles.extracted11}
                      >
                        <input
                          type="checkbox"
                          checked={statusReasons.includes(r)}
                          onChange={() =>
                            setStatusReasons((prev) => (prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r]))
                          }
                        />
                        {r}
                      </label>
                    ))}
                    {statusReasons.includes("Other") && (
                      <div className={layoutStyles.extracted12}>
                        <input
                          type="text"
                          placeholder="Other reason..."
                          value={statusReasonOther}
                          onChange={(e) => setStatusReasonOther(e.target.value)}
                          style={field.input}
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className={layoutStyles.extracted13} />

                <div className={`create-booking-two ${layoutStyles.extracted9}`}>
                  <div>
                    <label style={field.label}>Production Company</label>
                    <input value={client} onChange={(e) => setClient(e.target.value)} style={field.input} />
                  </div>
                  <div>
                    <label style={field.label}>Production</label>
                    <input
                      value={production}
                      onChange={(e) => setProduction(e.target.value)}
                      style={field.input}
                      required={!isMaintenance && !(client || "").trim()}
                    />
                  </div>
                </div>

                {/* Contacts block only */}
                <div
                  style={{
                    marginTop: 12,
                    padding: SPACE.md,
                    borderRadius: UI.radiusSm,
                    border: UI.border,
                    background: UI.bgAlt,
                  }}
                >
                  <div className={layoutStyles.extracted14}>
                    <span className={layoutStyles.extracted15}>Contacts</span>
                    <div className={layoutStyles.contactActions}>
                      {contactsExpanded && (
                        <button type="button" onClick={handleAddContactRow} style={{ ...btn, padding: "4px 8px", fontSize: 12, borderRadius: 999 }}>+ Add contact</button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (!contactsExpanded) ensureSavedContactsLoaded();
                          setContactsExpanded((open) => !open);
                        }}
                        style={{ ...btn, padding: "4px 8px", fontSize: 12, borderRadius: 999 }}
                      >
                        {contactsExpanded ? "Done" : additionalContacts.length ? "Edit" : "+ Add contact"}
                      </button>
                    </div>
                  </div>

                  {!contactRequirementSatisfied ? (
                    <p className={layoutStyles.contactReminder}>
                      Required: add a contact name with either an email address or phone number.
                    </p>
                  ) : null}

                  {!contactsExpanded ? (
                    <button type="button" className={layoutStyles.contactSummary} onClick={() => setContactsExpanded(true)}>
                      {additionalContacts.length ? (
                        additionalContacts.map((contact, index) => (
                          <span key={`${contact.name || contact.email || "contact"}-${index}`}>
                            <strong>{contact.name || contact.email || "Unnamed contact"}</strong>
                            <small>{contact.department === "Other" ? contact.departmentOther : contact.department || "No department"}</small>
                          </span>
                        ))
                      ) : (
                        <span><strong>No contacts added</strong><small>Add a production contact</small></span>
                      )}
                      <ChevronRight size={16} />
                    </button>
                  ) : (
                    <>
                  {additionalContacts.map((row, idx) => (
                    <div
                      key={idx}
                      style={{
                        marginBottom: 8,
                        padding: 8,
                        borderRadius: UI.radiusXs,
                        background: "var(--color-surface)",
                        border: "1px solid var(--color-border)",
                      }}
                    >
                      <div className={`create-booking-two ${layoutStyles.extracted16}`} >
                        <div>
                          <label style={{ ...field.label, fontWeight: 500, marginTop: 0, marginBottom: 4 }}>Department</label>
                          <select value={row.department} onChange={(e) => handleUpdateContactRow(idx, "department", e.target.value)} style={field.input}>
                            <option value="">Select department</option>
                            {FILM_DEPARTMENTS.map((dep) => (
                              <option key={dep} value={dep}>
                                {dep}
                              </option>
                            ))}
                          </select>
                          {row.department === "Other" && (
                            <input
                              type="text"
                              placeholder="Custom department"
                              value={row.departmentOther || ""}
                              onChange={(e) => handleUpdateContactRow(idx, "departmentOther", e.target.value)}
                              style={{ ...field.input, marginTop: 6 }}
                            />
                          )}
                        </div>

                        <div>
                          <label style={{ ...field.label, fontWeight: 500, marginTop: 0, marginBottom: 4 }}>Name</label>
                          <input type="text" value={row.name} onChange={(e) => handleUpdateContactRow(idx, "name", e.target.value)} style={field.input} placeholder="Contact name" />
                        </div>
                      </div>

                      <div className={`create-booking-two ${layoutStyles.extracted17}`} >
                        <div>
                          <label style={{ ...field.label, fontWeight: 500, marginTop: 0, marginBottom: 4 }}>Email</label>
                          <input type="email" value={row.email} onChange={(e) => handleUpdateContactRow(idx, "email", e.target.value)} style={field.input} placeholder="Email" />
                        </div>
                        <div>
                          <label style={{ ...field.label, fontWeight: 500, marginTop: 0, marginBottom: 4 }}>Number</label>
                          <input type="tel" value={row.phone} onChange={(e) => handleUpdateContactRow(idx, "phone", e.target.value)} style={field.input} placeholder="Phone number" />
                        </div>
                      </div>

                      <div className={layoutStyles.extracted18}>
                        <button
                          type="button"
                          onClick={() => handleRemoveContactRow(idx)}
                          style={{
                            ...btn,
                            padding: "4px 8px",
                            fontSize: 11,
                            borderRadius: 999,
                            borderColor: "var(--color-danger)",
                            color: "var(--color-danger)",
                            background: "var(--color-surface)",
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}

                  <SavedContactPicker
                    contacts={filteredSavedContacts}
                    existingContacts={additionalContacts}
                    loaded={savedContactsLoaded}
                    loading={savedContactsLoading}
                    query={savedContactSearch}
                    onQueryChange={setSavedContactSearch}
                    onLoad={ensureSavedContactsLoaded}
                    onSelect={handleQuickAddSavedContact}
                  />
                    </>
                  )}
                </div>

                <label style={field.label}>Location</label>
                <input
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  style={field.input}
                  required
                />
                <div style={{ marginTop: SPACE.md, padding: SPACE.md, borderRadius: UI.radiusSm, border: UI.border, background: UI.bgAlt }}>
                  <label style={{ ...field.checkboxRow, marginBottom: 0 }}>
                    <input type="checkbox" checked={showInvoicingDetails} onChange={(e) => setShowInvoicingDetails(e.target.checked)} />
                    Add invoicing details
                  </label>
                  {showInvoicingDetails && (
                    <div className={layoutStyles.extracted20}>
                      <div>
                        <label style={{ ...field.label, marginTop: 0 }}>Purchase Order (PO)</label>
                        <input value={po} onChange={(e) => setPo(e.target.value)} style={{ ...field.input, background: "var(--color-surface)" }} placeholder="PO reference for invoicing" />
                      </div>
                      <div className={layoutStyles.extracted21}>
                        <div>
                          <label style={{ ...field.label, marginTop: 0 }}>Invoicing contact</label>
                          <input value={invoiceContactName} onChange={(e) => setInvoiceContactName(e.target.value)} style={{ ...field.input, background: "var(--color-surface)" }} placeholder="Name" />
                        </div>
                        <div>
                          <label style={{ ...field.label, marginTop: 0 }}>Email</label>
                          <input type="email" value={invoiceContactEmail} onChange={(e) => setInvoiceContactEmail(e.target.value)} style={{ ...field.input, background: "var(--color-surface)" }} placeholder="accounts@example.com" />
                        </div>
                      </div>
                      <div>
                        <label style={{ ...field.label, marginTop: 0 }}>Phone</label>
                        <input type="tel" value={invoiceContactPhone} onChange={(e) => setInvoiceContactPhone(e.target.value)} style={{ ...field.input, background: "var(--color-surface)" }} placeholder="Optional phone number" />
                      </div>
                      <div>
                        <label style={{ ...field.label, marginTop: 0 }}>Invoice details document</label>
                        <input
                          type="file"
                          accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.jpg,.jpeg,.png,image/jpeg,image/png"
                          onChange={(e) => setInvoiceDocumentFile(e.target.files?.[0] || null)}
                          style={{ ...field.input, height: "auto", padding: SPACE.md, background: "var(--color-surface)" }}
                        />
                        {invoiceDocumentFile && (
                          <div style={{ marginTop: 5, fontSize: 12, color: UI.muted }}>
                            {invoiceDocumentFile.name} selected - it will upload on Save.
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
                <div style={{ marginTop: SPACE.md, padding: SPACE.md, borderRadius: UI.radiusSm, border: UI.border, background: UI.bgAlt }}>
                  <label style={{ ...field.checkboxRow, marginBottom: 0 }}>
                    <input type="checkbox" checked={hasRiggingAddress} onChange={(e) => setHasRiggingAddress(e.target.checked)} />
                    Add Rigging Address
                  </label>
                  {hasRiggingAddress && (
                    <textarea
                      value={riggingAddress}
                      onChange={(e) => setRiggingAddress(e.target.value)}
                      rows={3}
                      style={{ ...field.textarea, minHeight: 70, marginTop: 8, background: "var(--color-surface)" }}
                      placeholder="Enter rigging address..."
                    />
                  )}
                </div>

                <div className={layoutStyles.inlineSection}>
                  <div className={layoutStyles.inlineSectionHeader}>
                    <span><FileText size={15} /> Files</span>
                    <small>{attachments.length + newFiles.length} attached</small>
                  </div>
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.xls,.xlsx,.csv,.jpg,.jpeg,image/jpeg"
                    onChange={(e) => setNewFiles(Array.from(e.target.files || []))}
                    className={layoutStyles.fileInput}
                    style={{ ...field.input, height: "auto", padding: SPACE.md }}
                  />
                  {pdfProgress > 0 && <div className={layoutStyles.inlineHint}>Uploading: {pdfProgress}%</div>}
                  {newFiles.length > 0 && (
                    <div className={layoutStyles.inlineHint}>{newFiles.length} file{newFiles.length > 1 ? "s" : ""} selected — uploads on Save.</div>
                  )}
                </div>
              </div>

              {/* Column 2: Dates & People */}
              <div style={seamlessSection}>
                <div className={layoutStyles.extracted22}>
                  <span style={iconBox(UI.green, UI.greenSoft, UI.greenBorder)}><CalendarDays size={17} /></span>
                  <h3 style={cardTitle}>Dates & People</h3>
                </div>

                {status === "Enquiry" && (
                  <label style={field.checkboxRow}>
                    <input
                      type="checkbox"
                      checked={enquiryDatesEnabled}
                      onChange={(e) => setEnquiryDatesEnabled(e.target.checked)}
                    />
                    Date is available
                  </label>
                )}

                {dateEntryEnabled ? (
                  <>
                    <div className={layoutStyles.dateModeRow}>
                      <label style={field.checkboxRow}>
                        <input
                          type="checkbox"
                          checked={useCustomDates}
                          onChange={(e) => {
                            const on = e.target.checked;
                            setUseCustomDates(on);
                            if (on) setIsRange(false);
                          }}
                        />
                        Select non-consecutive dates
                      </label>

                      {!useCustomDates && (
                        <label style={field.checkboxRow}>
                          <input type="checkbox" checked={isRange} onChange={() => setIsRange(!isRange)} />
                          Multi-day booking (consecutive)
                        </label>
                      )}
                    </div>

                    {useCustomDates ? (
                      <div className={layoutStyles.extracted23}>
                        <DatePicker
                          multiple
                          value={datePickerValues(customDates)}
                          format="DD/MM/YYYY"
                          onChange={(vals) => {
                            const normalised = (Array.isArray(vals) ? vals : [])
                              .map((v) => (typeof v?.format === "function" ? v.format("YYYY-MM-DD") : String(v)))
                              .sort();
                            setCustomDates(normalised);
                          }}
                        />
                      </div>
                    ) : (
                      <div className="create-booking-two" style={{ display: "grid", gridTemplateColumns: isRange ? "1fr 1fr" : "1fr", gap: 12 }}>
                        <div>
                          <label style={field.label}>{isRange ? "Start Date" : "Date"}</label>
                          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required={status !== "Enquiry"} style={field.input} />
                        </div>
                        {isRange && (
                          <div>
                            <label style={field.label}>End Date</label>
                            <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} required={status !== "Enquiry"} style={field.input} />
                          </div>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div style={{ border: UI.border, borderRadius: UI.radiusSm, padding: SPACE.md, background: "var(--color-surface-subtle)", color: UI.muted, fontSize: 13 }}>
                    No dates recorded yet.
                  </div>
                )}

                {!isMaintenance && dateEntryEnabled && (
                  <LinkedBookingContinuationFields
                    value={linkedContinuation}
                    onChange={setLinkedContinuation}
                    candidates={allBookings}
                    selectedDates={selectedDates}
                  />
                )}

                {selectedDates.length > 0 && (
                  <div className={layoutStyles.extracted24}>
                    <h4 className={layoutStyles.extracted25}>{selectedDates.length > 1 ? "Notes for Each Day" : "Note for the Day"}</h4>

                    <div className={layoutStyles.extracted26}>
                      {selectedDates.map((date) => {
                        const selectedNote = notesByDate[date] || "";
                        const isOther = selectedNote === "Other";
                        const customOtherValue = notesByDate[`${date}-other`] || "";
                        const callTimeForDate = callTimesByDate[date] || "";
                        return (
                          <div key={date} style={{ border: UI.border, borderRadius: UI.radiusSm, padding: 8, background: "var(--color-surface-subtle)" }}>
                            <div className={layoutStyles.extracted27}>{formatSummaryDate(date)}</div>

                            <div className={`create-booking-two ${layoutStyles.extracted28}`} >
                              <div>
                                <label style={{ ...field.label, marginTop: 0, marginBottom: 3, fontSize: 10.5, lineHeight: 1 }}>Day note</label>
                                <select
                                  value={selectedNote}
                                  onChange={(e) => setNotesByDate({ ...notesByDate, [date]: e.target.value })}
                                  style={{ ...field.input, height: 32, padding: `${SPACE.xs}px ${SPACE.sm}px` }}
                                >
                                  <option value="">Select note</option>
                                  <option value="1/2 Day Travel">1/2 Day Travel</option>
                                  <option value="Night Shoot">Night Shoot</option>
                                  <option value="On Set">Shoot Day</option>
                                  <option value="Other">Other</option>
                                  <option value="Rehearsal Day">Rehearsal Day</option>
                                  <option value="Rest Day">Rest Day</option>
                                  <option value="Rig Day">Rig Day</option>
                                  <option value="Standby Day">Standby Day</option>
                                  <option value="Spilt Day">Spilt Day</option>
                                  <option value="Travel Day">Travel Day</option>
                                  <option value="Travel Time">Travel Time</option>
                                  <option value="Turnaround Day">Turnaround Day</option>
                                  <option value="Recce Day">Recce Day</option>
                                </select>
                              </div>
                              <div>
                                <label style={{ ...field.label, marginTop: 0, marginBottom: 3, fontSize: 10.5, lineHeight: 1 }}>Call Time</label>
                                <select
                                  value={callTimeForDate}
                                  onChange={(e) => setCallTimesByDate((prev) => ({ ...prev, [date]: e.target.value }))}
                                  style={{ ...field.input, height: 32, padding: `${SPACE.xs}px ${SPACE.sm}px` }}
                                >
                                  <option value="">Select time</option>
                                  {TIME_OPTIONS.map((t) => (
                                    <option key={t} value={t}>
                                      {t}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            {isOther && (
                              <div className={layoutStyles.extracted29}>
                                <input
                                  type="text"
                                  placeholder="Enter custom note"
                                  value={customOtherValue}
                                  onChange={(e) =>
                                    setNotesByDate({
                                      ...notesByDate,
                                      [date]: "Other",
                                      [`${date}-other`]: e.target.value,
                                    })
                                  }
                                  style={field.input}
                                />
                              </div>
                            )}

                            {selectedNote === "Travel Time" && (
                              <div className={layoutStyles.extracted30}>
                                <label style={{ ...field.label, marginBottom: 6 }}>Travel duration</label>
                                <select
                                  value={notesByDate[`${date}-travelMins`] || ""}
                                  onChange={(e) =>
                                    setNotesByDate({
                                      ...notesByDate,
                                      [date]: "Travel Time",
                                      [`${date}-travelMins`]: e.target.value,
                                    })
                                  }
                                  style={field.input}
                                >
                                  <option value="">Select duration</option>
                                  {TRAVEL_DURATION_OPTIONS.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className={layoutStyles.extracted31} />

                <div className={layoutStyles.crewSummaryHeader}>
                  <div className={layoutStyles.crewSelection}>
                    {employees.filter((employee) => employee.name && employee.name !== "Other").length ? (
                      employees.filter((employee) => employee.name && employee.name !== "Other").map((employee) => (
                        <span className={layoutStyles.selectionChip} key={`${employee.role}-${employee.name}`}>
                          <Users size={13} />
                          {employee.name}
                          <small>{employee.role}</small>
                          <button type="button" aria-label={`Remove ${employee.name}`} onClick={() => {
                            setEmployees((current) => current.filter((item) => !(item.role === employee.role && item.name === employee.name)));
                            upsertEmployeeDates(employee.role, employee.name, false);
                          }}><X size={12} /></button>
                        </span>
                      ))
                    ) : <span className={layoutStyles.emptySelection}>No crew selected</span>}
                  </div>
                </div>

                <h4 className={layoutStyles.extracted32}>
                  <Users size={15} /> Precision Driver
                </h4>
                <div className={layoutStyles.extracted33}>
                  {driverOptions.map((name) => {
                    const isSelected = employees.some((e) => e.name === name && e.role === "Precision Driver");
                    const isBooked = isEmployeeBooked(name);
                    const isHeld = isEmployeeHeld(name);
                    const isHoliday = isEmployeeOnHolidayForDates(name, selectedDates);
                    const isUnavailable = isEmployeeUnavailableByNoteForDates(name, selectedDates);

                    //  changed: do NOT block selection just because booking is crewed.
                    const disabled = (isBooked || isHoliday || isUnavailable) && !isSelected;

                    return (
                      <label key={`pd-${name}`} className={layoutStyles.extracted34}>
                        <input
                          type="checkbox"
                          value={name}
                          disabled={disabled}
                          checked={isSelected}
                          onChange={(e) => {
                            if (e.target.checked) {
                              const next = uniqEmpObjects([...employees, { role: "Precision Driver", name }]);
                              setEmployees(next);
                              upsertEmployeeDates("Precision Driver", name, true);
                            } else {
                              const next = employees.filter((sel) => !(sel.name === name && sel.role === "Precision Driver"));
                              setEmployees(next);
                              upsertEmployeeDates("Precision Driver", name, false);
                            }
                          }}
                        />{" "}
                        <span style={{ color: disabled ? "var(--color-text-muted)" : UI.text }}>
                          {name} {isBooked && "(Booked)"} {!isBooked && isHeld && "(Held)"} {isHoliday && "(Holiday)"} {isUnavailable && "(Unavailable)"}
                        </span>
                      </label>
                    );
                  })}
                </div>

                {/* Required crew guidance + manual crewed checkbox */}
                <div className={layoutStyles.crewAllocationBar}>
                    <label className={layoutStyles.crewVisibilityToggle}>
                      <input
                        type="checkbox"
                        checked={isCrewed}
                        onChange={(e) => setIsCrewed(e.target.checked)}
                        className={layoutStyles.extracted36}
                      />
                      <span><strong>Employee app</strong><small>Show assigned crew</small></span>
                    </label>
                    <label className={layoutStyles.crewRequiredMetric}>
                      <span>Required</span>
                      <input
                        aria-label="Required crew"
                        type="number"
                        min={0}
                        step={1}
                        value={requiredCrewCount}
                        onChange={(e) => {
                          const v = Math.max(0, parseInt(e.target.value || "0", 10));
                          setRequiredCrewCount(Number.isFinite(v) ? v : 0);
                        }}
                      />
                    </label>
                    <div className={layoutStyles.crewAllocatedMetric}>
                      <span>Allocated</span>
                      <strong>{allocatedCrewCount} / {Math.max(0, Number(requiredCrewCount) || 0)}</strong>
                    </div>
                    <span className={`${layoutStyles.crewVisibilityStatus} ${isCrewed ? layoutStyles.crewVisibilityStatusActive : ""}`}>
                      {isCrewed ? "Visible in app" : "Hidden from app"}
                    </span>
                </div>

                <h4 className={layoutStyles.extracted38}>
                  <Users size={15} /> Freelancers
                </h4>
                <div className={layoutStyles.extracted39}>
                  {freelancerOptions.map((name) => {
                    const isSelected = employees.some((e) => e.name === name && e.role === "Freelancer");
                    const isBooked = isEmployeeBooked(name);
                    const isHoliday = isEmployeeOnHolidayForDates(name, selectedDates);
                    const isUnavailable = isEmployeeUnavailableByNoteForDates(name, selectedDates);
                    const disabled = (isBooked || isHoliday || isUnavailable) && !isSelected;

                    return (
                      <label key={`fl-${name}`} className={layoutStyles.extracted40}>
                        <input
                          type="checkbox"
                          value={name}
                          disabled={disabled}
                          checked={isSelected}
                          onChange={(e) => {
                            if (e.target.checked) {
                              const next = uniqEmpObjects([...employees, { role: "Freelancer", name }]);
                              setEmployees(next);
                              upsertEmployeeDates("Freelancer", name, true);
                            } else {
                              const next = employees.filter((sel) => !(sel.name === name && sel.role === "Freelancer"));
                              setEmployees(next);
                              upsertEmployeeDates("Freelancer", name, false);
                            }
                          }}
                        />{" "}
                        <span style={{ color: disabled ? "var(--color-text-muted)" : UI.text }}>
                          {name} {isBooked && "(Booked)"} {isHoliday && "(Holiday)"} {isUnavailable && "(Unavailable)"}
                        </span>
                      </label>
                    );
                  })}
                </div>

                {employees.some((e) => e.name === "Other") && (
                  <div className={layoutStyles.extracted41}>
                    <input type="text" placeholder="Other employee(s), comma-separated" value={customEmployee} onChange={(e) => setCustomEmployee(e.target.value)} style={field.input} />
                  </div>
                )}

                {selectedDates.length > 0 && employees.filter((e) => e.name && e.name !== "Other").length > 0 && (
                  <>
                    <div className={layoutStyles.extracted42} />
                    <h4 className={layoutStyles.extracted43}>Employee schedule by day</h4>
                    <p style={{ fontSize: 12, color: UI.muted, marginBottom: 8 }}>Default = everyone works every selected day. Use this grid to fine-tune.</p>

                    <div className={layoutStyles.extracted44}>
                      {selectedDates.map((date) => {
                        const assigned = employeesByDate[date] || [];
                        const pretty = formatSummaryDate(date);

                        return (
                          <div key={date} style={{ border: UI.border, borderRadius: UI.radiusSm, padding: SPACE.md, background: UI.bgAlt }}>
                            <div className={layoutStyles.extracted45}>{pretty}</div>

                            {employees
                              .filter((e) => e.name && e.name !== "Other")
                              .map((emp) => {
                                const isOnDay = assigned.some((x) => x.name === emp.name && x.role === emp.role);

                                return (
                                  <label key={`${emp.role}-${emp.name}-${date}`} className={layoutStyles.extracted46}>
                                    <input
                                      type="checkbox"
                                      checked={isOnDay}
                                      onChange={() =>
                                        setEmployeesByDate((prev) => {
                                          const next = { ...prev };
                                          const list = Array.isArray(next[date]) ? next[date] : [];
                                          const exists = list.some((x) => x.name === emp.name && x.role === emp.role);
                                          if (exists) {
                                            const filtered = list.filter((x) => !(x.name === emp.name && x.role === emp.role));
                                            if (filtered.length) next[date] = filtered;
                                            else delete next[date];
                                          } else {
                                            next[date] = [...list, { role: emp.role, name: emp.name }];
                                          }
                                          return next;
                                        })
                                      }
                                    />{" "}
                                    {emp.name} <span style={{ color: UI.muted }}>({emp.role})</span>
                                  </label>
                                );
                              })}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                <div className={layoutStyles.inlineSection}>
                  <div className={layoutStyles.inlineSectionHeader}>
                    <span><FileText size={15} /> Notes & accommodation</span>
                  </div>
                  <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} style={{ ...field.textarea, minHeight: 72, background: "var(--color-surface)" }} placeholder="Anything extra to include for this booking..." />
                  <label style={{ ...field.checkboxRow, marginBottom: 0 }}>
                    <input type="checkbox" checked={hasHotel} onChange={(e) => {
                      const checked = e.target.checked;
                      setHasHotel(checked);
                      if (!checked) {
                        setHotelPaidBy("");
                        setHotelNights("");
                        setHotelPricePerNight("");
                      }
                    }} />
                    Hotel Booked
                  </label>
                  {hasHotel && (
                    <>
                      <div className={`create-booking-hotel ${layoutStyles.extracted64}`}>
                        <div><label style={field.label}>Paid by</label><select value={hotelPaidBy} onChange={(e) => setHotelPaidBy(e.target.value)} style={field.input}><option value="">Select</option><option value="Production">Production</option><option value="Bickers">Bickers</option></select></div>
                        <div><label style={field.label}>Nights</label><input type="number" min={0} step={1} value={hotelNights} onChange={(e) => setHotelNights(e.target.value)} style={field.input} /></div>
                        <div><label style={field.label}>Price per night</label><input type="number" min={0} step="0.01" value={hotelPricePerNight} onChange={(e) => setHotelPricePerNight(e.target.value)} style={field.input} /></div>
                      </div>
                      <div className={layoutStyles.inlineHint}>Total: <b>{hotelTotal ? `GBP ${hotelTotal.toFixed(2)}` : "-"}</b></div>
                    </>
                  )}
                </div>
              </div>

              {/* Column 3: Vehicles + Equipment */}
              <div className={layoutStyles.resourceCard} style={seamlessSection}>
                <div className={layoutStyles.extracted47}>
                  <span style={iconBox(UI.brand, UI.brandSoft, UI.brandBorder)}><Truck size={17} /></span>
                  <h3 style={cardTitle}>Vehicles & Resources</h3>
                </div>
                <div className={layoutStyles.resourceHeader}>
                  <div className={layoutStyles.resourceTabs} role="tablist" aria-label="Booking resources">
                    <button type="button" role="tab" aria-selected={resourceTab === "vehicles"} className={resourceTab === "vehicles" ? layoutStyles.resourceTabActive : layoutStyles.resourceTab} onClick={() => setResourceTab("vehicles")}>
                      <Truck size={15} /> Vehicles <span>{vehicles.length}</span>
                    </button>
                    <button type="button" role="tab" aria-selected={resourceTab === "equipment"} className={resourceTab === "equipment" ? layoutStyles.resourceTabActive : layoutStyles.resourceTab} onClick={() => setResourceTab("equipment")}>
                      <Package size={15} /> Equipment <span>{equipment.length}</span>
                    </button>
                  </div>
                  <small className={layoutStyles.resourceSelectionSummary}>{vehicles.length + equipment.length} selected</small>
                </div>

                {(vehicles.length > 0 || equipment.length > 0) && (
                  <div className={layoutStyles.selectedResources} aria-label="Selected resources">
                    {selectedVehicleDetails.map((vehicle) => (
                      <span className={layoutStyles.selectionChip} key={vehicle.id}>
                        <Truck size={13} /> {vehicle.name}{vehicle.registration ? ` · ${vehicle.registration}` : ""}
                        <button type="button" aria-label={`Remove ${vehicle.name}`} onClick={() => toggleVehicle(vehicle.id, false)}><X size={12} /></button>
                      </span>
                    ))}
                    {equipment.map((name) => (
                      <span className={layoutStyles.selectionChip} key={name}>
                        <Package size={13} /> {name}
                        <button type="button" aria-label={`Remove ${name}`} onClick={() => setEquipment((current) => current.filter((item) => item !== name))}><X size={12} /></button>
                      </span>
                    ))}
                  </div>
                )}
                <div className={layoutStyles.extracted48}>
                  <Search size={16} style={{ position: "absolute", left: 10, top: 10, color: UI.muted }} />
                  <input
                    type="text"
                    value={assetSearch}
                    onChange={(e) => setAssetSearch(e.target.value)}
                    placeholder={resourceTab === "vehicles" ? "Search vehicles..." : "Search equipment..."}
                    style={{ ...field.input, paddingLeft: 34 }}
                  />
                </div>

                {resourceTab === "vehicles" && (
                  <>
                <div className={`create-booking-assets ${layoutStyles.extracted49}`} >
                  {filteredVehicleGroups.map(([group, items]) => {
                    const isOpen = openGroups[group] || false;

                    return (
                      <div key={group}>
                        <button type="button" onClick={() => setOpenGroups((prev) => ({ ...prev, [group]: !prev[group] }))} style={accordionBtn}>
                          <span className={layoutStyles.extracted50}>
                            {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />} {group}
                          </span>
                          <span style={pill}>{items.length}</span>
                        </button>

                        {isOpen && (
                          <div className={layoutStyles.extracted51}>
                            {items.map((vehicle) => {
                              const key = vehicle.id;
                              const isBooked = bookedVehicleIds.includes(key);
                              const existingStatuses = vehicleBlockingStatusesById[key] || [];
                              const hasBookingConflict = existingVehicleStatusConflictsWithRequested(existingStatuses, status);
                              const blockedStatus = vehicleBlockingStatusById[key];
                              const isHeld = heldVehicleIds.includes(key);
                              const isSelected = vehicles.includes(key);
                              const priorityStatuses = existingStatuses.filter((existingStatus) =>
                                ["Confirmed", "First Pencil"].includes(String(existingStatus || "").trim())
                              );
                              const canAddAsSecondPencil =
                                hasBookingConflict &&
                                canAutoAssignVehicleAsSecondPencil(existingStatuses, status);

                              const isMaintBlocked = maintenanceVehicleBlocking.ids.has(key);
                              const maintReason = maintenanceVehicleBlocking.reasonById[key] || "Maintenance";
                              const isComplianceBlocked = complianceVehicleBlocking.ids.has(key);
                              const complianceReason = complianceVehicleBlocking.reasonById[key] || "Compliance hold";
                              const isDefectBlocked = defectVehicleBlocking.ids.has(key);
                              const defectReason = defectVehicleBlocking.reasonById[key] || "Open safety defect";
                              // Maintenance, inspection/compliance and defect states remain visible as
                              // warnings. Only the existing booking pencil/status rules prevent selection.
                              const disabled = hasBookingConflict && !isSelected && !canAddAsSecondPencil;
                              const selectedBehindPriority =
                                isSelected &&
                                priorityStatuses.length > 0 &&
                                (vehicleStatus[key] || status) === SECOND_PENCIL_STATUS;

                              return (
                                <div
                                  key={key}
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    flexWrap: "wrap",
                                    gap: 8,
                                    marginBottom: 8,
                                    opacity: disabled ? 0.55 : 1,
                                    cursor: disabled ? "not-allowed" : "",
                                  }}
                                  title={
                                    disabled
                                      ? [SECOND_PENCIL_STATUS, "Third Pencil"].includes(status)
                                        ? `Vehicle already has a ${status} booking on overlapping date(s)`
                                        : `Vehicle is already ${blockedStatus || "booked"} on overlapping date(s). Use Second Pencil or Third Pencil to add a lower-priority hold.`
                                      : [
                                          canAddAsSecondPencil
                                            ? `Already ${priorityStatuses.join(" / ")} on the selected date(s). Selecting it will add it as Second Pencil.`
                                            : "",
                                          isMaintBlocked ? `${maintReason} overlaps the selected date(s)` : "",
                                          isComplianceBlocked ? complianceReason : "",
                                          isDefectBlocked ? defectReason : "",
                                        ].filter(Boolean).join("; ")
                                  }
                                >
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    disabled={disabled}
                                    onChange={(e) =>
                                      toggleVehicle(
                                        key,
                                        e.target.checked,
                                        e.target.checked && canAddAsSecondPencil ? SECOND_PENCIL_STATUS : ""
                                      )
                                    }
                                  />
                                  <span style={{ flex: "1 1 180px", color: disabled ? "var(--color-text-muted)" : UI.text }}>
                                    {vehicle.name}
                                    {vehicle.registration ? ` - ${vehicle.registration}` : ""}
                                    {isDefectBlocked && !isBooked && !isMaintBlocked && ` (${defectReason})`}
                                    {isComplianceBlocked && !isBooked && !isMaintBlocked && ` (${complianceReason})`}
                                    {isMaintBlocked && !isBooked && ` (${maintReason})`}
                                    {isBooked && ` (${blockedStatus || "Blocked"})`}
                                    {!isBooked && !isMaintBlocked && isHeld && " (Held)"}
                                  </span>

                                  {isSelected && isUCraneVehicle(vehicle) && (
                                    <select
                                      value={isUCraneArmFitted(uCraneArmFitted, key) ? "fitted" : "not-fitted"}
                                      onChange={(e) =>
                                        setUCraneArmFitted((prev) => ({
                                          ...prev,
                                          [key]: e.target.value === "fitted",
                                        }))
                                      }
                                      className={layoutStyles.extracted52}
                                      aria-label={`${vehicle.name || "U-Crane vehicle"} arm setup`}
                                      title="Choose whether the U-Crane arm is fitted for this booking"
                                    >
                                      <option value="fitted">Arm fitted</option>
                                      <option value="not-fitted">Vehicle only — no arm</option>
                                    </select>
                                  )}

                                  {isSelected && (
                                    <select value={vehicleStatus[key] || status} onChange={(e) => setVehicleStatus((prev) => ({ ...prev, [key]: e.target.value }))} className={layoutStyles.extracted52} title="Vehicle status">
                                      {VEHICLE_STATUSES.map((s) => (
                                        <option key={s} value={s}>
                                          {s}
                                        </option>
                                      ))}
                                    </select>
                                  )}

                                  {selectedBehindPriority && (
                                    <div
                                      role="status"
                                      style={{
                                        flex: "1 1 calc(100% - 24px)",
                                        maxWidth: "calc(100% - 24px)",
                                        minWidth: 0,
                                        marginLeft: 24,
                                        boxSizing: "border-box",
                                        padding: "6px 8px",
                                        border: `1px solid ${UI.amberBorder}`,
                                        borderRadius: UI.radiusSm,
                                        background: UI.amberSoft,
                                        color: UI.amber,
                                        fontSize: 12,
                                        fontWeight: 700,
                                      }}
                                    >
                                      This vehicle is already {priorityStatuses.join(" / ")} on the selected date(s). It has been added as Second Pencil.
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {filteredVehicleGroups.length === 0 && (
                  <div style={{ fontSize: 13, color: UI.muted, marginTop: 4 }}>No vehicles match that search.</div>
                )}
                  </>
                )}

                {resourceTab === "equipment" && (
                  <>
                <div className={`create-booking-assets ${layoutStyles.extracted55}`} >
                  {filteredEquipmentGroups.map(([group, items]) => {
                    const isOpen = openEquipGroups[group] || false;

                    return (
                      <div key={group}>
                        <button type="button" onClick={() => setOpenEquipGroups((prev) => ({ ...prev, [group]: !prev[group] }))} style={accordionBtn}>
                          <span className={layoutStyles.extracted56}>
                            {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />} {group}
                          </span>
                          <span style={pill}>{items.length}</span>
                        </button>

                        {isOpen && (
                          <div className={layoutStyles.extracted57}>
                            {items.map((rawName) => {
                              const name = String(rawName || "").trim();
                              const isBooked = bookedEquipment.includes(name);
                              const isHeld = heldEquipment.includes(name);
                              const isSelected = equipment.includes(name);
                              const isMaintBlocked = maintenanceEquipmentBlocking.names.has(name);
                              const maintReason = maintenanceEquipmentBlocking.reasonByName[name] || "Maintenance";
                              const disabled = (isBooked || isMaintBlocked) && !isSelected;

                              return (
                                <label
                                  key={name}
                                  style={{
                                    display: "block",
                                    marginBottom: 6,
                                    opacity: disabled ? 0.55 : 1,
                                    cursor: disabled ? "not-allowed" : "",
                                  }}
                                  title={
                                    disabled
                                      ? isMaintBlocked
                                        ? `Equipment is already booked for ${maintReason} on overlapping date(s)`
                                        : `Equipment is already booked on overlapping date(s)`
                                      : ""
                                  }
                                >
                                  <input
                                    type="checkbox"
                                    value={name}
                                    disabled={disabled}
                                    checked={isSelected}
                                    onChange={(e) => {
                                      if (e.target.checked) setEquipment((prev) => Array.from(new Set([...prev, name])));
                                      else setEquipment((prev) => prev.filter((x) => x !== name));
                                    }}
                                  />{" "}
                                  <span style={{ color: disabled ? "var(--color-text-muted)" : UI.text }}>
                                    {name}
                                    {isMaintBlocked && !isBooked && ` (${maintReason})`}
                                    {isBooked && " (Booked)"}
                                    {!isBooked && !isMaintBlocked && isHeld && " (Held)"}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {filteredEquipmentGroups.length === 0 && (
                  <div style={{ fontSize: 13, color: UI.muted, marginTop: 4 }}>No equipment matches that search.</div>
                )}
                  </>
                )}

              </div>
            </div>

            {/* Files & Notes */}
            <div className={`create-booking-two ${layoutStyles.extracted60} ${layoutStyles.legacyFilesNotes}`}>
                <div style={seamlessSection}>
                  <div className={layoutStyles.extracted61}>
                    <span style={iconBox()}><FileText size={17} /></span>
                    <h3 style={cardTitle}>Files</h3>
                  </div>
                  <label style={field.label}>Attach files (PDF/XLS/XLSX/CSV/JPG/JPEG)</label>
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.xls,.xlsx,.csv,.jpg,.jpeg,image/jpeg"
                    onChange={(e) => setNewFiles(Array.from(e.target.files || []))}
                    style={{ ...field.input, height: "auto", padding: SPACE.md }}
                  />

                  {pdfProgress > 0 && <div className={layoutStyles.extracted62}>Uploading: {pdfProgress}%</div>}
                  {newFiles?.length > 0 && (
                    <div style={{ marginTop: 6, fontSize: 12, color: UI.muted }}>
                      {newFiles.length} file{newFiles.length > 1 ? "s" : ""} selected - they will upload on Save.
                    </div>
                  )}
                </div>

                <div style={{ ...seamlessSection, display: "grid", gap: 8 }}>
                  <div className={layoutStyles.extracted63}>
                    <span style={iconBox()}><FileText size={17} /></span>
                    <h3 style={cardTitle}>Notes</h3>
                  </div>
                  <label style={{ ...field.label, marginTop: 0, marginBottom: 3 }}>Additional Notes</label>
                  <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} style={{ ...field.textarea, minHeight: 92, background: "var(--color-surface)" }} placeholder="Anything extra to include for this booking..." />

                  <label style={{ ...field.checkboxRow, marginBottom: 0, marginTop: 2 }}>
                    <input type="checkbox" checked={hasHotel} onChange={(e) => setHasHotel(e.target.checked)} />
                    Hotel Booked
                  </label>

                  {hasHotel && (
                    <div

                      className={`create-booking-hotel ${layoutStyles.extracted64}`}
                    >
                      <div>
                        <label style={field.label}>Paid by</label>
                        <select value={hotelPaidBy} onChange={(e) => setHotelPaidBy(e.target.value)} style={field.input}>
                          <option value="">Select</option>
                          <option value="Production">Production</option>
                          <option value="Bickers">Bickers</option>
                        </select>
                      </div>

                      <div>
                        <label style={field.label}>Nights</label>
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={hotelNights}
                          onChange={(e) => setHotelNights(e.target.value)}
                          style={field.input}
                          placeholder="e.g. 2"
                        />
                      </div>

                      <div>
                        <label style={field.label}>Price per night</label>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={hotelPricePerNight}
                          onChange={(e) => setHotelPricePerNight(e.target.value)}
                          style={field.input}
                          placeholder="e.g. 160"
                        />
                      </div>
                    </div>
                  )}

                  {hasHotel && (
                    <div style={{ fontSize: 12, color: UI.muted }}>
                      Total: <b>{hotelTotal ? `GBP ${hotelTotal.toFixed(2)}` : "-"}</b>
                    </div>
                  )}

                  <div className={layoutStyles.extracted65}>
                    <button
                      type="submit"
                      className={layoutStyles.primaryAction}
                      disabled={!coreFilled}
                      title={saveTooltip}
                      style={{ ...btnPrimary, opacity: coreFilled ? 1 : 0.5, cursor: coreFilled ? "pointer" : "not-allowed" }}
                    >
                      <Save size={14} />
                      Save Booking
                    </button>

                    <button
                      type="button"
                      disabled={!coreFilled}
                      title={saveTooltip || "Save booking and open quote page"}
                      onClick={() => handleSubmit({ openQuote: true })}
                      style={{
                        ...btnPrimary,
                        background: UI.green,
                        opacity: coreFilled ? 1 : 0.5,
                        cursor: coreFilled ? "pointer" : "not-allowed",
                      }}
                    >
                      <FileText size={14} />
                      Save & Open Quote
                    </button>

                    <button type="button" onClick={() => requestGuardedNavigation(() => router.push("/dashboard"))} style={btnGhost}>
                      Cancel
                    </button>
                  </div>
                </div>
            </div>

            <div className={layoutStyles.stickyActionBar}>
              <div className={layoutStyles.compactReview} aria-label="Booking review">
                <span><strong>Job</strong> {jobNumber || "Draft"}</span>
                <span className={layoutStyles.reviewStatus} style={jobStatusBadgeStyle(status)}>{status || "No status"}</span>
                <span>{selectedDates.length ? formatSummaryDates(selectedDates) : "No dates"}</span>
                <span>{location || "No location"}</span>
                <span>{employees.filter((employee) => employee.name && employee.name !== "Other").length} crew</span>
                <span>{vehicles.length} vehicles · {equipment.length} equipment</span>
              </div>
              <div className={layoutStyles.stickyActions}>
                <button type="button" onClick={() => requestGuardedNavigation(() => router.push("/dashboard"))} style={btnGhost}>Cancel</button>
                <button type="button" onClick={() => window.print()} style={btnGhost}>
                  <Printer size={14} /> Print Job Sheet
                </button>
                <button
                  type="button"
                  disabled={!coreFilled}
                  title={saveTooltip || "Save booking and open quote page"}
                  onClick={() => handleSubmit({ openQuote: true })}
                  style={{ ...btnPrimary, background: UI.green, opacity: coreFilled ? 1 : 0.5, cursor: coreFilled ? "pointer" : "not-allowed" }}
                ><FileText size={14} /> Save & Quote</button>
                <button type="submit" className={layoutStyles.primaryAction} disabled={!coreFilled} title={saveTooltip} style={{ ...btnPrimary, opacity: coreFilled ? 1 : 0.5, cursor: coreFilled ? "pointer" : "not-allowed" }}>
                  <Save size={14} /> Save Booking
                </button>
              </div>
            </div>

            {/* Kept mounted for draft compatibility; hidden by the compact layout. */}
            <div className={`${layoutStyles.extracted66} ${layoutStyles.legacySummary}`}>
              <div style={summaryCard}>
                <div className={layoutStyles.extracted67}>
                  <span style={iconBox(UI.green, UI.greenSoft, UI.greenBorder)}><ClipboardList size={17} /></span>
                  <h3 style={cardTitle}>Summary</h3>
                </div>

                <div className={layoutStyles.extracted68}>
                  <div style={summarySection}>
                    <h4 style={summarySectionTitle}>Job</h4>
                    <SummaryRow label={quoteNumbers.length > 1 ? "Quotes" : "Quote"}>{quoteNumberSummary}</SummaryRow>
                    <SummaryRow label="Number">{jobNumber || "-"}</SummaryRow>
                    <SummaryRow label="Status">{status || "-"}</SummaryRow>
                    <SummaryRow label="Shoot">{shootType || "-"}</SummaryRow>
                    <SummaryRow label="Production Company">{client || "-"}</SummaryRow>
                    <SummaryRow label="Production">{production || "-"}</SummaryRow>
                  </div>

                  <div style={summarySection}>
                    <h4 style={summarySectionTitle}>Schedule</h4>
                    <SummaryRow label="Dates">
                      {!dateEntryEnabled
                        ? "-"
                        : useCustomDates
                        ? customDates.length
                          ? formatSummaryDates(customDates)
                          : "-"
                        : isRange
                        ? `${formatSummaryDate(startDate) || "-"} to ${formatSummaryDate(endDate) || "-"}`
                        : formatSummaryDate(startDate) || "-"}
                    </SummaryRow>
                    <SummaryRow label="Call">
                      {formatSummaryCallTimes(selectedDates, callTimesByDate, callTime)}
                    </SummaryRow>
                    <SummaryRow label="Location">{location || "-"}</SummaryRow>
                  </div>

                  <div style={summarySection}>
                    <h4 style={summarySectionTitle}>People</h4>
                    <SummaryRow label="Contacts">
                      {additionalContacts.length
                        ? additionalContacts
                            .map((c) => {
                              const dept = c.department === "Other" && c.departmentOther ? c.departmentOther : c.department;
                              return [c.name || c.email || "Unnamed", dept ? `(${dept})` : ""].filter(Boolean).join(" ");
                            })
                            .join(", ")
                        : "-"}
                    </SummaryRow>
                    <SummaryRow label="Drivers">{employees.filter((e) => e.role === "Precision Driver").map((e) => e.name).join(", ") || "-"}</SummaryRow>
                    <SummaryRow label="Freelancers">{employees.filter((e) => e.role === "Freelancer").map((e) => e.name).join(", ") || "-"}</SummaryRow>
                    <SummaryRow label="Crew">{`${isCrewed ? "Visible in employee app" : "Hidden from employee app"} - ${allocatedCrewCount} / ${Number(requiredCrewCount) || 0}`}</SummaryRow>
                  </div>

                  <div style={summarySection}>
                    <h4 style={summarySectionTitle}>Assets</h4>
                    <SummaryRow label="Vehicles">
                      {Object.values(vehicleGroups)
                        .flat()
                        .filter((v) => vehicles.includes(v.id))
                        .map((v) => {
                          const vs = vehicleStatus[v.id] || status;
                          const label = v.registration ? `${v.name} - ${v.registration}` : v.name;
                          return <span key={v.id} style={summaryPill}>{label} - {vs}</span>;
                        })}
                      {vehicles.length === 0 && "-"}
                    </SummaryRow>
                    <SummaryRow label="Equipment">{equipment.join(", ") || "-"}</SummaryRow>
                  </div>

                  <div style={summarySection}>
                    <h4 style={summarySectionTitle}>Logistics</h4>
                    <SummaryRow label="Hotel">{hasHotel ? "Yes" : "No"}</SummaryRow>
                    {hasHotel && (
                      <SummaryRow label="Cost">{`${hotelPaidBy || "-"} - ${hotelNights || "-"} nights - ${hotelTotal ? `GBP ${hotelTotal.toFixed(2)}` : "-"}`}</SummaryRow>
                    )}
                    {hasRiggingAddress && (
                      <SummaryRow label="Rigging">{riggingAddress || "-"}</SummaryRow>
                    )}
                  </div>
                </div>
              </div>
            </div>
            </div>
          </form>
        </div>
      </div>
      <EnquiryActionJobSheet
        enquiry={{
          jobNumber,
          quoteNumber,
          client,
          production,
          location,
          po,
          invoiceContactName,
          invoiceContactEmail,
          invoiceContactPhone,
          shootType,
          bookingDates: selectedDates,
          additionalContacts,
          selectedVehicles: selectedVehicleDetails,
          equipment,
          notes,
          hasHS,
          hasHotel,
          hotelNights,
        }}
      />
    </HeaderSidebarLayout>
  );
}

export default function CreateBookingPage() {
  return <CreateBookingForm initialStatus="First Pencil" />;
}
