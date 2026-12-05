export const stagingOrigin = "https://bickers-office-security-staging.vercel.app";
export const stagingProject = "prj_A9Mn64OAgcz1baC3YpzGTZIBHykt";
export const stagingFirebase = "bickers-stage-20261014";
export const stagingCompany = "bickers-action";
const team = "team_Rcws5s2yZWIDGvCCAmsuvjml";

const required = [
  "STAGING_DIARY_VERCEL_TOKEN", "STAGING_DIARY_VERCEL_BYPASS",
  "STAGING_DIARY_WEB_EMAIL", "STAGING_DIARY_WEB_PASSWORD", "STAGING_DIARY_FIREBASE_API_KEY",
  "STAGING_DIARY_ADMIN_EMAIL", "STAGING_DIARY_ADMIN_PASSWORD",
  "STAGING_DIARY_RESTRICTED_EMAIL", "STAGING_DIARY_RESTRICTED_PASSWORD",
];

export function requireStagingCredentials(env = process.env) {
  const missing = required.filter(name => !env[name]?.trim());
  if (missing.length) throw new Error(`Missing staging credentials: ${missing.join(", ")}`);
}

export function verifyCandidate(deployment, id) {
  if (!/^dpl_[A-Za-z0-9]+$/.test(id) || deployment?.id !== id ||
      deployment.projectId !== stagingProject || deployment.readyState !== "READY" ||
      deployment.target !== "production" || deployment.autoAssignCustomDomains !== false ||
      !Array.isArray(deployment.crons) || deployment.crons.length !== 0) {
    throw new Error("Expected the named READY deployment in the dedicated, cron-free staging project.");
  }
}

export function verifyStagingAlias(alias, id) {
  if (alias?.alias !== new URL(stagingOrigin).hostname ||
      alias.projectId !== stagingProject || alias.deploymentId !== id) {
    throw new Error("The stable staging hostname is serving a different deployment.");
  }
}

async function provider(path) {
  const url = new URL(path, "https://api.vercel.com");
  url.searchParams.set("teamId", team);
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${process.env.STAGING_DIARY_VERCEL_TOKEN}` },
    redirect: "error", signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Staging deployment lookup failed (HTTP ${response.status}).`);
  return response.json();
}

export async function checkCandidate(id) {
  if (!/^dpl_[A-Za-z0-9]+$/.test(id)) throw new Error("Supply a Vercel staging deployment ID.");
  const [deployment, project] = await Promise.all([
    provider(`/v13/deployments/${id}`),
    provider(`/v9/projects/${stagingProject}`),
  ]);
  verifyCandidate(deployment, id);
  if (project.id !== stagingProject || project.ssoProtection?.deploymentType !== "all") {
    throw new Error("Expected Deployment Protection on every deployment of the dedicated staging project.");
  }
}

export async function checkAlias(id) {
  const host = new URL(stagingOrigin).hostname;
  verifyStagingAlias(await provider(`/v4/aliases/${host}`), id);
}

export async function checkFirebaseProject(apiKey) {
  const url = new URL("https://identitytoolkit.googleapis.com/v1/projects");
  url.searchParams.set("key", apiKey);
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!response.ok || (await response.json()).projectId !== stagingFirebase) {
    throw new Error("The Firebase Web API key did not resolve to the dedicated staging project.");
  }
}
