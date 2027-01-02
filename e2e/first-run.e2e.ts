import { expect, test, type Page } from "@playwright/test";

const BOOT_TIMEOUT_MS = 90_000;
const BUILD_TIMEOUT_MS = 180_000;

/** Adds a first line to the open sketch, so that its prebuilt program no longer applies. */
async function editSketch(page: Page) {
  await page.locator(".monaco-editor .view-lines").click({ position: { x: 1, y: 5 } });
  await page.keyboard.type("// edited\n");
  await expect(page.locator(".monaco-editor .view-line", { hasText: "// edited" })).toBeVisible();
}

test("a fresh checkout boots, compiles an example and runs it in the simulator", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Traffic light/ }).click();

  await editSketch(page);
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

test("an unedited example runs at once, and an edited one is built first", async ({ page }) => {
  test.setTimeout(60_000);
  // No build tools at all: the prebuilt program must not need them.
  await page.route("**/distros/**", (route) => route.abort("internetdisconnected"));
  await page.goto("/");
  await page.getByRole("button", { name: /^Traffic light/ }).click();

  const run = page.getByRole("button", { name: "Run in Simulator" });
  await expect(run).toBeEnabled({ timeout: 15_000 });
  const serialLog = page.locator("pre", { hasText: "--- Simulator:" });
  await expect(serialLog).toHaveCount(0); // Nothing starts on its own.
  await run.click();
  await expect(serialLog).toContainText("Traffic light ready", { timeout: 15_000 });

  await page.getByRole("button", { name: "Build Output" }).click();
  await expect(run).toBeVisible();
  await editSketch(page);
  await expect(run).toBeHidden();
});

test("a failed image download explains itself and Retry recovers", async ({ page }) => {
  await page.route("**/distros/**", (route) => route.abort("internetdisconnected"));
  await page.goto("/");
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Check your connection", { timeout: BOOT_TIMEOUT_MS });

  await page.unroute("**/distros/**");
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("Build tools ready")).toBeVisible({ timeout: BOOT_TIMEOUT_MS });
});
