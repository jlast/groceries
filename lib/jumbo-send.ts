import { ConflictError, readState, updateState, weekShopping } from "./db";
import { amountInBase, ingredientKey } from "./planning";
import { callJumbo } from "./jumbo";
import { jumboProductResultsSchema } from "./jumbo-products";
import { chooseProductMatch, pack, type ProductMatch } from "./jumbo-matching";
import type { Ingredient } from "./schema";
import { z } from "zod";
import { jumboBasketSchema } from "./jumbo-basket";
import { notify } from "./notifications";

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
  const pending = matches.filter(match => !match.selected);
  if (pending.length) notify("attention", week, `Voor een aantal boodschappen moet je nog een Jumbo-product of vervanger kiezen, waaronder:\n${pending.map(match => `• ${match.ingredient.name}: ${match.reason}`).join("\n")}\n\nHet winkelmandje is nog niet aangevuld. Open Weektable om de productkeuzes af te maken.`);
  return { revision: next.revision, matches, total: demands.length, next_offset: offset + batch.length < demands.length ? offset + batch.length : null };
}
export async function sendProductsToBasket(week: string, revision: number) {
  try {
    const state = readState();
    if (state.revision !== revision) throw new ConflictError();
    const demands = productDemands(state, week);
    if (!demands.length || demands.length > 100) throw new Error("Verstuur tussen 1 en 100 boodschappen tegelijk.");
    const packages = new Map<string, number>();
    for (const { key, ingredient } of demands) {
      const product = state.jumboProducts?.[key];
      if (!product) throw new Error(`Kies eerst een Jumbo-product voor ${ingredient.name}.`);
      const size = pack(product.pack_size ?? "") ?? pack(product.title);
      const volume = ingredient.unit === "tsp" ? ingredient.amount * 5 : ingredient.unit === "tbsp" ? ingredient.amount * 15 : ingredient.amount;
      const unit = ingredient.unit === "tsp" || ingredient.unit === "tbsp" ? "ml" : ingredient.unit;
      if (unit !== "pcs" && (size?.unit !== unit || size.amount <= 0)) throw new Error(`Weektable kan het aantal verpakkingen voor ${product.title} niet berekenen. Kies een product met een passende verpakkingsgrootte of geef het gewenste aantal in stuks op.`);
      const needed = size?.unit === unit && size.amount > 0 ? volume / size.amount : volume;
      packages.set(product.sku, (packages.get(product.sku) ?? 0) + needed);
    }
    const lines = [...packages].map(([sku, quantity]) => ({ sku, quantity: Math.ceil(quantity - 1e-10) || 1 }));
    const result = z.object({ basket: jumboBasketSchema, added: z.number().int().nonnegative() }).parse(
      await callJumbo("jumbo_fill_basket", { lines }, AbortSignal.timeout(55000)),
    );
    notify("list_ready", week, "Je boodschappen staan klaar in het online winkelmandje van Jumbo. Controleer het mandje en rond je bestelling bij Jumbo af.");
    return result;
  } catch (error) {
    if (!(error instanceof ConflictError)) notify("attention", week, "Het aanvullen van je online Jumbo-mandje is niet bevestigd. Bekijk je mandje voordat je het opnieuw aanvult.");
    throw error;
  }
}
