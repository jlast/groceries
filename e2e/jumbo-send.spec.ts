import { test, expect } from "@playwright/test";
const tomato = { sku: "tomato", title: "Jumbo Snoeptomaten", pack_size: "500 g", image: null, price: 199, promo_price: null, is_available: true };
const milk = { ...tomato, sku: "milk", title: "Jumbo Halfvolle Melk", pack_size: "1 l", price: 179 };

for (const cancel of [false, true]) test(cancel ? "cancelling an uncertain match sends no products" : "send automatically matches products and asks only for the uncertain milk choice", async ({ page }) => {
  const registered = await page.request.post("/api/auth", { headers: { Origin: "http://127.0.0.1:3100" }, data: { mode: "register", name: cancel ? "Cancel Match Cook" : "Match Cook", password: "a-good-long-test-password", invite: "e2e-household-invite" } });
  expect(registered.ok()).toBe(true);
  let prepared = false, chosen = false, sent = 0;
  await page.route("**/api/state", async route => {
    const data = await (await route.fetch()).json();
    await route.fulfill({ json: { ...data, revision: data.revision + (prepared ? 1 : 0) + (chosen ? 1 : 0), meals: [], checked: {},
      manualItems: [{ id: "milk-flow", name: "Melk", amount: 1000, unit: "ml", manual: true, completed: false, sources: [] }, { id: "tomato-flow", name: "Snoeptomaten", amount: 500, unit: "g", manual: true, completed: false, sources: [] }],
      jumboProducts: { ...(prepared ? { "snoeptomaten|g": tomato } : {}), ...(chosen ? { "melk|ml": milk } : {}) } } });
  });
  await page.route("**/api/jumbo", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { connected: true, configured: true, tools: [] } });
    const body = route.request().postDataJSON();
    if (body.operation === "prepareProducts") {
      prepared = true;
      return route.fulfill({ json: { revision: body.revision + 1, total: 2, next_offset: null, matches: [
        { key: "snoeptomaten|g", ingredient: { name: "Snoeptomaten", amount: 500, unit: "g" }, selected: tomato, candidates: [tomato], reason: "Eenduidig" },
        { key: "melk|ml", ingredient: { name: "Melk", amount: 1000, unit: "ml" }, selected: null, candidates: [milk, { ...milk, sku: "full", title: "Jumbo Volle Melk" }], reason: "Welke melkvariant bedoel je?" },
      ] } });
    }
    if (body.operation === "selectProduct") { expect(body.sku).toBe("milk"); chosen = true; return route.fulfill({ json: { revision: body.revision + 1 } }); }
    expect(body.operation).toBe("syncBasket"); expect(chosen).toBe(true); sent++;
    const lines = [tomato, milk].map(product => ({ id: product.sku, sku: product.sku, title: product.title, quantity: 1 }));
    await route.fulfill({ json: { added: 2, basket: { id: "basket", lines } } });
  });
  await page.goto("/"); await page.getByRole("button", { name: "Bestelling", exact: true }).first().click();
  await page.getByRole("button", { name: /^Boodschappenlijst/ }).click();
  const send = page.getByRole("button", { name: "Naar Jumbo-mandje sturen" });
  if (!cancel) {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(send).toBeInViewport();
      const picker = page.locator(".date-navigator");
      await expect(picker.getByRole("button", { name: "Vorige week" })).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(picker).toHaveCSS("border-bottom-width", "1px");
      const bounds = await page.locator(".order-week-toolbar").evaluate(toolbar => {
        const picker = toolbar.querySelector(".date-navigator")!.getBoundingClientRect();
        const status = toolbar.querySelector(".order-week-status")!.getBoundingClientRect();
        const container = toolbar.getBoundingClientRect();
        const count = document.querySelector(".order-count")!;
        const label = document.createRange();
        label.selectNode(count.previousSibling!);
        const labelBounds = label.getBoundingClientRect();
        const countBounds = count.getBoundingClientRect();
        return {
          pickerOffset: picker.left + picker.width / 2 - container.left - container.width / 2,
          statusBelowPicker: status.top >= picker.bottom,
          countAfterLabel: countBounds.left >= labelBounds.right,
          countOnSameLine: labelBounds.top < countBounds.bottom && countBounds.top < labelBounds.bottom,
          fits: document.documentElement.scrollWidth <= window.innerWidth,
          sendAboveList: document.querySelector(".shopping-send")!.getBoundingClientRect().bottom <= document.querySelector(".shopping-items")!.getBoundingClientRect().top,
        };
      });
      expect(Math.abs(bounds.pickerOffset)).toBeLessThan(2);
      expect(bounds).toMatchObject({ statusBelowPicker: true, countAfterLabel: true, countOnSameLine: true, fits: true, sendAboveList: true });
    }
  }
  await send.click();
  const dialog = page.getByRole("dialog", { name: "Jumbo-product kiezen" });
  await expect(dialog.getByText("Welke melkvariant bedoel je?")).toBeVisible(); expect(sent).toBe(0);
  if (cancel) { await dialog.getByRole("button", { name: "Venster sluiten" }).click(); await expect(page.getByRole("status").filter({ hasText: "geannuleerd" })).toBeVisible(); expect(sent).toBe(0); }
  else { await dialog.getByRole("button", { name: "Kies Jumbo Halfvolle Melk" }).click(); await expect(page.getByRole("list", { name: "Producten in je Jumbo-winkelmandje" })).toContainText(tomato.title); await expect(page.getByRole("list", { name: "Producten in je Jumbo-winkelmandje" })).toContainText(milk.title); expect(sent).toBe(1); }
});
