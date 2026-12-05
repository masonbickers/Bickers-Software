import { defineConfig } from "@playwright/test";
import { stagingOrigin } from "./scripts/staging-diary/target.mjs";

export default defineConfig({
  testDir: "./tests/staging",
  testMatch: "work-diary.spec.mjs",
  workers: 1,
  retries: 0,
  timeout: 150_000,
  reporter: [["line"], ["json", { outputFile: "test-results/staging-diary/playwright.json" }]],
  outputDir: "test-results/staging-diary/artifacts",
  use: { baseURL: stagingOrigin, trace: "off", video: "off", screenshot: "off" },
});
