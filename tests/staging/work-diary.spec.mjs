import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { deleteApp, initializeApp } from "firebase/app";
import { getAuth, inMemoryPersistence, setPersistence, signInWithEmailAndPassword } from "firebase/auth";
import {
  checkAlias, checkCandidate, checkFirebaseProject, requireStagingCredentials, stagingCompany, stagingFirebase, stagingOrigin,
} from "../../scripts/staging-diary/target.mjs";

const id = process.env.STAGING_DIARY_DEPLOYMENT_ID;
const route = "/api/admin/dashboard-data";
const exact = { exact: true };

test.beforeAll(async () => {
  requireStagingCredentials();
  await checkCandidate(id);
  await checkAlias(id);
  await checkFirebaseProject(process.env.STAGING_DIARY_FIREBASE_API_KEY);
});

async function protectedSession(playwright) {
  const request = await playwright.request.newContext({ baseURL: stagingOrigin });
  try {
    const response = await request.get("/api/health", {
      maxRedirects: 0,
      headers: {
        "x-vercel-protection-bypass": process.env.STAGING_DIARY_VERCEL_BYPASS,
        "x-vercel-set-bypass-cookie": "true",
      },
    });
    const location = response.headers().location;
    if (response.status() !== 200 &&
        (!(response.status() >= 300 && response.status() < 400) || !location ||
          new URL(location, stagingOrigin).origin !== stagingOrigin)) {
      throw new Error("Staging protection did not issue a same-origin preflight response.");
    }
    const health = await request.get("/api/health", { maxRedirects: 0 });
    if (health.status() !== 200 || (await health.json()).status !== "ok") {
      throw new Error("Staging protection did not admit the dedicated test runner.");
    }
    return await request.storageState();
  } finally {
    await request.dispose();
  }
}

async function openDiary(page, date) {
  const url = new URL("/dashboard", stagingOrigin);
  url.searchParams.set("date", date);
  await page.goto(url.href);
  await expect(page.getByRole("heading", { name: "Work Diary", ...exact })).toBeVisible({ timeout: 45_000 });
  expect(new URL(page.url()).origin).toBe(stagingOrigin);
}

async function signIn(page) {
  try {
    await page.goto(new URL("/login", stagingOrigin).href);
    if (new URL(page.url()).origin !== stagingOrigin) throw new Error("Unexpected sign-in origin.");
    const form = page.getByRole("region", { name: "Sign in", ...exact });
    await form.getByRole("textbox", { name: "Email address", ...exact }).fill(process.env.STAGING_DIARY_WEB_EMAIL);
    const password = form.getByPlaceholder("Enter your password", exact);
    if (!await password.isVisible()) {
      await form.getByRole("button", { name: "Continue", ...exact }).click();
    }
    await password.fill(process.env.STAGING_DIARY_WEB_PASSWORD);
    await form.getByRole("button", { name: "Continue", ...exact }).click();
    await page.waitForURL(url => url.origin === stagingOrigin &&
      ["/home", "/dashboard", "/screens/homescreen"].includes(url.pathname), { timeout: 45_000 });
  } catch {
    throw new Error("The dedicated staging web account could not complete the supported sign-in flow.");
  }
}

function probeDates() {
  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);
  day.setUTCDate(day.getUTCDate() + (8 - day.getUTCDay()) % 7);
  return Array.from({ length: 3 }, (_, offset) => {
    const date = new Date(day);
    date.setUTCDate(day.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  });
}

const addDialog = page => page.getByRole("dialog", { name: "Add note", ...exact });
const editDialog = page => page.getByRole("dialog", { name: "Edit note", ...exact });
const noteInput = dialog => dialog.getByPlaceholder("Write note...", exact);
const event = (page, title) => page.locator(`.rbc-event`).getByText(title, exact);

async function addSeries(page, start, end, title) {
  await page.getByRole("button", { name: "Add Note", ...exact }).press("Enter");
  const form = addDialog(page);
  await form.locator("select").filter({ has: page.getByRole("option", { name: "Multi-Day", ...exact }) }).selectOption({ label: "Multi-Day" });
  const dates = form.locator("input[type=date]");
  await expect(dates).toHaveCount(2);
  await dates.nth(0).fill(start);
  await dates.nth(1).fill(end);
  await noteInput(form).fill(title);
  await expect(form.getByRole("checkbox")).not.toBeChecked();
  await form.getByRole("button", { name: "Save note", ...exact }).press("Enter");
  await expect(form).toBeHidden();
  await expect(event(page, title)).toBeVisible();
}

async function editSeries(page, title) {
  const selected = event(page, title);
  await expect(selected).toHaveCount(1);
  await selected.click();
  const form = editDialog(page);
  await expect(noteInput(form)).toHaveValue(title);
  return form;
}

async function removeFixture(page, title) {
  const selected = event(page, title);
  if (await selected.count() === 0) return;
  const form = await editSeries(page, title);
  await form.getByRole("button", { name: "Delete notes", ...exact }).press("Enter");
  const confirmation = page.getByRole("dialog").filter({ hasText: "Delete this note series?" });
  const choice = confirmation.getByRole("button", { name: "Confirm", ...exact });
  await choice.press("Enter");
  await expect(selected).toHaveCount(0);
}

test("PC-658 signed-in staging keeps overlapping series separate and rejects a stale edit", async ({ browser, playwright }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext({ storageState: await protectedSession(playwright) });
  const primary = await context.newPage();
  const stale = await context.newPage();
  const [first, second, third] = probeDates();
  const prefix = `QA PC-658 ${randomUUID()}`;
  const a = `${prefix} A`;
  const b = `${prefix} B`;
  const winner = `${a} committed`;
  const rejected = `${a} stale draft`;
  let primaryFailed = false;
  let mayHaveCreatedFixtures = false;
  try {
    await signIn(primary);
    await openDiary(primary, first);
    await checkAlias(id);
    mayHaveCreatedFixtures = true;
    await addSeries(primary, first, second, a);
    await addSeries(primary, second, third, b);

    await openDiary(stale, first);
    await expect(event(stale, a)).toBeVisible();
    const oldEditor = await editSeries(stale, a);
    const freshEditor = await editSeries(primary, a);
    await noteInput(freshEditor).fill(winner);
    await freshEditor.getByRole("button", { name: "Save changes", ...exact }).press("Enter");
    await expect(freshEditor).toBeHidden();
    await expect(event(primary, winner)).toBeVisible();
    await expect(event(primary, b)).toBeVisible();

    await noteInput(oldEditor).fill(rejected);
    await oldEditor.getByRole("button", { name: "Save changes", ...exact }).press("Enter");
    await expect(stale.getByText(/This note changed while you were editing/)).toBeVisible();
    await expect(noteInput(oldEditor)).toHaveValue(rejected);
    await expect(event(primary, rejected)).toHaveCount(0);

    await primary.reload();
    await expect(event(primary, winner)).toBeVisible();
    await expect(event(primary, b)).toBeVisible();
    await expect(event(primary, a)).toHaveCount(0);
  } catch (error) {
    primaryFailed = true;
    throw error;
  } finally {
    try {
      await stale.close();
      if (mayHaveCreatedFixtures) {
        await checkAlias(id);
        await openDiary(primary, first);
        let missedCleanup = false;
        for (const fixture of [winner, a, b, rejected]) {
          try {
            await removeFixture(primary, fixture);
          } catch {
            missedCleanup = true;
          }
        }
        if (missedCleanup) {
          throw new Error("One or more synthetic Diary fixtures could not be removed.");
        }
      }
    } catch (error) {
      if (!primaryFailed) throw error;
      console.warn("The failed staging run may have left a synthetic Diary fixture.");
    } finally {
      await context.close();
    }
  }
});

async function firebaseToken(role) {
  const app = initializeApp({
    apiKey: process.env.STAGING_DIARY_FIREBASE_API_KEY,
    projectId: stagingFirebase,
    authDomain: `${stagingFirebase}.firebaseapp.com`,
  }, `staging-diary-${role}-${randomUUID()}`);
  try {
    const auth = getAuth(app);
    await setPersistence(auth, inMemoryPersistence);
    const credentials = await signInWithEmailAndPassword(auth,
      process.env[`STAGING_DIARY_${role}_EMAIL`], process.env[`STAGING_DIARY_${role}_PASSWORD`]);
    const result = await credentials.user.getIdTokenResult();
    if (result.claims.aud !== stagingFirebase ||
        result.claims.iss !== `https://securetoken.google.com/${stagingFirebase}`) {
      throw new Error("Identity is outside the dedicated staging Firebase project.");
    }
    return result.token;
  } catch {
    throw new Error(`The dedicated staging Firebase ${role.toLowerCase()} account could not authenticate.`);
  } finally {
    await deleteApp(app);
  }
}

test("PC-659 staged company-scoped fallback accepts only the permitted role and collection", async ({ browser, playwright }) => {
  test.setTimeout(240_000);
  const storageState = await protectedSession(playwright);
  const request = await playwright.request.newContext({ baseURL: stagingOrigin, storageState });
  const context = await browser.newContext({ storageState });
  const page = await context.newPage();
  const [first, second] = probeDates();
  const fixture = `QA PC-659 ${randomUUID()}`;
  let primaryFailed = false;
  let mayHaveCreatedFixture = false;
  try {
    const scoped = `${route}?collection=notes`;
    expect((await request.get(scoped, { maxRedirects: 0 })).status()).toBe(401);
    const [admin, restricted] = await Promise.all([firebaseToken("ADMIN"), firebaseToken("RESTRICTED")]);
    const options = token => ({ maxRedirects: 0, headers: { Authorization: `Bearer ${token}` } });
    const deniedRole = await request.get(scoped, options(restricted));
    expect(deniedRole.status()).toBe(403);
    expect((await deniedRole.json()).error).toBe("Platform admin access required.");

    await signIn(page);
    await openDiary(page, first);
    await checkAlias(id);
    mayHaveCreatedFixture = true;
    await addSeries(page, first, second, fixture);
    const allowed = await request.get(scoped, options(admin));
    expect(allowed.status()).toBe(200);
    const result = await allowed.json();
    expect(Object.keys(result.collections ?? {})).toEqual(["notes"]);
    expect(Array.isArray(result.collections.notes)).toBe(true);
    expect(result.collections.notes.every(row => row.companyId === stagingCompany)).toBe(true);
    expect(result.collections.notes.filter(row => row.text === fixture).length).toBe(2);

    expect((await request.get(`${route}?collection=staging_qa_unknown`, options(admin))).status()).toBe(400);
    const deniedCompany = await request.get(`${scoped}&companyId=staging_qa_other_company`, options(admin));
    expect(deniedCompany.status()).toBe(403);
    expect((await deniedCompany.json()).error).toBe("Company access denied.");
  } catch (error) {
    primaryFailed = true;
    throw error;
  } finally {
    try {
      if (mayHaveCreatedFixture) {
        await checkAlias(id);
        await openDiary(page, first);
        await removeFixture(page, fixture);
      }
    } catch (error) {
      if (!primaryFailed) throw error;
      console.warn("The failed staging run may have left a synthetic Diary fixture.");
    } finally {
      await context.close();
      await request.dispose();
    }
  }
});
