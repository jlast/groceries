import { expect, test } from "@playwright/test";

test("each member manages only their own email preferences, also on mobile", async ({ page, browser }) => {
  const origin = "http://127.0.0.1:3100", headers = { Origin: origin };
  expect((await page.request.get("/api/notifications")).status()).toBe(401);
  expect((await page.request.post("/api/auth", { headers, data: { mode: "register", name: "Mail Cook", password: "a-good-long-test-password", invite: "e2e-household-invite" } })).ok()).toBe(true);
  await page.goto("/?tab=household");
  const panel = page.getByRole("region", { name: "Persoonlijke e-mailmeldingen" });
  await expect(panel.getByLabel("E-mailmeldingen ontvangen", { exact: true })).not.toBeChecked();
  await panel.getByLabel("Jouw e-mailadres").fill("cook@example.com");
  await panel.getByLabel("E-mailmeldingen ontvangen", { exact: true }).check();
  await panel.getByLabel("Je weekmenu staat klaar", { exact: true }).uncheck();
  await panel.getByLabel("Bestelherinnering vóór de bezorgdag").selectOption("2");
  await panel.getByLabel("Tijdstip bestelherinnering").fill("16:45");
  await panel.getByRole("button", { name: "E-mailvoorkeuren opslaan" }).click();
  await expect(panel.getByRole("status")).toHaveText("Je persoonlijke e-mailvoorkeuren zijn opgeslagen.");
  const first = await (await page.request.get("/api/notifications")).json();
  expect(first.preferences.email).toBe("cook@example.com"); expect(first.preferences.categories.menu_ready).toBe(false);
  expect(first.preferences.reminderDaysBefore).toBe(2); expect(first.preferences.reminderTime).toBe("16:45");
  expect((await page.request.post("/api/notifications", { data: first.preferences })).status()).toBe(400);
  const second = await browser.newContext({ baseURL: origin, viewport: { width: 390, height: 844 } });
  try {
    expect((await second.request.post("/api/auth", { headers, data: { mode: "register", name: "Other Mail Cook", password: "a-good-long-test-password", invite: "e2e-household-invite" } })).ok()).toBe(true);
    const otherPage = await second.newPage(); await otherPage.goto("/?tab=household");
    const otherPanel = otherPage.getByRole("region", { name: "Persoonlijke e-mailmeldingen" });
    await expect(otherPanel.getByLabel("Jouw e-mailadres")).toHaveValue("");
    await otherPanel.getByLabel("Jouw e-mailadres").fill("other@example.com");
    await otherPanel.getByLabel("E-mailmeldingen ontvangen", { exact: true }).check();
    await otherPanel.getByRole("button", { name: "E-mailvoorkeuren opslaan" }).click();
    await expect(otherPanel.getByRole("status")).toHaveText("Je persoonlijke e-mailvoorkeuren zijn opgeslagen.");
    const other = await (await second.request.get("/api/notifications")).json();
    expect(other.preferences.email).toBe("other@example.com"); expect(other.preferences.categories.menu_ready).toBe(true);
    const firstMember = (await (await page.request.get("/api/state")).json()).member;
    expect((await second.request.post("/api/notifications", { headers, data: { ...other.preferences, enabled: false, memberId: firstMember.id } })).ok()).toBe(true);
    expect((await (await page.request.get("/api/notifications")).json()).preferences.enabled).toBe(true);
    await otherPage.reload(); await expect(otherPage.getByLabel("E-mailmeldingen ontvangen", { exact: true })).not.toBeChecked();
    await otherPage.getByLabel("E-mailmeldingen ontvangen", { exact: true }).check();
    for (const width of [390, 320]) {
      await otherPage.setViewportSize({ width, height: 844 });
      expect(await otherPanel.getByLabel("Tijdstip bestelherinnering").evaluate(input => {
        const fieldset = input.closest("fieldset")!.getBoundingClientRect();
        const field = input.getBoundingClientRect();
        return field.left >= fieldset.left && field.right <= fieldset.right;
      })).toBe(true);
    }
    await otherPanel.screenshot({ path: "test-results/notification-settings-mobile.png" });
    expect(await otherPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally { await second.close(); }
  await page.reload();
  await expect(page.getByLabel("Jouw e-mailadres")).toHaveValue("cook@example.com");
  await expect(page.getByLabel("Je weekmenu staat klaar", { exact: true })).not.toBeChecked();
});
