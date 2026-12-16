import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseProductMatch } from "../lib/jumbo-matching";
import type { JumboProduct } from "../lib/jumbo-products";
const product = (sku: string, title: string, pack_size: string): JumboProduct => ({ sku, title, pack_size, price: 199, promo_price: null, image: null, is_available: true });
test("an unambiguous exact food and pack match is chosen automatically", () => {
  const choice = chooseProductMatch({ name: "snoeptomaten", amount: 500, unit: "g" }, [product("small", "Jumbo Snoeptomaatjes", "250 g"), product("right", "Jumbo Snoeptomaten", "500 g")]);
  assert.equal(choice.selected?.sku, "right");
});
test("similar brands, milk variants and unrelated substring matches require a choice", () => {
  assert.equal(chooseProductMatch({ name: "Snoeptomaten", amount: 500, unit: "g" }, [product("a", "Jumbo Snoeptomaten", "500 g"), product("b", "Merk Snoeptomaten", "500 g")]).selected, null);
  assert.equal(chooseProductMatch({ name: "Melk", amount: 1000, unit: "ml" }, [product("a", "Jumbo Halfvolle Melk", "1 l"), product("b", "Jumbo Volle Melk", "1,5 l")]).selected, null);
  assert.equal(chooseProductMatch({ name: "Melk", amount: 1, unit: "pcs" }, [product("candy", "Melkchocolade", "100 g")]).selected, null);
});
test("an explicit pack size or unavailable item never becomes a false certain match", () => {
  assert.equal(chooseProductMatch({ name: "Halfvolle melk 1.5 liter", amount: 4, unit: "pcs" }, [product("wrong", "Jumbo Halfvolle Melk", "1 l")]).selected, null);
  assert.equal(chooseProductMatch({ name: "Melk", amount: 1, unit: "pcs" }, [{ ...product("gone", "Melk", "1 l"), is_available: false }]).selected, null);
});
