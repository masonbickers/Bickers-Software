import { test, expect } from "@playwright/test";

test("mark an exact area, submit, track and resolve without activating the marked control", async ({ page }) => {
  const reports = [];
  await page.route("**/api/issue-reports*", async route => {
    const request = route.request();
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      reports.push({ ...body, id: "report123456", reporterName: "Test User", status: "open", canManage: true, createdAt: new Date().toISOString(), updatedAt: "1", history: [] });
      return route.fulfill({ status: 201, json: { id: "report123456" } });
    }
    if (request.method() === "PATCH") {
      Object.assign(reports[0], request.postDataJSON(), { updatedAt: "2" });
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: { reports } });
  });
  await page.goto("/issue-reporter-e2e");
  await page.getByRole("button", { name: "Report issue", exact: true }).click();
  await page.getByRole("button", { name: "Mark problem area" }).click();
  await page.getByRole("button", { name: "Save booking" }).click();
  await expect(page.getByText("Saved 0 times")).toBeVisible();
  await expect(page.getByText("Marked: button on /issue-reporter-e2e")).toBeVisible();
  await page.getByLabel("What went wrong?").fill("The save booking button does not save changes.");
  await page.getByRole("button", { name: "Submit issue" }).click();
  await expect(page.getByRole("status")).toContainText("reported");
  expect(reports[0].target.selector).toBe("#test-save");
  await page.getByRole("button", { name: "Issues", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("The save booking button does not save changes.");
  await page.getByLabel("Status for report12").selectOption("in_progress");
  await page.getByLabel("Update for the reporter").fill("Investigating the save handler.");
  await page.getByRole("button", { name: "Save update" }).click();
  await expect(page.getByText("#report12 · In progress")).toBeVisible();
  await page.getByRole("button", { name: "Show marked area" }).click();
  await expect(page.getByRole("button", { name: "Dismiss marker" })).toBeVisible();
  await page.getByRole("button", { name: "Dismiss marker" }).click();
  await page.getByRole("button", { name: "Issues", exact: true }).click();
  await page.getByLabel("Status for report12").selectOption("resolved");
  await page.getByLabel("Update for the reporter").fill("Fixed the save handler.");
  await page.getByRole("button", { name: "Save update" }).click();
  await expect(page.getByText("No issues in this view.")).toBeVisible();
  await page.getByRole("combobox", { name: "Show", exact: true }).selectOption("resolved");
  await expect(page.getByText("#report12 · Resolved")).toBeVisible();
  await page.screenshot({ path: `/tmp/issue-reporter-${test.info().project.name}.png`, fullPage: true });
});

test("a failed submission preserves the description for retry", async ({ page }) => {
  await page.route("**/api/issue-reports", route => route.fulfill({ status: 500, json: { error: "Unable to save. Please retry." } }));
  await page.goto("/issue-reporter-e2e");
  await page.getByRole("button", { name: "Report issue", exact: true }).click();
  await page.getByRole("button", { name: "Mark problem area" }).click();
  await page.getByRole("button", { name: "Save booking" }).click();
  await page.getByLabel("What went wrong?").fill("This needs to survive a network failure.");
  await page.getByRole("button", { name: "Submit issue" }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Please retry");
  await expect(page.getByLabel("What went wrong?")).toHaveValue("This needs to survive a network failure.");
});
