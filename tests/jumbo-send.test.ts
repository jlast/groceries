import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
process.env.DATABASE_PATH = `./data/test-send-${randomUUID()}.sqlite`;
process.env.JUMBO_MCP_TOKEN = "send-fixture";
const { db, readState, updateState } = await import("../lib/db");
const { prepareProductBatch, sendProductList } = await import("../lib/jumbo-send");
const tomato = { sku: "tomato", title: "Jumbo Snoeptomaten", pack_size: "500 g", image: null, price: 199, promo_price: null, is_available: true };
const milk = { ...tomato, sku: "milk", title: "Jumbo Halfvolle Melk", pack_size: "1 l" };
let writes = 0, onSearch: (() => void) | undefined;
const server = createServer(async (req, res) => {
  if (req.method === "GET") { res.writeHead(405).end(); return; }
  if (req.headers.authorization !== "Bearer send-fixture") { res.writeHead(401).end(); return; }
  let text = ""; for await (const chunk of req) text += chunk;
  const body = JSON.parse(text); if (body.id === undefined) { res.writeHead(202).end(); return; }
  let result;
  if (body.method === "initialize") result = { protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "send-fixture", version: "1" } };
  else {
    const { name, arguments: args } = body.params; let data;
    if (name === "jumbo_search_catalog") { onSearch?.(); data = { products: args.query.toLowerCase().includes("melk") ? [milk, { ...milk, sku: "full", title: "Jumbo Volle Melk" }] : [tomato] }; }
    else if (name === "jumbo_get_products") data = { products: [milk, tomato].filter(product => args.skus.includes(product.sku)) };
    else { assert.equal(name, "jumbo_sync_products"); writes++; assert.ok(args.items.every((item: { sku?: string }) => !!item.sku)); data = { status: "ok", products_only: true }; }
    result = { content: [{ type: "text", text: JSON.stringify(data) }] };
  }
  res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
});
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
process.env.JUMBO_MCP_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
beforeEach(() => {
  writes = 0; onSearch = undefined;
  updateState(readState().revision, state => { state.meals = []; state.checked = {}; state.jumboProducts = {}; state.manualItems = [
    { id: "milk", name: "Melk", amount: 1000, unit: "ml", manual: true, completed: false, sources: [] },
    { id: "tomato", name: "Snoeptomaten", amount: 500, unit: "g", manual: true, completed: false, sources: [] },
  ]; });
});
after(() => { server.close(); db().close(); for (const suffix of ["", "-wal", "-shm"]) rmSync(process.env.DATABASE_PATH! + suffix, { force: true }); });
test("preparation saves certain matches, leaves ambiguous milk for a prompt, and performs no Jumbo writes", async () => {
  const result = await prepareProductBatch("2026-12-10", readState().revision, 0);
  assert.equal(result.matches.find(match => match.key === "snoeptomaten|g")?.selected?.sku, "tomato");
  assert.equal(result.matches.find(match => match.key === "melk|ml")?.selected, null);
  assert.equal(readState().jumboProducts?.["snoeptomaten|g"].sku, "tomato"); assert.equal(writes, 0);
  await assert.rejects(sendProductList("2026-12-10", result.revision), /Niet alle boodschappen/); assert.equal(writes, 0);
});
test("after choosing the uncertain item only product-only sync is called", async () => {
  await prepareProductBatch("2026-12-10", readState().revision, 0);
  updateState(readState().revision, state => { state.jumboProducts!["melk|ml"] = milk; });
  const result = await sendProductList("2026-12-10", readState().revision);
  assert.equal(result.products_only, true); assert.equal(writes, 1);
});
test("edits made during catalogue search reject the stale batch without overwriting choices", async () => {
  const before = readState(); let changed = false;
  onSearch = () => { if (!changed) { changed = true; updateState(readState().revision, state => { state.settings.name = "Gewijzigd"; }); } };
  await assert.rejects(prepareProductBatch("2026-12-10", before.revision, 0), /huishouden is gewijzigd/);
  assert.equal(readState().settings.name, "Gewijzigd"); assert.deepEqual(readState().jumboProducts, {}); assert.equal(writes, 0);
});
