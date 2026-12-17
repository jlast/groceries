import { z } from "zod";
import { jumboProductSchema } from "./jumbo-products";

const syncedItem = z.object({ id: z.string(), term: z.string() });
export const jumboShoppingListSchema = z.object({
  isActive: z.boolean(),
  items: z.array(z.object({ id: z.string().nullable(), term: z.string(), sku: z.string().nullable(), completed: z.boolean(), product: jumboProductSchema.nullish() })),
  product_lookup_failed: z.boolean().optional(),
  basket_checked: z.boolean().default(false), basket_derived_ids: z.array(z.string()).default([]),
});
export type JumboShoppingList = z.infer<typeof jumboShoppingListSchema>;
export const jumboSyncResultSchema = z.object({
  status: z.literal("ok"), activated_first: z.boolean(),
  added: z.array(syncedItem), updated: z.array(syncedItem), unchanged: z.array(syncedItem),
  shopping_list: jumboShoppingListSchema,
  quantities_confirmed: z.boolean().default(true),
  products_only: z.boolean().default(false),
  verification: z.object({ checked_at: z.string(), source: z.literal("jumbo-shopping-list"), products: z.array(z.object({
    sku: z.string(), title: z.string(), before_present: z.boolean(), after_present: z.boolean(), action: z.enum(["added", "updated", "unchanged"]),
    requirements: z.array(z.object({ name: z.string(), amount: z.number(), unit: z.string() })),
  })) }).optional(),
});
export function jumboSyncNotice(value: unknown) {
  const result = jumboSyncResultSchema.parse(value);
  if (result.verification) return `Jumbo: ${result.verification.products.length} producten teruggelezen na verzending.`;
  if (result.products_only) return `Jumbo-producten: ${result.added.length} toegevoegd · ${result.updated.length} bijgewerkt · ${result.unchanged.length} stonden er al.`;
  if (!result.quantities_confirmed) return "De producten zijn bevestigd bij Jumbo. Niet alle hoeveelheden zijn teruggegeven; controleer die in de Jumbo-app.";
  if (!result.added.length && !result.updated.length) return result.activated_first ? "Je Jumbo-lijst is geactiveerd. Alle hoeveelheden stonden al goed." : "Je Jumbo-lijst is al up-to-date.";
  return `Jumbo-lijst: ${result.added.length} toegevoegd · ${result.updated.length} bijgewerkt · ${result.unchanged.length} ongewijzigd.`;
}
