import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";

process.env.DATABASE_PATH = `./data/test-selection-${randomUUID()}.sqlite`;
process.env.JUMBO_MCP_TOKEN = "selection-fixture";
const { selectJumboProduct } = await import("../lib/jumbo-selection");
const { db, readState, updateState } = await import("../lib/db");
const { ingredientKey } = await import("../lib/planning");
const product = { sku: "753536PAK", title: "Jumbo Halfvolle Melk 1,5 L", pack_size: "1.5 L", image: null, price: 179, promo_price: null, is_available: true };
let products = [product];
let calls = 0;
let onLookup: (() => void) | undefined;
const server = createServer(async (req, res) => {
  if (req.method === "GET") { res.writeHead(405).end(); return; }
  if (req.headers.authorization !== "Bearer selection-fixture") { res.writeHead(401).end(); return; }
  let text = ""; for await (const chunk of req) text += chunk;
  const body = JSON.parse(text);
  if (body.id === undefined) { res.writeHead(202).end(); return; }
  let result;
  if (body.method === "initialize") result = { protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "selection-fixture", version: "1" } };
  else {
    calls++; assert.equal(body.params.name, "jumbo_get_products");
    assert.deepEqual(body.params.arguments.skus, [product.sku]); onLookup?.();
    result = { content: [{ type: "text", text: JSON.stringify({ products }) }] };
  }
  res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
});
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
process.env.JUMBO_MCP_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
beforeEach(() => { calls = 0; products = [product]; onLookup = undefined; updateState(readState().revision, state => { state.jumboProducts = {}; }); });
after(() => { server.close(); db().close(); for (const suffix of ["", "-wal", "-shm"]) rmSync(process.env.DATABASE_PATH! + suffix, { force: true }); });

test("product choices are verified through MCP and retained under a quantity-independent ingredient key", async () => {
  const before = readState();
  await selectJumboProduct(before.revision, { name: "Melk", unit: "l" }, product.sku);
  const key = ingredientKey({ name: " melk ", amount: 3000, unit: "ml" });
  assert.deepEqual(readState().jumboProducts?.[key], product);
  assert.equal(calls, 1);
});
test("removing a choice restores text-only sending without a catalogue request", async () => {
  await selectJumboProduct(readState().revision, { name: "Melk", unit: "l" }, product.sku);
  calls = 0;
  await selectJumboProduct(readState().revision, { name: "Melk", unit: "ml" }, null);
  assert.equal(calls, 0); assert.deepEqual(readState().jumboProducts, {});
});
test("unavailable or missing products never replace a saved choice", async () => {
  const before = readState(); products = [{ ...product, is_available: false }];
  await assert.rejects(selectJumboProduct(before.revision, { name: "Melk", unit: "l" }, product.sku), /niet beschikbaar/);
  assert.deepEqual(readState(), before);
  products = [];
  await assert.rejects(selectJumboProduct(before.revision, { name: "Melk", unit: "l" }, product.sku), /niet gevonden/);
  assert.deepEqual(readState(), before);
});
test("household edits made during product lookup are preserved and reject stale selections", async () => {
  const before = readState();
  onLookup = () => updateState(readState().revision, state => { state.settings.name = "Nieuwe huishoudnaam"; });
  await assert.rejects(selectJumboProduct(before.revision, { name: "Melk", unit: "l" }, product.sku), /huishouden is gewijzigd/);
  assert.equal(readState().settings.name, "Nieuwe huishoudnaam"); assert.deepEqual(readState().jumboProducts, {});
});
