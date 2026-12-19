import { ConflictError, readState, updateState, weekShopping } from "./db";
import { amountInBase, ingredientKey } from "./planning";
import { callJumbo } from "./jumbo";
import { jumboProductResultsSchema } from "./jumbo-products";
import { chooseProductMatch, type ProductMatch } from "./jumbo-matching";
import type { Ingredient } from "./schema";
import { z } from "zod";
import { jumboShoppingListSchema } from "./jumbo-sync";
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
  if (pending.length) notify("attention", week, `Voor een aantal boodschappen moet je nog een Jumbo-product of vervanger kiezen, waaronder:\n${pending.map(match => `• ${match.ingredient.name}: ${match.reason}`).join("\n")}\n\nDe lijst is nog niet volledig verstuurd. Open Weektable om de productkeuzes af te maken.`);
  return { revision: next.revision, matches, total: demands.length, next_offset: offset + batch.length < demands.length ? offset + batch.length : null };
}
async function performProductSend(week: string, revision: number) {
  const state = readState(); if (state.revision !== revision) throw new ConflictError();
  const demands = productDemands(state, week);
  const items = demands.map(({ key, ingredient }) => ({ ...ingredient, sku: state.jumboProducts?.[key]?.sku }));
  if (!items.length || items.length > 100) throw new Error("Verstuur tussen 1 en 100 boodschappen tegelijk.");
  if (items.some(item => !item.sku)) throw new Error("Niet alle boodschappen hebben een productkeuze. Klik opnieuw op Naar Jumbo-lijst sturen om passende producten te zoeken.");
  const signal = AbortSignal.timeout(55000);
  const before = structuredClone(jumboShoppingListSchema.parse(await callJumbo("jumbo_read_shopping_list", {}, signal)));
  if (readState().revision !== revision) throw new ConflictError();
  const result = z.object({ status: z.literal("ok"), products_only: z.literal(true), shopping_list: jumboShoppingListSchema, basket_derived_ids: z.array(z.string()).default([]) }).passthrough().parse(await callJumbo("jumbo_sync_products", { items }, signal));
  let after = jumboShoppingListSchema.parse(await callJumbo("jumbo_read_shopping_list", {}, signal));
  const excludedIds = () => new Set([...before.basket_derived_ids, ...result.basket_derived_ids, ...after.basket_derived_ids]);
  const metadata = new Map(result.shopping_list.items.flatMap(row => row.sku && row.product?.sku === row.sku ? [[row.sku, row.product] as const] : []));
  for (const product of Object.values(state.jumboProducts ?? {})) if (!metadata.has(product.sku)) metadata.set(product.sku, product);
  const realRow = (list: typeof before, sku: string) => { const excluded = excludedIds(); return list.items.find(row => row.id && !excluded.has(row.id) && row.sku === sku && row.term.trim() === metadata.get(sku)?.title.trim() && !row.completed); };
  const expectedSkus = [...new Set(items.map(item => item.sku!))];
  for (let attempt = 0; attempt < 3 && (!after.isActive || expectedSkus.some(sku => !realRow(after, sku))); attempt++) {
    signal.throwIfAborted(); await new Promise(resolve => setTimeout(resolve, 300 * (attempt + 1)));
    after = jumboShoppingListSchema.parse(await callJumbo("jumbo_read_shopping_list", {}, signal));
  }
  const missing = expectedSkus.filter(sku => !realRow(after, sku));
  if (!after.isActive || missing.length) {
    const names = demands.filter(({ key }) => missing.includes(state.jumboProducts![key].sku)).map(({ key }) => state.jumboProducts![key].title);
    throw new Error(`Jumbo geeft ${names.length ? names.join(", ") : "de actieve boodschappenlijst"} niet onafhankelijk terug als boodschappenlijstproduct. De verzending is niet bevestigd. Ververs de Jumbo-lijst om de actuele inhoud te zien.`);
  }
  const verification = { checked_at: new Date().toISOString(), source: "jumbo-shopping-list" as const, products: expectedSkus.map(sku => {
    const product = metadata.get(sku)!;
    const previouslyPresent = before.isActive && !!realRow(before, sku);
    const previouslyListed = before.items.some(row => row.sku === sku && !excludedIds().has(row.id ?? ""));
    return { sku, title: product.title, before_present: previouslyPresent, after_present: true,
      action: previouslyPresent ? "unchanged" as const : previouslyListed ? "updated" as const : "added" as const,
      requirements: demands.filter(({ key }) => state.jumboProducts![key].sku === sku).map(({ ingredient }) => ingredient) };
  }) };
  const records = verification.products.map(product => {
    const row = realRow(after, product.sku)!;
    return { id: row.id!, term: row.term, sku: product.sku, action: product.action };
  });
  notify("list_ready", week, `${verification.products.length} gekozen producten zijn na verzending teruggelezen in de actieve Jumbo-lijst:\n\n${verification.products.map(product => `• ${product.title}`).join("\n")}\n\nDe productcodes zijn gecontroleerd via de Jumbo-API. Aantallen en verpakkingen zijn daarmee niet bevestigd. Controleer je lijst bij Jumbo, kies een beschikbaar bezorgmoment en rond de bestelling zelf af. Weektable heeft geen bestelling geplaatst.`);
  return { ...result, added: records.filter(row => row.action === "added"), updated: records.filter(row => row.action === "updated"), unchanged: records.filter(row => row.action === "unchanged"), verification,
    shopping_list: { ...after, basket_derived_ids: [...excludedIds()], items: after.items.map(row => ({ ...row, product: row.product ?? metadata.get(row.sku ?? "") ?? null })) } };
}
export async function sendProductList(week: string, revision: number) {
  try { return await performProductSend(week, revision); }
  catch (error) {
    if (!(error instanceof ConflictError)) notify("attention", week, "De verzending naar je Jumbo-boodschappenlijst is niet volledig bevestigd. Er kunnen al producten zijn toegevoegd. Open Weektable en ververs de Jumbo-lijst om de actuele inhoud te controleren voordat je opnieuw verstuurt.");
    throw error;
  }
}
