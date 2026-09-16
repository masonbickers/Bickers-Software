import { adminReadDocument, adminPatchDocument } from "./_firebaseAdminRest";
import { releaseNotificationForUser } from "@/app/utils/releaseUpdates";

export async function ensureReleaseNotification(uid) {
  const { id, ...fields } = releaseNotificationForUser(uid);
  const existing = await adminReadDocument("employeeNotifications", id);
  if (existing) return { id, ...existing };
  // A deterministic ID deduplicates concurrent loads. Never patch readAt:
  // another request may have already marked the notification read.
  await adminPatchDocument("employeeNotifications", id, fields);
  return { id, ...fields, ...await adminReadDocument("employeeNotifications", id) };
}
