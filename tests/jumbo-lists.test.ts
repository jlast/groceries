import { test } from "node:test";
import assert from "node:assert/strict";
import { listSavedLists, getSavedList, savedListsQuery, savedListQuery, followingListsQuery } from "../deploy/jumbo-saved-lists.mjs";

const metadata = { id: "soup", title: "Linzensoep", type: "CUSTOMER", description: "Ons vaste recept", productsCount: 2 };
test("named lists use the observed read-only query and preserve pagination", async () => {
  const client = { executeGraphql: async (query: string, variables: unknown, name: string) => {
    assert.equal(query, savedListsQuery); assert.ok(!query.includes("mutation"));
    assert.deepEqual(variables, { pagination: { offset: 25, limit: 25 }, query: { type: "CUSTOMER" } });
    assert.equal(name, "JUMBO_WEB-list");
    return { productLists: { total: 27, items: [metadata, { ...metadata, id: "pasta", title: "Pasta" }] } };
  } };
  const result = await listSavedLists(client, { offset: 25 });
  assert.equal(result.next_offset, null); assert.equal(result.total, 27);
  assert.deepEqual(result.lists.map(list => list.title), ["Linzensoep", "Pasta"]);
});
test("one saved list retains pack quantities rather than treating them as cooking quantities", async () => {
  const client = { executeGraphql: async (query: string, variables: unknown) => {
    assert.equal(query, savedListQuery); assert.ok(!query.includes("mutation"));
    assert.deepEqual(variables, { id: "soup", pagination: { offset: 0, limit: 1 } });
    return { productListV2: { ...metadata, items: [{ id: "item1", sku: "lentils", quantity: { amount: 2, unit: "PIECES" }, product: { title: "Rode linzen", packSizeDisplay: "400 g" } }] } };
  } };
  const result = await getSavedList(client, { list_id: "soup", limit: 1 });
  assert.equal(result.next_offset, 1);
  assert.deepEqual(result.items[0].quantity, { amount: 2, unit: "PIECES" });
  assert.equal(result.items[0].pack_size, "400 g");
});
test("followed shared lists use their separate observed query", async () => {
  const result = await listSavedLists({ executeGraphql: async (query: string, variables: unknown) => {
    assert.equal(query, followingListsQuery);
    assert.deepEqual(variables, { pagination: { offset: 0, limit: 25 } });
    return { followingLists: { total: 1, items: [metadata] } };
  } }, { kind: "FOLLOWING" });
  assert.equal(result.lists[0].id, "soup"); assert.equal(result.next_offset, null);
});
test("missing and unexpectedly incomplete lists are errors, never empty successful imports", async () => {
  await assert.rejects(getSavedList({ executeGraphql: async () => ({ productListV2: null }) }, { list_id: "soup" }), /niet toegankelijk/);
  await assert.rejects(getSavedList({ executeGraphql: async () => ({ productListV2: { ...metadata, items: [] } }) }, { list_id: "soup" }), /onvolledige lijst/);
  await assert.rejects(listSavedLists({ executeGraphql: async () => ({}) }));
});
