/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runner resolves the locked temporary tool install through NODE_PATH */
const path = require("node:path");
const { defineConfig } = require("@playwright/test");
if (
  process.env.GITHUB_ACTIONS !== "true" ||
  !process.env.WAYTA_FOOD_BROWSER_ARTIFACTS
)
  throw new Error("Use the isolated Food Library browser CI job.");
module.exports = defineConfig({
  testDir: __dirname,
  testMatch: "*.spec.cjs",
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 12_000 },
  reporter: [["list"]],
  outputDir: path.join(
    process.env.WAYTA_FOOD_BROWSER_ARTIFACTS,
    "test-results",
  ),
  use: {
    baseURL: "http://127.0.0.1:3001",
    browserName: "chromium",
    viewport: { width: 1440, height: 960 },
    reducedMotion: "reduce",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
