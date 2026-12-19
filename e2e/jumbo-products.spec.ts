import { test, expect } from "@playwright/test";

const product = { sku: "tomato-sku", title: "Jumbo Snoeptomaten", pack_size: "500 g", image: null, price: 249, promo_price: 199, is_available: true };
test("choose, remember, send and clear a real Jumbo product for a shopping ingredient", async ({ page }) => {
  const origin = "http://127.0.0.1:3100";
  const registered = await page.request.post("/api/auth", { headers: { Origin: origin }, data: { mode: "register", name: "Product Cook", password: "a-good-long-test-password", invite: "e2e-household-invite" } });
  expect(registered.ok()).toBe(true);
  const before = await (await page.request.get("/api/state")).json();
  const addition = await page.request.post("/api/state", { headers: { Origin: origin }, data: { revision: before.revision, action: { type: "manualItem", item: { name: "Snoeptomaten", amount: 500, unit: "g" } } } });
  expect(addition.ok()).toBe(true);
  let selected = false, offset = 0;
  await page.route("**/api/state", async route => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch(); const data = await response.json();
    await route.fulfill({ json: { ...data, revision: data.revision + offset, jumboProducts: selected ? { "snoeptomaten|g": product } : {} } });
  });
  await page.route("**/api/jumbo", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { connected: true, configured: true, tools: [] } });
    const body = route.request().postDataJSON();
    if (body.operation === "prepareProducts") return route.fulfill({ json: { revision: body.revision, matches: [], total: 1, next_offset: null } });
    if (body.operation === "productOptions") return route.fulfill({ json: { products: [product, { ...product, sku: "unavailable", title: "Ander product", is_available: false }] } });
    if (body.operation === "selectProduct") {
      expect(body.ingredient).toEqual({ name: "Snoeptomaten", unit: "g" });
      expect(body).not.toHaveProperty("price"); expect(body).not.toHaveProperty("title");
      expect([product.sku, null]).toContain(body.sku);
      selected = body.sku !== null; offset++;
      return route.fulfill({ json: { revision: body.revision + 1 } });
    }
    expect(body.operation).toBe("syncBasket"); expect(selected).toBe(true);
    const row = { id: "confirmed", sku: product.sku, title: product.title, quantity: 1 };
    await route.fulfill({ json: { added: 1, basket: { id: "basket", lines: [row] } } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Bestelling", exact: true }).first().click();
  await page.getByRole("button", { name: /^Boodschappenlijst/ }).click();
  const closeAssistant = page.getByRole("button", { name: "Assistent sluiten" });
  if (await closeAssistant.isVisible()) await closeAssistant.click();
  await page.getByRole("button", { name: "Jumbo-product kiezen voor Snoeptomaten", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Jumbo-product kiezen" });
  await expect(dialog.getByRole("button", { name: "Kies Jumbo Snoeptomaten" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Kies Ander product" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Kies Jumbo Snoeptomaten" }).getByText("500 g", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Kies Jumbo Snoeptomaten" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".selected-jumbo-product").filter({ hasText: product.title })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Bestelling", exact: true }).first().click();
  await page.getByRole("button", { name: /^Boodschappenlijst/ }).click();
  await expect(page.locator(".selected-jumbo-product").filter({ hasText: product.title })).toBeVisible();
  await page.getByRole("button", { name: "Naar Jumbo-mandje sturen" }).click();
  await expect(page.getByRole("list", { name: "Producten in je Jumbo-winkelmandje" })).toContainText(product.title);
  await page.setViewportSize({ width: 390, height: 844 });
  if (await closeAssistant.isVisible()) await closeAssistant.click();
  await page.getByRole("button", { name: "Jumbo-product kiezen voor Snoeptomaten", exact: true }).click();
  await expect(dialog.getByText("Gekozen product", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await dialog.screenshot({ path: "test-results/jumbo-product-picker-mobile.png" });
  await dialog.getByRole("button", { name: "Productkeuze vergeten" }).click();
  await expect(page.locator(".selected-jumbo-product")).toHaveCount(0);
});
