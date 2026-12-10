import { defineConfig } from "@playwright/test";
import type { ScuttleOptions } from "./e2e/helpers/scuttleFixture.ts";

const CI = process.env["CI"] !== undefined && process.env["CI"] !== "";
const chromiumPath = process.env["SCUTTLE_CHROMIUM_PATH"];

export default defineConfig<ScuttleOptions>({
  testDir: "./e2e/tests",
  fullyParallel: true,
  forbidOnly: CI,
  workers: CI ? 2 : 4,
  retries: CI ? 1 : 0,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    browserName: "chromium",
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    ...(chromiumPath === undefined || chromiumPath === ""
      ? {}
      : { launchOptions: { executablePath: chromiumPath } }),
  },
  projects: [
    { name: "web-dev", use: { webMode: "vite" } },
    { name: "web-prod", use: { webMode: "dist" } },
  ],
});
