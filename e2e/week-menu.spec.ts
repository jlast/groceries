import { test, expect } from "@playwright/test";
import { menuProfile, weekday } from "../lib/delivery";
import { plusDays } from "../lib/planning";

test("configure a Thursday delivery week, fill dinners and choose an unsaved recipe proposal", async ({ page }) => {
  const origin = "http://127.0.0.1:3100";
  const registration = await page.request.post("/api/auth", { headers: { Origin: origin }, data: { mode: "register", name: "Menu Cook", password: "a-good-long-test-password", invite: "e2e-household-invite" } });
  expect(registration.ok()).toBe(true);
  await page.goto("/");
  await page.getByRole("button", { name: "Instellingen", exact: true }).first().click();
  const closeAssistant = page.getByRole("button", { name: "Assistent sluiten" });
  if (await closeAssistant.isVisible()) await closeAssistant.click();
  await page.getByLabel("Gewenste bezorgdag").selectOption("4");
  await page.getByLabel("Voorbereidingsdag").selectOption("3");
  await page.getByLabel("Standaardaantal porties").fill("4");
  await page.getByLabel("Eetvoorkeuren en dieetwensen").fill("Vegetarisch, geen kip");
  await page.getByRole("checkbox", { name: "Avondmenu automatisch invullen", exact: true }).check();
  await page.getByRole("button", { name: "Instellingen opslaan", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Opgeslagen" })).toBeVisible();
  let initial = await (await page.request.get("/api/state")).json();
  expect(initial.settings.menuAutomationEnabled).toBe(true); expect(initial.settings.deliveryDay).toBe(4);
  const { menuAutomationEnabled: _newSetting, ...oldClientSettings } = initial.settings;
  const oldClientSave = await page.request.post("/api/state", { headers: { Origin: origin }, data: { revision: initial.revision, action: { type: "settings", settings: oldClientSettings } } });
  expect(oldClientSave.ok()).toBe(true);
  initial = await (await page.request.get("/api/state")).json();
  expect(initial.settings.menuAutomationEnabled).toBe(true);
  let generatedWeek = "", generated = false, accepted = false;
  const proposalRecipe = { id: "accepted-menu-recipe", title: "Pompoencurry uit het weekmenu", meal: "dinner", servings: 4, minutes: 25, ingredients: [{ name: "Pompoen", amount: 500, unit: "g" }], instructions: "Rooster de pompoen en maak er een curry van.", tags: ["Vegetarisch"] };
  await page.route("**/api/state", async route => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      if (body.action.type !== "acceptMenuProposal") return route.continue();
      expect(body.action.id).toBe("menu-proposal-1"); accepted = true;
      return route.fulfill({ json: { revision: initial.revision + 2 } });
    }
    const response = await route.fetch(); const data = await response.json();
    const drafts = generated ? Array.from({ length: 6 }, (_, index) => ({
      id: `menu-proposal-${index + 1}`, week: generatedWeek, date: plusDays(generatedWeek, index + 1), profile: menuProfile(data.settings),
      recipe: { ...proposalRecipe, title: index ? `Groentevoorstel ${index + 1}` : proposalRecipe.title }, reason: "Vegetarisch voorstel voor een nog lege avond.",
    })).filter(item => !accepted || item.id !== "menu-proposal-1") : [];
    await route.fulfill({ json: {
      ...data, aiConfigured: true, revision: initial.revision + (generated ? 1 : 0) + (accepted ? 1 : 0),
      recipes: accepted ? [...data.recipes, proposalRecipe] : data.recipes,
      meals: [...data.meals, ...(generated ? [{ id: "planned-menu", date: generatedWeek, slot: "dinner", recipeId: "lemon-pasta", servings: 4, prepDate: plusDays(generatedWeek, -1) }] : []), ...(accepted ? [{ id: "accepted-menu", date: plusDays(generatedWeek, 1), slot: "dinner", recipeId: proposalRecipe.id, servings: 4 }] : [])],
      menuProposals: drafts,
      menuRuns: generated ? [{ week: generatedWeek, status: "completed", started_at: new Date().toISOString(), finished_at: new Date().toISOString(), attempts: 1, lease_until: 0, source: "manual", message: "Menu samengesteld" }] : [],
    } });
  });
  await page.route("**/api/menu", async route => {
    const body = route.request().postDataJSON();
    expect(weekday(body.week)).toBe(4); generatedWeek = body.week; generated = true;
    await route.fulfill({ json: { week: generatedWeek, planned: 1, proposed: 6, message: "1 avond ingepland · 6 nieuwe receptvoorstellen." } });
  });
  await page.reload();
  await page.getByRole("button", { name: "Bestelling", exact: true }).first().click();
  if (await closeAssistant.isVisible()) await closeAssistant.click();
  await page.getByRole("button", { name: "Volgende week", exact: true }).click();
  await expect(page.locator(".day-heading").first()).toContainText("do");
  await expect(page.locator(".day-heading").last()).toContainText("wo");
  const menu = page.getByRole("region", { name: "Je avondmenu" });
  await menu.getByRole("button", { name: "Vul lege dagen", exact: true }).click();
  await expect(menu.getByText("1 van de 7 avonden ingepland · 6 receptvoorstellen")).toBeVisible();
  await page.getByText("Weekrooster", { exact: true }).click();
  const preparedMeal = page.getByRole("button", { name: /Avondeten: Pasta met citroen en spinazie/ }).first();
  await expect(preparedMeal).toContainText("Opwarmen · maak woensdag");
  await preparedMeal.click();
  const mealDialog = page.getByRole("dialog");
  await expect(mealDialog.getByLabel("Voorbereiden op", { exact: false })).toHaveValue(plusDays(generatedWeek, -1));
  await mealDialog.getByRole("button", { name: "Venster sluiten" }).click();
  await expect(menu.getByRole("heading", { name: proposalRecipe.title })).toBeVisible();
  await page.getByRole("button", { name: "Bestelling", exact: true }).first().click();
  await page.getByRole("button", { name: /^Boodschappenlijst/ }).click();
  await expect(page.locator(".shopping-items").getByText("Pompoen", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Bestelling", exact: true }).first().click();
  await menu.locator(".menu-proposal").first().getByRole("button", { name: "Bewaar en plan in" }).click();
  await expect(menu.getByText("2 van de 7 avonden ingepland · 5 receptvoorstellen")).toBeVisible();
  await page.getByRole("button", { name: "Bestelling", exact: true }).first().click();
  await page.getByRole("button", { name: /^Boodschappenlijst/ }).click();
  await expect(page.locator(".shopping-items").getByText("Pompoen", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("navigation").last().getByRole("button", { name: "Bestelling", exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await menu.locator(".menu-proposal").first().screenshot({ path: "test-results/menu-proposal-mobile.png" });
});

test("a partial menu shows its saved dinner and lets the household retry remaining dates", async ({ page }) => {
  const origin = "http://127.0.0.1:3100";
  expect((await page.request.post("/api/auth", { headers: { Origin: origin }, data: { mode: "register", name: "Partial Menu Cook", password: "a-good-long-test-password", invite: "e2e-household-invite" } })).ok()).toBe(true);
  let generatedWeek = "";
  const warning = "1 avond is ingepland met passende opgeslagen recepten. Voor 6 avonden ontbreken nog voorstellen. Nieuwe receptvoorstellen konden niet worden samengesteld. Gebruik Vul lege dagen om de resterende avonden aan te vullen.";
  await page.route("**/api/state", async route => {
    const response = await route.fetch(), data = await response.json();
    await route.fulfill({ json: {
      ...data, aiConfigured: true, settings: { ...data.settings, deliveryDay: 4 }, menuProposals: [],
      meals: generatedWeek ? [{ id: "partial-dinner", date: generatedWeek, slot: "dinner", recipeId: "lemon-pasta", servings: 4 }] : [],
      menuRuns: generatedWeek ? [{ week: generatedWeek, status: "failed", started_at: new Date().toISOString(), finished_at: new Date().toISOString(), attempts: 1, lease_until: 0, source: "manual", message: warning }] : [],
    } });
  });
  await page.route("**/api/menu", async route => {
    generatedWeek = route.request().postDataJSON().week;
    await route.fulfill({ json: { week: generatedWeek, planned: 1, proposed: 0, partial: true, message: warning } });
  });
  await page.goto("/?tab=week");
  await page.getByRole("button", { name: "Volgende week", exact: true }).click();
  const menu = page.getByRole("region", { name: "Je avondmenu" });
  await menu.getByRole("button", { name: "Vul lege dagen", exact: true }).click();
  await expect(menu.getByText("1 van de 7 avonden ingepland · 0 receptvoorstellen")).toBeVisible();
  await expect(menu.getByRole("alert")).toHaveText(warning);
  await expect(menu.getByRole("button", { name: "Vul lege dagen", exact: true })).toBeEnabled();
  await page.getByText("Weekrooster", { exact: true }).click();
  await expect(page.getByRole("button", { name: /Avondeten: Pasta met citroen en spinazie/ })).toBeVisible();
});

test("the prep day shows every dish to cook and totals portions for shared batches", async ({ page }) => {
  const origin = "http://127.0.0.1:3100";
  expect((await page.request.post("/api/auth", { headers: { Origin: origin }, data: { mode: "register", name: "Batch Cook", password: "a-good-long-test-password", invite: "e2e-household-invite" } })).ok()).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/state", async route => {
    const data = await (await route.fetch()).json();
    const today = new Date().toISOString().slice(0, 10);
    const week = plusDays(today, -((weekday(today) - 4 + 7) % 7));
    const monday = plusDays(week, 4), tuesday = plusDays(week, 5), wednesday = plusDays(week, 6);
    await route.fulfill({ json: {
      ...data,
      settings: { ...data.settings, deliveryDay: 4, timezone: "UTC" },
      recipes: [...data.recipes, { ...data.recipes[0], id: "batch-andijvie", title: "Andijviestamppot" }],
      meals: [
        { id: "monday", date: monday, slot: "dinner", recipeId: "lemon-pasta", servings: 3 },
        { id: "tuesday", date: tuesday, prepDate: monday, slot: "dinner", recipeId: "lemon-pasta", servings: 3 },
        { id: "wednesday", date: wednesday, prepDate: monday, slot: "dinner", recipeId: "batch-andijvie", servings: 3 },
      ],
    } });
  });
  await page.goto("/?tab=week");
  await page.getByText("Weekrooster", { exact: true }).click();
  const prep = page.getByRole("region", { name: /Voorbereiden op maandag/ });
  await expect(prep.getByRole("button", { name: /Pasta met citroen.*6 porties.*maandag en dinsdag/ })).toBeVisible();
  await expect(prep.getByRole("button", { name: /Andijviestamppot.*3 porties.*woensdag/ })).toBeVisible();
  await prep.getByRole("button", { name: /Andijviestamppot/ }).click();
  await expect(page.getByRole("dialog").getByRole("textbox", { name: "Naam van het recept" })).toHaveValue("Andijviestamppot");
});

test("today combines batch servings and the cooking assistant returns to the current step", async ({ page }) => {
  const origin = "http://127.0.0.1:3100";
  expect((await page.request.post("/api/auth", { headers: { Origin: origin }, data: { mode: "register", name: "Today Cook", password: "a-good-long-test-password", invite: "e2e-household-invite" } })).ok()).toBe(true);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.route("**/api/state", async route => {
    const data = await (await route.fetch()).json();
    const today = new Date().toISOString().slice(0, 10), tomorrow = plusDays(today, 1);
    const recipe = { ...data.recipes[0], id: "batch-test", title: "Testhutspot", servings: 3, ingredients: [{ name: "Wortel", amount: 300, unit: "g" }, { name: "Olijfolie", amount: 3, unit: "tbsp" }], instructions: "Snijd de wortels.\nBak {Wortel} in {Olijfolie: 1 el}." };
    await route.fulfill({ json: {
      ...data, aiConfigured: true, settings: { ...data.settings, timezone: "UTC" }, recipes: [recipe],
      meals: [
        { id: "today-test", date: today, slot: "dinner", recipeId: recipe.id, servings: 3 },
        { id: "tomorrow-test", date: tomorrow, prepDate: today, slot: "dinner", recipeId: recipe.id, servings: 3 },
      ],
    } });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Vandaag", exact: true })).toBeVisible();
  expect(await page.getByRole("navigation").last().getByRole("button").allTextContents()).toEqual(["Vandaag", "Bestelling", "Recepten"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Start kookstand", exact: true }).click();
  const cooking = page.getByRole("dialog", { name: "Testhutspot" });
  await expect(cooking.getByText("600 g")).toBeVisible();
  await cooking.getByRole("button", { name: "Begin met koken" }).click();
  await expect(cooking.getByText("Snijd de wortels.")).toBeVisible();
  await expect(cooking.getByRole("heading", { name: "Ingrediënten bij deze stap" })).toBeVisible();
  await expect(cooking.getByText("Recepttotaal", { exact: true })).toBeVisible();
  await cooking.getByRole("button", { name: "Vraag over dit gerecht" }).click();
  await expect(page.getByLabel("Bericht aan je keukenassistent")).toHaveValue(/Testhutspot.*6 porties.*stap 1/);
  await page.getByRole("button", { name: "Assistent sluiten" }).click();
  await expect(cooking.getByText("Snijd de wortels.")).toBeVisible();
  await cooking.getByRole("button", { name: "Volgende stap" }).click();
  await expect(cooking.getByText("Bak Wortel in Olijfolie.", { exact: true })).toBeVisible();
  await expect(cooking.getByText("2 el", { exact: true })).toBeVisible();
  await cooking.getByText("Alle ingrediënten", { exact: true }).click();
  await expect(cooking.getByText("6 el", { exact: true })).toBeVisible();
  await cooking.getByRole("button", { name: "Klaar", exact: true }).click();
  await page.getByRole("button", { name: "Volgende dag" }).click();
  await page.getByRole("button", { name: "Opwarmen", exact: true }).click();
  await expect(cooking.getByText("Warm de voorbereide porties op om te serveren.")).toBeVisible();
  await expect(cooking.getByRole("heading", { name: "Ingrediënten" })).toHaveCount(0);
});
