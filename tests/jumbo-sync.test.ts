import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { syncShoppingList, syncProductList } from "../deploy/jumbo-list-sync.mjs";

type Row = { id: string; term: string; sku: string | null; completed: boolean };
const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
async function setup(rows: Row[] = []) {
  await mkdir("data", { recursive: true });
  const directory = await mkdtemp(join("data", "test-jumbo-sync-")); directories.push(directory);
  const path = join(directory, "sync.json");
  const items = structuredClone(rows);
  const writes: unknown[] = [];
  let active = true;
  let loseResponse = false;
  let stripTerms = false;
  const catalogue = new Map([
    ["milk-sku", { sku: "milk-sku", title: "Jumbo Halfvolle Melk", packSizeDisplay: "1,5 l", image: null, price: { price: 179, promoPrice: null }, availability: { isAvailable: true } }],
    ["tomato-sku", { sku: "tomato-sku", title: "Jumbo Snoeptomaten", packSizeDisplay: "500 g", image: null, price: { price: 249, promoPrice: null }, availability: { isAvailable: true } }],
  ]);
  const client = {
    removeShoppingListItems: async (ids: string[]) => { for (let index = items.length - 1; index >= 0; index--) if (ids.includes(items[index].id)) items.splice(index, 1); return ids; },
    executeGraphql: async (_query: string, variables: Record<string, string>) => Object.fromEntries(Object.values(variables).map((sku, index) => [`p${index}`, catalogue.get(sku) ?? null])),
    getShoppingList: async () => ({ isActive: active, items: structuredClone(items) }),
    setShoppingListActive: async (value: boolean) => { active = value; },
    editShoppingListItems: async (input: { items: { id?: string; term: string; sku?: string | null; completed: boolean }[] }) => {
      writes.push(structuredClone(input));
      for (const incoming of input.items) {
        const change = stripTerms && incoming.sku ? { ...incoming, term: "" } : incoming;
        const existing = items.find(row => row.id === change.id);
        if (existing) Object.assign(existing, change);
        else items.push({ ...change, id: `row-${items.length + 1}`, sku: change.sku ?? null });
      }
      if (loseResponse) { loseResponse = false; throw new Error("Response lost after Jumbo saved the items"); }
      return structuredClone(items);
    },
  };
  return { client, path, items, writes, catalogue, stripProductTerms: () => { stripTerms = true; }, loseNextResponse: () => { loseResponse = true; }, deactivate: () => { active = false; } };
}
const milk = (amount: number) => ({ items: [{ name: "Melk", amount, unit: "l" }] });

test("quantity changes update the same remote line and repeated syncs do not add duplicates", async () => {
  const fixture = await setup();
  const first = await syncShoppingList(fixture.client, milk(1), fixture.path);
  assert.equal(first.added.length, 1);
  const id = fixture.items[0].id;
  const next = await syncShoppingList(fixture.client, milk(2), fixture.path);
  assert.equal(next.updated.length, 1); assert.equal(fixture.items.length, 1);
  assert.equal(fixture.items[0].id, id); assert.equal(fixture.items[0].term, "Melk (2.000 ml)");
  const repeated = await syncShoppingList(fixture.client, milk(2), fixture.path);
  assert.equal(repeated.unchanged.length, 1); assert.equal(fixture.writes.length, 2);
});
test("legacy app quantity text is adopted, while catalogue products and unrelated manual text are preserved", async () => {
  const rows = [
    { id: "legacy", term: "Melk (1 l)", sku: null, completed: false },
    { id: "catalogue", term: "Melk", sku: "milk-sku", completed: false },
    { id: "personal", term: "Neem iets lekkers mee", sku: null, completed: true },
  ];
  const fixture = await setup(rows);
  const result = await syncShoppingList(fixture.client, milk(3), fixture.path);
  assert.equal(result.updated[0].id, "legacy");
  assert.equal(fixture.items.length, 3);
  assert.deepEqual(fixture.items.slice(1), rows.slice(1));
});
test("compatible manual and recipe amounts are combined before sending to Jumbo", async () => {
  const fixture = await setup();
  await syncShoppingList(fixture.client, { items: [{ name: "Melk", amount: 1, unit: "l" }, { name: " melk ", amount: 250, unit: "ml" }] }, fixture.path);
  assert.equal(fixture.items.length, 1); assert.equal(fixture.items[0].term, "Melk (1.250 ml)");
});
test("fractional ingredient amounts are not rounded to a different quantity", async () => {
  const fixture = await setup();
  await syncShoppingList(fixture.client, { items: [{ name: "Watermeloen", amount: 0.125, unit: "pcs" }] }, fixture.path);
  assert.equal(fixture.items[0].term, "Watermeloen (0,125 stuks)");
});
test("a lost response after saving is reconciled on retry without replaying an add", async () => {
  const fixture = await setup(); fixture.loseNextResponse();
  await assert.rejects(syncShoppingList(fixture.client, milk(1), fixture.path), /Response lost/);
  assert.equal(fixture.items.length, 1);
  await syncShoppingList(fixture.client, milk(2), fixture.path);
  assert.equal(fixture.items.length, 1); assert.equal(fixture.items[0].term, "Melk (2.000 ml)");
  const saved = JSON.parse(await readFile(fixture.path, "utf8"));
  assert.equal(saved.entries["melk|ml"].id, fixture.items[0].id);
});
test("delayed visibility is confirmed by rereading, without sending duplicate mutations", async () => {
  const fixture = await setup();
  const read = fixture.client.getShoppingList;
  let reads = 0;
  fixture.client.getShoppingList = async () => ++reads <= 2 ? { isActive: true, items: [] } : read();
  const result = await syncShoppingList(fixture.client, milk(1), fixture.path);
  assert.equal(result.added.length, 1); assert.equal(fixture.writes.length, 1); assert.equal(reads, 3);
  assert.equal(result.shopping_list.items[0].term, "Melk (1.000 ml)");
});
test("success is not reported when an accepted item cannot be read back from Jumbo", async () => {
  const fixture = await setup();
  fixture.client.getShoppingList = async () => ({ isActive: true, items: [] });
  await assert.rejects(syncShoppingList(fixture.client, milk(1), fixture.path), /niet alle hoeveelheden bevestigd/);
  assert.equal(fixture.writes.length, 1);
});
test("concurrent requests are serialized and share their persistent remote identity", async () => {
  const fixture = await setup();
  await Promise.all([syncShoppingList(fixture.client, milk(1), fixture.path), syncShoppingList(fixture.client, milk(2), fixture.path)]);
  assert.equal(fixture.items.length, 1); assert.equal(fixture.items[0].term, "Melk (2.000 ml)");
});
test("increased quantities reactivate an already checked-off line instead of creating another", async () => {
  const fixture = await setup([{ id: "legacy", term: "Melk (1 l)", sku: null, completed: true }]); fixture.deactivate();
  const result = await syncShoppingList(fixture.client, milk(2), fixture.path);
  assert.equal(result.activated_first, true); assert.equal(result.is_active, true);
  assert.equal(fixture.items.length, 1); assert.equal(fixture.items[0].completed, false);
});
test("ambiguous old duplicate lines are reported without deleting or changing user entries", async () => {
  const fixture = await setup([{ id: "one", term: "Melk (1 l)", sku: null, completed: false }, { id: "two", term: "Melk (2 l)", sku: null, completed: false }]);
  await assert.rejects(syncShoppingList(fixture.client, milk(3), fixture.path), /meerdere tekstregels/);
  assert.equal(fixture.writes.length, 0); assert.equal(fixture.items.length, 2);
});
test("a remote line manually repurposed for another product is not overwritten", async () => {
  const fixture = await setup();
  await syncShoppingList(fixture.client, milk(1), fixture.path);
  fixture.items[0].term = "Koffie (2 stuks)";
  await syncShoppingList(fixture.client, milk(2), fixture.path);
  assert.equal(fixture.items[0].term, "Koffie (2 stuks)");
  assert.equal(fixture.items.length, 2);
});
test("choosing a real SKU converts the existing text line in place and returns the product name", async () => {
  const fixture = await setup([{ id: "legacy-tomatoes", term: "Snoeptomaten (500 g)", sku: null, completed: false }]);
  const input = { items: [{ name: "Snoeptomaten", amount: 500, unit: "g", sku: "tomato-sku" }] };
  const result = await syncShoppingList(fixture.client, input, fixture.path);
  assert.equal(fixture.items.length, 1); assert.equal(fixture.items[0].id, "legacy-tomatoes");
  assert.equal(fixture.items[0].sku, "tomato-sku"); assert.equal(result.updated.length, 1);
  assert.equal(result.shopping_list.items[0].product?.title, "Jumbo Snoeptomaten");
  await syncShoppingList(fixture.client, input, fixture.path);
  assert.equal(fixture.writes.length, 1);
});
test("an already present selected SKU is reused rather than added a second time", async () => {
  const fixture = await setup([{ id: "existing-milk", term: "", sku: "milk-sku", completed: false }]);
  await syncShoppingList(fixture.client, { items: [{ name: "Melk", amount: 1, unit: "l", sku: "milk-sku" }] }, fixture.path);
  assert.equal(fixture.items.length, 1); assert.equal(fixture.items[0].id, "existing-milk");
});
test("SKU-only responses confirm the product but never falsely confirm its quantity", async () => {
  const fixture = await setup(); fixture.stripProductTerms();
  const input = { items: [{ name: "Melk", amount: 1, unit: "l", sku: "milk-sku" }] };
  const result = await syncShoppingList(fixture.client, input, fixture.path);
  assert.equal(result.quantities_confirmed, false); assert.equal(fixture.items[0].term, "");
  await syncShoppingList(fixture.client, input, fixture.path);
  assert.equal(fixture.items.length, 1); assert.equal(fixture.writes.length, 1);
});
test("changing or clearing a product choice reuses its managed line", async () => {
  const fixture = await setup();
  const input = { items: [{ name: "Keuze", amount: 1, unit: "pcs", sku: "milk-sku" as string | null }] };
  await syncShoppingList(fixture.client, input, fixture.path);
  const id = fixture.items[0].id;
  input.items[0].sku = "tomato-sku";
  await syncShoppingList(fixture.client, input, fixture.path);
  assert.equal(fixture.items[0].sku, "tomato-sku"); assert.equal(fixture.items[0].id, id);
  input.items[0].sku = null;
  await syncShoppingList(fixture.client, input, fixture.path);
  assert.equal(fixture.items[0].sku, null); assert.equal(fixture.items.length, 1);
});
test("unknown and conflicting product choices are rejected before mutating Jumbo", async () => {
  const fixture = await setup();
  await assert.rejects(syncShoppingList(fixture.client, { items: [{ name: "Melk", amount: 1, unit: "l", sku: "invented" }] }, fixture.path), /niet beschikbaar/);
  await assert.rejects(syncShoppingList(fixture.client, { items: [{ name: "Een", amount: 1, unit: "pcs", sku: "milk-sku" }, { name: "Twee", amount: 2, unit: "pcs", sku: "milk-sku" }] }, fixture.path), /meerdere boodschappen/);
  assert.equal(fixture.writes.length, 0);
});
test("product-only sending replaces a legacy note with the catalogue title and SKU", async () => {
  const fixture = await setup([{ id: "note", term: "Snoeptomaten (500 g)", sku: null, completed: false }]);
  const input = { items: [{ name: "Snoeptomaten", amount: 500, unit: "g", sku: "tomato-sku" }] };
  const result = await syncProductList(fixture.client, input, fixture.path);
  assert.equal(result.products_only, true); assert.equal(fixture.items.length, 1);
  assert.equal(fixture.items[0].sku, "tomato-sku"); assert.equal(fixture.items[0].term, "Jumbo Snoeptomaten");
  await syncProductList(fixture.client, input, fixture.path); assert.equal(fixture.writes.length, 1);
});
test("two ingredient aliases become one real product and only their legacy notes are retired", async () => {
  const fixture = await setup([
    { id: "catalogue", term: "", sku: "tomato-sku", completed: false },
    { id: "old1", term: "Snoeptomaten (500 g)", sku: null, completed: false },
    { id: "old2", term: "Tomaatjes Snackgroente (500 g)", sku: null, completed: false },
    { id: "personal", term: "Denk aan de verjaardag", sku: null, completed: false },
  ]);
  const result = await syncProductList(fixture.client, { items: [{ name: "Snoeptomaten", amount: 500, unit: "g", sku: "tomato-sku" }, { name: "Tomaatjes Snackgroente", amount: 500, unit: "g", sku: "tomato-sku" }] }, fixture.path);
  assert.equal(result.removed_notes, 2); assert.equal(fixture.items.length, 2);
  assert.ok(fixture.items.some(row => row.id === "catalogue" && row.term === "Jumbo Snoeptomaten")); assert.ok(fixture.items.some(row => row.id === "personal"));
});
test("product-only sending rejects entries with a mismatched title, even when the SKU matches", async () => {
  const fixture = await setup();
  await assert.rejects(syncProductList(fixture.client, milk(1), fixture.path)); assert.equal(fixture.writes.length, 0);
  const edit = fixture.client.editShoppingListItems;
  fixture.client.editShoppingListItems = input => edit({ items: input.items.map(row => ({ ...row, term: "still a note" })) });
  await assert.rejects(syncProductList(fixture.client, { items: [{ name: "Melk", amount: 1, unit: "l", sku: "milk-sku" }] }, fixture.path), /geen notitie/);
});
test("lost cleanup responses recover without duplicating products or replaying note deletion", async () => {
  const fixture = await setup([{ id: "product", term: "", sku: "tomato-sku", completed: false }, { id: "note", term: "Snoeptomaten (500 g)", sku: null, completed: false }]);
  const remove = fixture.client.removeShoppingListItems; let deletions = 0;
  fixture.client.removeShoppingListItems = async ids => { deletions++; await remove(ids); throw new Error("Cleanup response lost"); };
  const input = { items: [{ name: "Snoeptomaten", amount: 500, unit: "g", sku: "tomato-sku" }] };
  await assert.rejects(syncProductList(fixture.client, input, fixture.path), /Cleanup response lost/);
  await syncProductList(fixture.client, input, fixture.path);
  assert.equal(deletions, 1); assert.equal(fixture.items.length, 1); assert.equal(fixture.writes.length, 1);
});
test("a note changed by the user after product confirmation is not retired", async () => {
  const fixture = await setup([{ id: "product", term: "", sku: "tomato-sku", completed: false }, { id: "note", term: "Snoeptomaten (500 g)", sku: null, completed: false }]);
  const read = fixture.client.getShoppingList; let reads = 0;
  fixture.client.getShoppingList = async () => { if (++reads === 2) fixture.items[1].term = "Zelfgeschreven herinnering"; return read(); };
  await syncProductList(fixture.client, { items: [{ name: "Snoeptomaten", amount: 500, unit: "g", sku: "tomato-sku" }] }, fixture.path);
  assert.equal(fixture.items[1].term, "Zelfgeschreven herinnering");
});
test("a basket-derived row does not suppress adding an actual shopping-list product", async () => {
  const fixture = await setup([{ id: "basket-line", sku: "milk-sku", term: "", completed: false }]);
  const client = { ...fixture.client, getBasket: async () => ({ lines: [{ id: "basket-line", sku: "milk-sku" }] }) };
  const result = await syncProductList(client, { items: [{ name: "Melk", amount: 4, unit: "pcs", sku: "milk-sku" }] }, fixture.path);
  assert.equal(result.added.length, 1); assert.equal(fixture.items.length, 2);
  assert.deepEqual(result.basket_derived_ids, ["basket-line"]);
  assert.notEqual(result.added[0].id, "basket-line");
  await syncProductList(client, { items: [{ name: "Melk", amount: 4, unit: "pcs", sku: "milk-sku" }] }, fixture.path);
  assert.equal(fixture.items.length, 2);
});
