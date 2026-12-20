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
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const firstRow = await page.locator(".recipe-card").evaluateAll(cards => cards.slice(0, 2).map(card => {
      const row = card.querySelector(".recipe-actions")!.getBoundingClientRect();
      const [plan, more] = card.querySelectorAll(".recipe-actions button");
      const planBounds = plan.getBoundingClientRect();
      const moreBounds = more.getBoundingClientRect();
      return {
        top: row.top,
        fits: planBounds.left >= row.left && planBounds.right <= moreBounds.left && moreBounds.right <= row.right + 1,
        touchTargets: planBounds.width >= 44 && moreBounds.width >= 44 && planBounds.height >= 44 && moreBounds.height >= 44,
        labelFits: plan.scrollWidth <= plan.clientWidth,
      };
    }));
    expect(firstRow).toHaveLength(2);
    expect(firstRow.every(row => row.fits && row.touchTargets && row.labelFits)).toBe(true);
    expect(Math.abs(firstRow[0].top - firstRow[1].top)).toBeLessThan(1);
  }
  const card = page.locator(".recipe-card").filter({ has: page.getByRole("button", { name: "Meer opties voor Pasta met citroen en spinazie", exact: true }) });
  await card.getByRole("button", { name: "Inplannen", exact: true }).click();
  const meal = page.getByRole("dialog", { name: "Maaltijd plannen" });
  await expect(meal.getByLabel("Uit je receptenboek")).toHaveValue("lemon-pasta");
  await meal.getByRole("button", { name: "Venster sluiten" }).click();
  await card.getByRole("button", { name: "Meer opties voor Pasta met citroen en spinazie", exact: true }).click();
  await page.getByRole("dialog", { name: "Receptopties" }).getByRole("button", { name: "Maak AI-afbeelding", exact: true }).click();
  const image = page.getByRole("img", { name: "Pasta met citroen en spinazie", exact: true });
  await expect(image).toBeVisible(); await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("navigation").last().getByRole("button", { name: "Bestelling", exact: true }).click();
  await page.getByText("Weekrooster", { exact: true }).click();
  const plannedMeal = page.getByRole("button", { name: /Avondeten: Pasta met citroen en spinazie/ }).first();
  const addedMeal = !await plannedMeal.count();
  if (addedMeal) {
    await page.getByRole("button", { name: "Maaltijd toevoegen", exact: true }).click();
    await page.getByLabel("Uit je receptenboek").selectOption("lemon-pasta");
    await page.getByRole("button", { name: "Aan onze week toevoegen" }).click();
  }
  const mealImage = plannedMeal.locator("img");
  await expect(mealImage).toBeVisible();
  await expect(mealImage).toHaveAttribute("src", `/api/recipe-images/${imageId}`);
  expect((await request.get(`/api/recipe-images/${imageId}`)).status()).toBe(401);
  if (addedMeal) {
    await plannedMeal.click();
    await page.getByRole("dialog").getByRole("button", { name: "Maaltijd verwijderen", exact: true }).click();
    await expect(plannedMeal).toHaveCount(0);
  }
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

test("mobile chat can request an alternative from a recipe proposal", async ({ page }) => {
  await join(page, "Recipe Ideas Cook");
  await page.setViewportSize({ width: 390, height: 844 });
  let alternativeRequested = false;
  await page.route("**/api/state", async route => {
    const data = await (await route.fetch()).json();
    await route.fulfill({ json: { ...data, aiConfigured: true, messages: [
      { id: 501, role: "assistant", content: "Kikkererwten uit de oven", canSuggestAlternative: true },
      ...(alternativeRequested ? [{ id: 502, role: "assistant", content: "Linzenstoof met wortel", canSuggestAlternative: true }] : []),
    ] } });
  });
  await page.route("**/api/chat", async route => {
    expect(route.request().postDataJSON()).toMatchObject({ text: "Bedenk iets anders", alternativeTo: 501 });
    alternativeRequested = true;
    await route.fulfill({ json: { reply: "Linzenstoof met wortel", changed: false } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Assistent", exact: true }).click();
  await page.getByRole("button", { name: "Bedenk iets anders", exact: true }).click();
  await expect(page.getByText("Linzenstoof met wortel", { exact: true })).toBeVisible();
  expect(alternativeRequested).toBe(true);
});

test("Bewerk met AI sends the selected recipe with every chat message", async ({ page }) => {
  await join(page, "Recipe Context Cook");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/state", async route => {
    const data = await (await route.fetch()).json();
    await route.fulfill({ json: { ...data, aiConfigured: true, messages: [
      { id: 501, role: "assistant", content: "Ik kan het recept niet vinden." },
    ] } });
  });
  const sent: string[] = [];
  await page.route("**/api/chat", async route => {
    const { text, recipeId } = route.request().postDataJSON();
    expect(recipeId).toBe("lemon-pasta");
    sent.push(text);
    await route.fulfill({ json: { reply: "Bijgewerkt.", changed: true } });
  });
  await page.goto("/?tab=recipes");
  await page.getByRole("button", { name: "Pasta met citroen en spinazie", exact: true }).click();
  await page.getByRole("button", { name: "Bewerk met AI", exact: true }).click();
  await expect(page.getByText("Je bewerkt Pasta met citroen en spinazie")).toBeVisible();
  await expect(page.getByText("Ik kan het recept niet vinden.", { exact: true })).toHaveCount(0);
  const input = page.getByLabel("Bericht aan je keukenassistent");
  const send = page.getByRole("button", { name: "Bericht versturen", exact: true });
  for (const text of ["Zet de peterselie terug", "Maak er vier porties van"]) {
    await input.fill(text);
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/api/state") && response.request().method() === "GET"),
      send.click(),
    ]);
    expect(sent.at(-1)).toBe(text);
  }
  expect(sent).toHaveLength(2);
});
