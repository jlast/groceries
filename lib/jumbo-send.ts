import { ConflictError, readState, updateState, weekShopping } from "./db";
import { amountInBase, ingredientKey } from "./planning";
import { callJumbo } from "./jumbo";
import { jumboProductResultsSchema } from "./jumbo-products";
import { chooseProductMatch, type ProductMatch } from "./jumbo-matching";
import type { Ingredient } from "./schema";

export function productDemands(state: ReturnType<typeof readState>, week: string) {
  const demands = new Map<string, Ingredient>();
  for (const item of weekShopping(state, week).filter(item => !item.completed && item.amount > 0)) {
    const key = ingredientKey(item), unit = key.split("|").at(-1) as Ingredient["unit"];
    const existing = demands.get(key) ?? { name: item.name, amount: 0, unit };
    existing.amount += amountInBase(item); demands.set(key, existing);
  }
  return [...demands].sort(([a], [b]) => a.localeCompare(b)).map(([key, ingredient]) => ({ key, ingredient }));
}
export async function prepareProductBatch(week: string, revision: number, offset: number) {
  const state = readState(); if (state.revision !== revision) throw new ConflictError();
  const demands = productDemands(state, week);
  if (!demands.length) throw new Error("Er zijn geen niet-afgevinkte boodschappen om te versturen.");
  if (demands.length > 100) throw new Error("Verstuur maximaal 100 verschillende boodschappen tegelijk.");
  const batch = demands.slice(offset, offset + 5), signal = AbortSignal.timeout(50000), matches: ProductMatch[] = [];
  for (const { key, ingredient } of batch) {
    const saved = state.jumboProducts?.[key];
    if (saved) {
      const current = jumboProductResultsSchema.parse(await callJumbo("jumbo_get_products", { skus: [saved.sku] }, signal)).products.find(product => product.sku === saved.sku);
      if (current?.is_available) { matches.push({ key, ingredient, candidates: [current], selected: current, reason: "Je bewaarde productkeuze." }); continue; }
    }
    const candidates = jumboProductResultsSchema.parse(await callJumbo("jumbo_search_catalog", { query: ingredient.name }, signal)).products;
    const choice = saved ? { selected: null, reason: "Je bewaarde product is niet beschikbaar. Kies een vervanger." } : chooseProductMatch(ingredient, candidates);
    matches.push({ key, ingredient, candidates, ...choice });
  }
  // Checking the revision after reads prevents saving choices for an outdated shopping draft.
  if (readState().revision !== revision) throw new ConflictError();
  const changed = matches.some(match => match.selected && JSON.stringify(state.jumboProducts?.[match.key]) !== JSON.stringify(match.selected));
  const next = changed ? updateState(revision, state => { state.jumboProducts ??= {}; for (const match of matches) if (match.selected) state.jumboProducts[match.key] = match.selected; }) : state;
  return { revision: next.revision, matches, total: demands.length, next_offset: offset + batch.length < demands.length ? offset + batch.length : null };
}
export async function sendProductList(week: string, revision: number) {
  const state = readState(); if (state.revision !== revision) throw new ConflictError();
  const items = productDemands(state, week).map(({ key, ingredient }) => ({ ...ingredient, sku: state.jumboProducts?.[key]?.sku }));
  if (!items.length || items.length > 100) throw new Error("Verstuur tussen 1 en 100 boodschappen tegelijk.");
  if (items.some(item => !item.sku)) throw new Error("Niet alle boodschappen hebben een productkeuze. Klik opnieuw op Naar Jumbo-lijst sturen om passende producten te zoeken.");
  return callJumbo("jumbo_sync_products", { items });
}
