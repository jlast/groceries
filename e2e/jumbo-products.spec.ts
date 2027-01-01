import { test, expect } from "@playwright/test";

const product = { sku: "tomato-sku", title: "Jumbo Snoeptomaten", pack_size: "500 g", image: "https://images.jumbo.com/test-tomato.png", price: 249, promo_price: 199, is_available: true };
const thumbnail = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0uUAAAAASUVORK5CYII=", "base64");
test("choose, remember, send and clear a real Jumbo product for a shopping ingredient", async ({ page }) => {
  const origin = "http://127.0.0.1:3100";
  const registered = await page.request.post("/api/auth", { headers: { Origin: origin }, data: { mode: "register", name: "Product Cook", password: "a-good-long-test-password", invite: "e2e-household-invite" } });
  expect(registered.ok()).toBe(true);
  const before = await (await page.request.get("/api/state")).json();
  const addition = await page.request.post("/api/state", { headers: { Origin: origin }, data: { revision: before.revision, action: { type: "manualItem", item: { name: "Snoeptomaten", amount: 500, unit: "g" } } } });
  expect(addition.ok()).toBe(true);
  await page.route(product.image, route => route.fulfill({ contentType: "image/png", body: thumbnail }));
  let selected = false, offset = 0;
  await page.route("**/api/state", async route => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch(); const data = await response.json();
    await route.fulfill({ json: { ...data, revision: data.revision + offset, jumboProducts: selected ? { "snoeptomaat|g": product } : {} } });
  });
  await page.route("**/api/jumbo", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { connected: true, configured: true, tools: [] } });
    const body = route.request().postDataJSON();
    if (body.operation === "prepareProducts") return route.fulfill({ json: { revision: body.revision, matches: [], total: 1, next_offset: null } });
    if (body.operation === "productOptions") return route.fulfill({ json: { products: [product, { ...product, sku: "unavailable", title: "Jumbo Snoeptomaten 250 g", is_available: false }] } });
    if (body.operation === "selectProduct") {
      expect(body.ingredient).toEqual({ name: "Snoeptomaten", unit: "g" });
      expect(body).not.toHaveProperty("price"); expect(body).not.toHaveProperty("title");
      expect([product.sku, null]).toContain(body.sku);
      selected = body.sku !== null; offset++;
      return route.fulfill({ json: { revision: body.revision + 1 } });
    }
    expect(body.operation).toBe("syncBasket"); expect(selected).toBe(true);
    const row = { id: "confirmed", sku: product.sku, title: product.title, quantity: 1, image: product.image };
    await route.fulfill({ json: { added: 1, basket: { id: "basket", lines: [row] } } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Bestelling", exact: true }).first().click();
  await page.getByRole("button", { name: /^Boodschappenlijst/ }).click();
  const closeAssistant = page.getByRole("button", { name: "Assistent sluiten" });
  if (await closeAssistant.isVisible()) await closeAssistant.click();
  await page.getByRole("button", { name: "Jumbo-product kiezen voor Snoeptomaten", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Jumbo-product kiezen" });
  const tomatoChoice = dialog.getByRole("button", { name: "Kies Jumbo Snoeptomaten", exact: true });
  await expect(tomatoChoice).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Kies Jumbo Snoeptomaten 250 g", exact: true })).toBeDisabled();
  await expect(tomatoChoice.getByText("500 g", { exact: true })).toBeVisible();
  await expect.poll(() => tomatoChoice.locator("img")
    .evaluate(img => img instanceof HTMLImageElement && img.naturalWidth > 0)).toBe(true);
  await tomatoChoice.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".selected-jumbo-product").filter({ hasText: product.title })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Bestelling", exact: true }).first().click();
  await page.getByRole("button", { name: /^Boodschappenlijst/ }).click();
  await expect(page.locator(".selected-jumbo-product").filter({ hasText: product.title })).toBeVisible();
  await page.getByRole("button", { name: "Naar Jumbo-mandje sturen" }).click();
  await expect(page.getByRole("list", { name: "Producten in je Jumbo-winkelmandje" })).toContainText(product.title);
  await expect(page.getByRole("list", { name: "Producten in je Jumbo-winkelmandje" }).locator("img")).toHaveAttribute("src", product.image);
  await page.setViewportSize({ width: 390, height: 844 });
  if (await closeAssistant.isVisible()) await closeAssistant.click();
  await page.getByRole("button", { name: "Jumbo-product kiezen voor Snoeptomaten", exact: true }).click();
  await expect(dialog.getByText("Gekozen product", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await dialog.screenshot({ path: "test-results/jumbo-product-picker-mobile.png" });
  await dialog.getByRole("button", { name: "Productkeuze vergeten" }).click();
  await expect(page.locator(".selected-jumbo-product")).toHaveCount(0);
});

test("Jumbo search starts with the right ingredient and keeps deliberate alternatives searchable", async ({ page }) => {
  const headers = { Origin: "http://127.0.0.1:3100" };
  const registered = await page.request.post("/api/auth", {
    headers, data: { mode: "register", name: "Jumbo Fruit Cook", password: "a-good-long-test-password", invite: "e2e-household-invite" },
  });
  expect(registered.ok()).toBe(true);
  const state = await (await page.request.get("/api/state")).json();
  const added = await page.request.post("/api/state", {
    headers, data: { revision: state.revision, action: { type: "manualItem", item: { name: "Aardbeien", amount: 250, unit: "g" } } },
  });
  expect(added.ok()).toBe(true);
  const mix = { ...product, sku: "mix", title: "Dr. Oetker Kwarktaart Aardbeismaak Bakmix 440 g", pack_size: "440 g", image: null };
  await page.route("**/api/jumbo", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { connected: true, configured: true, tools: [] } });
    const body = route.request().postDataJSON();
    expect(body.operation).toBe("productOptions");
    const fruits = [
      { ...mix, sku: "large", title: "Jumbo Nederlandse Aardbeien 400 g", pack_size: "400 g", price: 599, promo_price: null },
      { ...mix, sku: "frozen", title: "Jumbo Vriesverse Aardbeien 750 g", pack_size: "750 g", price: 339, promo_price: null },
      { ...mix, sku: "small", title: "Jumbo Nederlandse Aardbeien 250 g", pack_size: "250 g", price: 399, promo_price: null },
    ];
    return route.fulfill({ json: { products: body.query === "Bakmix" ? [mix] : [mix, ...fruits] } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Bestelling", exact: true }).first().click();
  await page.getByRole("button", { name: /^Boodschappenlijst/ }).click();
  await page.getByRole("button", { name: "Jumbo-product kiezen voor Aardbeien", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Jumbo-product kiezen", exact: true });
  const options = picker.getByRole("button", { name: /^Kies / });
  await expect(options).toHaveCount(3);
  await expect(options.nth(0)).toHaveAttribute("aria-label", "Kies Jumbo Nederlandse Aardbeien 250 g");
  await expect(options.nth(1)).toHaveAttribute("aria-label", "Kies Jumbo Nederlandse Aardbeien 400 g");
  await expect(options.nth(2)).toContainText("Alternatief");
  await picker.getByRole("textbox", { name: "Jumbo-product zoeken" }).fill("Bakmix");
  await picker.getByRole("button", { name: "Zoeken", exact: true }).click();
  await expect(picker.getByRole("button", { name: `Kies ${mix.title}` })).toBeVisible();
});

test("recipe preselection shows catalogue photos before ordering and offers manual review on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const registered = await page.request.post("/api/auth", {
    headers: { Origin: "http://127.0.0.1:3100" },
    data: { mode: "register", name: "Recipe Product Cook", password: "a-good-long-test-password", invite: "e2e-household-invite" },
  });
  expect(registered.ok()).toBe(true);
  const milk = { ...product, sku: "milk", title: "Jumbo Halfvolle Melk", pack_size: "1 l", image: null };
  await page.route(product.image, route => route.fulfill({ contentType: "image/png", body: thumbnail }));
  await page.route("**/api/jumbo", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { connected: true, configured: true, tools: ["jumbo_search_catalog"] } });
    const body = route.request().postDataJSON();
    expect(body.operation).toBe("recipeSuggestions");
    expect(body.recipeId).toBeTruthy();
    return route.fulfill({ json: { matches: [
      { key: "snoeptomaat|g", ingredient: { name: "Snoeptomaat", amount: 500, unit: "g" }, candidates: [product], selected: product, reason: "Automatisch gekozen" },
      { key: "melk|ml", ingredient: { name: "Melk", amount: 250, unit: "ml" }, candidates: [milk], selected: null, reason: "Welke melk bedoel je?" },
    ] } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Recepten", exact: true }).click();
  await page.getByRole("button", { name: /^Meer opties voor/ }).first().click();
  await page.getByRole("button", { name: "Jumbo-producten", exact: true }).click();
  const recipes = page.getByRole("dialog", { name: "Jumbo-producten", exact: true });
  await expect(recipes.getByText("Nog 1 product te kiezen.")).toBeVisible();
  await expect(recipes.getByRole("button", { name: "Jumbo-product wijzigen voor Snoeptomaat" }).locator("img")).toHaveAttribute("src", product.image);
  expect(await recipes.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
  await recipes.getByRole("button", { name: "Jumbo-product kiezen voor Melk" }).click();
  const picker = page.getByRole("dialog", { name: "Jumbo-product kiezen", exact: true });
  await expect(picker.getByRole("button", { name: "Kies Jumbo Halfvolle Melk" })).toBeVisible();
  await picker.getByRole("button", { name: "Venster sluiten" }).click();
  await expect(recipes.getByText(product.title)).toBeVisible();
});
