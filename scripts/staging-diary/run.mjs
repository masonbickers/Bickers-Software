import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import { checkAlias, checkCandidate, checkFirebaseProject, requireStagingCredentials, stagingOrigin } from "./target.mjs";

const [mode, id, baseline, ...extra] = process.argv.slice(2);
const output = resolve("test-results/staging-diary");
const summary = { deploymentId: id, stagingOrigin, startedAt: new Date().toISOString(), status: "blocked" };
const playwrightReport = resolve(output, "playwright.json");
const expectedChecks = ["PC-658", "PC-659"];

function summarizeChecks(report) {
  const specs = suites => (suites ?? []).flatMap(suite => [...(suite.specs ?? []), ...specs(suite.suites)]);
  const found = specs(report.suites);
  return Object.fromEntries(expectedChecks.map(check => {
    const matching = found.filter(spec => spec.title.startsWith(check + " "));
    const evaluated = matching.flatMap(spec => spec.tests ?? []);
    const passed = evaluated.length === 1 && evaluated[0].status === "expected" &&
      evaluated[0].results?.at(-1)?.status === "passed";
    return [check, passed ? "passed" : evaluated.length ? "failed" : "not_run"];
  }));
}
let phase = "preflight";
try {
  if (!["--promote", "--verify"].includes(mode) || !id || extra.length ||
      (mode === "--promote" ? !/^dpl_[A-Za-z0-9]+$/.test(baseline ?? "") || baseline === id : !!baseline)) {
    throw new Error("Usage: node scripts/staging-diary/run.mjs --verify dpl_ID or --promote dpl_NEW dpl_CURRENT");
  }
  requireStagingCredentials();
  await checkCandidate(id);
  await checkFirebaseProject(process.env.STAGING_DIARY_FIREBASE_API_KEY);
  if (mode === "--promote") {
    phase = "promotion";
    await checkAlias(baseline);
    const result = spawnSync("vercel", [
      "promote", id, "--scope", "aurex-design", "--yes", "--timeout", "60s",
      "--token", process.env.STAGING_DIARY_VERCEL_TOKEN,
    ], { encoding: "utf8", timeout: 75_000 });
    if (result.status !== 0 && result.error?.code !== "ETIMEDOUT") {
      // Provider errors can also be returned after the promotion request was accepted.
      console.warn("Promotion returned an inconclusive result. Checking the stable staging alias.");
    }
    let assigned = false;
    for (let attempt = 0; attempt < 8 && !assigned; attempt++) {
      try {
        await checkAlias(id);
        assigned = true;
      } catch {
        if (attempt < 7) await pause(4000);
      }
    }
    if (!assigned) throw new Error("Could not confirm the candidate on the stable staging alias after promotion.");
  }
  phase = "alias check";
  await checkAlias(id);
  phase = "hosted tests";
  await rm(playwrightReport, { force: true });
  const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
  const result = spawnSync(process.execPath, [cli, "test", "--config=playwright.staging-diary.config.mjs"], {
    stdio: "inherit",
    env: { ...process.env, STAGING_DIARY_DEPLOYMENT_ID: id },
  });
  try {
    summary.checks = summarizeChecks(JSON.parse(await readFile(playwrightReport, "utf8")));
  } catch {
    summary.checks = Object.fromEntries(expectedChecks.map(check => [check, "not_run"]));
  }
  if (result.status !== 0 || Object.values(summary.checks).some(status => status !== "passed")) {
    throw new Error("One or more staging Diary tests failed or did not run.");
  }
  phase = "final alias check";
  await checkAlias(id);
  summary.status = "passed";
  console.log(`Staging Diary tests passed for ${id}.`);
} catch (error) {
  summary.status = phase === "hosted tests" ? "failed" : "blocked";
  summary.phase = phase;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  summary.completedAt = new Date().toISOString();
  await mkdir(output, { recursive: true });
  await writeFile(resolve(output, "deployment-result.json"), JSON.stringify(summary, null, 2) + "\n");
}
