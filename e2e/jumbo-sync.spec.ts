import { test, expect } from "@playwright/test";

test("sending to Jumbo reports quantity updates and shows the actual read-back list", async ({ page }) => {
  const origin = "http://127.0.0.1:3100";
  const registration = await page.request.post("/api/auth", { headers: { Origin: origin }, data: { mode: "register", name: "Sync Cook", password: "a-good-long-test-password", invite: "e2e-household-invite" } });
  expect(registration.ok()).toBe(true);
  const state = await (await page.request.get("/api/state")).json();
  const addition = await page.request.post("/api/state", { headers: { Origin: origin }, data: { revision: state.revision, action: { type: "manualItem", item: { name: "Snoeptomaten", amount: 500, unit: "g" } } } });
  expect(addition.ok()).toBe(true);
  let list = { isActive: true, items: [
    { id: "tomatoes", term: "", sku: "tomato", completed: false, product: { sku: "tomato", title: "Jumbo Snoeptomaten", pack_size: "500 g", image: null, price: 249, promo_price: null, is_available: true } },
    { id: "milk", term: "", sku: "milk", completed: false, product: { sku: "milk", title: "Jumbo Melk", pack_size: "1 l", image: null, price: 179, promo_price: null, is_available: true } },
  ] };
  let fail = false;
  await page.route("**/api/jumbo", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { connected: true, configured: true, tools: [] } });
    const operation = route.request().postDataJSON().operation;
    if (operation === "prepareProducts") return route.fulfill({ json: { revision: route.request().postDataJSON().revision, matches: [], total: 2, next_offset: null } });
    if (operation === "list") return route.fulfill({ json: list });
    expect(operation).toBe("syncList");
    if (fail) return route.fulfill({ status: 400, json: { error: "Jumbo heeft niet alle hoeveelheden bevestigd." } });
    await route.fulfill({ json: { status: "ok", products_only: true, activated_first: false, added: [list.items[0]], updated: [list.items[1]], unchanged: [], shopping_list: list } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Boodschappenlijst" }).first().click();
  await page.getByRole("button", { name: "Naar Jumbo-lijst sturen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "1 toegevoegd · 1 bijgewerkt" })).toBeVisible();
  const remote = page.locator(".jumbo-confirmed-list");
  await expect(remote.getByRole("heading", { name: "Teruggelezen bij Jumbo" })).toBeVisible();
  await expect(remote.getByText("Jumbo Snoeptomaten", { exact: true })).toBeVisible();
  await expect(remote.getByText("Jumbo Melk", { exact: true })).toBeVisible();
  list = { ...list, items: [list.items[1]] };
  await page.getByRole("button", { name: "Jumbo-lijst bekijken" }).click();
  await expect(remote.getByText("Jumbo Snoeptomaten", { exact: true })).toHaveCount(0);
  fail = true;
  await page.getByRole("button", { name: "Naar Jumbo-lijst sturen" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "niet alle hoeveelheden bevestigd" })).toBeVisible();
  await expect(remote).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Jumbo-lijst:" })).toHaveCount(0);
});
