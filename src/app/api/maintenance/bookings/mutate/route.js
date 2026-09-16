import { adminCompanyId, jsonError, requireActiveUserFromRequest } from "@/app/api/admin/_lib";
import { mutateMaintenanceBooking } from "../_service";
import {
  createUserNotifications,
  listNotificationUsers,
} from "@/app/api/_notificationDelivery";
import { hasServiceWorkspaceAccess } from "@/app/utils/accountAccess";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request) {
  const access = await requireActiveUserFromRequest(request, {
    module: "service",
    requireServiceWorkspace: true,
  });
  if (access.error) return access.error;
  try {
    const body = await request.json();
    const operation = String(body?.operation || "").trim();
    const result = await mutateMaintenanceBooking({
      operation,
      payload: body?.payload || {},
      actor: {
        uid: access.verifiedUser.uid,
        email: access.verifiedUser.email || access.userData.email || "",
        role: access.userData.role || "user",
      },
      companyId: adminCompanyId(access.userData),
    });
    const companyId = adminCompanyId(access.userData);
    const event = {
      create: ["Maintenance booked", "warning"],
      reschedule: ["Maintenance rescheduled", "warning"],
      complete: ["Maintenance completed", "success"],
      complete_items: ["Maintenance items completed", "success"],
      cancel: ["Maintenance cancelled", "warning"],
      create_work: ["New vehicle work raised", "warning"],
      vehicle_vor: ["Vehicle status changed", "critical"],
      vor_transition: ["Vehicle VOR status changed", "critical"],
    }[operation];
    if (event) {
      try {
        const users = (await listNotificationUsers(companyId)).filter(hasServiceWorkspaceAccess);
        const recordId = String(result?.id || body?.payload?.bookingId || body?.payload?.vehicleId || "").trim();
        const vehicle = String(result?.vehicleLabel || body?.payload?.vehicleLabel || result?.registration || "Vehicle").trim();
        await createUserNotifications({
          users,
          companyId,
          excludeUid: access.verifiedUser.uid,
          category: "fleet",
          severity: event[1],
          type: `maintenance-${operation}`,
          title: event[0],
          body: `${vehicle} was changed by ${access.verifiedUser.email || "another user"}.`,
          actorName: access.verifiedUser.email || "Bickers System",
          actorUid: access.verifiedUser.uid,
          webPath: recordId ? `/maintenance/${encodeURIComponent(recordId)}` : "/maintenance-alerts",
          data: { maintenanceJobId: recordId, operation },
          dedupeKey: `${recordId}_${operation}_${String(result?.updatedAt || new Date().toISOString())}`,
        });
      } catch (error) {
        console.error("Maintenance notification failed:", error);
      }
    }
    return Response.json(result);
  } catch (error) {
    console.error("Maintenance mutation failed:", error);
    return jsonError(error instanceof Error ? error.message : "Maintenance mutation failed.", error?.status || 400);
  }
}
