import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { nextDeliveryDate, menuProfile } from "../lib/delivery";
import { plusDays, shoppingForWeek } from "../lib/planning";
import { defaultSettings, starterRecipes } from "../lib/seed";
import type { Recipe } from "../lib/schema";
import type { z } from "zod";
import type { menuResponseSchema } from "../lib/menu-schema";

process.env.DATABASE_PATH = `./data/test-menu-${randomUUID()}.sqlite`;
process.env.OPENAI_API_KEY = "offline-menu-key";
const { db, readState, updateState, menuRuns } = await import("../lib/db");
const { generateDinnerMenu } = await import("../lib/menu");
const { runScheduledMenu } = await import("../lib/scheduler");
const { applyAction } = await import("../lib/actions");
const originalFetch = globalThis.fetch;
const future = plusDays(new Date().toISOString().slice(0, 10), 14);
const week = nextDeliveryDate(future, 4);
const now = new Date(`${plusDays(week, -1)}T18:00:00Z`);
const dates = Array.from({ length: 7 }, (_, index) => plusDays(week, index));
const recipe = (id: string, meat = false): Recipe => ({ id, title: `Maaltijd ${id}`, meal: "dinner", servings: 2, minutes: 25, ingredients: [{ name: meat ? "Kipfilet" : "Linzen", amount: 200, unit: "g" }], instructions: "Koken.", tags: meat ? [] : ["Vegetarisch"] });
type Context = { openDates: string[]; people: number; preferences: string; candidates: Recipe[]; existingTitles: string[] };
function output(context: Context, eligible = context.candidates.map(item => item.id)): z.infer<typeof menuResponseSchema> {
  return {
    suitability: context.candidates.map(item => ({ recipe_id: item.id, suitable: eligible.includes(item.id), reason: eligible.includes(item.id) ? "Past bij de eetvoorkeuren." : "Bevat kip en past niet bij vegetarisch." })),
    days: context.openDates.map((date, index) => ({ date, recipe_id: eligible[index] ?? null, proposal: eligible[index] ? null : { title: `Nieuw recept ${date}`, meal: "dinner", servings: context.people, minutes: 20, ingredients: [{ name: "Tomaat", amount: 500, unit: "g" }], instructions: "Snijd de tomaten en maak er een warme maaltijd van.", tags: ["Vegetarisch"] }, reason: eligible[index] ? "Gekozen uit je receptenboek." : "Nieuw voorstel omdat er te weinig passende recepten zijn." })),
  };
}
function mockModel(build: (context: Context, body: Record<string, any>) => unknown = context => output(context)) {
  let count = 0;
  globalThis.fetch = async (_url, init) => {
    count++;
    const body = JSON.parse(String(init?.body));
    const context = JSON.parse(body.messages[1].content);
    return Response.json({ usage: { prompt_tokens: 100, completion_tokens: 200 }, choices: [{ finish_reason: "stop", message: { content: JSON.stringify(build(context, body)) } }] });
  };
  return () => count;
}
beforeEach(() => {
  globalThis.fetch = originalFetch; process.env.OPENAI_API_KEY = "offline-menu-key";
  delete process.env.AI_MONTHLY_INPUT_TOKENS; delete process.env.AI_MONTHLY_OUTPUT_TOKENS;
  db().prepare("DELETE FROM menu_runs").run(); db().prepare("DELETE FROM usage").run();
  db().exec("DELETE FROM email_deliveries; DELETE FROM email_events;");
  updateState(readState().revision, state => {
    state.settings = { ...defaultSettings, deliveryDay: 4, preparationDay: 3, preparationTime: "18:00", people: 4, preferences: "Vegetarisch, geen kip", menuAutomationEnabled: true };
    state.recipes = [recipe("linzen"), recipe("kip", true)]; state.meals = []; state.menuProposals = []; state.pantry = []; state.manualItems = []; state.checked = {};
  });
});
after(() => { globalThis.fetch = originalFetch; db().close(); for (const suffix of ["", "-wal", "-shm"]) rmSync(process.env.DATABASE_PATH! + suffix, { force: true }); });

test("plans Thursday–Wednesday from appropriate saved dinner recipes and leaves shortages as unsaved proposals", async () => {
  const before = readState();
  mockModel((context, body) => {
    assert.equal(context.preferences, "Vegetarisch, geen kip"); assert.equal(context.people, 4);
    assert.equal(body.response_format.json_schema.strict, true);
    const inspect = (node: any) => {
      if (!node || typeof node !== "object") return;
      assert.equal("default" in node, false);
      if (node.type === "object") { assert.equal(node.additionalProperties, false); assert.deepEqual([...node.required].sort(), Object.keys(node.properties).sort()); }
      for (const value of Object.values(node)) if (typeof value === "object") inspect(value);
    };
    inspect(body.response_format.json_schema.schema);
    return output(context, ["linzen"]);
  });
  const result = await generateDinnerMenu(week, before.revision, "manual", now);
  assert.equal(result.planned, 1); assert.equal(result.proposed, 6);
  const state = readState(); assert.equal(state.recipes.length, before.recipes.length);
  assert.deepEqual(state.meals.map(meal => meal.recipeId), ["linzen"]);
  assert.equal(state.meals[0].servings, 4); assert.equal(state.menuProposals?.length, 6);
  assert.deepEqual([state.meals[0].date, ...state.menuProposals!.map(item => item.date)].sort(), dates);
  assert.equal(menuRuns()[0].status, "completed");
  const mailEvent = db().prepare("SELECT kind,body FROM email_events").get();
  assert.equal(mailEvent?.kind, "menu_ready"); assert.match(String(mailEvent?.body), /Maaltijd linzen/);
  const shopping = shoppingForWeek(state.meals, state.recipes, [], []);
  assert.equal(shopping.find(item => item.name === "Linzen")?.amount, 400);
  assert.equal(shopping.some(item => item.name === "Tomaat"), false);
});
test("accepting a proposal atomically saves the recipe, schedules dinner, and adds its ingredients", async () => {
  mockModel(context => output(context, ["linzen"]));
  await generateDinnerMenu(week, readState().revision, "manual", now);
  const before = readState(), proposal = before.menuProposals![0];
  applyAction(before.revision, { type: "acceptMenuProposal", id: proposal.id });
  const state = readState();
  assert.equal(state.recipes.length, before.recipes.length + 1);
  assert.ok(state.meals.some(meal => meal.date === proposal.date && meal.slot === "dinner"));
  assert.equal(state.menuProposals?.some(item => item.id === proposal.id), false);
  assert.ok(shoppingForWeek(state.meals, state.recipes, [], []).some(item => item.name === "Tomaat"));
  assert.throws(() => applyAction(state.revision, { type: "acceptMenuProposal", id: proposal.id }), /bestaat niet meer/);
});
test("manual meals, breakfast/lunch and accepted dates remain unchanged", async () => {
  updateState(readState().revision, state => { state.recipes.push(...starterRecipes); state.meals = [
    { id: "manual", date: dates[0], slot: "dinner", recipeId: "linzen", servings: 2 },
    { id: "breakfast", date: dates[1], slot: "breakfast", recipeId: "overnight-oats", servings: 2 },
  ]; });
  const before = readState();
  mockModel(context => { assert.ok(!context.openDates.includes(dates[0])); assert.ok(!context.candidates.some(item => item.id === "linzen")); return output(context, []); });
  await generateDinnerMenu(week, before.revision, "manual", now);
  assert.deepEqual(readState().meals, before.meals);
  assert.equal(readState().menuProposals?.length, 6);
});
test("sufficient suitable recipes fill all empty evenings without repeats or new proposals", async () => {
  updateState(readState().revision, state => { state.recipes = Array.from({ length: 8 }, (_, index) => recipe(`dinner-${index}`)); });
  mockModel(context => output(context));
  await generateDinnerMenu(week, readState().revision, "manual", now);
  assert.equal(readState().meals.length, 7);
  assert.equal(new Set(readState().meals.map(meal => meal.recipeId)).size, 7);
  assert.equal(readState().menuProposals?.length, 0);
});
test("repeated generation preserves pending proposals without another AI request", async () => {
  const count = mockModel(context => output(context, ["linzen"]));
  await generateDinnerMenu(week, readState().revision, "manual", now);
  const before = readState();
  await generateDinnerMenu(week, before.revision, "manual", now);
  assert.equal(count(), 1); assert.deepEqual(readState(), before);
});
test("unknown, unsuitable, repeated recipes and missing dates reject the whole AI plan", async () => {
  for (const scenario of ["unknown", "unsuitable", "repeat", "missing"]) {
    const before = readState();
    mockModel(context => {
      const menu = output(context, ["linzen"]);
      if (scenario === "unknown") menu.days[0].recipe_id = "invented";
      if (scenario === "unsuitable") menu.days[0].recipe_id = "kip";
      if (scenario === "repeat") { menu.days[1].recipe_id = "linzen"; menu.days[1].proposal = null; }
      if (scenario === "missing") menu.days.pop();
      return menu;
    });
    await assert.rejects(generateDinnerMenu(week, before.revision, "manual", now));
    assert.deepEqual(readState(), before); assert.equal(menuRuns()[0].status, "failed");
  }
});
test("an inconsistent recipe selection is corrected once before anything is scheduled", async () => {
  for (const scenario of ["omitted", "unknown", "unsuitable", "repeat"]) {
    updateState(readState().revision, state => { state.meals = []; state.menuProposals = []; });
    const before = readState();
    let attempts = 0;
    const count = mockModel((context, body) => {
      assert.deepEqual(readState(), before);
      const menu = output(context, ["linzen"]);
      if (attempts++ === 0) {
        if (scenario === "omitted") { menu.days[0].recipe_id = null; menu.days[0].proposal = { ...menu.days[1].proposal!, title: "Extra nieuw gerecht" }; }
        if (scenario === "unknown") menu.days[0].recipe_id = "invented";
        if (scenario === "unsuitable") menu.days[0].recipe_id = "kip";
        if (scenario === "repeat") { menu.days[1].recipe_id = "linzen"; menu.days[1].proposal = null; }
      } else {
        const feedback = body.messages[2].content;
        assert.match(feedback, /precies 1 verschillende recept-ID/);
        assert.match(feedback, /\["linzen"\]/);
      }
      return menu;
    });
    const result = await generateDinnerMenu(week, before.revision, "manual", now);
    assert.equal(count(), 2);
    assert.equal(result.planned, 1); assert.equal(result.proposed, 6);
    assert.deepEqual(readState().meals.map(meal => meal.recipeId), ["linzen"]);
    assert.equal(menuRuns()[0].status, "completed");
  }
});
test("persistent invalid selections stop after one correction and keep the planning intact", async () => {
  const before = readState();
  const count = mockModel(context => { const menu = output(context, ["linzen"]); menu.days[0].recipe_id = "kip"; return menu; });
  await assert.rejects(generateDinnerMenu(week, before.revision, "manual", now), /na een herstelpoging.*niets ingepland/);
  assert.equal(count(), 2); assert.deepEqual(readState(), before);
  assert.equal(menuRuns()[0].status, "failed");
});
test("concurrent household changes are kept and stale model output is not applied", async () => {
  const before = readState();
  mockModel(context => { applyAction(readState().revision, { type: "manualItem", item: { name: "Thee", amount: 1, unit: "pcs" } }); return output(context, ["linzen"]); });
  await assert.rejects(generateDinnerMenu(week, before.revision, "manual", now), /huishouden is gewijzigd/);
  assert.equal(readState().meals.length, 0); assert.equal(readState().menuProposals?.length, 0);
  assert.equal(readState().manualItems[0].name, "Thee");
});
test("settings changes invalidate drafts and failed acceptance never creates an orphan recipe", async () => {
  mockModel(context => output(context, ["linzen"]));
  await generateDinnerMenu(week, readState().revision, "manual", now);
  const proposal = readState().menuProposals![0];
  updateState(readState().revision, state => { state.settings.preferences = "Veganistisch"; });
  const before = readState();
  assert.throws(() => applyAction(before.revision, { type: "acceptMenuProposal", id: proposal.id }), /voorkeuren of porties/);
  assert.deepEqual(readState(), before);
  assert.notEqual(proposal.profile, menuProfile(before.settings));
});
test("the scheduler runs once per future delivery and catches up after a missed planning time", async () => {
  const count = mockModel(context => output(context, ["linzen"]));
  const early = new Date(`${plusDays(week, -1)}T16:59:00Z`);
  // Use UTC here to make the configured 18:00 boundary explicit in every season.
  updateState(readState().revision, state => { state.settings.timezone = "UTC"; });
  await runScheduledMenu(early); assert.equal(count(), 0);
  await runScheduledMenu(now); assert.equal(count(), 1);
  await runScheduledMenu(new Date(now.getTime() + 60000)); assert.equal(count(), 1);
  assert.equal(menuRuns()[0].source, "schedule");
});
test("quota and provider errors leave the existing menu intact and automatic retries are bounded", async () => {
  const before = readState(); process.env.AI_MONTHLY_INPUT_TOKENS = "1";
  const count = mockModel(context => output(context));
  await assert.rejects(generateDinnerMenu(week, before.revision, "schedule", now), /tokenlimiet/);
  assert.equal(count(), 0); assert.deepEqual(readState(), before);
  await generateDinnerMenu(week, before.revision, "schedule", new Date(now.getTime() + 60000));
  assert.equal(menuRuns()[0].attempts, 1);
  await assert.rejects(generateDinnerMenu(week, before.revision, "schedule", new Date(now.getTime() + 16 * 60000)));
  await assert.rejects(generateDinnerMenu(week, before.revision, "schedule", new Date(now.getTime() + 32 * 60000)));
  await generateDinnerMenu(week, before.revision, "schedule", new Date(now.getTime() + 48 * 60000));
  assert.equal(menuRuns()[0].attempts, 3); assert.equal(count(), 0);
});
test("a running lease prevents duplicate model requests, and an expired lease can recover", async () => {
  const before = readState();
  db().prepare("INSERT INTO menu_runs VALUES (?,'running',?,NULL,'Busy',1,?,'schedule','old')").run(week, now.toISOString(), now.getTime() + 120000);
  const count = mockModel(context => output(context, ["linzen"]));
  await assert.rejects(generateDinnerMenu(week, before.revision, "manual", now), /al samengesteld/);
  assert.equal(count(), 0);
  await generateDinnerMenu(week, before.revision, "manual", new Date(now.getTime() + 120001));
  assert.equal(count(), 1); assert.equal(menuRuns()[0].status, "completed");
});
test("provider rejection refunds its reservation and never changes the menu", async () => {
  const before = readState();
  globalThis.fetch = async () => Response.json({ error: "private provider details" }, { status: 429 });
  await assert.rejects(generateDinnerMenu(week, before.revision, "manual", now), /429/);
  assert.deepEqual(readState(), before);
  const usage = db().prepare("SELECT input,output FROM usage").get();
  assert.equal(usage?.input, 0); assert.equal(usage?.output, 0);
  assert.ok(!menuRuns()[0].message.includes("private provider details"));
});
test("a fully planned period requires no API key or provider request", async () => {
  updateState(readState().revision, state => { state.meals = dates.map((date, index) => ({ id: `manual-${index}`, date, slot: "dinner", recipeId: "linzen", servings: 4 })); });
  delete process.env.OPENAI_API_KEY;
  const count = mockModel(context => output(context)); const before = readState();
  await generateDinnerMenu(week, before.revision, "manual", now);
  assert.equal(count(), 0); assert.deepEqual(readState(), before);
});
test("an exhausted crashed schedule is marked failed instead of remaining busy forever", async () => {
  db().prepare("INSERT INTO menu_runs VALUES (?,'running',?,NULL,'Busy',3,?,'schedule','old')").run(week, now.toISOString(), now.getTime() - 1);
  const count = mockModel(context => output(context));
  await generateDinnerMenu(week, readState().revision, "schedule", now);
  assert.equal(count(), 0); assert.equal(menuRuns()[0].status, "failed"); assert.match(menuRuns()[0].message, /onderbroken/);
});
test("automatic failures notify once only after the final scheduled attempt", async () => {
  globalThis.fetch = async () => Response.json({ error: "private provider details" }, { status: 429 });
  for (let attempt = 0; attempt < 3; attempt++) {
    await assert.rejects(runScheduledMenu(new Date(now.getTime() + attempt * 16 * 60000)));
    const eventCount = db().prepare("SELECT count(*) AS n FROM email_events WHERE kind='preparation_failed'").get()?.n;
    assert.equal(eventCount, attempt === 2 ? 1 : 0);
  }
  await runScheduledMenu(new Date(now.getTime() + 49 * 60000));
  assert.equal(db().prepare("SELECT count(*) AS n FROM email_events WHERE kind='preparation_failed'").get()?.n, 1);
  assert.equal(readState().meals.length, 0);
});
test("older settings clients do not accidentally turn menu automation off", () => {
  const before = readState();
  const { menuAutomationEnabled: _, ...legacySettings } = before.settings;
  applyAction(before.revision, { type: "settings", settings: { ...legacySettings, name: "Andere naam" } });
  assert.equal(readState().settings.menuAutomationEnabled, true);
});
