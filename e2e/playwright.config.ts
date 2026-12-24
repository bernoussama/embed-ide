import { defineConfig } from "@playwright/test";

const PORT = 5399;

export default defineConfig({
  testDir: ".",
  // Not *.test.ts or *.spec.ts, which `vp test` would pick up.
  testMatch: "*.e2e.ts",
  // Each test boots a VM with up to 2 GB of memory.
  workers: 1,
  timeout: 5 * 60_000,
  use: {
    baseURL: `http://localhost:${PORT}`,
    // The full browser in headless mode; the headless shell is a different build.
    channel: "chromium",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: `pnpm dev --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    timeout: 120_000,
  },
});
