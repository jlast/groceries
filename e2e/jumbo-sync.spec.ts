import { test, expect } from "@playwright/test";

test("basket send shows the refreshed online basket and reports a refused send", async ({ page }) => {
  const origin = "http://127.0.0.1:3100";
  const registration = await page.request.post("/api/auth", { headers: { Origin: origin }, data: { mode: "register", name: "Sync Cook", password: "a-good-long-test-password", invite: "e2e-household-invite" } });
  expect(registration.ok()).toBe(true);
  const state = await (await page.request.get("/api/state")).json();
  const addition = await page.request.post("/api/state", { headers: { Origin: origin }, data: { revision: state.revision, action: { type: "manualItem", item: { name: "Snoeptomaten", amount: 500, unit: "g" } } } });
  expect(addition.ok()).toBe(true);
  let fail = false;
  await page.route("**/api/jumbo", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { connected: true, configured: true, tools: [] } });
    const body = route.request().postDataJSON();
    if (body.operation === "prepareProducts") return route.fulfill({ json: { revision: body.revision, matches: [], total: 1, next_offset: null } });
    expect(body.operation).toBe("syncBasket");
    if (fail) return route.fulfill({ status: 400, json: { error: "Jumbo heeft het aanvullen geweigerd." } });
    return route.fulfill({ json: { added: 1, basket: { id: "active", lines: [
      { id: "tomato", sku: "tomato", title: "Jumbo Snoeptomaten", quantity: 1 },
      { id: "milk", sku: "milk", title: "Jumbo Melk", quantity: 2 },
    ] } } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Bestelling", exact: true }).first().click();
  await page.getByRole("button", { name: /^Boodschappenlijst/ }).click();
  const send = page.getByRole("button", { name: "Naar Jumbo-mandje sturen" });
  await send.click();
  const basket = page.getByRole("list", { name: "Producten in je Jumbo-winkelmandje" });
  await expect(basket).toContainText("Jumbo Snoeptomaten");
  await expect(basket).toContainText("Jumbo Melk");
  fail = true;
  await send.click();
  await expect(page.getByRole("alert").filter({ hasText: "Jumbo heeft het aanvullen geweigerd" })).toBeVisible();
  await expect(basket).toHaveCount(0);
});
