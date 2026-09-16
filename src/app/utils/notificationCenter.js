import { receiptNotificationPaths } from "./receiptNavigation.js";

export const NOTIFICATION_CATEGORIES = Object.freeze([
  { id: "updates", label: "System updates", description: "New features and improvements to Bickers." },
  { id: "bookings", label: "Bookings & crew", description: "Assignments and material booking changes." },
  { id: "comments", label: "Comments & mentions", description: "Replies and messages that involve you." },
  { id: "hr", label: "HR & timesheets", description: "Approvals, reminders and payroll-related actions." },
  { id: "finance", label: "Quotes & finance", description: "Accepted quotes, payments and delivery failures." },
  { id: "fleet", label: "Fleet & compliance", description: "Defects, damage and critical compliance events." },
  { id: "tasks", label: "Tasks & deadlines", description: "Assigned work approaching or passing its deadline." },
]);

export const DEFAULT_NOTIFICATION_PREFERENCES = Object.freeze(
  Object.fromEntries(NOTIFICATION_CATEGORIES.map(({ id }) => [id, true]))
);

const TYPE_CATEGORY_RULES = [
  [/^system_update$/, "updates"],
  [/comment|mention|reply|message|discussion/, "comments"],
  [/holiday|timesheet|payroll|leave|absence/, "hr"],
  [/quote|invoice|payment|finance|receipt|email-delivery/, "finance"],
  [/vehicle|fleet|defect|damage|maintenance|service|mot|compliance/, "fleet"],
  [/task|deadline|due/, "tasks"],
  [/booking|crew|job|assignment|location|schedule/, "bookings"],
];

const SEVERITIES = new Set(["info", "success", "warning", "critical"]);

function clean(value, fallback = "") {
  const result = String(value ?? "").trim();
  return result || fallback;
}

export function normalizeNotificationPreferences(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  return Object.fromEntries(
    NOTIFICATION_CATEGORIES.map(({ id }) => [
      id,
      source[id] === undefined ? DEFAULT_NOTIFICATION_PREFERENCES[id] : source[id] !== false,
    ])
  );
}

export function notificationCategoryForType(type, explicitCategory = "") {
  const category = clean(explicitCategory).toLowerCase();
  if (NOTIFICATION_CATEGORIES.some((item) => item.id === category)) return category;
  const normalizedType = clean(type).toLowerCase();
  return TYPE_CATEGORY_RULES.find(([matcher]) => matcher.test(normalizedType))?.[1] || "tasks";
}

export function notificationTimeValue(value) {
  if (typeof value?.toDate === "function") return value.toDate().getTime();
  if (typeof value?.seconds === "number") return value.seconds * 1000;
  const parsed = new Date(value || 0).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

export function notificationHref(notification = {}) {
  const data = notification.data && typeof notification.data === "object" ? notification.data : {};
  const explicit = clean(notification.href || notification.webPath || data.href || data.webPath);
  if (explicit.startsWith("/") && !explicit.startsWith("//")) return explicit;

  const type = clean(notification.type || data.type).toLowerCase();
  if (/receipt/.test(type)) return receiptNotificationPaths({ receiptId: data.receiptId || notification.receiptId, transactionId: data.transactionId || notification.transactionId, finance: /digest|escalat|submitted|resubmitted/.test(type) }).webPath;
  const bookingId = clean(data.bookingId || notification.bookingId);
  const invoiceId = clean(data.invoiceId || notification.invoiceId);
  const maintenanceJobId = clean(data.maintenanceJobId || data.jobId);
  if (bookingId) return `/job-numbers/${encodeURIComponent(bookingId)}`;
  if (invoiceId) return `/invoice/${encodeURIComponent(invoiceId)}`;
  if (maintenanceJobId && /maintenance|vehicle|fleet|defect|damage|mot|service/.test(type)) {
    return `/maintenance-jobs?jobId=${encodeURIComponent(maintenanceJobId)}`;
  }
  if (/timesheet/.test(type)) return "/timesheets";
  if (/holiday|leave|absence/.test(type)) return "/hr";
  if (/invoice|payment|finance|quote|receipt/.test(type)) return "/finance-dashboard";
  if (/maintenance|vehicle|fleet|defect|damage|mot|service|compliance/.test(type)) return "/maintenance-alerts";
  return "/home";
}

export function normalizeNotification(id, value = {}) {
  const data = value.data && typeof value.data === "object" ? value.data : {};
  const type = clean(value.type || data.type, "notification");
  const category = notificationCategoryForType(type, value.category || data.category);
  const severityValue = clean(value.severity || data.severity, "info").toLowerCase();
  const createdAt = value.createdAt || value.sentAt || data.sentAt || value.updatedAt || "";
  const actor = clean(
    value.actorName || value.changedBy || value.sentByName || data.actorName || data.changedBy,
    value.source === "admin" ? "Bickers System" : "Bickers System"
  );

  return {
    id: clean(id || value.notificationId),
    releaseId: clean(data.releaseId),
    type,
    category,
    severity: SEVERITIES.has(severityValue) ? severityValue : "info",
    title: clean(value.title, "Notification"),
    body: clean(value.body || value.message),
    actor,
    createdAt,
    createdAtMs: notificationTimeValue(createdAt),
    readAt: value.readAt || "",
    href: notificationHref({ ...value, type, data }),
  };
}

export function visibleNotifications(notifications = [], preferences = DEFAULT_NOTIFICATION_PREFERENCES) {
  const normalizedPreferences = normalizeNotificationPreferences(preferences);
  return notifications
    .filter((notification) => normalizedPreferences[notification.category] !== false)
    .sort((left, right) => right.createdAtMs - left.createdAtMs);
}

export function unreadNotificationCount(notifications = [], preferences = DEFAULT_NOTIFICATION_PREFERENCES) {
  return visibleNotifications(notifications, preferences).filter((notification) => !notification.readAt).length;
}

export function notificationRecipientUid(user = {}) {
  return clean(user.uid || user.id);
}

export function eligibleNotificationRecipients(users = [], {
  category,
  companyId = "",
  excludeUid = "",
} = {}) {
  const targetCompanyId = clean(companyId);
  const excluded = clean(excludeUid);
  return Array.from(new Map(users
    .filter((user) => !(
      user?.active === false ||
      user?.isEnabled === false ||
      user?.disabled === true ||
      user?.appDisabled === true ||
      user?.archived === true ||
      user?.isArchived === true
    ))
    .filter((user) => {
      const userCompanyId = clean(user?.companyId);
      return !targetCompanyId || userCompanyId === targetCompanyId;
    })
    .filter((user) => notificationRecipientUid(user) && notificationRecipientUid(user) !== excluded)
    .filter((user) => normalizeNotificationPreferences(user?.notificationPreferences)[category] !== false)
    .map((user) => [notificationRecipientUid(user), user])).values());
}
