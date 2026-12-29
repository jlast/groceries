import { singularIngredientName } from "./ingredient-names";
import type { Ingredient } from "./schema";
import type { JumboProduct } from "./jumbo-products";

export type ProductMatch = { key: string; ingredient: Ingredient; candidates: JumboProduct[]; selected: JumboProduct | null; reason: string };
const aliases: Record<string, string> = { snoeptomaten: "snacktomaat", snoeptomaat: "snacktomaat", snoeptomaatjes: "snacktomaat", snacktomaten: "snacktomaat", snacktomaatjes: "snacktomaat", tomaatjes: "snacktomaat", tomaten: "tomaat", eieren: "ei", uien: "ui", wortelen: "wortel", aardappelen: "aardappel", halfvolle: "halfvol", volle: "vol", magere: "mager" };
function words(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\d+(?:[.,]\d+)?\s*(?:kg|gram|g|milliliter|ml|liter|litre|l|stuks?)\b/g, " ").replace(/[^a-z]+/g, " ").split(/\s+/).filter(word => word && !["van", "de", "het", "een", "snackgroente"].includes(word)).map(word => Object.hasOwn(aliases, word) ? aliases[word] : singularIngredientName(word));
}
export function pack(value: string): { amount: number; unit: string } | null {
  const found = value.toLowerCase().match(/(?:^|[^\d.,])(?:(\d+)\s*x\s*)?(\d+(?:[.,]\d+)?)\s*(kg|g|ml|liter|l|stuks?)\s*$/);
  if (!found) return null;
  const unit = found[3];
  return { amount: Number(found[2].replace(",", ".")) * Number(found[1] ?? 1) * (["kg", "l", "liter"].includes(unit) ? 1000 : 1), unit: ["kg", "g"].includes(unit) ? "g" : ["l", "liter", "ml"].includes(unit) ? "ml" : "pcs" };
}
export function chooseProductMatch(ingredient: Ingredient, candidates: JumboProduct[]): { selected: JumboProduct | null; reason: string } {
  const query = words(ingredient.name);
  const explicitPack = pack(ingredient.name);
  const ranked = candidates.filter(product => product.is_available).map(product => {
    const title = words(product.title);
    const coverage = query.length ? query.filter(word => title.includes(word)).length / query.length : 0;
    const size = pack(product.pack_size ?? "") ?? pack(product.title);
    const incompatiblePack = explicitPack && (!size || size.unit !== explicitPack.unit || size.amount !== explicitPack.amount);
    const exactSize = size?.unit === ingredient.unit && Math.abs(size.amount - ingredient.amount) < 0.00001;
    return { product, coverage, score: incompatiblePack ? -1 : coverage * 10 + (exactSize ? 3 : 0) };
  }).filter(item => item.score >= 0).sort((a, b) => b.score - a.score || a.product.sku.localeCompare(b.product.sku));
  const first = ranked[0], second = ranked[1];
  const genericMilk = query.includes("melk") && !query.some(word => ["halfvol", "vol", "mager", "lactosevrij", "haver", "soja"].includes(word));
  const milkKinds = new Set(ranked.filter(item => item.coverage === 1).map(item => words(item.product.title).filter(word => ["halfvol", "vol", "mager", "lactosevrij", "haver", "soja"].includes(word)).join("|")));
  if (first?.coverage === 1 && (!second || first.score - second.score >= 2) && !(genericMilk && milkKinds.size > 1)) return { selected: first.product, reason: "Eenduidige overeenkomst met naam en verpakking." };
  return { selected: null, reason: first ? "Er zijn meerdere mogelijkheden of de overeenkomst is niet zeker. Welk product bedoel je?" : "Geen eenduidig beschikbaar product gevonden. Zoek en kies het juiste product." };
}
