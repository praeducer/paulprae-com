import { defineConfig, devices } from "@playwright/test";

const isCI = !!process.env.CI;
// Keep default suite fast/stable; run multi-browser matrix on demand.
const runFullMatrix = process.env.PW_FULL_MATRIX === "1";
const port = process.env.PW_PORT ?? "3011";
// BASE_URL lets you run smoke tests against a live deployment without a local server.
// Example: BASE_URL=https://paulprae-com-git-feat-interview-booking-cta-praeducers-projects.vercel.app npx playwright test
// Example: BASE_URL=https://paulprae.com npx playwright test
const baseURL = process.env.BASE_URL ?? `http://localhost:${port}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: isCI,
  // No CI retries: a flaky test must fail loudly and be fixed, not hidden.
  retries: 0,
  workers: isCI ? 1 : undefined,
  reporter: isCI ? [["list"], ["html", { open: "never" }]] : "html",
  outputDir: "test-results/playwright",
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: runFullMatrix
    ? [
        {
          name: "chromium",
          use: { ...devices["Desktop Chrome"] },
        },
        {
          name: "firefox",
          use: { ...devices["Desktop Firefox"] },
        },
        {
          name: "webkit",
          use: { ...devices["Desktop Safari"] },
        },
        {
          name: "mobile-chrome",
          use: { ...devices["Pixel 5"] },
        },
      ]
    : [
        {
          name: "chromium",
          use: { ...devices["Desktop Chrome"] },
        },
      ],
  // Skip local webServer when BASE_URL points to a live deployment.
  webServer: process.env.BASE_URL
    ? undefined
    : {
        // Use production server for E2E stability.
        // Turbopack dev-mode startup has shown intermittent panics in CI/local.
        // PW_SKIP_BUILD=1 reuses an existing .next build (CI builds once earlier).
        command: `${process.env.PW_SKIP_BUILD === "1" ? "" : "npm run build && "}npm run start -- --port ${port}`,
        url: baseURL,
        reuseExistingServer: !isCI,
        timeout: 240_000,
      },
});
