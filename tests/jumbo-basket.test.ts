import { test } from "node:test";
import assert from "node:assert/strict";
import { jumboBasketSchema, euroAmountToCents, euroLabel } from "../lib/jumbo-basket";

test("basket line prices stay in cents while euro-denominated totals are converted once", () => {
  const basket = jumboBasketSchema.parse({ lines: [{ title: "Melk", quantity: 1, unit_price: 179, promo_price: null, line_total: 179 }], subtotal: "70.56", total_to_pay: "64.21", currency: "EUR" });
  assert.equal(euroLabel(basket.lines[0].unit_price).replace(/\s/g, ""), "€1,79");
  assert.equal(euroAmountToCents(basket.subtotal), 7056);
  assert.equal(euroLabel(euroAmountToCents(basket.total_to_pay)).replace(/\s/g, ""), "€64,21");
  assert.deepEqual(basket.lines[0].promotions, []);
});
test("missing amounts are not displayed as free products or a zero basket total", () => {
  for (const value of [undefined, null, "", "n/a", -1, Infinity]) assert.equal(euroAmountToCents(value), null);
  assert.equal(euroLabel(null), "Niet beschikbaar");
  assert.equal(euroAmountToCents("0.00"), 0);
  assert.equal(euroAmountToCents(64.21), 6421);
});
test("empty baskets and genuine free promotional prices are valid, malformed baskets are not", () => {
  assert.ok(jumboBasketSchema.safeParse({ id: null, lines: [], subtotal: null, total_to_pay: null, currency: null }).success);
  assert.ok(jumboBasketSchema.safeParse({ lines: [{ title: "Proefproduct", quantity: 1, unit_price: 100, promo_price: 0, line_total: 0 }] }).success);
  assert.equal(jumboBasketSchema.safeParse({ lines: [{ title: "Melk", quantity: "1", line_total: "179" }] }).success, false);
  const weighted = jumboBasketSchema.parse({ lines: [{ title: "Groente per gewicht", quantity: 0.25, unit_price: 1099, line_total: 274.75 }] });
  assert.equal(euroLabel(weighted.lines[0].line_total).replace(/\s/g, ""), "€2,75");
});
