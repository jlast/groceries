import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import type { Recipe } from "../lib/schema";

process.env.DATABASE_PATH = `./data/test-jumbo-chat-${randomUUID()}.sqlite`;
process.env.OPENAI_API_KEY = "offline-test-key";
process.env.JUMBO_MCP_TOKEN = "fixture-token";
const { chat } = await import("../lib/chat");
const { db, readState, updateState } = await import("../lib/db");
const { applyAction } = await import("../lib/actions");
const originalFetch = globalThis.fetch;
let mcpCalls: { name: string; arguments: Record<string, unknown> }[] = [];
let mcpResponse: (args: { name: string; arguments: Record<string, unknown> }) => unknown;
const server = createServer(async (req, res) => {
  if (req.method === "GET") { res.writeHead(405).end(); return; }
  if (req.headers.authorization !== "Bearer fixture-token") { res.writeHead(401).end(); return; }
  let raw = ""; for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  if (body.id === undefined) { res.writeHead(202).end(); return; }
  let result: unknown;
  if (body.method === "initialize") result = { protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } };
  else { mcpCalls.push(body.params); result = mcpResponse(body.params); }
  res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
});
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
process.env.JUMBO_MCP_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
beforeEach(() => {
  mcpCalls = [];
  globalThis.fetch = originalFetch;
  updateState(readState().revision, state => { state.recipes = state.recipes.filter(recipe => !recipe.source); });
});
after(() => {
  globalThis.fetch = originalFetch; server.close(); db().close();
  for (const suffix of ["", "-wal", "-shm"]) rmSync(process.env.DATABASE_PATH! + suffix, { force: true });
});
const tool = (name: string, args: unknown, id = "call1") => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });
const completion = (calls: ReturnType<typeof tool>[] = [], content: string | null = null) => Response.json({ usage: { prompt_tokens: 20, completion_tokens: 10 }, choices: [{ message: { content, tool_calls: calls } }] });
const mcp = (data: unknown) => ({ content: [{ type: "text", text: JSON.stringify(data) }] });
const recipe: Omit<Recipe, "id" | "source"> = { title: "Linzensoep", meal: "dinner", servings: 4, minutes: 25, ingredients: [{ name: "Rode linzen", amount: 300, unit: "g" }], instructions: "Kook de linzen gaar in water.", tags: [] };
const page = { id: "soup", title: "Mijn linzensoep", products_count: 1, total: 1, offset: 0, next_offset: null, items: [{ id: "item", title: "Rode linzen", pack_size: "500 g", quantity: { amount: 1, unit: "PIECES" } }] };

function model(respond: (request: { messages: { role: string; content: string; tool_call_id?: string }[] }, turn: number) => Response) {
  let turn = 0;
  globalThis.fetch = async (input, init) => {
    if (String(input) !== "https://api.openai.com/v1/chat/completions") return originalFetch(input, init);
    return respond(JSON.parse(String(init?.body)), turn++);
  };
}

test("chat reads named list data over MCP, passes tool results back to AI, and changes no household data", async () => {
  const before = readState();
  const usageBefore = db().prepare("SELECT input,output FROM usage").get() as { input: number; output: number } | undefined;
  mcpResponse = args => { assert.equal(args.name, "jumbo_list_saved_lists"); return mcp({ lists: [{ id: "soup", title: "Mijn linzensoep", products_count: 1 }], next_offset: null }); };
  model((request, turn) => {
    if (turn === 0) return completion([tool("list_jumbo_lists", { kind: "CUSTOMER", offset: 0 })]);
    const result = request.messages.find(message => message.role === "tool")!;
    assert.equal(result.tool_call_id, "call1");
    assert.equal(JSON.parse(result.content).lists[0].title, "Mijn linzensoep");
    return completion([], "Je hebt het lijstje Mijn linzensoep. Welk lijstje wil je importeren?");
  });
  const result = await chat("cook", "Bekijk mijn opgeslagen Jumbo-lijstjes", "2026-12-14", before.revision);
  assert.equal(result.changed, false); assert.match(result.reply, /Mijn linzensoep/);
  assert.deepEqual(readState(), before); assert.equal(mcpCalls.length, 1);
  const usage = db().prepare("SELECT input,output FROM usage").get() as { input: number; output: number };
  assert.equal(usage.input - (usageBefore?.input ?? 0), 40); assert.equal(usage.output - (usageBefore?.output ?? 0), 20);
});
test("chat imports exactly the selected list, keeps its source, and preserves it when editing", async () => {
  const before = readState();
  mcpResponse = args => { assert.equal(args.name, "jumbo_get_saved_list"); assert.equal(args.arguments.list_id, "soup"); return mcp(page); };
  model((_request, turn) => turn === 0 ? completion([tool("get_jumbo_list", { list_id: "soup", offset: 0 })]) : completion([tool("import_jumbo_recipe", { list_id: "soup", recipe })]));
  const result = await chat("cook", "Importeer Mijn linzensoep voor 4 met 300 g linzen en stel een bereiding voor", "2026-12-14", before.revision);
  assert.equal(result.changed, true);
  const imported = readState().recipes.find(item => item.source?.id === "soup")!;
  assert.equal(readState().recipes.length, before.recipes.length + 1);
  assert.equal(imported.ingredients[0].amount, 300);
  assert.deepEqual(imported.source, { type: "jumbo-list", id: "soup", title: "Mijn linzensoep" });
  const { source: _, ...edited } = imported;
  applyAction(readState().revision, { type: "recipe", recipe: { ...edited, title: "Mijn aangepaste soep" } });
  assert.deepEqual(readState().recipes.find(item => item.id === imported.id)?.source, imported.source);
});
test("an already imported list cannot be duplicated", async () => {
  updateState(readState().revision, state => state.recipes.push({ ...recipe, meal: "dinner", id: "existing-import", source: { type: "jumbo-list", id: "soup", title: "Mijn linzensoep" } }));
  const before = readState();
  mcpResponse = () => mcp(page);
  model((_request, turn) => turn === 0 ? completion([tool("get_jumbo_list", { list_id: "soup", offset: 0 })]) : completion([tool("import_jumbo_recipe", { list_id: "soup", recipe })]));
  await assert.rejects(chat("cook", "Importeer Mijn linzensoep", "2026-12-14", before.revision), /al geïmporteerd/);
  assert.deepEqual(readState(), before);
});
test("chat imports a list requested by name using the canonical ID returned by MCP", async () => {
  const before = readState();
  const id = "61bc6b555867da72f959880e";
  mcpResponse = args => { assert.equal(args.arguments.list_id, "Bami"); return mcp({ ...page, id, title: "Bami", requested_list: "Bami" }); };
  model((_request, turn) => turn === 0 ? completion([tool("get_jumbo_list", { list_id: "Bami", offset: 0 })]) : completion([tool("import_jumbo_recipe", { list_id: "Bami", recipe: { ...recipe, title: "Bami" } })]));
  const result = await chat("cook", "Converteer Bami van het lijstje naar een recept voor vier personen", "2026-12-14", before.revision);
  assert.ok(result.changed);
  assert.equal(readState().recipes.find(item => item.title === "Bami")?.source?.id, id);
});
test("all pages of a selected list can be read before one import", async () => {
  const before = readState();
  mcpResponse = args => mcp({ ...page, total: 2, products_count: 2, offset: args.arguments.offset, next_offset: args.arguments.offset === 0 ? 1 : null, items: [{ ...page.items[0], id: `item${args.arguments.offset}` }] });
  model((_request, turn) => turn < 2 ? completion([tool("get_jumbo_list", { list_id: "soup", offset: turn })]) : completion([tool("import_jumbo_recipe", { list_id: "soup", recipe })]));
  const result = await chat("cook", "Importeer mijn soep voor 4 met 300 g linzen", "2026-12-14", before.revision);
  assert.ok(result.changed);
  assert.deepEqual(mcpCalls.map(call => call.arguments.offset), [0, 1]);
  assert.equal(readState().recipes.length, before.recipes.length + 1);
});
test("importing an unread or partially read list cannot save any local changes", async () => {
  const before = readState();
  model(() => completion([tool("import_jumbo_recipe", { list_id: "soup", recipe })]));
  await assert.rejects(chat("cook", "Importeer soep", "2026-12-14", before.revision), /volledige gekozen/);
  assert.equal(mcpCalls.length, 0); assert.deepEqual(readState(), before);
  mcpResponse = () => mcp({ ...page, total: 2, products_count: 2, next_offset: 1 });
  model((_request, turn) => turn === 0 ? completion([tool("get_jumbo_list", { list_id: "soup", offset: 0 })]) : completion([tool("import_jumbo_recipe", { list_id: "soup", recipe })]));
  await assert.rejects(chat("cook", "Importeer soep", "2026-12-14", before.revision), /volledige gekozen/);
  assert.deepEqual(readState(), before);
});
test("bulk imports are rejected atomically", async () => {
  const before = readState();
  model(() => completion([tool("import_jumbo_recipe", { list_id: "soup", recipe }), tool("import_jumbo_recipe", { list_id: "pasta", recipe }, "call2")]));
  await assert.rejects(chat("cook", "Importeer alle lijstjes", "2026-12-14", before.revision), /één Jumbo-lijstje/);
  assert.deepEqual(readState(), before); assert.equal(mcpCalls.length, 0);
});
test("the generic save tool after reading one list is transparently treated as a source-aware import", async () => {
  const before = readState();
  mcpResponse = () => mcp(page);
  model((_request, turn) => turn === 0 ? completion([tool("get_jumbo_list", { list_id: "soup", offset: 0 })]) : completion([tool("save_recipe", recipe)]));
  const result = await chat("cook", "Importeer mijn soep", "2026-12-14", before.revision);
  assert.ok(result.changed);
  assert.equal(readState().recipes.length, before.recipes.length + 1);
  assert.equal(readState().recipes.find(item => item.source?.id === "soup")?.source?.title, page.title);
});
test("the generic save fallback still rejects a partially read list without saving changes", async () => {
  const before = readState();
  mcpResponse = () => mcp({ ...page, total: 2, products_count: 2, next_offset: 1 });
  model((_request, turn) => turn === 0 ? completion([tool("get_jumbo_list", { list_id: "soup", offset: 0 })]) : completion([tool("save_recipe", recipe)]));
  await assert.rejects(chat("cook", "Importeer mijn soep", "2026-12-14", before.revision), /volledige gekozen/);
  assert.deepEqual(readState(), before);
});
test("a model repeatedly reading lists hits the round limit without changing recipes", async () => {
  const before = readState();
  mcpResponse = () => mcp(page);
  model(() => completion([tool("get_jumbo_list", { list_id: "soup", offset: 0 })]));
  await assert.rejects(chat("cook", "Lees mijn soep", "2026-12-14", before.revision), /te veel stappen/);
  assert.equal(mcpCalls.length, 4); assert.deepEqual(readState(), before);
});
test("failed MCP reads do not become fabricated recipes", async () => {
  const before = readState();
  mcpResponse = () => ({ isError: true, content: [{ type: "text", text: "Jumbo-login verlopen" }] });
  model(() => completion([tool("get_jumbo_list", { list_id: "soup", offset: 0 })]));
  await assert.rejects(chat("cook", "Importeer soep", "2026-12-14", before.revision), /login verlopen/);
  assert.deepEqual(readState(), before);
});
test("shared edits during MCP reads prevent stale recipe imports", async () => {
  const before = readState();
  mcpResponse = () => mcp(page);
  model((_request, turn) => {
    if (turn === 0) return completion([tool("get_jumbo_list", { list_id: "soup", offset: 0 })]);
    applyAction(readState().revision, { type: "manualItem", item: { name: "Thee", amount: 1, unit: "pcs" } });
    return completion([tool("import_jumbo_recipe", { list_id: "soup", recipe })]);
  });
  await assert.rejects(chat("cook", "Importeer soep", "2026-12-14", before.revision), /huishouden is gewijzigd/);
  assert.equal(readState().recipes.length, before.recipes.length);
  assert.ok(readState().manualItems.some(item => item.name === "Thee"));
});

test("chat edits a saved recipe in place and formats updated ingredients and steps", async () => {
  const before = readState();
  const existing = before.recipes[0];
  model((request, turn) => {
    if (turn === 0) return completion([tool("get_recipe", { recipeId: existing.id })]);
    const result = request.messages.find(message => message.role === "tool")!;
    assert.equal(JSON.parse(result.content).instructions, existing.instructions);
    return completion([tool("edit_recipe", {
      recipeId: existing.id,
      changes: {
        title: null,
        ingredients: [{ name: "  rode linzen", amount: 300, unit: "gram" }],
        instructions: "4. Spoel de linzen.\n\n- Kook de linzen.",
      },
    })]);
  });

  const result = await chat("cook", "Pas dit recept aan met rode linzen", "2026-12-14", before.revision);
  const after = readState();
  assert.match(result.reply, /bijgewerkt/);
  assert.deepEqual(after.recipes.map(item => item.id), before.recipes.map(item => item.id));
  assert.deepEqual(after.meals, before.meals);
  assert.deepEqual(after.recipes[0], {
    ...existing,
    ingredients: [{ name: "Rode linzen", amount: 300, unit: "g" }],
    instructions: "1. Spoel de linzen.\n2. Kook de linzen.",
  });
});
