import { test } from "node:test";
import assert from "node:assert/strict";
import { shoppingForWeek } from "../lib/planning";
import { mealSchema } from "../lib/schema";
import type { Recipe } from "../lib/schema";

const recipe: Recipe = { id: "soup", title: "Soup", meal: "dinner", servings: 2, minutes: 20, ingredients: [{ name: "Carrots", amount: 0.5, unit: "kg" }, { name: "Milk", amount: 250, unit: "ml" }], instructions: "Cook.", tags: [] };
test("scales servings, converts compatible units, aggregates essentials and subtracts pantry", () => {
  const list = shoppingForWeek([
    { id: "1", date: "2026-12-07", slot: "dinner", servings: 4, recipeId: "soup" },
    { id: "2", date: "2026-12-08", slot: "lunch", servings: 2, recipeId: "soup" },
  ], [recipe], [{ name: " milk ", amount: 1, unit: "l" }], [{ id: "p", name: "Carrots", amount: 750, unit: "g" }]);
  assert.equal(list.find(i => i.name === "Carrots")?.amount, 750);
  const milk = list.find(i => i.name === "Milk")!;
  assert.equal(milk.amount, 1750);
  assert.deepEqual(milk.sources, ["Soup", "Vaste weekboodschap"]);
});
test("does not mix volume with mass and never returns negative requirements", () => {
  const list = shoppingForWeek([], [], [{ name: "Oats", amount: 1, unit: "kg" }, { name: "Oats", amount: 2, unit: "pcs" }], [{ id: "1", name: "Oats", amount: 2, unit: "kg" }]);
  assert.equal(list.length, 1); assert.equal(list[0].unit, "pcs");
});
test("rejects calendar dates that JavaScript would silently normalize", () => {
  assert.equal(mealSchema.safeParse({ date: "2026-02-31", slot: "dinner", recipeId: "soup", servings: 2 }).success, false);
});
