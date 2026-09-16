import assert from "node:assert/strict";
import test from "node:test";
import { buildMaintenanceCalendarEvents } from "../src/app/utils/maintenanceCalendar.js";
import { getMaintenanceCalendarColours, MAINTENANCE_CALENDAR_COLOURS as colours } from "../src/app/utils/maintenanceCalendarColours.js";

const now = new Date(2026, 8, 16);

test("canonical MOT, service and inspection cards share due and booked colours", () => {
  for (const typeId of ["mot", "service", "pmi", "brake_test", "tacho_download"]) {
    for (const status of ["Requested", "Booked"]) {
      const [event] = buildMaintenanceCalendarEvents({
        vehicles: [{ id: "vehicle-1", name: "Vehicle 1" }],
        maintenanceBookings: [{
          id: `${typeId}-${status}`, vehicleId: "vehicle-1", status,
          maintenanceTypeIds: [typeId],
          items: [{ maintenanceTypeId: typeId, legalDueDateISO: "2026-09-18" }],
          ...(status === "Booked" ? { appointmentDateISO: "2026-09-17" } : {}),
        }],
        asOfDate: now,
      });
      assert.ok(event);
      assert.equal(getMaintenanceCalendarColours(event, now), status === "Booked" ? colours.booked : colours.due);
    }
  }
});

test("only unbooked work turns red after its due date", () => {
  const event = { legalDueDateISO: "2026-09-15", recordStatus: "requested" };
  assert.equal(getMaintenanceCalendarColours(event, now), colours.overdue);
  assert.equal(getMaintenanceCalendarColours({ ...event, legalDueDateISO: "2026-09-16" }, now), colours.due);
  assert.equal(getMaintenanceCalendarColours({ ...event, recordStatus: "booked" }, now), colours.booked);
  assert.equal(getMaintenanceCalendarColours({ ...event, recordStatus: "completed" }, now), colours.completed);
});

test("unclassified work does not acquire a booking colour from its maintenance type", () => {
  for (const kind of ["MOT_BOOKING", "SERVICE_BOOKING", "INSPECTION_BOOKING", "MAINTENANCE"]) {
    assert.equal(getMaintenanceCalendarColours({ kind }, now), colours.other);
  }
});
