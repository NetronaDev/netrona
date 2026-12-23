import { defineConfig } from "@playwright/test";
import { RPC } from "./rpc";

const PORT = 3222;

export default defineConfig({
  testDir: ".",
  testMatch: "*.e2e.ts",
  globalSetup: "./setup.ts",
  // one worker: the fork serves state for a few minutes only, and one server is enough
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 30_000 },
  reporter: [["list"]],
  outputDir: "../test-results",
  use: {
    baseURL: `http://localhost:${PORT}`,
    // an installed browser, so nothing has to be downloaded; set E2E_BROWSER to use another channel
    channel: process.env.E2E_BROWSER ?? (process.platform === "win32" ? "msedge" : "chrome"),
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
    { name: "mobile", use: { viewport: { width: 375, height: 812 }, hasTouch: true } },
  ],
  webServer: { command: `node serve.mjs ${PORT} ${RPC}`, url: `http://localhost:${PORT}/robots.txt`, timeout: 600_000, reuseExistingServer: false },
});
