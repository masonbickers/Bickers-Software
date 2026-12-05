import test from "node:test";
import assert from "node:assert/strict";
import { stagingOrigin, verifyCandidate, verifyStagingAlias, requireStagingCredentials, checkFirebaseProject } from "../scripts/staging-diary/target.mjs";

const deployment = "dpl_Stage123";
const project = "prj_A9Mn64OAgcz1baC3YpzGTZIBHykt";
const ready = { id: deployment, projectId: project, readyState: "READY", target: "production", autoAssignCustomDomains: false, crons: [] };
const names = ["STAGING_DIARY_VERCEL_TOKEN", "STAGING_DIARY_VERCEL_BYPASS", "STAGING_DIARY_WEB_EMAIL",
  "STAGING_DIARY_WEB_PASSWORD", "STAGING_DIARY_FIREBASE_API_KEY", "STAGING_DIARY_ADMIN_EMAIL",
  "STAGING_DIARY_ADMIN_PASSWORD", "STAGING_DIARY_RESTRICTED_EMAIL", "STAGING_DIARY_RESTRICTED_PASSWORD"];

test("only accepts ready cron-free builds from the dedicated staging project", () => {
  assert.doesNotThrow(() => verifyCandidate(ready, deployment));
  for (const patch of [{ projectId: "prj_production" }, { readyState: "BUILDING" },
    { crons: [{ path: "/api/cron" }] }, { crons: null }, { crons: undefined },
    { autoAssignCustomDomains: true }, { id: "dpl_Different" }, { target: "preview" }]) {
    assert.throws(() => verifyCandidate({ ...ready, ...patch }, deployment));
  }
  assert.throws(() => verifyCandidate(ready, "../unsafe"));
});

test("requires the exact staging alias and deployment before running tests", () => {
  assert.doesNotThrow(() => verifyStagingAlias({ alias: new URL(stagingOrigin).hostname, projectId: project, deploymentId: deployment }, deployment));
  assert.throws(() => verifyStagingAlias({ alias: "booking.bickers.co.uk", projectId: project, deploymentId: deployment }, deployment));
  assert.throws(() => verifyStagingAlias({ alias: new URL(stagingOrigin).hostname, projectId: "prj_production", deploymentId: deployment }, deployment));
  assert.throws(() => verifyStagingAlias({ alias: new URL(stagingOrigin).hostname, projectId: project, deploymentId: "dpl_Different" }, deployment));
});

test("reports only missing credential names and has no live credential fallback", () => {
  assert.throws(() => requireStagingCredentials({ VERCEL_TOKEN: "production-token-placeholder" }), {
    message: /^Missing staging credentials: STAGING_DIARY_VERCEL_TOKEN,/,
  });
  const env = Object.fromEntries(names.map(name => [name, "test-value"]));
  assert.doesNotThrow(() => requireStagingCredentials(env));
  env.STAGING_DIARY_WEB_PASSWORD = "   ";
  assert.throws(() => requireStagingCredentials(env), /Missing staging credentials: STAGING_DIARY_WEB_PASSWORD$/);
});

test("checks the key's Firebase project before any account credential is sent", async t => {
  let projectId = "bickers-booking";
  const read = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.origin, "https://identitytoolkit.googleapis.com");
    assert.equal(url.pathname, "/v1/projects");
    assert.equal(url.searchParams.get("key"), "synthetic-api-key");
    assert.equal(options.redirect, "error");
    assert.equal(options.body, undefined);
    return new Response(JSON.stringify({ projectId }), { status: 200 });
  });
  await assert.rejects(checkFirebaseProject("synthetic-api-key"), /dedicated staging project/);
  projectId = "bickers-stage-20261014";
  await checkFirebaseProject("synthetic-api-key");
  assert.equal(read.mock.calls.length, 2);
});
