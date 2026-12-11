import { z } from "zod";

const syncedItem = z.object({ id: z.string(), term: z.string() });
export const jumboShoppingListSchema = z.object({
  isActive: z.boolean(),
  items: z.array(z.object({ id: z.string().nullable(), term: z.string(), sku: z.string().nullable(), completed: z.boolean() })),
});
export type JumboShoppingList = z.infer<typeof jumboShoppingListSchema>;
export const jumboSyncResultSchema = z.object({
  status: z.literal("ok"), activated_first: z.boolean(),
  added: z.array(syncedItem), updated: z.array(syncedItem), unchanged: z.array(syncedItem),
  shopping_list: jumboShoppingListSchema,
});
export function jumboSyncNotice(value: unknown) {
  const result = jumboSyncResultSchema.parse(value);
  if (!result.added.length && !result.updated.length) return result.activated_first ? "Je Jumbo-lijst is geactiveerd. Alle hoeveelheden stonden al goed." : "Je Jumbo-lijst is al up-to-date.";
  return `Jumbo-lijst: ${result.added.length} toegevoegd · ${result.updated.length} bijgewerkt · ${result.unchanged.length} ongewijzigd.`;
}
