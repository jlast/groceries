import type { Recipe } from "./schema";

type Dish = Pick<Recipe, "title" | "ingredients" | "instructions">;

function normalize(text: string) {
  return text.toLocaleLowerCase("nl-NL").normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z]+/g, " ").trim();
}

function words(text: string) {
  return new Set(normalize(text).split(" ").filter(word => word.length > 2));
}

function overlap(left: Set<string>, right: Set<string>) {
  const shared = [...left].filter(word => right.has(word)).length;
  return shared / (left.size + right.size - shared || 1);
}

function mainIngredients(dish: Dish) {
  return new Set(dish.ingredients.map(item => normalize(item.name))
    .filter(name => !/^(?:water|zout|peper|zwarte peper|olijfolie|zonnebloemolie)$/.test(name)));
}

function cookingMethods(instructions: string) {
  return new Set([
    /\b(?:oven|rooster\w*|gratineer\w*)\b/,
    /\b(?:wok\w*|roerbak\w*)\b/,
    /\b(?:kook\w*|water)\b/,
    /\b(?:stoof\w*|sudder\w*)\b/,
    /\b(?:grill\w*|barbecue)\b/,
    /\b(?:pureer\w*|blend\w*)\b/,
    /\b(?:bak\w*|fruit\w*)\b/,
  ].flatMap((method, index) => method.test(instructions) ? [String(index)] : []));
}

export function similarRecipe(candidate: Dish, previous: Dish) {
  if (normalize(candidate.title) === normalize(previous.title)) return true;
  const left = mainIngredients(candidate);
  const right = mainIngredients(previous);
  if (!left.size || !right.size || overlap(left, right) < 0.75) return false;
  const instructions = normalize(candidate.instructions);
  const previousInstructions = normalize(previous.instructions);
  return instructions === previousInstructions
    || overlap(words(instructions), words(previousInstructions)) >= 0.65
    || (left.size >= 2 && right.size >= 2 && overlap(cookingMethods(instructions), cookingMethods(previousInstructions)) >= 0.75);
}
