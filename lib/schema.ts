import { z } from "zod";
import { ingredientNameKey, singularIngredientName } from "./ingredient-names";

z.config(z.locales.nl());

export function capitalizeIngredient(name: string) {
  return name.replace(/\p{L}/u, letter => letter.toLocaleUpperCase("nl-NL"));
}

export function numberRecipeSteps(instructions: string) {
  return instructions.split(/\r?\n/)
    .map(step => step.trim().replace(/^(?:\d+[.)]|[-*•])\s+/, "").trim())
    .filter(Boolean)
    .map((step, index) => (index + 1) + ". " + step)
    .join("\n");
}

export const ingredientSchema = z.object({
  name: z.string().trim().min(1).max(120),
  amount: z.number().positive().max(100000),
  unit: z.enum(["g", "kg", "ml", "l", "pcs", "tsp", "tbsp"]),
});
export const weeklyRotationSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(50),
  count: z.number().int().min(1),
  items: z.array(ingredientSchema).min(1).max(40),
}).refine(group => group.count <= group.items.length, {
  path: ["count"], message: "Kies hoogstens zoveel producten als er in de groep staan.",
}).refine(group => new Set(group.items.map(item => ingredientNameKey(item.name))).size === group.items.length, {
  path: ["items"], message: "Zet elk product één keer in de wisselgroep.",
});
const recipeIngredientSchema = ingredientSchema.extend({ inStock: z.boolean().nullable().optional() });
export const recipeSchema = z.object({
  id: z.string().optional(),
  title: z.string().trim().min(1).max(120),
  meal: z.enum(["breakfast", "lunch", "dinner", "snack"]),
  servings: z.number().int().min(1).max(50),
  minutes: z.number().int().min(1).max(1440),
  ingredients: z.array(recipeIngredientSchema).min(1).max(80),
  instructions: z.string().trim().min(1).max(12000),
  tags: z.array(z.string().max(40)).max(12).default([]),
  source: z.object({ type: z.literal("jumbo-list"), id: z.string().min(1).max(200), title: z.string().max(200) }).optional(),
});
export const settingsSchema = z.object({
  name: z.string().trim().min(1).max(80),
  people: z.number().int().min(1).max(30),
  budget: z.number().min(0).max(10000),
  preferences: z.string().max(3000),
  timezone: z.string().refine(value => { try { new Intl.DateTimeFormat("nl-NL", { timeZone: value }); return true; } catch { return false; } }, "Ongeldige tijdzone"),
  preparationDay: z.number().int().min(0).max(6),
  preparationTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  deliveryDay: z.number().int().min(0).max(6),
  deliveryWindow: z.string().max(100),
  automationEnabled: z.boolean(),
  menuAutomationEnabled: z.boolean().default(false),
  essentials: z.array(ingredientSchema).max(100),
});
const calendarDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, "Ongeldige datum");
export const mealSchema = z.object({
  id: z.string().optional(),
  date: calendarDateSchema,
  prepDate: calendarDateSchema.optional(),
  slot: z.enum(["breakfast", "lunch", "dinner", "snack"]),
  recipeId: z.string().min(1),
  servings: z.number().int().min(1).max(50),
});
export type Ingredient = z.infer<typeof ingredientSchema>;
export type WeeklyRotation = z.infer<typeof weeklyRotationSchema>;
export type RecipeIngredient = z.infer<typeof recipeIngredientSchema>;
export type Recipe = z.infer<typeof recipeSchema> & { id: string };
export type Settings = z.infer<typeof settingsSchema>;
export type Meal = z.infer<typeof mealSchema> & { id: string };
export type ShoppingItem = Ingredient & { id: string; sources: string[]; completed: boolean; manual: boolean };
export type PantryItem = Ingredient & { id: string };

const pantrySeasonings = new Set([
  "zout", "zeezout", "peper", "zwarte peper", "witte peper", "chilivlokken", "chilipoeder",
  "paprikapoeder", "gerookt paprikapoeder", "komijn", "komijnpoeder", "kaneel", "kaneelpoeder",
  "kurkuma", "kurkumapoeder", "kerrie", "kerriepoeder", "nootmuskaat", "knoflookpoeder",
  "uienpoeder", "italiaanse kruiden", "provençaalse kruiden", "korianderpoeder", "gemberpoeder", "cayennepeper",
  "laurierblad", "gerookte paprikapoeder",
]);
const pantryHerbs = new Set(["oregano", "tijm", "rozemarijn", "basilicum", "peterselie", "dille", "salie", "marjolein", "koriander", "munt"]);

function isPantrySeasoning(item: RecipeIngredient) {
  const name = ingredientNameKey(item.name);
  const base = name.replace(/^(?:gemalen|gedroogde?) /, "").replace(/ (?:gemalen|gedroogde?)$/, "");
  return pantrySeasonings.has(base) || (pantryHerbs.has(base) && (base !== name || item.unit === "tsp" || item.unit === "tbsp"));
}

export function formatAiRecipeContent<T extends Pick<Recipe, "ingredients" | "instructions">>(recipe: T, previousIngredients: RecipeIngredient[] = []): T {
  const previous = new Map(previousIngredients.map(item => [ingredientNameKey(item.name), item.inStock === true]));
  return formatRecipeContent({
    ...recipe,
    ingredients: recipe.ingredients.map(item => ({
      ...item,
      inStock: item.inStock ?? previous.get(ingredientNameKey(item.name)) ?? isPantrySeasoning(item),
    })),
  });
}

export function normalizeRecipeIngredientNames<T extends Pick<Recipe, "ingredients" | "instructions">>(recipe: T): T {
  const names = new Map(recipe.ingredients.map(item => [ingredientNameKey(item.name), capitalizeIngredient(singularIngredientName(item.name))]));
  return {
    ...recipe,
    ingredients: recipe.ingredients.map(item => ({ ...item, name: names.get(ingredientNameKey(item.name))! })),
    instructions: recipe.instructions.replace(/\{([^{}:\n]+)(:[^{}\n]*)?\}/g, (original, name: string, quantity = "") => {
      const match = names.get(ingredientNameKey(name));
      return match ? `{${match}${quantity}}` : original;
    }),
  };
}

export function formatRecipeContent<T extends Pick<Recipe, "ingredients" | "instructions">>(recipe: T, previousIngredients: RecipeIngredient[] = []): T {
  const previouslyInStock = new Set(previousIngredients.filter(item => item.inStock).map(item => ingredientNameKey(item.name)));
  return normalizeRecipeIngredientNames({
    ...recipe,
    ingredients: recipe.ingredients.map(({ inStock, ...item }) => ({
      ...item,
      ...((inStock ?? previouslyInStock.has(ingredientNameKey(item.name))) ? { inStock: true } : {}),
    })),
    instructions: numberRecipeSteps(recipe.instructions),
  });
}
