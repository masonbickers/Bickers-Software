import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  eligibleNotificationRecipients,
  normalizeNotification,
  normalizeNotificationPreferences,
  notificationCategoryForType,
  unreadNotificationCount,
} from "../src/app/utils/notificationCenter.js";

const headerSource = readFileSync(new URL("../src/app/components/HeaderSidebarLayout.jsx", import.meta.url), "utf8");
const routeSource = readFileSync(new URL("../src/app/api/notifications/route.js", import.meta.url), "utf8");
const createBookingSource = readFileSync(new URL("../src/app/create-booking/page.js", import.meta.url), "utf8");
const editBookingSource = readFileSync(new URL("../src/app/edit-booking/[id]/page.js", import.meta.url), "utf8");
const holidayFormSource = readFileSync(new URL("../src/app/components/holidayform.jsx", import.meta.url), "utf8");
const hrSource = readFileSync(new URL("../src/app/hr/page.js", import.meta.url), "utf8");
const timesheetsSource = readFileSync(new URL("../src/app/timesheets/page.js", import.meta.url), "utf8");
const timesheetDetailSource = readFileSync(new URL("../src/app/timesheet-id/[id]/page.js", import.meta.url), "utf8");
const invoiceDeliverySource = readFileSync(new URL("../src/app/api/invoices/[id]/delivery/route.js", import.meta.url), "utf8");
const invoiceLifecycleSource = readFileSync(new URL("../src/app/api/invoices/[id]/lifecycle/route.js", import.meta.url), "utf8");
const maintenanceMutationSource = readFileSync(new URL("../src/app/api/maintenance/bookings/mutate/route.js", import.meta.url), "utf8");
const complianceSyncSource = readFileSync(new URL("../src/app/api/compliance/hgv/sync/route.js", import.meta.url), "utf8");

test("notification categories have safe enabled defaults", () => {
  assert.deepEqual(normalizeNotificationPreferences(null), DEFAULT_NOTIFICATION_PREFERENCES);
  assert.equal(normalizeNotificationPreferences({ finance: false }).finance, false);
  assert.equal(normalizeNotificationPreferences({ finance: false }).bookings, true);
});

test("notification types route to the expected preference category", () => {
  assert.equal(notificationCategoryForType("booking-assignment"), "bookings");
  assert.equal(notificationCategoryForType("timesheet-reminder"), "hr");
  assert.equal(notificationCategoryForType("invoice-delivery-failed"), "finance");
  assert.equal(notificationCategoryForType("vehicle-defect"), "fleet");
  assert.equal(notificationCategoryForType("comment-mention"), "comments");
});

test("legacy timesheet reminders receive a useful web route and safe presentation", () => {
  const notification = normalizeNotification("reminder-a", {
    uid: "user-a",
    type: "timesheet-reminder",
    title: "Timesheet overdue",
    body: "Please submit your timesheet.",
    source: "admin",
    createdAt: "2026-09-06T08:00:00.000Z",
  });
  assert.equal(notification.href, "/timesheets");
  assert.equal(notification.actor, "Bickers System");
  assert.equal(notification.category, "hr");
  assert.equal(notification.readAt, "");
});

test("the unread badge excludes read and disabled-category notifications", () => {
  const notifications = [
    normalizeNotification("a", { type: "booking-assignment", createdAt: "2026-09-06T08:00:00Z" }),
    normalizeNotification("b", { type: "vehicle-defect", createdAt: "2026-09-06T09:00:00Z", readAt: "2026-09-06T09:10:00Z" }),
    normalizeNotification("c", { type: "invoice-paid", createdAt: "2026-09-06T10:00:00Z" }),
  ];
  assert.equal(unreadNotificationCount(notifications), 2);
  assert.equal(unreadNotificationCount(notifications, { ...DEFAULT_NOTIFICATION_PREFERENCES, finance: false }), 1);
});

test("notification recipients are tenant scoped, preference aware, unique and exclude the actor", () => {
  const recipients = eligibleNotificationRecipients([
    { id: "actor", companyId: "company-a" },
    { id: "allowed", companyId: "company-a" },
    { id: "allowed", companyId: "company-a" },
    { id: "muted", companyId: "company-a", notificationPreferences: { fleet: false } },
    { id: "other-company", companyId: "company-b" },
    { id: "disabled", companyId: "company-a", active: false },
  ], { category: "fleet", companyId: "company-a", excludeUid: "actor" });
  assert.deepEqual(recipients.map((user) => user.id), ["allowed"]);
});

test("the shared header places notifications before display controls on desktop and exposes them on mobile", () => {
  const desktopBell = headerSource.indexOf('<NotificationCenter user={realUser || user} variant="desktop" />');
  const displayControls = headerSource.indexOf("className={layoutStyles.themeSelector}");
  assert.ok(desktopBell > -1 && desktopBell < displayControls);
  assert.match(headerSource, /<NotificationCenter user=\{realUser \|\| user\} variant="mobile" \/>/);
});

test("notification updates require an active user and verify notification ownership", () => {
  assert.match(routeSource, /requireActiveUserFromRequest/);
  assert.match(routeSource, /notification\.uid\) === active\.verifiedUser\.uid/);
  assert.match(routeSource, /notificationPreferences/);
  assert.match(routeSource, /adminCommitDocumentPatches/);
});

test("booking saves queue user-scoped assignment and material-change notifications", () => {
  assert.match(createBookingSource, /sendBookingNotification\(\{[\s\S]*?event: "created"/);
  assert.match(editBookingSource, /sendBookingNotification\(\{[\s\S]*?event: "updated"/);
  assert.match(routeSource, /bookingEmployeeNames\(booking\)/);
  assert.match(routeSource, /latestBookingChanges\(booking\)/);
  assert.match(routeSource, /uid === active\.verifiedUser\.uid/);
  assert.match(routeSource, /notificationPreferences\)\.bookings === false/);
});

test("high-value HR, finance and fleet changes produce notifications", () => {
  assert.match(holidayFormSource, /event: "holiday-requested"/);
  assert.match(hrSource, /event: "holiday-status"/);
  assert.match(timesheetsSource, /event: "timesheet-approved"/);
  assert.match(timesheetDetailSource, /event: "timesheet-query"/);
  assert.match(invoiceDeliverySource, /type: "invoice-email-delivery-failed"/);
  assert.match(invoiceLifecycleSource, /category: "finance"/);
  assert.match(maintenanceMutationSource, /category: "fleet"/);
  assert.match(complianceSyncSource, /type: "vehicle-critical-compliance-vor"/);
  assert.match(complianceSyncSource, /type: `maintenance-\$\{alert\.dueState\}`/);
  assert.match(routeSource, /Admin access is required for this notification/);
});
