import { test } from "node:test";
import assert from "node:assert/strict";
import { getProducts, enrichShoppingList, searchCatalog, fillBasket } from "../deploy/jumbo-products.mjs";

const product = { sku: "753536PAK", title: "Jumbo Halfvolle Melk 1,5 L", packSizeDisplay: "1.5 L", image: null, price: { price: 179, promoPrice: null }, availability: { isAvailable: true } };
test("product lookup returns actual names and packs and binds SKUs as GraphQL variables", async () => {
  const result = await getProducts({ executeGraphql: async (query: string, variables: unknown) => {
    assert.ok(query.includes("product(sku: $sku0)")); assert.ok(!query.includes("753536PAK"));
    assert.deepEqual(variables, { sku0: "753536PAK" }); return { p0: product };
  } }, { skus: ["753536PAK", "753536PAK"] });
  assert.equal(result.products[0].title, product.title); assert.equal(result.products[0].price, 179);
  assert.equal(result.products[0].pack_size, "1.5 L"); assert.deepEqual(result.unresolved_skus, []);
});
test("shopping-list enrichment resolves SKU-only rows without changing their quantities or checkmarks", async () => {
  const list = { isActive: true, items: [{ id: "one", term: "", sku: product.sku, completed: true }, { id: "two", term: "Snoeptomaten (500 g)", sku: null, completed: false }] };
  const result = await enrichShoppingList({ executeGraphql: async () => ({ p0: product }) }, list);
  assert.equal(result.items[0].product?.title, product.title); assert.equal(result.items[0].completed, true);
  assert.equal(result.items[1].term, list.items[1].term); assert.equal(list.items[0].term, "");
});
test("failed catalogue lookups preserve the real list and report missing names", async () => {
  const list = { isActive: true, items: [{ id: "one", term: "", sku: product.sku, completed: false }] };
  const result = await enrichShoppingList({ executeGraphql: async () => { throw new Error("Unavailable"); } }, list);
  assert.equal(result.product_lookup_failed, true); assert.equal(result.items[0].sku, product.sku);
  assert.equal(result.items[0].product, null);
});
test("search choices are hydrated from real returned SKUs and retain unavailable status", async () => {
  const result = await searchCatalog({ searchProducts: async () => ({ products: [{ sku: product.sku }] }), executeGraphql: async () => ({ p0: { ...product, availability: { isAvailable: false } } }) }, { query: "melk" });
  assert.equal(result.products[0].sku, product.sku); assert.equal(result.products[0].is_available, false);
});

test("basket fill adds only the shortfall and a repeated fill makes no write", async () => {
  const lines = [{ sku: "milk", quantity: 2 }, { sku: "unrelated", quantity: 3 }];
  let writes = 0;
  const client = {
    getBasket: async () => ({ id: "active", lines: structuredClone(lines) }),
    executeGraphql: async (query: string, variables: unknown) => {
      assert.match(query, /addBasketLines/);
      assert.deepEqual(variables, { input: { type: "ECOMMERCE", lines: [{ sku: "milk", quantity: 1 }] } });
      writes++;
      lines[0].quantity++;
      return { addBasketLines: { __typename: "Basket", id: "active" } };
    },
  };
  const input = { lines: [{ sku: "milk", quantity: 3 }] };
  assert.deepEqual(await fillBasket(client, input), { added: 1, basket: { id: "active", lines } });
  assert.equal((await fillBasket(client, input)).added, 0);
  assert.equal(writes, 1);
});
