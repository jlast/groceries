import { test, expect } from "@playwright/test";

async function join(page: import("@playwright/test").Page, name: string) {
  const response = await page.request.post("/api/auth", { headers: { Origin: "http://127.0.0.1:3100" }, data: { mode: "register", name, password: "a-good-long-test-password", invite: "e2e-household-invite" } });
  expect(response.ok()).toBe(true);
}
test("recipe images are requested asynchronously and shown after polling", async ({ page, request }) => {
  await join(page, "Image Cook"); let requested = false, checks = 0;
  const imageId = "00000000-0000-4000-8000-000000000001";
  await page.route("**/api/state", async route => {
    const data = await (await route.fetch()).json();
    const ready = requested && ++checks > 1;
    await route.fulfill({ json: { ...data, aiConfigured: true, recipeImages: requested ? { "lemon-pasta": { status: ready ? "ready" : "running", image_id: ready ? imageId : null, error: "", lease_until: Date.now() + 240000 } } : {} } });
  });
  await page.route("**/api/recipes/lemon-pasta/image", async route => { requested = true; expect(route.request().postDataJSON().regenerate).toBe(false); await route.fulfill({ status: 202, json: { status: "running" } }); });
  await page.route(`**/api/recipe-images/${imageId}`, route => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#d5e0c8"/></svg>' }));
  await page.goto("/"); await page.getByRole("button", { name: "Recepten", exact: true }).first().click();
  await page.getByRole("button", { name: "AI-afbeelding maken voor Pasta met citroen en spinazie", exact: true }).click();
  const image = page.getByRole("img", { name: "Pasta met citroen en spinazie", exact: true });
  await expect(image).toBeVisible(); await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("navigation").last().getByRole("button", { name: "Bestelling", exact: true }).click();
  await page.getByText("Weekrooster", { exact: true }).click();
  if (!await page.getByRole("button", { name: /Avondeten: Pasta met citroen en spinazie/ }).count()) {
    await page.getByRole("button", { name: "Maaltijd toevoegen", exact: true }).click();
    await page.getByLabel("Uit je receptenboek").selectOption("lemon-pasta");
    await page.getByRole("button", { name: "Aan onze week toevoegen" }).click();
  }
  const mealImage = page.getByRole("button", { name: /Avondeten: Pasta met citroen en spinazie/ }).first().locator("img");
  await expect(mealImage).toBeVisible();
  await expect(mealImage).toHaveAttribute("src", `/api/recipe-images/${imageId}`);
  expect((await request.get(`/api/recipe-images/${imageId}`)).status()).toBe(401);
});
test("mobile kitchen assistant opens and reopens at the latest message without scrolling the page", async ({ page }) => {
  await join(page, "Mobile Chat Cook"); await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/state", async route => {
    const data = await (await route.fetch()).json();
    await route.fulfill({ json: { ...data, messages: Array.from({ length: 40 }, (_, index) => ({ id: index + 1, role: "assistant", content: index === 39 ? "Laatste keukenbericht" : `Eerder bericht ${index}. Een langere toelichting voor het weekmenu en de boodschappen.` })) } });
  });
  await page.goto("/"); await expect(page.getByRole("heading", { name: "Vandaag", exact: true })).toBeVisible();
  const before = await page.evaluate(() => window.scrollY);
  const assistant = page.getByRole("button", { name: "Assistent", exact: true });
  await assistant.click();
  await expect(page.getByText("Laatste keukenbericht", { exact: true })).toBeInViewport();
  const messages = page.locator(".chat-messages");
  expect(await messages.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(3);
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  await messages.evaluate(element => { element.scrollTop = 0; });
  await page.getByRole("button", { name: "Assistent sluiten" }).click(); await assistant.click();
  await expect(page.getByText("Laatste keukenbericht", { exact: true })).toBeInViewport();
});
