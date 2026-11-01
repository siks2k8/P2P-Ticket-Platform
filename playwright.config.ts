import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/e2e", fullyParallel: false, workers: 1, timeout: 90000,
  expect: { timeout: 20000 },
  use: { baseURL: process.env.E2E_ORIGIN ?? "http://localhost:3000", viewport: { width: 1440, height: 1024 }, trace: "retain-on-failure", screenshot: "only-on-failure" },
  reporter: [["list"], ["html", { open: "never" }]],
});
