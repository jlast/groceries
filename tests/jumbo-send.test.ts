import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
process.env.DATABASE_PATH = `./data/test-send-${randomUUID()}.sqlite`;
process.env.JUMBO_MCP_TOKEN = "send-fixture";
const { db, readState, updateState } = await import("../lib/db");
const { prepareProductBatch, sendProductsToBasket } = await import("../lib/jumbo-send");
const { preselectProducts, preselectRecipeProducts, productSuggestions } = await import("../lib/jumbo-suggestions");
const tomato = { sku: "tomato", title: "Jumbo Snoeptomaten", pack_size: "500 g", image: "https://images.jumbo.com/tomato.png", price: 199, promo_price: null, is_available: true };
const milk = { ...tomato, sku: "milk", title: "Jumbo Halfvolle Melk", pack_size: "1 l" };
const strawberries = [
  { ...tomato, sku: "mix", title: "Kwarktaart Aardbeismaak Bakmix 440 g", pack_size: "440 g" },
  { ...tomato, sku: "strawberry-400", title: "Jumbo Nederlandse Aardbeien 400 g", pack_size: "400 g" },
  { ...tomato, sku: "strawberry-250", title: "Jumbo Nederlandse Aardbeien 250 g", pack_size: "250 g" },
];
let writes = 0, onSearch: ((query: string) => void) | undefined;
let tomatoAvailable = true;
let sent: { sku: string; quantity: number }[] = [], rejectWrite = false;
const server = createServer(async (req, res) => {
  if (req.method === "GET") { res.writeHead(405).end(); return; }
  if (req.headers.authorization !== "Bearer send-fixture") { res.writeHead(401).end(); return; }
  let text = ""; for await (const chunk of req) text += chunk;
  const body = JSON.parse(text); if (body.id === undefined) { res.writeHead(202).end(); return; }
  let result;
  if (body.method === "initialize") result = { protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "send-fixture", version: "1" } };
  else {
    const { name, arguments: args } = body.params; let data;
    if (name === "jumbo_search_catalog") {
      onSearch?.(args.query);
      const query = args.query.toLowerCase();
      const products = query.includes("melk") ? [milk, { ...milk, sku: "full", title: "Jumbo Volle Melk" }] : query.includes("aardbei") ? strawberries : [tomato];
      data = { products };
    }
    else if (name === "jumbo_get_products") data = { products: [milk, { ...tomato, is_available: tomatoAvailable }].filter(product => args.skus.includes(product.sku)) };
    else {
      assert.equal(name, "jumbo_fill_basket");
      writes++;
      sent = args.lines;
      if (rejectWrite) result = { isError: true, content: [{ type: "text", text: "Jumbo heeft de aantallen niet bevestigd." }] };
      else data = {
        added: sent.reduce((sum, line) => sum + line.quantity, 0),
        basket: { id: "basket", lines: sent.map(line => ({ ...line, title: line.sku })) },
      };
    }
    if (result === undefined) result = { content: [{ type: "text", text: JSON.stringify(data) }] };
  }
  res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
});
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
process.env.JUMBO_MCP_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
beforeEach(() => {
  writes = 0; onSearch = undefined; sent = []; rejectWrite = false;
  tomatoAvailable = true;
  db().exec("DELETE FROM email_deliveries; DELETE FROM email_events; DELETE FROM jumbo_suggestions;");
  updateState(readState().revision, state => { state.meals = []; state.checked = {}; state.jumboProducts = {}; state.manualItems = [
    { id: "milk", name: "Melk", amount: 1000, unit: "ml", manual: true, completed: false, sources: [] },
    { id: "tomato", name: "Snoeptomaten", amount: 500, unit: "g", manual: true, completed: false, sources: [] },
  ]; });
});
after(() => { server.close(); db().close(); for (const suffix of ["", "-wal", "-shm"]) rmSync(process.env.DATABASE_PATH! + suffix, { force: true }); });
test("preparation saves certain matches, leaves ambiguous milk for a prompt, and performs no Jumbo writes", async () => {
  const result = await prepareProductBatch("2026-12-10", readState().revision, 0);
  assert.equal(result.matches.find(match => match.key === "snoeptomaat|g")?.selected?.sku, "tomato");
  assert.equal(result.matches.find(match => match.key === "melk|ml")?.selected, null);
  assert.equal(readState().jumboProducts?.["snoeptomaat|g"].sku, "tomato"); assert.equal(writes, 0);
  await assert.rejects(sendProductsToBasket("2026-12-10", result.revision), /Kies eerst een Jumbo-product/); assert.equal(writes, 0);
});
test("the send uses pack quantities and the active basket tool", async () => {
  updateState(readState().revision, state => { state.jumboProducts = { "melk|ml": milk, "snoeptomaat|g": tomato }; });
  const result = await sendProductsToBasket("2026-12-10", readState().revision);
  assert.deepEqual(sent, [{ sku: "milk", quantity: 1 }, { sku: "tomato", quantity: 1 }]);
  assert.equal(result.added, 2);
  assert.equal(result.basket.lines.find(line => line.sku === tomato.sku)?.image, tomato.image);
  assert.equal(db().prepare("SELECT count(*) AS n FROM email_events WHERE kind='list_ready'").get()?.n, 1);
});
test("an unconfirmed basket change does not send a success notification", async () => {
  updateState(readState().revision, state => { state.jumboProducts = { "melk|ml": milk, "snoeptomaat|g": tomato }; });
  rejectWrite = true;
  await assert.rejects(sendProductsToBasket("2026-12-10", readState().revision), /aantallen niet bevestigd/);
  assert.equal(writes, 1);
  assert.equal(db().prepare("SELECT count(*) AS n FROM email_events WHERE kind='list_ready'").get()?.n, 0);
  assert.equal(db().prepare("SELECT count(*) AS n FROM email_events WHERE kind='attention'").get()?.n, 1);
});
test("edits made during catalogue search reject the stale batch without overwriting choices", async () => {
  const before = readState(); let changed = false;
  onSearch = () => { if (!changed) { changed = true; updateState(readState().revision, state => { state.settings.name = "Gewijzigd"; }); } };
  await assert.rejects(prepareProductBatch("2026-12-10", before.revision, 0), /huishouden is gewijzigd/);
  assert.equal(readState().settings.name, "Gewijzigd"); assert.deepEqual(readState().jumboProducts, {}); assert.equal(writes, 0);
});
test("recipe preselection skips staples, reuses choices, and checks stock before sending", async () => {
  const state = readState();
  const recipe = { ...state.recipes[0], ingredients: [
    { name: "Snoeptomaat", amount: 0.25, unit: "kg" as const },
    { name: "Snoeptomaten", amount: 250, unit: "g" as const },
    { name: "Melk", amount: 1, unit: "l" as const },
    { name: "Zout", amount: 1, unit: "tsp" as const, inStock: true },
  ] };
  const queries: string[] = [];
  onSearch = query => { queries.push(query); };
  const matches = await preselectRecipeProducts(recipe, state.jumboProducts);
  assert.deepEqual(queries.sort(), ["Melk", "Snoeptomaat"]);
  assert.equal(matches[0].ingredient.amount, 0.5);
  assert.equal(matches[0].selected?.sku, tomato.sku);
  assert.equal(matches[1].selected, null);
  assert.equal(productSuggestions()["snoeptomaat|g"].image, tomato.image);
  assert.equal(readState().revision, state.revision);
  assert.equal(writes, 0);

  queries.length = 0;
  await preselectRecipeProducts(recipe, state.jumboProducts);
  assert.deepEqual(queries, []);
  const prepared = await prepareProductBatch("2026-12-10", state.revision, 0);
  assert.deepEqual(queries, ["Melk"]);
  assert.equal(prepared.matches.find(match => match.selected)?.selected?.sku, tomato.sku);
  tomatoAvailable = false;
  const rechecked = await prepareProductBatch("2026-12-10", prepared.revision, 0);
  assert.match(rechecked.matches.find(match => match.key === "snoeptomaat|g")?.reason ?? "", /niet beschikbaar/);
  assert.equal(rechecked.matches.every(match => !match.selected), true);
  assert.equal(writes, 0);
});

test("cached catalogue results are ranked again when a recipe needs another package size", async () => {
  const ingredient = { name: "Aardbeien", amount: 250, unit: "g" as const };
  const legacy = JSON.stringify(strawberries[0]);
  db().prepare("INSERT INTO jumbo_suggestions (ingredient_key, candidates, selected, checked_at) VALUES (?, ?, ?, ?)")
    .run("aardbei|g", JSON.stringify(strawberries), legacy, Date.now());
  assert.equal(productSuggestions()["aardbei|g"], undefined);
  const queries: string[] = [];
  onSearch = query => { queries.push(query); };

  const small = await preselectProducts([ingredient], {});
  const large = await preselectProducts([{ ...ingredient, amount: 350 }], {});
  assert.deepEqual(queries, ["Aardbeien"]);
  assert.deepEqual(small[0].candidates.map(item => item.sku), ["strawberry-250", "strawberry-400"]);
  assert.equal(small[0].selected?.sku, "strawberry-250");
  assert.equal(large[0].selected?.sku, "strawberry-400");
  assert.equal(productSuggestions()["aardbei|g"].sku, "strawberry-400");
  assert.equal(writes, 0);
});
