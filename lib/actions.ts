import { z } from "zod";
import { formatRecipeContent, ingredientSchema, mealSchema, recipeSchema, settingsSchema, weeklyRotationSchema } from "./schema";
import { newId, updateState } from "./db";
import { localDateTime, menuProfile } from "./delivery";
import { menuProposalSchema } from "./menu-schema";

export const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("settings"), settings: settingsSchema.partial({ essentials: true }) }),
  z.object({ type: z.literal("essentials"), items: settingsSchema.shape.essentials, rotations: z.array(weeklyRotationSchema).max(10).optional() }),
  z.object({ type: z.literal("recipe"), recipe: recipeSchema }),
  z.object({ type: z.literal("deleteRecipe"), id: z.string() }),
  z.object({ type: z.literal("meal"), meal: mealSchema }),
  z.object({ type: z.literal("deleteMeal"), id: z.string() }),
  z.object({ type: z.literal("manualItem"), item: ingredientSchema }),
  z.object({ type: z.literal("deleteItem"), id: z.string() }),
  z.object({ type: z.literal("checkItem"), id: z.string(), week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), completed: z.boolean() }),
  z.object({ type: z.literal("pantry"), item: ingredientSchema }),
  z.object({ type: z.literal("deletePantry"), id: z.string() }),
  z.object({ type: z.literal("prepare"), week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  z.object({ type: z.literal("acceptMenuProposal"), id: z.string() }),
  z.object({ type: z.literal("dismissMenuProposal"), id: z.string() }),
]);
export type Action = z.infer<typeof actionSchema>;
export function applyAction(revision: number, rawAction: unknown) {
  const action = actionSchema.parse(rawAction);
  return updateState(revision, state => {
    switch (action.type) {
      case "settings": {
        const rawSettings = (rawAction as { settings?: { menuAutomationEnabled?: unknown } }).settings;
        state.settings = {
          ...action.settings,
          essentials: action.settings.essentials ?? state.settings.essentials,
          menuAutomationEnabled: rawSettings?.menuAutomationEnabled === undefined ? state.settings.menuAutomationEnabled ?? false : action.settings.menuAutomationEnabled,
        };
        break;
      }
      case "essentials":
        state.settings.essentials = action.items;
        if (action.rotations !== undefined) state.weeklyRotations = action.rotations;
        break;
      case "recipe": {
        const index = state.recipes.findIndex(item => item.id === action.recipe.id);
        if (action.recipe.id && index < 0) throw new Error("Dit recept bestaat niet meer.");
        const existing = state.recipes[index];
        const recipe = { ...formatRecipeContent(action.recipe, existing?.ingredients), source: action.recipe.source ?? existing?.source, id: action.recipe.id || newId() };
        if (index < 0) state.recipes.push(recipe);
        else state.recipes[index] = recipe;
        break;
      }
      case "deleteRecipe": {
        if (state.meals.some(m => m.recipeId === action.id)) throw new Error("Verwijder dit recept eerst uit de maaltijdplanning voordat je het verwijdert.");
        state.recipes = state.recipes.filter(r => r.id !== action.id); break;
      }
      case "meal": {
        if (!state.recipes.some(r => r.id === action.meal.recipeId)) throw new Error("Kies een bestaand recept.");
        if (action.meal.prepDate && action.meal.prepDate >= action.meal.date) throw new Error("Kies een voorbereidingsdatum vóór de maaltijd.");
        const meal = { ...action.meal, id: action.meal.id || newId() };
        state.meals = [...state.meals.filter(m => m.id !== meal.id && !(m.date === meal.date && m.slot === meal.slot)), meal]; break;
      }
      case "deleteMeal": state.meals = state.meals.filter(m => m.id !== action.id); break;
      case "manualItem": state.manualItems.push({ ...action.item, id: newId(), manual: true, completed: false, sources: ["Toegevoegd door huishouden"] }); break;
      case "deleteItem": state.manualItems = state.manualItems.filter(i => i.id !== action.id); break;
      case "checkItem": state.checked[`${action.week}|${action.id}`] = action.completed; break;
      case "pantry": state.pantry.push({ ...action.item, id: newId() }); break;
      case "deletePantry": state.pantry = state.pantry.filter(i => i.id !== action.id); break;
      case "prepare": state.lastPreparation = { at: new Date().toISOString(), week: action.week, source: "manual" }; break;
      case "acceptMenuProposal": {
        const proposal = (state.menuProposals ?? []).find(item => item.id === action.id);
        if (!proposal) throw new Error("Dit receptvoorstel bestaat niet meer.");
        menuProposalSchema.parse(proposal);
        if (proposal.date < localDateTime(new Date(), state.settings.timezone).date) throw new Error("Dit voorstel is voor een voorbije dag. Maak een menu voor een komende bezorgweek.");
        if (proposal.profile !== menuProfile(state.settings)) throw new Error("Je voorkeuren of porties zijn gewijzigd. Maak nieuwe voorstellen voor deze bezorgweek.");
        if (state.meals.some(meal => meal.date === proposal.date && meal.slot === "dinner")) throw new Error("Deze avond is inmiddels ingevuld. Vernieuw de pagina.");
        if (proposal.prepDate && proposal.prepDate < localDateTime(new Date(), state.settings.timezone).date) throw new Error("De voorbereidingsdag is voorbij. Laat voor deze avond een nieuw voorstel maken.");
        const recipe = { ...proposal.recipe, id: newId() };
        state.recipes.push(recipe);
        state.meals.push({ id: newId(), date: proposal.date, slot: "dinner", recipeId: recipe.id, servings: state.settings.people, prepDate: proposal.prepDate });
        state.menuProposals = state.menuProposals!.filter(item => item.id !== action.id);
        break;
      }
      case "dismissMenuProposal": state.menuProposals = (state.menuProposals ?? []).filter(item => item.id !== action.id); break;
    }
    // A material edit makes any previous preparation stale. No order approval is inferred.
    if (!["prepare", "checkItem"].includes(action.type)) state.lastPreparation = null;
    state.menuProposals = (state.menuProposals ?? []).filter(proposal => !state.meals.some(meal => meal.date === proposal.date && meal.slot === "dinner"));
  });
}
