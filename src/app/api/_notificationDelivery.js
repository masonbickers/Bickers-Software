import {
  adminListDocuments,
  adminPatchDocument,
} from "@/app/api/_firebaseAdminRest";
import {
  eligibleNotificationRecipients,
  notificationRecipientUid,
} from "@/app/utils/notificationCenter";

const text = (value) => String(value ?? "").trim();
const safePart = (value) => text(value).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 180);

export function notificationUserUid(user = {}) {
  return notificationRecipientUid(user);
}

export function isActiveNotificationUser(user = {}) {
  return !(
    user.active === false ||
    user.isEnabled === false ||
    user.disabled === true ||
    user.appDisabled === true ||
    user.archived === true ||
    user.isArchived === true
  );
}

export function userBelongsToCompany(user = {}, companyId = "") {
  const target = text(companyId);
  const current = text(user.companyId);
  return !target || current === target;
}

export async function listNotificationUsers(companyId = "") {
  const documents = await adminListDocuments("users", { maxDocuments: 1000 });
  return documents
    .map(({ id, data }) => ({ id, ...(data || {}) }))
    .filter(isActiveNotificationUser)
    .filter((user) => userBelongsToCompany(user, companyId));
}

export async function createUserNotifications({
  users = [],
  companyId = "",
  excludeUid = "",
  category,
  severity = "info",
  type,
  title,
  body = "",
  actorName = "Bickers System",
  actorUid = "",
  webPath = "/home",
  data = {},
  dedupeKey,
  createdAt = new Date().toISOString(),
} = {}) {
  const unique = eligibleNotificationRecipients(users, { category, companyId, excludeUid });

  await Promise.all(unique.map((user) => {
    const uid = notificationUserUid(user);
    const notificationId = [safePart(type), safePart(dedupeKey || createdAt), safePart(uid)]
      .filter(Boolean)
      .join("_");
    return adminPatchDocument("employeeNotifications", notificationId, {
      uid,
      employeeId: text(user.employeeId),
      companyId,
      type,
      category,
      severity,
      title,
      body,
      actorName: text(actorName) || "Bickers System",
      webPath,
      data,
      source: "web",
      createdAt,
      sentByUid: text(actorUid),
    });
  }));

  return unique.length;
}
