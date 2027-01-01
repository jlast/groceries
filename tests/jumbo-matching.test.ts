import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseProductMatch, rankJumboProducts } from "../lib/jumbo-matching";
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
test("equivalent pack sizes can be preselected without suggesting packs in the wrong unit", () => {
  const choice = chooseProductMatch({ name: "Rode ui", amount: 0.4, unit: "kg" }, [
    { ...product("large", "Jumbo Rode Uien 1 kg", "1 kilogram"), price: 250 },
    product("small", "Jumbo Rode Ui 500 g", "500 gram"),
    product("pieces", "Jumbo Rode Ui", "1 stuk"),
  ]);
  assert.equal(choice.selected?.sku, "small");
  assert.equal(chooseProductMatch({ name: "Rode ui", amount: 400, unit: "g" }, [product("pieces", "Jumbo Rode Ui", "1 stuk")]).selected, null);
});

test("fresh produce ranks ahead of frozen alternatives and excludes products made with the ingredient", () => {
  const ingredient = { name: "Aardbeien", amount: 250, unit: "g" as const };
  const fresh = { ...product("fresh", "Jumbo Nederlandse Aardbeien 250 g", "250 g"), price: 399 };
  const large = { ...product("large", "Jumbo Nederlandse Aardbeien 400 g", "400 g"), price: 599 };
  const frozen = product("frozen", "Jumbo Vriesverse Aardbeien 750 g", "750 g");
  const mix = product("mix", "Dr. Oetker Kwarktaart Aardbeismaak Bakmix 440 g", "440 g");
  const jam = product("jam", "Jumbo Jam met Aardbeien 250 g", "250 g");
  const products = [mix, large, jam, frozen, fresh];

  const choice = chooseProductMatch(ingredient, products);
  assert.deepEqual(choice.candidates.map(item => item.sku), ["fresh", "large", "frozen"]);
  assert.equal(choice.selected?.sku, "fresh");
  assert.equal(chooseProductMatch({ ...ingredient, name: "Aardbei", amount: 300 }, products).selected?.sku, "large");
  assert.equal(rankJumboProducts(ingredient.name, products, ingredient, large.sku)[0].product.sku, "large");
  assert.equal(rankJumboProducts("Bakmix", products)[0].product.sku, "mix");
  assert.equal(chooseProductMatch({ ...ingredient, name: "Diepvries aardbeien" }, products).selected?.sku, "frozen");
  assert.equal(chooseProductMatch(ingredient, [frozen, { ...fresh, is_available: false }]).selected, null);
});

test("the product type also matters for meat and other vegetables", () => {
  const soup = product("soup", "Jumbo Soep met Kip 400 g", "400 g");
  const chicken = product("chicken", "Jumbo Kipfilet 500 g", "500 g");
  const ingredient = { name: "Kip", amount: 400, unit: "g" as const };
  const ranked = rankJumboProducts(ingredient.name, [soup, chicken], ingredient);
  assert.deepEqual(ranked.map(match => [match.product.sku, match.alternative]), [["chicken", false], ["soup", true]]);
  assert.equal(chooseProductMatch(ingredient, [soup, chicken]).selected, null);

  const tomato = product("tomato", "Jumbo Tomaten 500 g", "500 g");
  const sauce = product("sauce", "Pastasaus met Tomaten 500 g", "500 g");
  const tomatoChoice = chooseProductMatch({ name: "Tomaat", amount: 500, unit: "g" }, [sauce, tomato]);
  assert.deepEqual(tomatoChoice.candidates, [tomato]);
  assert.equal(tomatoChoice.selected?.sku, "tomato");
  const radish = product("radish", "Jumbo Radijs 100 g", "100 g");
  assert.equal(chooseProductMatch({ name: "Radijs", amount: 100, unit: "g" }, [radish]).selected?.sku, "radish");
});

test("among equivalent quantities, the total price including promotions breaks the tie", () => {
  const standard = { ...product("standard", "Jumbo Nederlandse Aardbeien 250 g", "250 g"), price: 399 };
  const offer = { ...product("offer", "Jumbo Hollandse Aardbeien 250 g", "250 g"), price: 449, promo_price: 349 };
  assert.equal(chooseProductMatch({ name: "Aardbei", amount: 250, unit: "g" }, [standard, offer]).selected?.sku, "offer");
});
