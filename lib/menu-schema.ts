import { z } from "zod";
import { mealSchema, recipeSchema } from "./schema";

export const proposalRecipeSchema = recipeSchema.omit({ id: true, source: true }).extend({ meal: z.enum(["dinner"]), tags: recipeSchema.shape.tags.unwrap() });
export const menuProposalSchema = z.object({
  id: z.string(), week: mealSchema.shape.date, date: mealSchema.shape.date, profile: z.string(),
  recipe: proposalRecipeSchema, reason: z.string().max(800),
});
export type MenuProposal = z.infer<typeof menuProposalSchema>;
export type MenuRun = {
  week: string; status: "running" | "completed" | "failed"; started_at: string; finished_at: string | null;
  message: string; attempts: number; lease_until: number; source: "manual" | "schedule";
};
export const menuResponseSchema = z.object({
  suitability: z.array(z.object({ recipe_id: z.string(), suitable: z.boolean(), reason: z.string().min(1).max(800) })),
  days: z.array(z.object({ date: mealSchema.shape.date, recipe_id: z.string().nullable(), proposal: proposalRecipeSchema.nullable(), reason: z.string().min(1).max(800) })).max(7),
});
