# Promote and verify a staging deployment

Use the **Release staging and verify Work Diary** GitHub Actions workflow after a reviewed staging candidate has reached READY. Supply the candidate and the current stable staging deployment IDs. The workflow checks both IDs before assigning the staging alias and runs the signed-in Diary suite as part of the same job. Use the workflow's verify operation to rerun tests on the already serving staging deployment. The job result is tied to that deployment and the staging alias is checked again after testing.

The same path is available from an operator checkout with the Vercel CLI and Playwright installed.

```bash
node scripts/staging-diary/run.mjs --promote dpl_CANDIDATE dpl_CURRENT
node scripts/staging-diary/run.mjs --verify dpl_CURRENT
```

Configure the protected GitHub `staging` environment or an authorized operator secret store with the `STAGING_DIARY_*` inputs listed in the workflow. Use a staging-scoped Vercel identity with permission to promote the dedicated project, its Deployment Protection automation secret, a synthetic staging Clerk web account, the staging Firebase Web API key, and two canonical synthetic Firebase password accounts. Both Firebase accounts must be linked to the staging company, have active app-password access and use their canonical staging Firebase identity. The admin must have a company-admin role, and the restricted test account must have an active non-admin role. The runner verifies the public API key resolves to the staging Firebase project before sending the test passwords. The operator command requires those same environment variables. Store values only in the secret store.

PC-658 creates uniquely labelled overlapping notes in staging, opens two editors, tests stale-write rejection and readback, then removes only that run's fixtures. PC-659 tests the real deployed endpoint with anonymous, authorized, and restricted requests, including a collection allowlist and company scope. The focused local Diary fixtures exercise listener failure and recovery separately. Stage the candidate through this workflow or its operator command so every promotion uses the same guard and tests. Direct Vercel promotions outside this path do not dispatch the workflow.

Review the small deployment result artifact before recording release evidence. Browser traces and screenshots are disabled because staging includes mirrored business records.
