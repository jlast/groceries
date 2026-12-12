import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { registerSavedListTools } from "./jumbo-saved-lists.mjs";
import { registerListSyncTool } from "./jumbo-list-sync.mjs";
import { registerProductTools } from "./jumbo-products.mjs";

// Reuse the pinned upstream client, HTTP transport and rotating token store.
const upstream = process.env.JUMBO_UPSTREAM_DIR
  ? pathToFileURL(resolve(process.env.JUMBO_UPSTREAM_DIR) + "/")
  : new URL("./dist/", import.meta.url);
const { JumboClient } = await import(new URL("client.js", upstream));
const { createServer } = await import(new URL("index.js", upstream));
const { startHttpServer, resolveHttpConfigFromEnv } = await import(new URL("http.js", upstream));
const client = new JumboClient();
const running = await startHttpServer({
  ...resolveHttpConfigFromEnv({ host: process.env.MCP_HTTP_HOST || "0.0.0.0", client, version: "0.6.0-weektable" }),
  createServer: () => {
    const server = createServer(client);
    registerSavedListTools(server, client);
    registerListSyncTool(server, client);
    registerProductTools(server, client);
    return server;
  },
});
console.log(`Jumbo MCP with saved lists listening on ${running.url}`);
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, async () => { await running.close(); process.exit(0); });
}
