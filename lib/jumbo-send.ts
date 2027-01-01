import { ConflictError, readState, updateState, weekShopping } from "./db";
import { amountInBase, ingredientKey } from "./planning";
import { callJumbo, getJumboProducts, searchJumboProducts } from "./jumbo";
import { chooseProductMatch, packageQuantity, type ProductMatch } from "./jumbo-matching";
import { cachedProductSuggestion } from "./jumbo-suggestions";
import type { Ingredient } from "./schema";
import { z } from "zod";
import { jumboBasketSchema, withBasketImages } from "./jumbo-basket";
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
  const preferred = batch.map(({ key, ingredient }) => {
    const saved = state.jumboProducts?.[key];
    return { key, ingredient, saved, preselected: saved ? null : cachedProductSuggestion(key)?.selected };
  });
  const skus = [...new Set(preferred.flatMap(({ saved, preselected }) => {
    const product = saved ?? preselected;
    return product ? [product.sku] : [];
  }))];
  const current = skus.length ? await getJumboProducts(skus, signal) : [];
  for (const { key, ingredient, saved, preselected } of preferred) {
    const prior = saved ?? preselected;
    const product = current.find(item => item.sku === prior?.sku);
    if (product?.is_available && packageQuantity(ingredient, product) != null) {
      matches.push({ key, ingredient, candidates: [product], selected: product, reason: saved ? "Je bewaarde productkeuze." : "Vooraf gekozen bij je boodschappen." });
      continue;
    }
    const candidates = await searchJumboProducts(ingredient.name, signal);
    const choice = prior ? {
      selected: null,
      reason: product?.is_available ? "Kies een product met een passende verpakkingsgrootte." : "Het gekozen product is niet beschikbaar. Kies een vervanger.",
    } : chooseProductMatch(ingredient, candidates);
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
      const needed = packageQuantity(ingredient, product);
      if (needed == null) throw new Error(`Weektable kan het aantal verpakkingen voor ${product.title} niet berekenen. Kies een product met een passende verpakkingsgrootte of geef het gewenste aantal in stuks op.`);
      packages.set(product.sku, (packages.get(product.sku) ?? 0) + needed);
    }
    const lines = [...packages].map(([sku, quantity]) => ({ sku, quantity: Math.ceil(quantity - 1e-10) || 1 }));
    const result = z.object({ basket: jumboBasketSchema, added: z.number().int().nonnegative() }).parse(
      await callJumbo("jumbo_fill_basket", { lines }, AbortSignal.timeout(55000)),
    );
    notify("list_ready", week, "Je boodschappen staan klaar in het online winkelmandje van Jumbo. Controleer het mandje en rond je bestelling bij Jumbo af.");
    return { ...result, basket: withBasketImages(result.basket, Object.values(state.jumboProducts ?? {})) };
  } catch (error) {
    if (!(error instanceof ConflictError)) notify("attention", week, "Het aanvullen van je online Jumbo-mandje is niet bevestigd. Bekijk je mandje voordat je het opnieuw aanvult.");
    throw error;
  }
}
