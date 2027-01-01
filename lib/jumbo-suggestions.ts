import { db, readState, type State } from "./db";
import { searchJumboProducts } from "./jumbo";
import { chooseProductMatch, type ProductMatch } from "./jumbo-matching";
import type { JumboProduct } from "./jumbo-products";
import { amountInBase, ingredientKey } from "./planning";
import type { Ingredient, Recipe } from "./schema";

type CachedSuggestion = { candidates: string; selected: string | null; checked_at: number };
const maxAge = 6 * 60 * 60 * 1000;
const cachePrefix = "v2:";
const pending = new Map<string, Promise<JumboProduct[]>>();

function readCache(key: string) {
  return db().prepare("SELECT candidates, selected, checked_at FROM jumbo_suggestions WHERE ingredient_key=? AND checked_at>?")
    .get(cachePrefix + key, Date.now() - maxAge) as CachedSuggestion | undefined;
}

export function cachedProductSuggestion(ingredient: Ingredient) {
  const cached = readCache(ingredientKey(ingredient));
  if (cached) return chooseProductMatch(ingredient, JSON.parse(cached.candidates) as JumboProduct[]);
}

export function productSuggestions(): Record<string, JumboProduct> {
  const rows = db().prepare("SELECT ingredient_key, selected FROM jumbo_suggestions WHERE ingredient_key GLOB ? AND selected IS NOT NULL AND checked_at>?")
    .all(cachePrefix + "*", Date.now() - maxAge) as { ingredient_key: string; selected: string }[];
  return Object.fromEntries(rows.map(row => [row.ingredient_key.slice(cachePrefix.length), JSON.parse(row.selected) as JumboProduct]));
}

async function findSuggestion(key: string, ingredient: Ingredient, cached: CachedSuggestion | undefined) {
  let candidates: JumboProduct[];
  if (cached) candidates = JSON.parse(cached.candidates) as JumboProduct[];
  else {
    let lookup = pending.get(key);
    if (!lookup) {
      lookup = searchJumboProducts(ingredient.name, AbortSignal.timeout(10000)).finally(() => pending.delete(key));
      pending.set(key, lookup);
    }
    candidates = await lookup;
  }
  const match = chooseProductMatch(ingredient, candidates);
  const selected = match.selected ? JSON.stringify(match.selected) : null;
  if (!cached) {
    db().prepare(`INSERT INTO jumbo_suggestions (ingredient_key, candidates, selected, checked_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(ingredient_key) DO UPDATE SET candidates=excluded.candidates, selected=excluded.selected, checked_at=excluded.checked_at`)
      .run(cachePrefix + key, JSON.stringify(candidates), selected, Date.now());
  } else if (cached.selected !== selected) {
    db().prepare("UPDATE jumbo_suggestions SET selected=? WHERE ingredient_key=? AND checked_at=?")
      .run(selected, cachePrefix + key, cached.checked_at);
  }
  return match;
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
        const cached = readCache(key);
        if (cached || !deadline.aborted) return { key, ingredient, ...await findSuggestion(key, ingredient, cached) };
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
