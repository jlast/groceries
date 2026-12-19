import { test, expect } from "@playwright/test";

test("sending to Jumbo reports quantity updates and shows the actual read-back list", async ({ page }) => {
  const origin = "http://127.0.0.1:3100";
  const registration = await page.request.post("/api/auth", { headers: { Origin: origin }, data: { mode: "register", name: "Sync Cook", password: "a-good-long-test-password", invite: "e2e-household-invite" } });
  expect(registration.ok()).toBe(true);
  const state = await (await page.request.get("/api/state")).json();
  const addition = await page.request.post("/api/state", { headers: { Origin: origin }, data: { revision: state.revision, action: { type: "manualItem", item: { name: "Snoeptomaten", amount: 500, unit: "g" } } } });
  expect(addition.ok()).toBe(true);
  const wanted = [
    { id: "tomatoes", term: "Jumbo Snoeptomaten", sku: "tomato", completed: false, product: { sku: "tomato", title: "Jumbo Snoeptomaten", pack_size: "500 g", image: null, price: 249, promo_price: null, is_available: true } },
    { id: "milk", term: "Jumbo Melk", sku: "milk", completed: false, product: { sku: "milk", title: "Jumbo Melk", pack_size: "1 l", image: null, price: 179, promo_price: null, is_available: true } },
  ];
  let list = { isActive: true, items: [...Array.from({ length: 5 }, (_, index) => ({ ...wanted[0], id: `other-${index}`, sku: `other-${index}`, product: { ...wanted[0].product, sku: `other-${index}`, title: `Ander product ${index + 1}` } })), ...wanted] };
  let fail = false;
  await page.route("**/api/jumbo", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { connected: true, configured: true, tools: [] } });
    const operation = route.request().postDataJSON().operation;
    if (operation === "prepareProducts") return route.fulfill({ json: { revision: route.request().postDataJSON().revision, matches: [], total: 2, next_offset: null } });
    if (operation === "list") return route.fulfill({ json: list });
    expect(operation).toBe("syncList");
    if (fail) return route.fulfill({ status: 400, json: { error: "Jumbo heeft niet alle hoeveelheden bevestigd." } });
    await route.fulfill({ json: { status: "ok", products_only: true, activated_first: false, added: [], updated: [], unchanged: wanted, shopping_list: list,
      verification: { checked_at: new Date().toISOString(), source: "jumbo-shopping-list", products: wanted.map((row, index) => ({ sku: row.sku, title: row.product.title, before_present: index === 1, after_present: true, action: index === 1 ? "unchanged" : "added", requirements: [{ name: index ? "Melk" : "Snoeptomaten", amount: index ? 4 : 500, unit: index ? "pcs" : "g" }] })) } } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Boodschappenlijst" }).first().click();
  await page.getByRole("button", { name: "Naar Jumbo-lijst sturen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 producten teruggelezen na verzending" })).toBeVisible();
  const remote = page.locator(".jumbo-confirmed-list");
  await expect(remote.getByRole("heading", { name: "Teruggelezen bij Jumbo" })).toBeVisible();
  const receipt = remote.getByRole("region", { name: "Deze verzending" });
  await expect(receipt.getByText("Jumbo Snoeptomaten", { exact: true })).toBeVisible();
  await expect(receipt.getByText("Jumbo Melk", { exact: true })).toBeVisible();
  await expect(receipt.getByText("Gewenst in Weektable: 4 stuks Melk")).toBeVisible();
  await expect(receipt.locator(".is-confirmed")).toHaveCount(2);
  await receipt.screenshot({ path: "test-results/jumbo-verification.png" });
  await expect(remote.locator(".jumbo-reported-list")).not.toHaveAttribute("open");
  await remote.locator(".jumbo-reported-list summary").click();
  await expect(remote.locator(".jumbo-reported-list li")).toHaveCount(7);
  list = { ...list, items: [wanted[1]] };
  await page.getByRole("button", { name: "Jumbo-lijst bekijken" }).click();
  await expect(receipt.locator(".is-missing")).toHaveCount(1);
  await expect(receipt.locator(".is-confirmed")).toContainText("Jumbo Melk");
  await expect(receipt.locator(".is-missing")).toContainText("Jumbo Snoeptomaten");
  await expect(receipt.locator(".is-missing")).toContainText("Niet bevestigd in de actuele Jumbo-lijst");
  fail = true;
  await page.getByRole("button", { name: "Naar Jumbo-lijst sturen" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "niet alle hoeveelheden bevestigd" })).toBeVisible();
  await expect(remote).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Jumbo-lijst:" })).toHaveCount(0);
});
