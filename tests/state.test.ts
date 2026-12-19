import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
process.env.DATABASE_PATH = `./data/test-${randomUUID()}.sqlite`;
const { db, readState, updateState, weekShopping } = await import("../lib/db");
const { applyAction } = await import("../lib/actions");
const { runScheduledPreparation } = await import("../lib/scheduler");
const { chat } = await import("../lib/chat");
const { hashPassword, verifyPassword } = await import("../lib/auth");
const originalFetch = globalThis.fetch;
after(() => { globalThis.fetch = originalFetch; db().close(); for (const suffix of ["", "-wal", "-shm"]) rmSync(process.env.DATABASE_PATH! + suffix, { force: true }); });

test("password hashes verify without storing plaintext", () => {
  const hash = hashPassword("correct horse battery");
  assert.ok(!hash.includes("correct horse")); assert.ok(verifyPassword("correct horse battery", hash)); assert.ok(!verifyPassword("wrong", hash));
});
test("stale shared edits are rejected, and failed mutations are atomic", () => {
  const state = readState();
  applyAction(state.revision, { type: "manualItem", item: { name: "Coffee", amount: 1, unit: "pcs" } });
  assert.throws(() => applyAction(state.revision, { type: "deleteItem", id: "missing" }), /huishouden is gewijzigd/);
  const next = readState();
  assert.throws(() => updateState(next.revision, draft => { draft.settings.name = "Should not save"; throw new Error("Abort"); }));
  assert.equal(readState().settings.name, next.settings.name);
});
test("repeated draft preparation preserves household additions without duplication", () => {
  const week = "2026-12-07";
  applyAction(readState().revision, { type: "meal", meal: { date: week, slot: "dinner", servings: 2, recipeId: "lemon-pasta" } });
  applyAction(readState().revision, { type: "prepare", week });
  const first = weekShopping(readState(), week);
  applyAction(readState().revision, { type: "prepare", week });
  assert.deepEqual(weekShopping(readState(), week), first);
  assert.equal(first.filter(i => i.name === "Coffee").length, 1);
});
test("checkmarks are scoped to a week and planned recipes cannot be deleted", () => {
  applyAction(readState().revision, { type: "checkItem", id: "pasta|g:180", week: "2026-12-07", completed: true });
  assert.equal(weekShopping(readState(), "2026-12-07").find(i => i.name === "Pasta")?.completed, true);
  assert.equal(weekShopping(readState(), "2026-12-14").find(i => i.name === "Coffee")?.completed, false);
  assert.throws(() => applyAction(readState().revision, { type: "deleteRecipe", id: "lemon-pasta" }), /Verwijder dit recept/);
});
test("an increased ingredient requirement does not inherit an old checkmark", () => {
  applyAction(readState().revision, { type: "meal", meal: { date: "2026-12-07", slot: "dinner", servings: 4, recipeId: "lemon-pasta" } });
  const pasta = weekShopping(readState(), "2026-12-07").find(i => i.name === "Pasta")!;
  assert.equal(pasta.amount, 360); assert.equal(pasta.completed, false);
});
test("schedule uses household local time and claims a preparation only once", () => {
  updateState(readState().revision, s => { s.settings.automationEnabled = true; s.settings.preparationDay = 4; s.settings.preparationTime = "18:00"; });
  runScheduledPreparation(new Date("2026-12-10T16:59:00Z"));
  assert.equal(db().prepare("SELECT count(*) AS n FROM jobs").get()?.n, 0);
  runScheduledPreparation(new Date("2026-12-10T17:00:00Z"));
  const revision = readState().revision;
  runScheduledPreparation(new Date("2026-12-10T18:00:00Z"));
  assert.equal(readState().revision, revision);
  assert.equal(readState().lastPreparation?.week, "2026-12-12");
  assert.equal(db().prepare("SELECT count(*) AS n FROM jobs").get()?.n, 1);
});
test("AI applies a complete week's meals atomically and reconciles usage", async () => {
  process.env.OPENAI_API_KEY = "test-only-key";
  globalThis.fetch = async () => Response.json({ usage: { prompt_tokens: 300, completion_tokens: 150 }, choices: [{ message: { tool_calls: [{ function: { name: "plan_week", arguments: JSON.stringify({ meals: [{ date: "2026-12-14", slot: "breakfast", recipeId: "overnight-oats", servings: 2 }, { date: "2026-12-14", slot: "lunch", recipeId: "chickpea-wraps", servings: 2 }] }) } }] } }] });
  const before = readState();
  const result = await chat("test-member", "Plan next week", "2026-12-14", before.revision);
  assert.ok(result.changed); assert.match(result.reply, /2 maaltijden ingepland/);
  assert.equal(readState().meals.filter(m => m.date === "2026-12-14").length, 2);
  const usage = db().prepare("SELECT input,output FROM usage").get();
  assert.equal(usage?.input, 300); assert.equal(usage?.output, 150);
});
test("invalid AI changes do not partially modify state and checkout calls are rejected", async () => {
  const before = readState();
  globalThis.fetch = async () => Response.json({ usage: { prompt_tokens: 20, completion_tokens: 20 }, choices: [{ message: { tool_calls: [{ function: { name: "plan_week", arguments: JSON.stringify({ meals: [{ date: "2026-12-15", slot: "dinner", recipeId: "lemon-pasta", servings: 2 }, { date: "2026-12-16", slot: "dinner", recipeId: "invented", servings: 2 }] }) } }] } }] });
  await assert.rejects(chat("test-member", "Plan meals", "2026-12-14", before.revision), /bestaat niet meer/);
  assert.deepEqual(readState(), before);
  globalThis.fetch = async () => Response.json({ usage: { prompt_tokens: 20, completion_tokens: 20 }, choices: [{ message: { tool_calls: [{ function: { name: "submit_order", arguments: "{}" } }] } }] });
  await assert.rejects(chat("test-member", "Submit my order", "2026-12-14", before.revision));
  assert.deepEqual(readState(), before);
});
test("AI saves a Dutch lentil soup recipe with canonical units and requests strict tool arguments", async () => {
  const before = readState();
  globalThis.fetch = async (_url, init) => {
    const request = JSON.parse(String(init?.body));
    assert.ok(request.tools.every((tool: { function: { strict?: boolean } }) => tool.function.strict === true));
    return Response.json({ usage: { prompt_tokens: 20, completion_tokens: 20 }, choices: [{ message: { tool_calls: [{ function: { name: "save_recipe", arguments: JSON.stringify({
      title: "Snelle linzensoep", meal: "dinner", servings: 4, minutes: 25,
      ingredients: [
        { name: "Rode linzen", amount: 300, unit: "gram" },
        { name: "Bouillon", amount: 1200, unit: "ml" },
        { name: "Ui", amount: 1, unit: "stuks" },
        { name: "Olijfolie", amount: 2, unit: "el" },
        { name: "Komijn", amount: 1, unit: " TL ", inStock: true },
      ], instructions: "Fruit de ui, voeg de overige ingrediënten toe en laat de soep gaar koken.", tags: ["Snel"],
    }) } }] } }] });
  };
  const result = await chat("test-member", "Maak een snel recept voor linzensoep voor vier personen. Komijn heb ik standaard in huis.", "2026-12-14", before.revision);
  assert.ok(result.changed);
  const recipe = readState().recipes.find(r => r.title === "Snelle linzensoep")!;
  assert.equal(recipe.servings, 4);
  assert.deepEqual(recipe.ingredients.map(i => [i.amount, i.unit]), [[300, "g"], [1200, "ml"], [1, "pcs"], [2, "tbsp"], [1, "tsp"]]);
  assert.equal(recipe.ingredients.find(ingredient => ingredient.name === "Komijn")?.inStock, true);
});
test("AI shopping additions also accept Dutch unit names", async () => {
  const before = readState();
  globalThis.fetch = async () => Response.json({ usage: { prompt_tokens: 20, completion_tokens: 20 }, choices: [{ message: { tool_calls: [{ function: { name: "add_shopping_item", arguments: JSON.stringify({ name: "Melk", amount: 1.5, unit: "liter" }) } }] } }] });
  await chat("test-member", "Voeg anderhalve liter melk toe", "2026-12-14", before.revision);
  const milk = readState().manualItems.find(i => i.name === "Melk")!;
  assert.equal(milk.unit, "l"); assert.equal(milk.amount, 1.5);
});
test("ambiguous AI units are rejected without saving any of the proposed changes", async () => {
  const before = readState();
  globalThis.fetch = async () => Response.json({ usage: { prompt_tokens: 20, completion_tokens: 20 }, choices: [{ message: { tool_calls: [
    { function: { name: "add_shopping_item", arguments: JSON.stringify({ name: "Munt", amount: 2, unit: "stuks" }) } },
    { function: { name: "save_recipe", arguments: JSON.stringify({ title: "Ongeldige soep", meal: "dinner", servings: 4, minutes: 20, ingredients: [{ name: "Tomaten", amount: 1, unit: "blik" }], instructions: "Koken.", tags: [] }) } },
  ] } }] });
  await assert.rejects(chat("test-member", "Maak soep en voeg munt toe", "2026-12-14", before.revision), error => error instanceof Error && error.message.includes("unit"));
  assert.deepEqual(readState(), before);
});
test("AI allowance prevents a request before contacting the provider", async () => {
  process.env.AI_MONTHLY_INPUT_TOKENS = "1";
  let called = false; globalThis.fetch = async () => { called = true; return Response.json({}); };
  await assert.rejects(chat("test-member", "Hello", "2026-12-14", readState().revision), /tokenlimiet/);
  assert.equal(called, false);
});
