import { z } from "zod";
import { ingredientSchema, mealSchema, recipeSchema } from "./schema";

export const proposalRecipeSchema = recipeSchema.omit({ id: true, source: true }).extend({
  meal: z.enum(["dinner"]),
  tags: recipeSchema.shape.tags.unwrap(),
});
export const menuProposalSchema = z.object({
  id: z.string(), week: mealSchema.shape.date, date: mealSchema.shape.date, prepDate: mealSchema.shape.prepDate, profile: z.string(),
  recipe: proposalRecipeSchema, reason: z.string().max(800),
});
export type MenuProposal = z.infer<typeof menuProposalSchema>;
export type MenuRun = {
  week: string; status: "running" | "completed" | "failed"; started_at: string; finished_at: string | null;
  message: string; attempts: number; lease_until: number; source: "manual" | "schedule";
};
const draftRecipeSchema = proposalRecipeSchema.extend({ ingredients: z.array(ingredientSchema).min(1).max(80) });
const draftSchema = z.object({ recipe: draftRecipeSchema, reason: z.string().min(1).max(800) }).strict();
// Fixed required keys replace model-generated recipe IDs, dates and array cardinality.
export function menuAssessmentSchema(refs: string[], dates: string[]) {
  const suitability = z.object({
    suitable: z.boolean(),
    blockedDates: z.array(z.enum(dates)).max(7),
    reason: z.string().min(1).max(300),
  }).strict();
  return z.object({ suitability: z.object(Object.fromEntries(refs.map(ref => [ref, suitability]))).strict() }).strict();
}
export const menuDraftsSchema = (refs: string[]) => z.object({ proposals: z.object(Object.fromEntries(refs.map(ref => [ref, draftSchema]))).strict() }).strict();
export type MenuDay = { date: string; prepDate?: string; recipe_id: string | null; proposal: z.infer<typeof proposalRecipeSchema> | null; reason: string };
