import { updateState } from "./db";
import { ingredientKey } from "./planning";
import { callJumbo } from "./jumbo";
import { jumboProductResultsSchema, type JumboProduct } from "./jumbo-products";
import type { Ingredient } from "./schema";

export async function selectJumboProduct(revision: number, ingredient: Pick<Ingredient, "name" | "unit">, sku: string | null) {
  let product: JumboProduct | undefined;
  if (sku) {
    product = jumboProductResultsSchema.parse(await callJumbo("jumbo_get_products", { skus: [sku] })).products.find(item => item.sku === sku);
    if (!product) throw new Error("Dit product is niet gevonden bij Jumbo.");
    if (!product.is_available) throw new Error("Dit product is momenteel niet beschikbaar. Kies een ander product.");
  }
  const key = ingredientKey({ ...ingredient, amount: 1 });
  const updated = updateState(revision, next => {
    next.jumboProducts ??= {};
    if (product) next.jumboProducts[key] = product;
    else delete next.jumboProducts[key];
  });
  return { revision: updated.revision };
}
