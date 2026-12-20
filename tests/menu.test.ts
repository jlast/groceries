import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { nextDeliveryDate, menuProfile } from "../lib/delivery";
import { plusDays, shoppingForWeek } from "../lib/planning";
import { defaultSettings, starterRecipes } from "../lib/seed";
import type { Recipe } from "../lib/schema";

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
type Context = { stage: "assessment" | "proposals"; openDates: string[]; people: number; preferences: string; candidates: (Recipe & { ref: string })[]; slots: { ref: string; date: string }[]; existingTitles: string[] };
function assessmentOutput(context: Context, eligible = context.candidates.map(item => item.id)) {
  return { suitability: Object.fromEntries(context.candidates.map(item => [item.ref, { suitable: eligible.includes(item.id), blockedDates: [] as string[], reason: eligible.includes(item.id) ? "Past bij de eetvoorkeuren." : "Bevat kip en past niet bij vegetarisch." }])) };
}
function draftOutput(context: Context) {
  return { proposals: Object.fromEntries(context.slots.map(({ ref, date }) => [ref, { recipe: { title: `Nieuw recept ${date}`, meal: "dinner", servings: context.people, minutes: 20, ingredients: [{ name: "Tomaat", amount: 500, unit: "g" }], instructions: "Snijd de tomaten en maak er een warme maaltijd van.", tags: ["Vegetarisch"] }, reason: "Nieuw voorstel omdat er te weinig passende recepten zijn." }])) };
}
function output(context: Context, eligible = context.candidates.map(item => item.id)) {
  return context.stage === "assessment" ? assessmentOutput(context, eligible) : draftOutput(context);
}
function mockModel(build: (context: Context, body: Record<string, any>) => unknown = context => output(context)) {
  let count = 0;
  globalThis.fetch = async (_url, init) => {
    count++;
    const body = JSON.parse(String(init?.body));
    const context = { candidates: [], slots: [], ...JSON.parse(body.messages[1].content) };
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
test("accepting an AI proposal schedules dinner and skips its pantry seasonings in shopping", async () => {
  mockModel(context => {
    if (context.stage === "assessment") return assessmentOutput(context, ["linzen"]);
    const drafts = draftOutput(context);
    for (const draft of Object.values(drafts.proposals)) draft.recipe.ingredients.push({ name: "Paprikapoeder", amount: 1, unit: "tsp" });
    return drafts;
  });
  await generateDinnerMenu(week, readState().revision, "manual", now);
  const before = readState(), proposal = before.menuProposals![0];
  applyAction(before.revision, { type: "acceptMenuProposal", id: proposal.id });
  const state = readState();
  assert.equal(state.recipes.length, before.recipes.length + 1);
  assert.ok(state.meals.some(meal => meal.date === proposal.date && meal.slot === "dinner"));
  assert.equal(state.menuProposals?.some(item => item.id === proposal.id), false);
  assert.ok(shoppingForWeek(state.meals, state.recipes, [], []).some(item => item.name === "Tomaat"));
  assert.ok(state.recipes.at(-1)?.ingredients.find(item => item.name === "Paprikapoeder")?.inStock);
  assert.ok(!shoppingForWeek(state.meals, state.recipes, [], []).some(item => item.name === "Paprikapoeder"));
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
  const count = mockModel((context, body) => {
    assert.equal(context.stage, "assessment");
    assert.deepEqual(Object.keys(body.response_format.json_schema.schema.properties), ["suitability"]);
    assert.deepEqual(Object.keys(body.response_format.json_schema.schema.properties.suitability.properties), context.candidates.map(recipe => recipe.ref));
    return output(context);
  });
  await generateDinnerMenu(week, readState().revision, "manual", now);
  assert.equal(readState().meals.length, 7);
  assert.equal(new Set(readState().meals.map(meal => meal.recipeId)).size, 7);
  assert.equal(readState().menuProposals?.length, 0);
  assert.equal(count(), 1);
  assert.deepEqual(readState().meals.map(meal => meal.date), dates);
});
test("saved recipes respect planning days and proposals cover dates without a compatible recipe", async () => {
  const preferences = "Dinsdag en woensdag niet koken. Voorbereiden op zondag of maandag.";
  updateState(readState().revision, state => { state.settings.preferences = preferences; state.recipes = [recipe("linzen")]; });
  mockModel(context => {
    assert.equal(context.preferences, preferences);
    if (context.stage === "assessment") {
      const result = assessmentOutput(context);
      result.suitability.r0.blockedDates = dates.slice(0, 5);
      return result;
    }
    assert.ok(!context.openDates.includes(dates[5]));
    assert.ok(context.openDates.includes(dates[6]));
    return draftOutput(context);
  });
  const result = await generateDinnerMenu(week, readState().revision, "manual", now);
  assert.equal(result.planned, 1);
  assert.equal(readState().meals[0].date, dates[5]);
  assert.equal(readState().meals[0].prepDate, dates[4]);
  const proposal = readState().menuProposals?.find(proposal => proposal.date === dates[6]);
  assert.equal(proposal?.prepDate, dates[4]);
  applyAction(readState().revision, { type: "acceptMenuProposal", id: proposal!.id });
  assert.equal(readState().meals.find(meal => meal.date === dates[6])?.prepDate, dates[4]);
});
test("literal Tuesday and Wednesday instructions create visible Monday prep dates", async () => {
  const preferences = "Menu planning:\nDinsdags en Woensdags wil ik niet koken, dus ik wil zondag en of maandag eten voor Dinsdag en Woensdag voorbereiden en in de koelkast doen om makkelijk op te warmen. Dit mogen dubbele porties zijn of zeer eenvoudige variaties.";
  updateState(readState().revision, state => {
    state.settings.preferences = preferences;
    state.recipes = Array.from({ length: 8 }, (_, index) => recipe(`batch-${index}`));
  });
  const monday = dates[4], tuesday = dates[5], wednesday = dates[6];
  mockModel((context, body) => {
    const input = JSON.parse(body.messages[1].content);
    assert.deepEqual(input.prepareAhead, { [tuesday]: monday, [wednesday]: monday });
    return assessmentOutput(context);
  });
  const result = await generateDinnerMenu(week, readState().revision, "manual", now);
  assert.equal(result.planned, 7);
  const meals = readState().meals;
  assert.equal(meals.find(meal => meal.date === tuesday)?.recipeId, meals.find(meal => meal.date === monday)?.recipeId);
  assert.notEqual(meals.find(meal => meal.date === wednesday)?.recipeId, meals.find(meal => meal.date === monday)?.recipeId);
  assert.deepEqual(readState().meals.filter(meal => meal.prepDate).map(meal => [meal.date, meal.prepDate]), [
    [tuesday, monday], [wednesday, monday],
  ]);
});
test("no-cook evenings stay empty if their allowed preparation day is already past", async () => {
  updateState(readState().revision, state => { state.settings.preferences = "Dinsdag en woensdag niet koken. Voorbereiden op zondag of maandag."; });
  const tuesday = dates[5], wednesday = dates[6];
  const count = mockModel();
  const result = await generateDinnerMenu(week, readState().revision, "manual", new Date(`${tuesday}T18:00:00Z`));
  assert.equal(count(), 0);
  assert.equal(result.planned, 0);
  assert.match(result.message, new RegExp(`${tuesday}.*${wednesday}`));
});
test("repeated generation preserves pending proposals without another AI request", async () => {
  const count = mockModel(context => output(context, ["linzen"]));
  await generateDinnerMenu(week, readState().revision, "manual", now);
  const before = readState();
  await generateDinnerMenu(week, before.revision, "manual", now);
  assert.equal(count(), 2); assert.deepEqual(readState(), before);
});
test("missing assessments and invented assessment keys never schedule unassessed recipes", async () => {
  for (const scenario of ["missing", "unknown"]) {
    const before = readState();
    const count = mockModel(context => {
      assert.equal(context.stage, "assessment");
      const result = assessmentOutput(context, ["linzen"]);
      if (scenario === "missing") delete result.suitability.r1;
      else result.suitability.invented = { suitable: true, blockedDates: [], reason: "Invented" };
      return result;
    });
    await assert.rejects(generateDinnerMenu(week, before.revision, "manual", now), /geschiktheid.*ongeldige gegevens/);
    assert.equal(count(), 2);
    assert.deepEqual(readState(), before); assert.equal(menuRuns()[0].status, "failed");
  }
});
test("an incomplete assessment gets one focused correction including the previous answer", async () => {
  const before = readState(); let assessments = 0;
  const count = mockModel((context, body) => {
    assert.deepEqual(readState(), before);
    if (context.stage === "proposals") return draftOutput(context);
    const result = assessmentOutput(context, ["linzen"]);
    if (assessments++ === 0) delete result.suitability.r1;
    else {
      assert.equal(body.messages[2].role, "assistant");
      assert.match(body.messages[3].content, /suitability.r1/);
    }
    return result;
  });
  const result = await generateDinnerMenu(week, before.revision, "manual", now);
  assert.equal(count(), 3); assert.equal(result.planned, 1); assert.equal(result.proposed, 6);
  assert.deepEqual(readState().meals.map(meal => meal.recipeId), ["linzen"]);
});
test("failed new proposals do not discard suitable saved recipes and retries fill only remaining dates", async () => {
  const before = readState();
  const count = mockModel((context, body) => {
    if (context.stage === "assessment") return assessmentOutput(context, ["linzen"]);
    const result = draftOutput(context);
    for (const proposal of Object.values(result.proposals)) proposal.recipe.title = "Dubbele titel";
    if (body.messages.length > 2) assert.match(body.messages[3].content, /dubbele/);
    return result;
  });
  const result = await generateDinnerMenu(week, before.revision, "manual", now);
  assert.equal(count(), 3); assert.equal(result.planned, 1); assert.equal(result.proposed, 0); assert.equal(result.partial, true);
  assert.match(result.message, /1 avond is ingepland.*6 avonden ontbreken/);
  const partial = readState();
  assert.deepEqual(partial.meals.map(meal => meal.recipeId), ["linzen"]);
  assert.deepEqual(partial.recipes, before.recipes); assert.equal(partial.menuProposals?.length, 0);
  assert.equal(menuRuns()[0].status, "failed");
  assert.equal(db().prepare("SELECT count(*) AS n FROM email_events WHERE kind='menu_ready'").get()?.n, 0);
  mockModel(context => { assert.ok(!context.openDates.includes(dates[0])); return output(context, []); });
  const retry = await generateDinnerMenu(week, partial.revision, "manual", now);
  assert.equal(retry.planned, 0); assert.equal(retry.proposed, 6); assert.equal(retry.partial, false);
  assert.deepEqual(readState().meals, partial.meals); assert.equal(menuRuns()[0].status, "completed");
});
test("recently used suitable recipes are chosen after suitable recipes not used recently", async () => {
  updateState(readState().revision, state => {
    state.recipes = Array.from({ length: 8 }, (_, index) => recipe(`dinner-${index}`));
    state.meals = [{ id: "last-week", date: plusDays(week, -1), slot: "dinner", recipeId: "dinner-0", servings: 2 }];
  });
  const count = mockModel(context => { assert.equal(context.stage, "assessment"); return assessmentOutput(context); });
  const result = await generateDinnerMenu(week, readState().revision, "manual", now);
  assert.equal(result.planned, 7); assert.equal(count(), 1);
  assert.deepEqual(readState().meals.filter(meal => meal.date >= week).map(meal => meal.recipeId), Array.from({ length: 7 }, (_, index) => `dinner-${index + 1}`));
  assert.equal(readState().meals[0].id, "last-week");
});
test("an empty recipe book requests only new proposals, with fixed slots and household portions", async () => {
  updateState(readState().revision, state => { state.recipes = []; });
  const count = mockModel((context, body) => {
    assert.equal(context.stage, "proposals"); assert.equal(context.slots.length, 7);
    const schema = body.response_format.json_schema.schema;
    assert.deepEqual(Object.keys(schema.properties), ["proposals"]);
    assert.deepEqual(schema.properties.proposals.required, context.slots.map(slot => slot.ref));
    return draftOutput(context);
  });
  const result = await generateDinnerMenu(week, readState().revision, "manual", now);
  assert.equal(result.planned, 0); assert.equal(result.proposed, 7); assert.equal(count(), 1);
  assert.deepEqual(readState().menuProposals!.map(proposal => proposal.date), dates);
  assert.ok(readState().menuProposals!.every(proposal => proposal.recipe.servings === 4));
});
test("invalid proposal portions cannot prevent suitable saved dinners from being planned", async () => {
  const count = mockModel(context => {
    if (context.stage === "assessment") return assessmentOutput(context, ["linzen"]);
    const result = draftOutput(context);
    result.proposals.d0.recipe.servings = 2;
    return result;
  });
  const result = await generateDinnerMenu(week, readState().revision, "manual", now);
  assert.equal(count(), 3); assert.equal(result.planned, 1); assert.equal(result.partial, true);
  assert.match(result.message, /precies 4 personen/);
  assert.equal(readState().menuProposals!.length, 0); assert.equal(readState().meals[0].servings, 4);
});
test("a failed proposal request preserves the completed suitability assessment and saved dinner", async () => {
  mockModel(context => output(context, ["linzen"]));
  const fixture = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const context = JSON.parse(JSON.parse(String(init?.body)).messages[1].content);
    return context.stage === "proposals" ? Response.json({ error: "private provider details" }, { status: 429 }) : fixture(url, init);
  };
  const result = await generateDinnerMenu(week, readState().revision, "manual", now);
  assert.equal(result.partial, true); assert.equal(result.planned, 1); assert.match(result.message, /429/);
  assert.deepEqual(readState().meals.map(meal => meal.recipeId), ["linzen"]);
  assert.doesNotMatch(menuRuns()[0].message, /private provider details/);
  assert.equal(db().prepare("SELECT output FROM usage").get()?.output, 200);
});
test("without any suitable saved recipe invalid proposals leave all household state unchanged", async () => {
  const before = readState();
  const count = mockModel(context => {
    if (context.stage === "assessment") return assessmentOutput(context, []);
    const result = draftOutput(context);
    result.proposals.d0.recipe.title = "Maaltijd linzen";
    return result;
  });
  await assert.rejects(generateDinnerMenu(week, before.revision, "manual", now), /receptvoorstellen.*bestaande naam/);
  assert.equal(count(), 3); assert.deepEqual(readState(), before);
});
test("household edits during proposal generation reject the entire stale plan, including saved selections", async () => {
  const before = readState();
  mockModel(context => {
    if (context.stage === "proposals") applyAction(readState().revision, { type: "manualItem", item: { name: "Thee", amount: 1, unit: "pcs" } });
    return output(context, ["linzen"]);
  });
  await assert.rejects(generateDinnerMenu(week, before.revision, "manual", now), /huishouden is gewijzigd/);
  assert.equal(readState().meals.length, 0); assert.equal(readState().menuProposals!.length, 0);
  assert.equal(readState().manualItems[0].name, "Thee");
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
  await runScheduledMenu(now); assert.equal(count(), 2);
  await runScheduledMenu(new Date(now.getTime() + 60000)); assert.equal(count(), 2);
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
  assert.equal(count(), 2); assert.equal(menuRuns()[0].status, "completed");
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
