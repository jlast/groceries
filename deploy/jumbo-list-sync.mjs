import { z } from "zod";
import { readFile, writeFile, rename, mkdir, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { getProducts, enrichShoppingList } from "./jumbo-products.mjs";

const units = { g: ["g", 1], kg: ["g", 1000], ml: ["ml", 1], l: ["ml", 1000], pcs: ["pcs", 1], tsp: ["tsp", 1], tbsp: ["tbsp", 1] };
const labels = { g: "g", ml: "ml", pcs: "stuks", tsp: "tl", tbsp: "el" };
const legacyUnits = { g: "g", kg: "g", ml: "ml", l: "ml", stuks: "pcs", pcs: "pcs", tl: "tsp", tsp: "tsp", el: "tbsp", tbsp: "tbsp" };
export const syncInputSchema = z.object({ items: z.array(z.object({ name: z.string().trim().min(1).max(120), amount: z.number().positive().max(100000), unit: z.enum(["g", "kg", "ml", "l", "pcs", "tsp", "tbsp"]), sku: z.string().min(1).max(80).nullish().transform(value => value ?? null) })).min(1).max(100) });
const entrySchema = z.object({ id: z.string().nullable(), term: z.string(), sku: z.string().nullish(), verified: z.boolean().optional() });
const stateSchema = z.object({ version: z.literal(1), entries: z.record(z.string(), entrySchema) });
const normalize = value => value.trim().toLowerCase().replace(/\s+/g, " ");
const keyForTerm = term => {
  const match = term.match(/^(.*?)\s+\(([\d.,]+)\s+(g|kg|ml|l|stuks|pcs|tl|tsp|el|tbsp)\)$/i);
  return match ? `${normalize(match[1])}|${legacyUnits[match[3].toLowerCase()]}` : null;
};
const defaultPath = () => join(dirname(resolve(process.env.JUMBO_TOKENS_FILE || "/data/tokens.json")), "weektable-list-sync.json");
let queue = Promise.resolve();

async function loadState(path) {
  try { return stateSchema.parse(JSON.parse(await readFile(path, "utf8"))); }
  catch (error) {
    if (error.code === "ENOENT") return { version: 1, entries: {} };
    throw new Error("De bewaarde Jumbo-koppelingen konden niet worden gelezen. Er zijn geen lijstregels gewijzigd.");
  }
}
async function saveState(path, state) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try { await writeFile(temporary, JSON.stringify(state), { mode: 0o600 }); await rename(temporary, path); }
  finally { await unlink(temporary).catch(() => {}); }
}
function desiredItems(input) {
  const desired = new Map();
  for (const item of syncInputSchema.parse(input).items) {
    const [unit, factor] = units[item.unit];
    const key = `${normalize(item.name)}|${unit}`;
    const existing = desired.get(key) ?? { key, name: item.name, amount: 0, unit, sku: item.sku };
    if (existing.sku !== item.sku) throw new Error(`Kies één Jumbo-product voor ‘${item.name}’.`);
    existing.amount += item.amount * factor;
    desired.set(key, existing);
  }
  return [...desired.values()].map(item => ({ ...item, term: `${item.name} (${new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 10 }).format(item.amount)} ${labels[item.unit]})` }));
}
function uniqueCandidate(candidates, name) {
  if (candidates.length > 1) throw new Error(`Jumbo bevat meerdere tekstregels voor ‘${name}’. Verwijder de dubbele regels in Jumbo en verstuur de lijst opnieuw.`);
  return candidates[0] ?? null;
}
function findConfirmed(rows, item) {
  const known = item.remote && rows.find(row => row.id === item.remote.id && (row.sku ?? null) === item.sku);
  if (known) return known;
  const candidates = rows.filter(row => row.id && (row.sku ?? null) === item.sku && (item.sku || row.term === item.term));
  const exact = candidates.filter(row => row.term === item.term);
  return uniqueCandidate(exact.length ? exact : candidates, item.name);
}
const isConfirmed = (row, item) => Boolean(row?.id && !row.completed && (row.sku ?? null) === item.sku && (item.sku || row.term === item.term));

async function performSync(client, input, path, signal) {
  const desired = desiredItems(input);
  const selectedSkus = desired.flatMap(item => item.sku ? [item.sku] : []);
  if (new Set(selectedSkus).size !== selectedSkus.length) throw new Error("Hetzelfde Jumbo-product is voor meerdere boodschappen gekozen. Combineer die boodschappen of kies een ander product.");
  const products = new Map();
  for (let offset = 0; offset < selectedSkus.length; offset += 25) {
    signal?.throwIfAborted();
    for (const product of (await getProducts(client, { skus: selectedSkus.slice(offset, offset + 25) })).products) products.set(product.sku, product);
  }
  for (const item of desired) {
    if (item.sku && !products.get(item.sku)?.is_available) throw new Error(`Het gekozen Jumbo-product voor ‘${item.name}’ is niet beschikbaar. Kies een ander product.`);
  }
  const state = await loadState(path);
  signal?.throwIfAborted();
  const before = await client.getShoppingList();
  const targets = desired.map(item => {
    const linked = state.entries[item.key];
    let remote = linked?.id ? before.items.find(row => row.id === linked.id && (keyForTerm(row.term) === item.key || (linked.sku && row.sku === linked.sku))) : null;
    if (!remote) {
      // Adopt the unique quantity-bearing free-text line written by earlier app versions.
      // Catalogue-linked products and other free-text entries are never claimed by name alone.
      const compatible = before.items.filter(row => row.id && row.sku == null && keyForTerm(row.term) === item.key);
      remote = uniqueCandidate(compatible, item.name);
    }
    if (!remote && item.sku) remote = uniqueCandidate(before.items.filter(row => row.id && row.sku === item.sku), item.name);
    const sameVerifiedProduct = item.sku && remote?.sku === item.sku && linked?.verified && linked.term === item.term && linked.sku === item.sku;
    return { ...item, remote, changed: !remote || (remote.sku ?? null) !== item.sku || (!sameVerifiedProduct && remote.term !== item.term) || remote.completed };
  });
  signal?.throwIfAborted();
  // Persist the intent before writing, so a response lost after an add can be reconciled on retry.
  for (const item of targets) state.entries[item.key] = { id: item.remote?.id ?? null, term: item.term, sku: item.sku, verified: false };
  await saveState(path, state);
  const activated = !before.isActive;
  if (activated) await client.setShoppingListActive(true);
  const changes = targets.filter(item => item.changed);
  signal?.throwIfAborted();
  if (changes.length) await client.editShoppingListItems({ items: changes.map(item => ({
    ...(item.remote ? { id: item.remote.id } : {}), sku: item.sku, term: item.term, completed: false,
  })) });
  let after = changes.length || activated ? await client.getShoppingList() : before;
  // Retry reads, not writes, while Jumbo makes an accepted update visible.
  for (let attempt = 0; attempt < 3; attempt++) {
    const visible = after.isActive && targets.every(item => isConfirmed(findConfirmed(after.items, item), item));
    if (visible) break;
    signal?.throwIfAborted();
    await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
    after = await client.getShoppingList();
  }
  if (!after.isActive) throw new Error("Jumbo heeft de lijst niet geactiveerd. Verstuur opnieuw om de lijst bij te werken.");
  const confirmed = targets.map(item => {
    const remote = findConfirmed(after.items, item);
    if (!isConfirmed(remote, item)) throw new Error(item.sku ? "Jumbo heeft de productkeuze niet bevestigd. Verstuur opnieuw om de lijst bij te werken." : "Jumbo heeft niet alle hoeveelheden bevestigd. Verstuur opnieuw om de lijst bij te werken.");
    state.entries[item.key] = { id: remote.id, term: item.term, sku: item.sku, verified: true };
    return { id: remote.id, term: remote.term, sku: remote.sku, quantity_confirmed: remote.term === item.term, previous_term: item.remote?.term ?? null, kind: !item.remote ? "added" : item.changed ? "updated" : "unchanged" };
  });
  await saveState(path, state);
  return {
    status: "ok", is_active: after.isActive, activated_first: activated,
    added: confirmed.filter(item => item.kind === "added"),
    updated: confirmed.filter(item => item.kind === "updated"),
    unchanged: confirmed.filter(item => item.kind === "unchanged"),
    shopping_list: await enrichShoppingList(client, after, products),
    quantities_confirmed: confirmed.every(item => item.quantity_confirmed),
  };
}

export function syncShoppingList(client, input, path = defaultPath(), signal) {
  const task = queue.then(() => performSync(client, input, path, signal));
  queue = task.catch(() => {});
  return task;
}
export function registerListSyncTool(server, client) {
  server.registerTool("jumbo_sync_shopping_list", {
    title: "Weektable-boodschappenlijst bijwerken",
    description: "Add or update Weektable quantity-bearing text lines in Jumbo. Updates previously sent amounts in place, does not remove other entries, and does not change the basket.",
    inputSchema: syncInputSchema,
  }, async (args, context) => {
    try { return { content: [{ type: "text", text: JSON.stringify(await syncShoppingList(client, args, defaultPath(), context?.signal)) }] }; }
    catch (error) { return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "De Jumbo-lijst kon niet worden bijgewerkt." }] }; }
  });
}
