import { defineConfig, devices } from "@playwright/test";

const PORT = 5399;

// The full browser in headless mode; the headless shell is a different build.
const channel = "chromium";
// Other browsers only run the main flow: open an example, compile it, simulate it.
const grep = /fresh checkout/;

export default defineConfig({
  testDir: ".",
  // Not *.test.ts or *.spec.ts, which `vp test` would pick up.
  testMatch: "*.e2e.ts",
  // Each test boots a VM with up to 2 GB of memory.
  workers: 1,
  timeout: 5 * 60_000,
  use: {
    baseURL: `http://localhost:${PORT}`,
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chromium", use: { channel } },
    { name: "safari", use: devices["Desktop Safari"], grep },
    { name: "iphone", use: devices["iPhone 15"], grep },
    { name: "android", use: { ...devices["Pixel 7"], channel }, grep },
  ],
  webServer: {
    command: `pnpm dev --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    timeout: 120_000,
  },
});
