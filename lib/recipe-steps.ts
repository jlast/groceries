import { numberRecipeSteps, type Ingredient } from "./schema";
import { unitLabels } from "./locale";

export const recipeStepGuidance = "In each step put ingredients from the recipe list in braces using their exact ingredient names, for example 'Bak {Ui} in {Olijfolie: 1 el}.' Use {Naam} for the full recipe amount and {Naam: hoeveelheid eenheid} for a partial amount, measured for the recipe's stated servings. Reference each ingredient at most once per step and keep units compatible with the ingredient list. Refer to prepared mixtures and unmeasured serving suggestions in plain text.";

const marker = /\{([^{}\n]+)\}/g;
const aliases: Record<string, string> = { aardappelen: "aardappel", aardappels: "aardappel", eieren: "ei", uien: "ui", wortelen: "wortel", wortels: "wortel", tomaten: "tomaat", champignons: "champignon", citroenen: "citroen" };
const canonicalUnits = Object.keys(unitLabels) as Ingredient["unit"][];
const unitAliases: Record<string, Ingredient["unit"]> = {
  gram: "g", kilogram: "kg", milliliter: "ml", liter: "l", stuk: "pcs", st: "pcs", theelepel: "tsp", eetlepel: "tbsp",
};
const units: Record<Ingredient["unit"], { base: "g" | "ml" | "pcs"; factor: number }> = {
  g: { base: "g", factor: 1 }, kg: { base: "g", factor: 1000 },
  ml: { base: "ml", factor: 1 }, l: { base: "ml", factor: 1000 },
  tsp: { base: "ml", factor: 5 }, tbsp: { base: "ml", factor: 15 },
  pcs: { base: "pcs", factor: 1 },
};

function nameKey(text: string) {
  return text.toLocaleLowerCase("nl-NL").normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function words(text: string) {
  return nameKey(text).split(" ").filter(Boolean).map(word => Object.hasOwn(aliases, word) ? aliases[word] : word);
}

function partialAmount(value: string, ingredient: Ingredient) {
  const match = /^(\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?)\s*([\p{L}.]+)?$/u.exec(value);
  if (!match) return null;
  const [numerator, denominator = "1"] = match[1].replace(",", ".").split("/");
  const amount = Number(numerator) / Number(denominator);
  const label = match[2]?.replace(/\.$/, "").toLowerCase();
  const unit = label
    ? canonicalUnits.find(key => key === label || unitLabels[key] === label) ?? (Object.hasOwn(unitAliases, label) ? unitAliases[label] : undefined)
    : ingredient.unit;
  if (!unit || !Number.isFinite(amount) || amount <= 0) return null;
  const source = units[ingredient.unit], requested = units[unit];
  if (source.base !== requested.base || amount * requested.factor > ingredient.amount * source.factor + 1e-8) return null;
  return { amount, unit };
}

type StepIngredient = Ingredient & { recipeTotal: boolean };

function findMentions(text: string, ingredients: Ingredient[]) {
  const source = words(text);
  const spans = ingredients.flatMap((item, index) => {
    const terms = words(item.name);
    if (!terms.length) return [];
    return source.flatMap((_, start) => terms.every((term, offset) => {
      const current = source[start + offset];
      return current === term || current === term + "s" || current === term + "en";
    }) ? [{ index, start, end: start + terms.length }] : []);
  });
  return new Set(spans.filter(span => !spans.some(other => other.start <= span.start && other.end >= span.end
    && (other.start < span.start || other.end > span.end))).map(span => span.index));
}

export function cookingSteps(instructions: string, ingredients: Ingredient[]) {
  const lines = numberRecipeSteps(instructions).split("\n").filter(Boolean).map(line => line.replace(/^\d+\.\s+/, ""));
  const steps = lines.length === 1 && !lines[0].includes("{")
    ? [...new Intl.Segmenter("nl-NL", { granularity: "sentence" }).segment(lines[0])].map(part => part.segment.trim())
    : lines;
  const keys = ingredients.map(item => nameKey(item.name));
  const splitIngredients = new Set<number>();
  const parsed = steps.map(step => {
    const refs = new Map<number, { amount: number; unit: Ingredient["unit"] } | null>();
    const text = step.replace(marker, (_, contents: string) => {
      const [name, quantity] = contents.trim().split(/\s*:\s*/, 2);
      const index = keys.indexOf(nameKey(name));
      if (index < 0 || keys.lastIndexOf(keys[index]) !== index) return contents;
      const portion = quantity === undefined ? null : partialAmount(quantity, ingredients[index]);
      if (quantity !== undefined) splitIngredients.add(index);
      if (!refs.has(index) || portion) refs.set(index, portion);
      return quantity === undefined || portion ? name : contents;
    });
    return { text, refs };
  });
  return parsed.map(({ text, refs }) => {
    const mentions = findMentions(text, ingredients);
    const relevant = ingredients.flatMap((item, index): StepIngredient[] => {
      const portion = refs.get(index);
      if (portion) return [{ ...item, ...portion, recipeTotal: false }];
      if (!refs.has(index) && !mentions.has(index)) return [];
      return [{ ...item, recipeTotal: !refs.has(index) || splitIngredients.has(index) }];
    });
    return { text, ingredients: relevant };
  });
}

export function readableRecipeInstructions(instructions: string) {
  return instructions.replace(marker, (_, contents: string) => {
    const [name, quantity] = contents.trim().split(/\s*:\s*/, 2);
    return quantity ? `${quantity} ${name}` : name;
  });
}
