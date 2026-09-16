import { startOfLocalDay } from "./maintenanceCalendar.js";

export const MAINTENANCE_CALENDAR_COLOURS = Object.freeze({
  due: { label: "Due — not booked", background: "#fffbeb", border: "#f59e0b", color: "#78350f" },
  booked: { label: "Booked", background: "#f0fdfa", border: "#14b8a6", color: "#134e4a" },
  overdue: { label: "Overdue — not booked", background: "#fef2f2", border: "#dc2626", color: "#7f1d1d" },
  completed: { label: "Completed", background: "#d1fae5", border: "#86efac", color: "#065f46" },
  other: { label: "Other work", background: "#e2e8f0", border: "#64748b", color: "#1e293b" },
});

export function getMaintenanceCalendarColours(event, now = new Date()) {
  const statuses = [event?.recordStatus, event?.bookingStatus, event?.workflowStatus]
    .map((status) => String(status || "").trim().toLowerCase());
  if (statuses.some((status) => ["completed", "complete"].includes(status))) {
    return MAINTENANCE_CALENDAR_COLOURS.completed;
  }
  if (statuses.some((status) => status === "requested" || status.startsWith("due"))) {
    const dueDate = startOfLocalDay(event?.legalDueDateISO || event?.dueDate || event?.start);
    const today = startOfLocalDay(now);
    return dueDate && today && dueDate < today ? MAINTENANCE_CALENDAR_COLOURS.overdue : MAINTENANCE_CALENDAR_COLOURS.due;
  }
  if (statuses.some((status) => ["booked", "confirmed booking"].includes(status))) {
    return MAINTENANCE_CALENDAR_COLOURS.booked;
  }
  return MAINTENANCE_CALENDAR_COLOURS.other;
}
