import { test, expect } from "@playwright/test";
import { releaseNotificationForUser, CURRENT_RELEASE_UPDATE } from "../../src/app/utils/releaseUpdates.js";

test("dismissed release remains in the inbox and reopens without becoming unread again after reload", async ({ page }) => {
  let notification = releaseNotificationForUser("release-test-user");
  await page.route("**/api/notifications", async (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON();
      expect(body.ids).toEqual([notification.id]);
      notification = { ...notification, readAt: body.read ? new Date().toISOString() : "" };
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: { preferences: {}, releaseNotification: notification } });
  });
  await page.goto("/issue-reporter-e2e?mode=release");
  await expect(page.getByRole("dialog", { name: CURRENT_RELEASE_UPDATE.title })).toBeVisible();
  await page.getByRole("button", { name: "Got it", exact: true }).click();
  await page.getByRole("button", { name: "Notifications, 1 unread", exact: true }).click();
  const inbox = page.getByRole("dialog", { name: "Notifications", exact: true });
  await expect(inbox.getByText(CURRENT_RELEASE_UPDATE.title, { exact: true })).toBeVisible();
  await inbox.getByRole("button").filter({ hasText: CURRENT_RELEASE_UPDATE.title }).click();
  await expect(page.getByRole("dialog", { name: CURRENT_RELEASE_UPDATE.title })).toBeVisible();
  await page.getByRole("button", { name: "Got it", exact: true }).click();
  await page.reload();
  await expect(page.getByRole("dialog", { name: CURRENT_RELEASE_UPDATE.title })).toHaveCount(0);
  await page.getByRole("button", { name: "Notifications", exact: true }).click();
  await expect(inbox.getByText(CURRENT_RELEASE_UPDATE.title, { exact: true })).toBeVisible();
  await expect(inbox.getByRole("button", { name: "Mark unread", exact: true })).toBeVisible();
});
