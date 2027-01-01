import { db, readState, type State } from "./db";
import { searchJumboProducts } from "./jumbo";
import { chooseProductMatch, type ProductMatch } from "./jumbo-matching";
import type { JumboProduct } from "./jumbo-products";
import { amountInBase, ingredientKey } from "./planning";
import type { Ingredient, Recipe } from "./schema";

type Suggestion = Omit<ProductMatch, "key" | "ingredient">;
type CachedSuggestion = { candidates: string; selected: string | null };
const maxAge = 6 * 60 * 60 * 1000;
const pending = new Map<string, Promise<Suggestion>>();
const chosenReason = "Automatisch gekozen op naam en verpakking.";

export function cachedProductSuggestion(key: string): Suggestion | undefined {
  const row = db().prepare("SELECT candidates, selected FROM jumbo_suggestions WHERE ingredient_key=? AND checked_at>?")
    .get(key, Date.now() - maxAge) as CachedSuggestion | undefined;
  if (!row) return;
  const candidates = JSON.parse(row.candidates) as JumboProduct[];
  const selected = row.selected ? JSON.parse(row.selected) as JumboProduct : null;
  return { candidates, selected, reason: selected ? chosenReason : "Kies zelf een passend product." };
}

export function productSuggestions(): Record<string, JumboProduct> {
  const rows = db().prepare("SELECT ingredient_key, selected FROM jumbo_suggestions WHERE selected IS NOT NULL AND checked_at>?")
    .all(Date.now() - maxAge) as { ingredient_key: string; selected: string }[];
  return Object.fromEntries(rows.map(row => [row.ingredient_key, JSON.parse(row.selected) as JumboProduct]));
}

function findSuggestion(key: string, ingredient: Ingredient): Promise<Suggestion> {
  const existing = pending.get(key);
  if (existing) return existing;
  const lookup = (async () => {
    const candidates = await searchJumboProducts(ingredient.name, AbortSignal.timeout(10000));
    const { selected, reason } = chooseProductMatch(ingredient, candidates);
    db().prepare(`INSERT INTO jumbo_suggestions (ingredient_key, candidates, selected, checked_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(ingredient_key) DO UPDATE SET candidates=excluded.candidates, selected=excluded.selected, checked_at=excluded.checked_at`)
      .run(key, JSON.stringify(candidates), selected ? JSON.stringify(selected) : null, Date.now());
    return { candidates, selected, reason: selected ? chosenReason : reason };
  })().finally(() => pending.delete(key));
  pending.set(key, lookup);
  return lookup;
}

export async function preselectProducts(ingredients: Ingredient[], saved: State["jumboProducts"]): Promise<ProductMatch[]> {
  const matches: ProductMatch[] = [];
  const deadline = AbortSignal.timeout(35000);
  for (let offset = 0; offset < ingredients.length; offset += 3) {
    const batch = await Promise.all(ingredients.slice(offset, offset + 3).map(async ingredient => {
      const key = ingredientKey(ingredient);
      const product = saved?.[key];
      if (product) return { key, ingredient, selected: product, candidates: [], reason: "Je bewaarde productkeuze." };
      try {
        const cached = cachedProductSuggestion(key);
        if (cached) return { key, ingredient, ...cached };
        if (!deadline.aborted) return { key, ingredient, ...await findSuggestion(key, ingredient) };
      } catch {
        // A temporary catalogue failure should leave the ingredient available for manual search.
      }
      return { key, ingredient, candidates: [], selected: null, reason: "Zoeken bij Jumbo is voor dit ingrediënt nog niet gelukt." };
    }));
    matches.push(...batch);
  }
  return matches;
}

export function preselectRecipeProducts(recipe: Recipe, saved: State["jumboProducts"], servings = recipe.servings) {
  const ingredients = new Map<string, Ingredient>();
  for (const { inStock, ...ingredient } of recipe.ingredients) {
    if (inStock) continue;
    const key = ingredientKey(ingredient);
    const previous = ingredients.get(key) ?? { ...ingredient, amount: 0 };
    const amount = amountInBase(ingredient) / amountInBase({ ...previous, amount: 1 });
    ingredients.set(key, { ...previous, amount: previous.amount + amount * servings / recipe.servings });
  }
  return preselectProducts([...ingredients.values()], saved);
}

export async function recipeProductSuggestions(recipeId: string) {
  const state = readState();
  const recipe = state.recipes.find(item => item.id === recipeId);
  if (!recipe) throw new Error("Dit recept bestaat niet meer.");
  return { matches: await preselectRecipeProducts(recipe, state.jumboProducts) };
}
