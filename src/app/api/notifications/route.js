import { ensureReleaseNotification } from "@/app/api/_releaseNotification";
import {
  adminCommitDocumentPatches,
  adminListDocuments,
  adminPatchDocument,
  adminReadDocument,
} from "@/app/api/_firebaseAdminRest";
import { canAccessCompany, jsonError, requireActiveUserFromRequest } from "@/app/api/admin/_lib";
import { normalizeNotificationPreferences } from "@/app/utils/notificationCenter";
import { resolveEmployeeUserUid } from "@/app/utils/timesheetNotifications";
import {
  createUserNotifications,
  listNotificationUsers,
  notificationUserUid,
} from "@/app/api/_notificationDelivery";

export const runtime = "nodejs";

const cleanId = (value) => String(value || "").trim().slice(0, 180);
const cleanNotificationId = (value) => {
  const id = cleanId(value);
  return /^[A-Za-z0-9_-]+$/.test(id) ? id : "";
};

const cleanLower = (value) => cleanId(value).toLowerCase();
const MATERIAL_BOOKING_CHANGE = /employee|crew|vehicle|location|date|status|call time|shoot type|schedule/i;
const RECORD_EVENTS = new Set([
  "holiday-requested",
  "holiday-status",
  "timesheet-approved",
  "timesheet-query",
]);

function bookingEmployeeNames(booking = {}) {
  const rows = [
    ...(Array.isArray(booking.employees) ? booking.employees : []),
    ...Object.values(booking.employeesByDate || {}).flatMap((value) => Array.isArray(value) ? value : []),
  ];
  return Array.from(new Set(rows.map((employee) => cleanLower(
    typeof employee === "string" ? employee : employee?.name
  )).filter(Boolean)));
}

function latestBookingChanges(booking = {}) {
  const history = Array.isArray(booking.history) ? booking.history : [];
  const latest = history.at(-1) || {};
  const changes = Array.isArray(latest.changes)
    ? latest.changes.map((change) => cleanId(change)).filter(Boolean)
    : cleanId(latest.details).split("\n").map(cleanId).filter(Boolean);
  return changes.filter((change) => MATERIAL_BOOKING_CHANGE.test(change)).slice(0, 4);
}

function sameCompany(data = {}, companyId = "") {
  const recordCompanyId = cleanId(data.companyId);
  return !companyId || !recordCompanyId || recordCompanyId === companyId;
}

function adminNotificationUser(user = {}) {
  const role = cleanLower(user.role);
  return ["admin", "companyadmin", "company admin", "platformadmin", "platform admin", "superadmin", "super admin"].includes(role);
}

function recordEmployee(record = {}, employees = []) {
  const employeeId = cleanId(record.employeeId);
  const employeeCode = cleanLower(record.employeeCode || record.userCode);
  const employeeName = cleanLower(record.employeeName || record.employee);
  return employees.find((employee) =>
    (employeeId && cleanId(employee.id || employee.employeeId) === employeeId) ||
    (employeeCode && cleanLower(employee.employeeCode || employee.userCode || employee.code) === employeeCode) ||
    (employeeName && cleanLower(employee.name || employee.fullName || employee.employeeName) === employeeName)
  );
}

async function createRecordEventNotifications({ active, event, recordId, eventId = "" }) {
  const collection = event.startsWith("holiday-") ? "holidays" : event.startsWith("timesheet-") ? "timesheets" : "";
  if (!collection) return jsonError("Unsupported notification event.", 400);
  const record = await adminReadDocument(collection, recordId);
  if (!record) return jsonError("Notification source record not found.", 404);
  const companyId = cleanId(record.companyId || active.userData.companyId);
  if (!canAccessCompany(active.userData, companyId)) return jsonError("Notification source access denied.", 403);
  const isAdmin = ["admin", "platformAdmin"].includes(active.userData.role);
  if (event === "holiday-requested") {
    const requesterUid = cleanId(record.requestedByUid);
    if (!isAdmin && requesterUid !== active.verifiedUser.uid) {
      return jsonError("Holiday notification access denied.", 403);
    }
  } else if (!isAdmin) {
    return jsonError("Admin access is required for this notification.", 403);
  }

  const [users, employeeDocs] = await Promise.all([
    listNotificationUsers(companyId),
    adminListDocuments("employees", { maxDocuments: 1000 }),
  ]);
  const employees = employeeDocs
    .filter(({ data }) => sameCompany(data, companyId))
    .map(({ id, data }) => ({ id, ...data }));
  const employee = recordEmployee(record, employees);
  const employeeUid = cleanId(record.requestedByUid) || resolveEmployeeUserUid(employee, users);
  const employeeUser = users.find((user) => notificationUserUid(user) === employeeUid);
  const actorName = active.verifiedUser.email || "Bickers System";
  const timestamp = cleanId(record.updatedAt || record.decidedAt || record.approvedAt || record.createdAt) || new Date().toISOString();
  const person = cleanId(record.employeeName || record.employee || employee?.name) || "Employee";
  let recipients = [];
  let category = "hr";
  let severity = "info";
  let title = "Notification";
  let message = "";
  let webPath = "/hr";

  if (event === "holiday-requested") {
    recipients = users.filter(adminNotificationUser);
    severity = "warning";
    title = `Holiday request from ${person}`;
    message = "A new holiday request is awaiting approval.";
  } else if (event === "holiday-status") {
    recipients = employeeUser ? [employeeUser] : [];
    const status = cleanLower(record.status) || "updated";
    severity = status === "declined" ? "warning" : status === "approved" ? "success" : "info";
    title = `Holiday request ${status.replace(/_/g, " ")}`;
    message = "Your holiday request has been updated.";
    webPath = "/holiday-usage";
  } else if (event === "timesheet-approved") {
    recipients = employeeUser ? [employeeUser] : [];
    severity = "success";
    title = "Timesheet approved";
    message = `Your timesheet${record.weekStart ? ` for ${cleanId(record.weekStart)}` : ""} has been approved.`;
    webPath = `/timesheet-id/${encodeURIComponent(recordId)}`;
  } else if (event === "timesheet-query") {
    recipients = employeeUser ? [employeeUser] : [];
    category = "comments";
    severity = "warning";
    title = "New timesheet query";
    message = "A manager has asked you to review part of your timesheet.";
    webPath = `/timesheet-id/${encodeURIComponent(recordId)}`;
  }

  const created = await createUserNotifications({
    users: recipients,
    companyId,
    excludeUid: active.verifiedUser.uid,
    category,
    severity,
    type: event,
    title,
    body: message,
    actorName,
    actorUid: active.verifiedUser.uid,
    webPath,
    data: { recordId, event },
    dedupeKey: `${recordId}_${event}_${cleanId(eventId) || timestamp}`,
  });
  return Response.json({ ok: true, created });
}

export async function GET(request) {
  try {
    const active = await requireActiveUserFromRequest(request);
    if (active.error) return active.error;
    return Response.json({
      preferences: normalizeNotificationPreferences(active.userData?.notificationPreferences),
      releaseNotification: await ensureReleaseNotification(active.verifiedUser.uid),
    });
  } catch (error) {
    console.error("Notification preferences load failed:", error);
    return jsonError("Could not load notification preferences.", 500);
  }
}

export async function POST(request) {
  try {
    const active = await requireActiveUserFromRequest(request);
    if (active.error) return active.error;
    const body = await request.json().catch(() => ({}));
    if (RECORD_EVENTS.has(body.event)) {
      const recordId = cleanNotificationId(body.recordId);
      if (!recordId) return jsonError("A valid record is required.", 400);
      return createRecordEventNotifications({
        active,
        event: body.event,
        recordId,
        eventId: cleanNotificationId(body.eventId),
      });
    }
    const bookingId = cleanNotificationId(body.bookingId);
    const event = body.event === "created" ? "created" : "updated";
    if (!bookingId) return jsonError("A valid booking is required.", 400);

    const booking = await adminReadDocument("bookings", bookingId);
    if (!booking) return jsonError("Booking not found.", 404);
    const companyId = cleanId(booking.companyId || active.userData.companyId);
    if (!canAccessCompany(active.userData, companyId)) return jsonError("Booking access denied.", 403);

    const employeeNames = bookingEmployeeNames(booking);
    if (!employeeNames.length) return Response.json({ ok: true, created: 0 });
    const materialChanges = latestBookingChanges(booking);
    if (event === "updated" && !materialChanges.length) {
      return Response.json({ ok: true, created: 0, skipped: "no-material-change" });
    }

    const [employeeDocs, userDocs] = await Promise.all([
      adminListDocuments("employees", { maxDocuments: 1000 }),
      adminListDocuments("users", { maxDocuments: 1000 }),
    ]);
    const employees = employeeDocs
      .filter(({ data }) => sameCompany(data, companyId))
      .map(({ id, data }) => ({ id, ...data }));
    const users = userDocs
      .filter(({ data }) => sameCompany(data, companyId))
      .map(({ id, data }) => ({ id, ...data }));
    const recipients = employees.filter((employee) => employeeNames.includes(cleanLower(
      employee.name || employee.fullName || employee.employeeName
    ))).flatMap((employee) => {
      const uid = resolveEmployeeUserUid(employee, users);
      const user = users.find((candidate) => cleanId(candidate.uid || candidate.id) === uid);
      if (!uid || uid === active.verifiedUser.uid || !user) return [];
      if (normalizeNotificationPreferences(user.notificationPreferences).bookings === false) return [];
      return [{ employee, user, uid }];
    });
    const uniqueRecipients = Array.from(new Map(recipients.map((recipient) => [recipient.uid, recipient])).values());
    if (!uniqueRecipients.length) return Response.json({ ok: true, created: 0 });

    const createdAt = new Date().toISOString();
    const jobNumber = cleanId(booking.jobNumber) || bookingId;
    const client = cleanId(booking.productionCompany || booking.production || booking.client);
    const title = event === "created"
      ? `Assigned to booking ${jobNumber}`
      : `Booking ${jobNumber} changed`;
    const notificationBody = event === "created"
      ? [client, "You have been added to this booking."].filter(Boolean).join(" · ")
      : materialChanges.join(" · ");
    const severity = materialChanges.some((change) => /date|vehicle|status/i.test(change)) ? "warning" : "info";
    const eventId = cleanId(booking.updatedAt || booking.createdAt || createdAt).replace(/[^0-9]/g, "");

    await Promise.all(uniqueRecipients.map(({ employee, uid }) => {
      const notificationId = `booking_${bookingId}_${uid}_${eventId}`.replace(/[^A-Za-z0-9_-]/g, "_");
      return adminPatchDocument("employeeNotifications", notificationId, {
        uid,
        employeeId: employee.id,
        companyId,
        type: event === "created" ? "booking-assignment" : "booking-material-change",
        category: "bookings",
        severity,
        title,
        body: notificationBody,
        actorName: active.verifiedUser.email || "Bickers System",
        webPath: `/job-numbers/${encodeURIComponent(bookingId)}`,
        data: { bookingId, jobNumber, event },
        source: "web",
        createdAt,
        sentByUid: active.verifiedUser.uid,
      });
    }));

    return Response.json({ ok: true, created: uniqueRecipients.length });
  } catch (error) {
    console.error("Booking notification creation failed:", error);
    return jsonError("Could not create booking notifications.", 500);
  }
}

export async function PATCH(request) {
  try {
    const active = await requireActiveUserFromRequest(request);
    if (active.error) return active.error;
    const body = await request.json().catch(() => ({}));
    const action = cleanId(body.action);

    if (action === "save-preferences") {
      const preferences = normalizeNotificationPreferences(body.preferences);
      await adminPatchDocument("users", active.verifiedUser.uid, {
        notificationPreferences: preferences,
        notificationPreferencesUpdatedAt: new Date().toISOString(),
      });
      return Response.json({ ok: true, preferences });
    }

    if (action !== "set-read") return jsonError("Unknown notification action.", 400);

    const ids = Array.from(
      new Set((Array.isArray(body.ids) ? body.ids : [body.id]).map(cleanNotificationId).filter(Boolean))
    ).slice(0, 100);
    if (!ids.length) return jsonError("Choose at least one notification.", 400);

    const records = await Promise.all(
      ids.map(async (id) => ({ id, notification: await adminReadDocument("employeeNotifications", id) }))
    );
    const allowed = records.filter(
      ({ notification }) => notification && cleanId(notification.uid) === active.verifiedUser.uid
    );
    if (allowed.length !== ids.length) return jsonError("A notification could not be accessed.", 403);

    const read = body.read !== false;
    const readAt = new Date().toISOString();
    await adminCommitDocumentPatches(
      allowed.map(({ id }) => ({
        collection: "employeeNotifications",
        documentId: id,
        patch: read
          ? { readAt, readByUid: active.verifiedUser.uid }
          : { readAt: "", readByUid: "" },
      }))
    );
    return Response.json({ ok: true, ids, read, readAt: read ? readAt : "" });
  } catch (error) {
    console.error("Notification update failed:", error);
    return jsonError("Could not update notifications.", 500);
  }
}
