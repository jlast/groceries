import { z } from "zod";
import { readFile, writeFile, rename, mkdir, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { getProducts, enrichShoppingList, shoppingListOrigins } from "./jumbo-products.mjs";

const units = { g: ["g", 1], kg: ["g", 1000], ml: ["ml", 1], l: ["ml", 1000], pcs: ["pcs", 1], tsp: ["tsp", 1], tbsp: ["tbsp", 1] };
const labels = { g: "g", ml: "ml", pcs: "stuks", tsp: "tl", tbsp: "el" };
const legacyUnits = { g: "g", kg: "g", ml: "ml", l: "ml", stuks: "pcs", pcs: "pcs", tl: "tsp", tsp: "tsp", el: "tbsp", tbsp: "tbsp" };
export const syncInputSchema = z.object({ items: z.array(z.object({ name: z.string().trim().min(1).max(120), amount: z.number().positive().max(100000), unit: z.enum(["g", "kg", "ml", "l", "pcs", "tsp", "tbsp"]), sku: z.string().min(1).max(80).nullish().transform(value => value ?? null) })).min(1).max(100) });
const cleanupSchema = z.object({ id: z.string(), term: z.string(), sku: z.string().nullable() });
const entrySchema = z.object({ id: z.string().nullable(), term: z.string(), sku: z.string().nullish(), verified: z.boolean().optional(), cleanup: z.array(cleanupSchema).optional() });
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
export const productSendInputSchema = syncInputSchema.extend({ items: z.array(syncInputSchema.shape.items.element.extend({ sku: z.string().min(1).max(80) })).min(1).max(100) });
async function performProductSend(client, input, path, signal) {
  productSendInputSchema.parse(input);
  const desired = desiredItems(input), state = await loadState(path), grouped = new Map();
  for (const item of desired) {
    const group = grouped.get(item.sku) ?? { sku: item.sku, members: [], remote: null, cleanup: [] };
    group.members.push(item); grouped.set(item.sku, group);
  }
  const groups = [...grouped.values()], products = new Map(), wantedKeys = new Set(desired.map(item => item.key));
  for (let offset = 0; offset < groups.length; offset += 25) {
    signal?.throwIfAborted();
    for (const product of (await getProducts(client, { skus: groups.slice(offset, offset + 25).map(group => group.sku) })).products) products.set(product.sku, product);
  }
  for (const group of groups) {
    const product = products.get(group.sku);
    if (!product?.is_available || !product.title.trim()) throw new Error("Een gekozen Jumbo-product is niet beschikbaar. Klik opnieuw op versturen om een vervanger te kiezen.");
    group.term = product.title.trim();
  }
  const before = structuredClone(await client.getShoppingList());
  const beforeOrigins = await shoppingListOrigins(client, before);
  const basketIds = new Set(beforeOrigins.basket_derived_ids);
  const protectedByOtherIngredient = (id, keys) => basketIds.has(id) || Object.entries(state.entries).some(([key, entry]) => entry.id === id && !keys.has(key));
  for (const group of groups) {
    const keys = new Set(group.members.map(item => item.key)), owned = new Map(), cleanup = new Map();
    for (const member of group.members) {
      const link = state.entries[member.key];
      for (const pending of link?.cleanup ?? []) cleanup.set(pending.id, pending);
      for (const row of before.items) {
        const tracked = row.id && link?.id === row.id && (keyForTerm(row.term) === member.key || (link.sku && row.sku === link.sku));
        const legacyNote = row.id && row.sku == null && keyForTerm(row.term) === member.key;
        if ((tracked || legacyNote) && !protectedByOtherIngredient(row.id, keys)) owned.set(row.id, row);
      }
    }
    const matchingRows = before.items.filter(row => row.id && !basketIds.has(row.id) && row.sku === group.sku);
    group.remote = matchingRows.find(row => row.term.trim() === group.term && !row.completed)
      ?? matchingRows[0]
      ?? [...owned.values()].find(row => !row.sku || row.sku === group.sku || !grouped.has(row.sku)) ?? null;
    for (const row of owned.values()) cleanup.set(row.id, { id: row.id, term: row.term, sku: row.sku ?? null });
    group.cleanup = [...cleanup.values()];
    group.changed = !group.remote || group.remote.sku !== group.sku || group.remote.term.trim() !== group.term || group.remote.completed;
    for (const member of group.members) state.entries[member.key] = { id: group.remote?.id ?? null, term: member.term, sku: group.sku, verified: false, cleanup: group.cleanup };
  }
  signal?.throwIfAborted(); await saveState(path, state);
  if (!before.isActive) await client.setShoppingListActive(true);
  const changes = groups.filter(group => group.changed);
  if (changes.length) await client.editShoppingListItems({ items: changes.map(group => ({ ...(group.remote ? { id: group.remote.id } : {}), sku: group.sku, term: group.term, completed: false })) });
  let after = await client.getShoppingList();
  const afterOrigins = await shoppingListOrigins(client, after);
  for (const id of afterOrigins.basket_derived_ids) basketIds.add(id);
  const canonical = (list, group) => list.items.find(row => row.id && !basketIds.has(row.id) && row.id === group.remote?.id && row.sku === group.sku && row.term.trim() === group.term && !row.completed)
    ?? list.items.find(row => row.id && !basketIds.has(row.id) && row.sku === group.sku && row.term.trim() === group.term && !row.completed);
  for (let attempt = 0; attempt < 3 && (!after.isActive || groups.some(group => !canonical(after, group))); attempt++) {
    signal?.throwIfAborted(); await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1))); after = await client.getShoppingList();
  }
  if (!after.isActive || groups.some(group => !canonical(after, group))) throw new Error("Jumbo heeft niet alle echte producten bevestigd. Er wordt geen notitie als vervanging verstuurd.");
  const targetIds = new Set(), confirmed = [];
  for (const group of groups) {
    const row = canonical(after, group); targetIds.add(row.id);
    for (const member of group.members) state.entries[member.key] = { id: row.id, term: member.term, sku: group.sku, verified: true, cleanup: group.cleanup };
    confirmed.push({ id: row.id, term: row.term, sku: row.sku, kind: !group.remote ? "added" : group.changed ? "updated" : "unchanged" });
  }
  // Persist the confirmed destination before retiring notes: retries never add the products twice.
  await saveState(path, state);
  const retire = new Set();
  for (const group of groups) for (const old of group.cleanup) {
    const row = after.items.find(item => item.id === old.id);
    const shared = Object.entries(state.entries).some(([key, entry]) => entry.id === old.id && !wantedKeys.has(key));
    if (row && !basketIds.has(row.id) && !targetIds.has(row.id) && !shared && row.term === old.term && (row.sku ?? null) === old.sku) retire.add(row.id);
  }
  const retiredIds = [...retire];
  for (let offset = 0; offset < retiredIds.length; offset += 50) { signal?.throwIfAborted(); await client.removeShoppingListItems(retiredIds.slice(offset, offset + 50)); }
  if (retiredIds.length) {
    after = await client.getShoppingList();
    for (let attempt = 0; attempt < 3 && after.items.some(row => retire.has(row.id)); attempt++) {
      signal?.throwIfAborted(); await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1))); after = await client.getShoppingList();
    }
    if (after.items.some(row => retire.has(row.id))) throw new Error("De producten staan bij Jumbo, maar oude app-notities konden nog niet worden verwijderd. Verstuur opnieuw om dit af te ronden.");
  }
  if (groups.some(group => !canonical(after, group))) throw new Error("De Jumbo-lijst is ondertussen gewijzigd. Verstuur opnieuw om alle producten te bevestigen.");
  for (const item of desired) state.entries[item.key].cleanup = [];
  await saveState(path, state);
  return { status: "ok", products_only: true, is_active: after.isActive, activated_first: !before.isActive,
    added: confirmed.filter(row => row.kind === "added"), updated: confirmed.filter(row => row.kind === "updated"), unchanged: confirmed.filter(row => row.kind === "unchanged"),
    removed_notes: retiredIds.length, quantities_confirmed: false, basket_checked: beforeOrigins.basket_checked && afterOrigins.basket_checked, basket_derived_ids: [...basketIds], shopping_list: { ...await enrichShoppingList(client, after, products), basket_checked: afterOrigins.basket_checked, basket_derived_ids: [...basketIds] } };
}
export function syncProductList(client, input, path = defaultPath(), signal) {
  const task = queue.then(() => performProductSend(client, input, path, signal)); queue = task.catch(() => {}); return task;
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
  server.registerTool("jumbo_sync_products", { title: "Echte Jumbo-producten versturen", description: "Send selected catalogue SKUs as real product rows with their catalogue titles, never as notes. Verify products before retiring app-generated quantity notes.", inputSchema: productSendInputSchema }, async (args, context) => {
    try { return { content: [{ type: "text", text: JSON.stringify(await syncProductList(client, args, defaultPath(), context?.signal)) }] }; }
    catch (error) { return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "Producten konden niet worden verstuurd." }] }; }
  });
}
