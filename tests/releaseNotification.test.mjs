import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";
import { CURRENT_RELEASE_UPDATE, releaseNotificationForUser, mergeReleaseNotification } from "../src/app/utils/releaseUpdates.js";
import { normalizeNotification, unreadNotificationCount, visibleNotifications } from "../src/app/utils/notificationCenter.js";

const source = (await fs.readFile(new URL("../src/app/api/_releaseNotification.js", import.meta.url), "utf8"))
  .replace(/^import .*;\n/gm, "").replace("export async function", "async function");

test("release inbox entries are per user, deduplicated, categorised and remain available after reading", () => {
  const a = releaseNotificationForUser("alice"), b = releaseNotificationForUser("bob");
  assert.notEqual(a.id, b.id);
  assert.equal(a.title, CURRENT_RELEASE_UPDATE.title);
  assert.equal(a.body, CURRENT_RELEASE_UPDATE.paragraphs.join("\n\n"));
  const normalized = normalizeNotification(a.id, a);
  assert.equal(normalized.releaseId, CURRENT_RELEASE_UPDATE.id);
  assert.equal(normalized.category, "updates");
  assert.equal(unreadNotificationCount([normalized]), 1);
  assert.equal(mergeReleaseNotification([normalized], normalized).length, 1);
  assert.equal(mergeReleaseNotification([], normalized).length, 1);
  const read = { ...normalized, readAt: "2026-09-16T15:00:00Z" };
  assert.equal(unreadNotificationCount([read]), 0);
  assert.equal(visibleNotifications([read]).length, 1);
  assert.equal(visibleNotifications([read], { updates: false }).length, 0);
});

test("repeat and concurrent inbox loads preserve read state and create only one release entry", async () => {
  const docs = new Map();
  let writes = 0;
  const context = vm.createContext({
    releaseNotificationForUser,
    adminReadDocument: async (_, id) => docs.get(id) || null,
    adminPatchDocument: async (_, id, fields) => {
      writes++;
      assert.equal(Object.hasOwn(fields, "readAt"), false);
      docs.set(id, { ...docs.get(id), ...fields });
      // Another tab reads the record before the second concurrent load completes.
      docs.get(id).readAt = "2026-09-16T15:00:00Z";
    },
  });
  vm.runInContext(source, context);
  await Promise.all([context.ensureReleaseNotification("alice"), context.ensureReleaseNotification("alice")]);
  assert.equal(docs.size, 1);
  const count = writes;
  const row = await context.ensureReleaseNotification("alice");
  assert.equal(row.readAt, "2026-09-16T15:00:00Z");
  assert.equal(writes, count);
  await context.ensureReleaseNotification("bob");
  assert.equal(docs.size, 2);
});
