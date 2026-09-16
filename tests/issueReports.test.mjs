import test from "node:test";
import assert from "node:assert/strict";
import { canReadIssue, canManageIssue, validateIssue, validateIssueUpdate } from "../src/app/utils/issueReports.js";
const issue = { companyId: "a", reporterUid: "owner" };
test("reports are restricted to the reporter, company admins and platform admins", () => {
  assert.equal(canReadIssue({ role: "user", companyId: "a" }, "owner", issue), true);
  assert.equal(canReadIssue({ role: "user", companyId: "a" }, "other", issue), false);
  assert.equal(canReadIssue({ role: "user", companyId: "b" }, "owner", issue), false);
  assert.equal(canReadIssue({ role: "admin", companyId: "b" }, "other", issue), false);
  assert.equal(canManageIssue({ role: "admin", companyId: "a" }, issue), true);
  assert.equal(canManageIssue({ role: "platformAdmin" }, issue), true);
  assert.equal(canManageIssue({ role: "user", companyId: "a" }, issue), false);
  assert.equal(canManageIssue({ role: "admin" }, { companyId: "" }), false);
});
test("report data rejects external addresses and missing markers and strips spoofed ownership", () => {
  const input = { description: "The save button does nothing", path: "/vehicles/123", target: { selector: "#save", label: "Save", x: -4 }, reporterUid: "spoof", status: "resolved", companyId: "other" };
  const result = validateIssue(input);
  assert.equal(result.target.x, 0);
  assert.equal(result.reporterUid, undefined);
  assert.equal(result.status, undefined);
  assert.equal(result.companyId, undefined);
  for (const path of ["//evil.com", "https://evil.com", "/\\evil.com", "/login?token=private", "/test#secret"]) assert.throws(() => validateIssue({ ...input, path }));
  assert.throws(() => validateIssue({ ...input, target: null }));
  assert.throws(() => validateIssue({ ...input, description: "bad" }));
});
test("updates accept only supported statuses and a bounded note", () => {
  assert.throws(() => validateIssueUpdate({ status: "deleted" }));
  assert.throws(() => validateIssueUpdate({ status: "__proto__" }));
  assert.deepEqual(validateIssueUpdate({ status: "resolved", resolutionNote: " Fixed ", reporterUid: "spoof" }), { status: "resolved", resolutionNote: "Fixed" });
  assert.equal(validateIssueUpdate({ status: "open", resolutionNote: "a".repeat(3000) }).resolutionNote.length, 2000);
});
