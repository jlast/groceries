import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

// Deliberate server-side allowlist: no checkout/order/payment tools can be called.
const allowed = new Set(["jumbo_login", "jumbo_search_products", "jumbo_get_basket", "jumbo_get_shopping_list", "jumbo_add_shopping_list_items"]);
async function connected<T>(operation: (client: Client) => Promise<T>) {
  if (!process.env.JUMBO_MCP_URL) throw new Error("Jumbo is niet verbonden. Stel JUMBO_MCP_URL in op de server.");
  const client = new Client({ name: "weektable", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(process.env.JUMBO_MCP_URL), {
    requestInit: { headers: process.env.JUMBO_MCP_TOKEN ? { Authorization: `Bearer ${process.env.JUMBO_MCP_TOKEN}` } : {} },
  });
  try { await client.connect(transport, { timeout: 15000 }); return await operation(client); }
  finally { await client.close().catch(() => {}); }
}
export async function jumboStatus() {
  if (!process.env.JUMBO_MCP_URL) return { connected: false, configured: false, tools: [], basketWrites: false, delivery: false, checkout: false };
  return connected(async client => {
    const tools = await client.listTools({}, { timeout: 15000 });
    return { connected: true, configured: true, tools: tools.tools.map(t => t.name), basketWrites: false, delivery: false, checkout: false };
  });
}
export async function callJumbo(name: string, args: Record<string, unknown> = {}) {
  if (!allowed.has(name)) throw new Error("Deze Jumbo-actie is niet ingeschakeld. Bestellingen plaatsen vereist een apart toestemmingsproces.");
  return connected(async client => {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 45000 });
    const text = Array.isArray(result.content) ? result.content.filter((c: { type: string }) => c.type === "text").map((c: { text?: string }) => c.text).join("\n") : "";
    if (result.isError) throw new Error(text || "Jumbo heeft het verzoek geweigerd.");
    try { return JSON.parse(text); } catch { return { text }; }
  });
}
