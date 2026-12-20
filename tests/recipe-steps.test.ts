import { test } from "node:test";
import assert from "node:assert/strict";
import { cookingSteps, readableRecipeInstructions } from "../lib/recipe-steps";
import type { Ingredient } from "../lib/schema";

const ingredients: Ingredient[] = [
  { name: "Rode ui", amount: 2, unit: "pcs" },
  { name: "Ui", amount: 1, unit: "pcs" },
  { name: "Olijfolie", amount: 30, unit: "ml" },
  { name: "Wortel", amount: 400, unit: "g" },
];

test("cooking steps resolve full and partial amounts without exposing braces", () => {
  const steps = cookingSteps("1. Bak {Rode ui} in {Olijfolie: 1 el}.\n2. Voeg {Wortel} en {Olijfolie: 1/2 el} toe.", ingredients);
  assert.equal(steps[0].text, "Bak Rode ui in Olijfolie.");
  assert.deepEqual(steps[0].ingredients.map(({ name, amount, unit, recipeTotal }) => [name, amount, unit, recipeTotal]), [
    ["Rode ui", 2, "pcs", false], ["Olijfolie", 1, "tbsp", false],
  ]);
  assert.equal(steps[1].ingredients.find(item => item.name === "Olijfolie")?.amount, 0.5);
  assert.equal(readableRecipeInstructions("Bak {Rode ui} in {Olijfolie: 1 el}."), "Bak Rode ui in 1 el Olijfolie.");
});

test("legacy mentions use recipe totals and ignore shorter matches within a longer name", () => {
  const steps = cookingSteps("Snijd de wortels. Fruit de rode ui. Laat garen.", ingredients);
  assert.deepEqual(steps.map(step => step.ingredients.map(item => [item.name, item.recipeTotal])), [
    [["Wortel", true]], [["Rode ui", true]], [],
  ]);
});

test("an ambiguous or invalid partial quantity is never displayed as a step amount", () => {
  const steps = cookingSteps("Bak in {Olijfolie: 1 kg}.\nVoeg {Olijfolie: 50 ml} toe.\nVoeg {Olijfolie: 1 tl} toe.\nVerdeel de rest van de {Olijfolie}.", ingredients);
  assert.deepEqual(steps.map(step => step.ingredients.map(item => [item.amount, item.unit, item.recipeTotal])), [
    [[30, "ml", true]], [[30, "ml", true]], [[1, "tsp", false]], [[30, "ml", true]],
  ]);
});
