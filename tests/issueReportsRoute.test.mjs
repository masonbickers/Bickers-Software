import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";
import { canManageIssue, canReadIssue, validateIssue, validateIssueUpdate } from "../src/app/utils/issueReports.js";

const source = (await fs.readFile(new URL("../src/app/api/issue-reports/route.js", import.meta.url), "utf8"))
  .replace(/^import .*;\n/gm, "").replaceAll("export async function", "async function").replace('export const runtime = "nodejs";', "");

test("API enforces ownership, tenant boundaries, server identity and protected updates", async () => {
  let active = { verifiedUser: { uid: "owner", email: "test@example.com" }, userData: { role: "user", companyId: "a" } };
  let writes = [];
  const saved = { companyId: "a", reporterUid: "owner", createdAt: "2026-09-16", history: [] };
  const context = vm.createContext({
    Response, URL, console, canManageIssue, canReadIssue, validateIssue, validateIssueUpdate,
    jsonError: (error, status = 400) => Response.json({ error }, { status }),
    requireActiveUserFromRequest: async () => active,
    adminListDocuments: async () => [{ id: "mine", data: saved }, { id: "other", data: { ...saved, reporterUid: "other" } }, { id: "foreign", data: { ...saved, companyId: "b" } }],
    adminReadDocumentWithMetadata: async () => ({ data: saved, updateTime: "version1" }),
    adminCreateDocument: async (collection, data) => { writes.push({ collection, data }); return { name: "issueReports/new" }; },
    adminPatchDocument: async (collection, id, data, options) => { writes.push({ collection, id, data, options }); },
  });
  vm.runInContext(source, context);
  const request = body => new Request("http://localhost/api/issue-reports", { method: "POST", body: JSON.stringify(body) });
  let response = await context.GET(new Request("http://localhost/api/issue-reports"));
  assert.deepEqual((await response.json()).reports.map(row => row.id), ["mine"]);
  response = await context.PATCH(request({ id: "mine", status: "resolved" }));
  assert.equal(response.status, 403);
  assert.equal(writes.length, 0);
  response = await context.POST(request({ path: "/vehicles", description: "The button does not work", target: { selector: "#save" }, reporterUid: "spoof", companyId: "b", status: "resolved" }));
  assert.equal(response.status, 201);
  assert.equal(writes[0].data.reporterUid, "owner");
  assert.equal(writes[0].data.companyId, "a");
  assert.equal(writes[0].data.status, "open");
  active.userData = { role: "admin", companyId: "b" };
  response = await context.PATCH(request({ id: "mine", status: "resolved" }));
  assert.equal(response.status, 403);
  active.userData = { role: "admin", companyId: "a" };
  response = await context.PATCH(request({ id: "mine", status: "resolved", resolutionNote: "Fixed" }));
  assert.equal(response.status, 200);
  assert.equal(writes[1].options.preconditionUpdateTime, "version1");
  assert.equal(writes[1].data.history[0].actor, "owner");
  active = { error: Response.json({ error: "Not signed in" }, { status: 401 }) };
  assert.equal((await context.GET(new Request("http://localhost/api/issue-reports"))).status, 401);
  assert.equal((await context.POST(request({}))).status, 401);
  assert.equal((await context.PATCH(request({}))).status, 401);
});
