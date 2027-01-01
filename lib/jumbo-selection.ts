import { updateState } from "./db";
import { ingredientKey } from "./planning";
import { getJumboProducts } from "./jumbo";
import type { JumboProduct } from "./jumbo-products";
import type { Ingredient } from "./schema";

export async function selectJumboProduct(revision: number, ingredient: Pick<Ingredient, "name" | "unit">, sku: string | null) {
  let product: JumboProduct | undefined;
  if (sku) {
    product = (await getJumboProducts([sku])).find(item => item.sku === sku);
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
