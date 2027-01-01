import { singularIngredientName } from "./ingredient-names";
import type { Ingredient } from "./schema";
import type { JumboProduct } from "./jumbo-products";
import { amountInBase } from "./planning";

export type ProductMatch = { key: string; ingredient: Ingredient; candidates: JumboProduct[]; selected: JumboProduct | null; reason: string };
const aliases: Record<string, string> = {
  snoeptomaat: "snacktomaat", snoeptomaatjes: "snacktomaat", snacktomaatjes: "snacktomaat", tomaatje: "snacktomaat",
  halfvolle: "halfvol", volle: "vol", magere: "mager",
  verse: "vers", vriesvers: "diepvries", vriesverse: "diepvries", bevroren: "diepvries", ingevroren: "diepvries",
  gedroogde: "gedroogd", vriesgedroogd: "gedroogd", vriesgedroogde: "gedroogd", gevriesdroogd: "gedroogd", gevriesdroogde: "gedroogd",
  rode: "rood", groene: "groen", gele: "geel", zoete: "zoet", biologische: "biologisch",
};
const ignoredWords = new Set(["van", "de", "het", "een", "snackgroente"]);
const produce = new Set([
  "aardappel", "aardbei", "appel", "aubergine", "avocado", "banaan", "biet", "blauwebes", "bloemkool",
  "boerenkool", "broccoli", "champignon", "cherrytomaat", "citroen", "courgette", "druif", "erwt",
  "framboos", "kers", "kiwi", "knoflook", "komkommer", "krieltje", "limoen", "mango", "mandarijn",
  "paprika", "peer", "perzik", "prei", "radijs", "sinaasappel", "sjalot", "sla", "snacktomaat",
  "sperzieboon", "spinazie", "spruit", "tomaat", "ui", "watermeloen", "winterpeen", "witlof", "wortel",
]);
const forms = new Set(["vers", "diepvries", "gedroogd"]);
const packagingWords = new Set(["jumbo", "bakje", "doosje", "schaaltje", "zak", "los", "voordeelverpakking", "family", "pack", "vers"]);
const origins = new Set(["nederlands", "nederlandse", "hollands", "hollandse", "belgisch", "belgische"]);
const produceQualifiers = new Set([
  ...forms, ...packagingWords, ...origins, "biologisch", "bio", "wit", "rood", "groen", "geel", "paars", "oranje",
  "rijp", "rijpe", "zoet", "zuur", "klein", "kleine", "groot", "grote", "gesneden", "gesnipperd", "gesnipperde",
]);
const preparedProduct = /(?:aroma|bakmix|cake|chips|chocolade|dessert|drank|ijs|jam|koek|koekje|kruidenmix|limonade|moes|muesli|puree|salade|saus|sap|siroop|smaak|smoothie|snoep|soep|taart|vla|yoghurt)$/;

function words(value: string) {
  const singular = singularIngredientName(value.toLocaleLowerCase("nl-NL"));
  return singular.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\bblauwe[ -]+bes(?:sen)?\b/g, "blauwebes")
    .replace(/\d+(?:[.,]\d+)?\s*[x×]\s*(?=\d)/g, " ")
    .replace(/\d+(?:[.,]\d+)?\s*(?:kg|kilogram|gram|g|milliliter|ml|liter|litre|l|stuks?)\b/g, " ")
    .split(/[^a-z]+/).filter(word => word && !ignoredWords.has(word))
    .map(word => Object.hasOwn(aliases, word) ? aliases[word] : word);
}

export function pack(value: string): { amount: number; unit: string } | null {
  const found = value.toLowerCase().match(/(?:^|[^\d.,])(?:(\d+)\s*[x×]\s*)?(\d+(?:[.,]\d+)?)\s*(kg|kilogram|g|gram|ml|milliliter|liter|l|stuks?)\s*$/);
  if (!found) return null;
  const unit = found[3];
  const amount = Number(found[2].replace(",", ".")) * Number(found[1] ?? 1) * (["kg", "kilogram", "l", "liter"].includes(unit) ? 1000 : 1);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return { amount, unit: ["kg", "kilogram", "g", "gram"].includes(unit) ? "g" : ["l", "liter", "ml", "milliliter"].includes(unit) ? "ml" : "pcs" };
}

function productPack(product: JumboProduct) {
  return pack(product.pack_size ?? "") ?? pack(product.title);
}

function productType(word: string) {
  if (!produce.has(word)) return word.match(preparedProduct)?.[0];
}

function orderRequirement(ingredient: Ingredient) {
  const unit = { g: "g", kg: "g", ml: "ml", l: "ml", tsp: "ml", tbsp: "ml", pcs: "pcs" }[ingredient.unit];
  const amount = ingredient.unit === "tsp" ? ingredient.amount * 5 : ingredient.unit === "tbsp" ? ingredient.amount * 15 : amountInBase(ingredient);
  return { amount, unit };
}

type Measure = ReturnType<typeof orderRequirement>;
function packagesFor(need: Measure, size: Measure | null) {
  if (size?.unit === need.unit) return need.amount / size.amount;
  return need.unit === "pcs" ? need.amount : null;
}

export function packageQuantity(ingredient: Ingredient, product: JumboProduct): number | null {
  return packagesFor(orderRequirement(ingredient), productPack(product));
}

export function rankJumboProducts(query: string, candidates: JumboProduct[], ingredient?: Ingredient, preferredSku?: string) {
  const queryWords = [...new Set(words(query))];
  const produceWords = queryWords.filter(word => produce.has(word));
  const freshIngredient = produceWords.length === 1 && queryWords.every(word => produce.has(word) || produceQualifiers.has(word));
  const requestedForm = queryWords.find(word => word === "diepvries" || word === "gedroogd") ?? "vers";
  const requiredWords = freshIngredient ? queryWords.filter(word => !forms.has(word) && !packagingWords.has(word)) : queryWords;
  const requestedTypes = new Set(requiredWords.map(productType));
  const requestedPack = pack(query);
  const need = ingredient ? orderRequirement(ingredient) : null;

  const ranked = candidates.flatMap(product => {
    const title = words(product.title);
    const coverage = requiredWords.filter(word => title.includes(word)).length;
    const complete = requiredWords.length > 0 && coverage === requiredWords.length;
    const relevant = coverage > 0 || requiredWords.some(word => word.length >= 3 && title.some(token => token.startsWith(word)));
    const withIndex = title.indexOf("met");
    const onlyMentioned = withIndex !== -1 && coverage > 0 && !requiredWords.some(word => title.slice(0, withIndex).includes(word));
    const differentType = title.some(word => {
      const type = productType(word);
      return type !== undefined && !requestedTypes.has(type);
    });
    if (freshIngredient) {
      if (!title.includes(produceWords[0]) || onlyMentioned || differentType) return [];
    }
    const form = title.find(word => word === "diepvries" || word === "gedroogd") ?? "vers";
    const mixedProduce = freshIngredient && (title.includes("mix") || title.some(word => produce.has(word) && word !== produceWords[0]));
    const alternative = onlyMentioned || differentType || mixedProduce || (freshIngredient && form !== requestedForm);
    const size = productPack(product);
    const quantity = need ? packagesFor(need, size) : 1;
    const packages = Math.ceil((quantity ?? 1) - 1e-10) || 1;
    const requestedPackFits = !requestedPack || (requestedPack.unit === size?.unit && requestedPack.amount === size.amount);
    const packFits = quantity != null && requestedPackFits;
    const weights = need && size?.unit === need.unit ? { needed: need.amount, perPack: size.amount } : null;
    const exactSize = weights !== null && Math.abs(weights.needed - weights.perPack) < 0.00001;
    const excess = weights ? Math.max(0, packages * weights.perPack - weights.needed) : 0;
    const cost = (product.promo_price ?? product.price ?? Infinity) * packages;
    const name = title.filter(word => !packagingWords.has(word) && !(freshIngredient && origins.has(word))).sort().join(" ");
    const preferred = complete && packFits && product.sku === preferredSku;
    return [{ product, title, name, alternative, relevant, complete, coverage, packFits, requestedPackFits, exactSize, excess, cost, preferred }];
  });

  return ranked.sort((a, b) =>
    Number(b.relevant) - Number(a.relevant)
    || Number(b.product.is_available) - Number(a.product.is_available)
    || Number(b.preferred) - Number(a.preferred)
    || Number(a.alternative) - Number(b.alternative)
    || Number(b.complete) - Number(a.complete)
    || b.coverage - a.coverage
    || Number(b.packFits) - Number(a.packFits)
    || Number(b.requestedPackFits) - Number(a.requestedPackFits)
    || Number(b.exactSize) - Number(a.exactSize)
    || a.excess - b.excess
    || a.cost - b.cost,
  );
}

const milkVariants = new Set(["halfvol", "vol", "mager", "lactosevrij", "haver", "soja"]);
export function chooseProductMatch(ingredient: Ingredient, candidates: JumboProduct[]): Omit<ProductMatch, "key" | "ingredient"> {
  const ranked = rankJumboProducts(ingredient.name, candidates, ingredient);
  const available = ranked.filter(match => match.complete && match.product.is_available && match.packFits);
  const direct = available.filter(match => !match.alternative);
  const first = direct[0];
  const query = words(ingredient.name);
  const genericMilk = query.includes("melk") && !query.some(word => milkVariants.has(word));
  const milkKinds = new Set(direct.map(match => match.title.filter(word => milkVariants.has(word)).join("|")));
  const comparable = first && direct.filter(match => match.exactSize === first.exactSize);
  const selected = first && comparable?.every(match => match.name === first.name) && !(genericMilk && milkKinds.size > 1)
    ? first.product : null;

  let reason = "Kies zelf een passend product.";
  if (selected) reason = "Automatisch gekozen op productsoort en verpakking.";
  else if (!direct.length && available.some(match => match.alternative)) reason = "Kies of een van de alternatieven bij je past.";
  else if (!ranked.length) reason = "Geen passende producten gevonden. Probeer een andere zoekterm.";
  return { candidates: ranked.map(match => match.product), selected, reason };
}
