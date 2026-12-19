import { test, expect } from "@playwright/test";

const basket = {
  total_product_count: 6, currency: "EUR", subtotal: "35.00", total_to_pay: "30.44",
  lines: [
    { id: "milk", title: "Halfvolle melk 1,5 liter", quantity: 1, unit_price: 179, promo_price: null, line_total: 179, promotions: [] },
    { id: "spread", title: "Plantaardig bakproduct 550 g", quantity: 3, unit_price: 389, promo_price: null, line_total: 1167, promotions: [] },
    { id: "oil", title: "Extra vierge olijfolie 750 ml", quantity: 2, unit_price: 999, promo_price: 749, line_total: 1498, promotions: ["25% korting"] },
  ],
};

test("Jumbo basket displays prices, promotions, refresh, empty and error states on desktop and mobile", async ({ page }) => {
  const registration = await page.request.post("/api/auth", { headers: { Origin: "http://127.0.0.1:3100" }, data: { mode: "register", name: "Basket Cook", password: "a-good-long-test-password", invite: "e2e-household-invite" } });
  expect(registration.ok()).toBe(true);
  let response: unknown = basket;
  let status = 200;
  await page.route("**/api/jumbo", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { connected: true, configured: true, tools: [] } });
    expect(route.request().postDataJSON().operation).toBe("basket");
    await route.fulfill({ status, json: response });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Bestelling", exact: true }).first().click();
  await page.getByRole("button", { name: /^Boodschappenlijst/ }).click();
  const closeAssistant = page.getByRole("button", { name: "Assistent sluiten" });
  if (await closeAssistant.isVisible()) await closeAssistant.click();
  await expect(closeAssistant).not.toBeVisible();
  await page.getByRole("button", { name: "Huidig winkelmandje bekijken" }).click();
  const panel = page.getByRole("region", { name: "Je Jumbo-winkelmandje" });
  await expect(panel.getByText("3 verschillende producten · 6 artikelen")).toBeVisible();
  await expect(panel.getByText("Halfvolle melk 1,5 liter")).toBeVisible();
  await expect(panel.getByLabel("Aantal: 3")).toBeVisible();
  await expect(panel.getByText("25% korting", { exact: true })).toBeVisible();
  await expect(panel.locator("del")).toHaveText(/9,99/);
  await expect(panel.getByRole("definition").filter({ hasText: /30,44/ })).toBeVisible();
  await expect(panel.getByRole("definition").filter({ hasText: /28,44/ })).toBeVisible();
  await expect(page.getByText('"unit_price"', { exact: false })).toHaveCount(0);
  response = { ...basket, total_product_count: 7, lines: [{ ...basket.lines[0], quantity: 2, line_total: 358 }, ...basket.lines.slice(1)] };
  await panel.getByRole("button", { name: "Winkelmandje vernieuwen" }).click();
  await expect(panel.getByText("3 verschillende producten · 7 artikelen")).toBeVisible();
  await panel.screenshot({ path: "test-results/jumbo-basket-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await panel.screenshot({ path: "test-results/jumbo-basket-mobile.png" });
  response = { id: null, lines: [], total_product_count: 0, subtotal: null, total_to_pay: null, currency: null };
  await panel.getByRole("button", { name: "Winkelmandje vernieuwen" }).click();
  await expect(panel.getByText("Je winkelmandje is nog leeg.")).toBeVisible();
  response = { error: "Jumbo is tijdelijk niet bereikbaar." }; status = 502;
  await panel.getByRole("button", { name: "Winkelmandje vernieuwen" }).click();
  await expect(panel.getByRole("alert")).toHaveText("Jumbo is tijdelijk niet bereikbaar.");
  await page.getByRole("navigation").last().getByRole("button", { name: "Recepten", exact: true }).click();
  await expect(page.getByPlaceholder("Zoek recepten…")).toBeVisible();
  await page.locator(".collection-toolbar").screenshot({ path: "test-results/recipe-search-mobile.png" });
});
