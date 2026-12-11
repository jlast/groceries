import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { callJumbo, jumboStatus } from "../lib/jumbo";
let calls = 0;
const server = createServer(async (req, res) => {
  if (req.method === "GET") { res.writeHead(405).end(); return; }
  if (req.headers.authorization !== "Bearer integration-test") { res.writeHead(401).end(); return; }
  let raw = ""; for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  if (body.id === undefined) { res.writeHead(202).end(); return; }
  let result: unknown;
  if (body.method === "initialize") result = { protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } };
  else if (body.method === "tools/list") result = { tools: [{ name: "jumbo_get_basket", inputSchema: { type: "object" } }, { name: "jumbo_submit_order", inputSchema: { type: "object" } }] };
  else { calls++; result = { content: [{ type: "text", text: JSON.stringify({ lines: [{ name: "Milk", quantity: 2 }], subtotal: 300 }) }] }; }
  res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
});
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
const address = server.address() as { port: number };
process.env.JUMBO_MCP_URL = `http://127.0.0.1:${address.port}/mcp`;
process.env.JUMBO_MCP_TOKEN = "integration-test";
after(() => server.close());
test("connects through real MCP HTTP transport with bearer auth", async () => {
  const status = await jumboStatus();
  assert.ok(status.connected); assert.ok(status.tools.includes("jumbo_get_basket")); assert.equal(status.checkout, false);
  const basket = await callJumbo("jumbo_get_basket");
  assert.equal(basket.subtotal, 300); assert.equal(calls, 1);
});
test("does not expose discovered checkout tools as callable operations", async () => {
  await assert.rejects(callJumbo("jumbo_submit_order"), /niet ingeschakeld/);
  assert.equal(calls, 1);
});
