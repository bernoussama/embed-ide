import { expect, test, type Page } from "@playwright/test";

const BOOT_TIMEOUT_MS = 90_000;

async function openFromStartScreen(page: Page, name: RegExp) {
  if (process.env.CI) {
    // Dedicated 4-vCPU CI runners default to half (2 CPUs); use all 4 for heavy board compiles.
    await page.addInitScript(() => {
      localStorage.setItem("embed-ide:unkernel-settings:v1", JSON.stringify({ cpus: 4 }));
    });
  }
  await page.goto("/");
  await page.getByRole("button", { name }).click();
  const verify = page.getByRole("button", { name: "Verify", exact: true });
  await expect(verify).toBeEnabled({ timeout: BOOT_TIMEOUT_MS });
  return verify;
}

test("ESP32 Blink compiles, and an unchanged sketch isn't compiled again", async ({ page }) => {
  test.setTimeout(12 * 60_000);
  const verify = await openFromStartScreen(page, /^Blink on ESP32/);
  await verify.click();
  const result = page.getByText(/Build (SUCCEEDED|FAILED).* in [\d.]+s/);
  await expect(result).toHaveText(/SUCCEEDED/, { timeout: 11 * 60_000 });
  test.info().annotations.push({ type: "first build", description: await result.innerText() });

  await expect(verify).toBeEnabled();
  await verify.click();
  await expect(page.getByText("Nothing changed since the last build")).toBeVisible({
    timeout: 30_000,
  });
});

test("the RP2040-Zero Rust starter compiles to a UF2 file", async ({ page }) => {
  // Under a minute with the build cache image, a quarter of an hour without it.
  test.setTimeout(22 * 60_000);
  const verify = await openFromStartScreen(page, /^Rust on RP2040-Zero/);
  await verify.click();
  await expect(page.getByText(/Built rp2040-zero-blink\.uf2|Build FAILED/)).toContainText("Built", {
    timeout: 20 * 60_000,
  });
});
