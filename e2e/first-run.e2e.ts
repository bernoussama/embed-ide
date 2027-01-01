import { expect, test } from "@playwright/test";

const BOOT_TIMEOUT_MS = 90_000;
const BUILD_TIMEOUT_MS = 180_000;

test("a fresh checkout boots, compiles an example and runs it in the simulator", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Traffic light/ }).click();

  const verify = page.getByRole("button", { name: "Verify", exact: true });
  await expect(verify).toBeEnabled({ timeout: BOOT_TIMEOUT_MS });
  await verify.click();
  await expect(page.getByText(/Build (SUCCEEDED|FAILED)/)).toContainText("SUCCEEDED", {
    timeout: BUILD_TIMEOUT_MS,
  });

  await page.getByRole("button", { name: "Run in Simulator" }).click();
  // Printed by the running sketch. Scoped to the serial log because the editor shows the same text.
  const serialLog = page.locator("pre", { hasText: "--- Simulator:" });
  await expect(serialLog).toContainText("Traffic light ready", { timeout: 30_000 });
});

test("a failed image download explains itself and Retry recovers", async ({ page }) => {
  await page.route("**/distros/**", (route) => route.abort("internetdisconnected"));
  await page.goto("/");
  // Monaco adds its own empty alert regions, so match the one with the error.
  const alert = page.getByRole("alert").filter({ hasText: "Check your connection" }).first();
  await expect(alert).toContainText("Check your connection", { timeout: BOOT_TIMEOUT_MS });

  await page.unroute("**/distros/**");
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("Build tools ready")).toBeVisible({ timeout: BOOT_TIMEOUT_MS });
});
