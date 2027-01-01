import { singularIngredientName } from "./ingredient-names";
import type { Ingredient } from "./schema";
import type { JumboProduct } from "./jumbo-products";
import { amountInBase } from "./planning";

export type ProductMatch = { key: string; ingredient: Ingredient; candidates: JumboProduct[]; selected: JumboProduct | null; reason: string };
const aliases: Record<string, string> = { snoeptomaten: "snacktomaat", snoeptomaat: "snacktomaat", snoeptomaatjes: "snacktomaat", snacktomaten: "snacktomaat", snacktomaatjes: "snacktomaat", tomaatjes: "snacktomaat", tomaten: "tomaat", eieren: "ei", uien: "ui", wortelen: "wortel", aardappelen: "aardappel", halfvolle: "halfvol", volle: "vol", magere: "mager" };
function words(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\d+(?:[.,]\d+)?\s*(?:kg|gram|g|milliliter|ml|liter|litre|l|stuks?)\b/g, " ").replace(/[^a-z]+/g, " ").split(/\s+/).filter(word => word && !["van", "de", "het", "een", "snackgroente"].includes(word)).map(word => Object.hasOwn(aliases, word) ? aliases[word] : singularIngredientName(word));
}
export function pack(value: string): { amount: number; unit: string } | null {
  const found = value.toLowerCase().match(/(?:^|[^\d.,])(?:(\d+)\s*[x×]\s*)?(\d+(?:[.,]\d+)?)\s*(kg|kilogram|g|gram|ml|milliliter|liter|l|stuks?)\s*$/);
  if (!found) return null;
  const unit = found[3];
  return { amount: Number(found[2].replace(",", ".")) * Number(found[1] ?? 1) * (["kg", "kilogram", "l", "liter"].includes(unit) ? 1000 : 1), unit: ["kg", "kilogram", "g", "gram"].includes(unit) ? "g" : ["l", "liter", "ml", "milliliter"].includes(unit) ? "ml" : "pcs" };
}
export function packageQuantity(ingredient: Ingredient, product: JumboProduct): number | null {
  const size = pack(product.pack_size ?? "") ?? pack(product.title);
  const unit = { g: "g", kg: "g", ml: "ml", l: "ml", tsp: "ml", tbsp: "ml", pcs: "pcs" }[ingredient.unit];
  const amount = ingredient.unit === "tsp" ? ingredient.amount * 5 : ingredient.unit === "tbsp" ? ingredient.amount * 15 : amountInBase(ingredient);
  if (size?.unit === unit && size.amount > 0) return amount / size.amount;
  return unit === "pcs" ? amount : null;
}
export function chooseProductMatch(ingredient: Ingredient, candidates: JumboProduct[]): { selected: JumboProduct | null; reason: string } {
  const query = words(ingredient.name);
  const explicitPack = pack(ingredient.name);
  const name = query.filter(word => word !== "jumbo").sort().join(" ");
  const ranked = candidates.filter(product => product.is_available).map(product => {
    const title = words(product.title);
    const coverage = query.length ? query.filter(word => title.includes(word)).length / query.length : 0;
    const sameName = !!name && title.filter(word => word !== "jumbo").sort().join(" ") === name;
    const size = pack(product.pack_size ?? "") ?? pack(product.title);
    const incompatiblePack = explicitPack && (!size || size.unit !== explicitPack.unit || size.amount !== explicitPack.amount);
    const quantity = packageQuantity(ingredient, product);
    const exactSize = quantity != null && Math.abs(quantity - 1) < 0.00001;
    const price = product.promo_price ?? product.price ?? Infinity;
    const totalPrice = price * Math.ceil(quantity ?? 1);
    const score = coverage * 10 + (exactSize ? 3 : 0);
    return { product, coverage, sameName, score: incompatiblePack || quantity == null ? -1 : score, totalPrice };
  }).filter(item => item.score >= 0).sort((a, b) => b.score - a.score || a.totalPrice - b.totalPrice || a.product.sku.localeCompare(b.product.sku));
  const first = ranked[0], second = ranked[1];
  const genericMilk = query.includes("melk") && !query.some(word => ["halfvol", "vol", "mager", "lactosevrij", "haver", "soja"].includes(word));
  const milkKinds = new Set(ranked.filter(item => item.coverage === 1).map(item => words(item.product.title).filter(word => ["halfvol", "vol", "mager", "lactosevrij", "haver", "soja"].includes(word)).join("|")));
  const equivalent = first && ranked.filter(item => first.score - item.score < 2).every(item => item.sameName);
  if (first?.coverage === 1 && (!second || first.score - second.score >= 2 || equivalent) && !(genericMilk && milkKinds.size > 1)) return { selected: first.product, reason: "Eenduidige overeenkomst met naam en verpakking." };
  return { selected: null, reason: first ? "Er zijn meerdere mogelijkheden of de overeenkomst is niet zeker. Welk product bedoel je?" : "Geen eenduidig beschikbaar product gevonden. Zoek en kies het juiste product." };
}
