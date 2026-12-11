import { z } from "zod";

const cents = z.number().int().nonnegative().nullish();
export const jumboBasketSchema = z.object({
  id: z.string().nullish(),
  total_product_count: z.number().nonnegative().optional(),
  lines: z.array(z.object({
    id: z.string().nullish(), sku: z.string().nullish(), title: z.string(), quantity: z.number().nonnegative(),
    unit_price: cents, promo_price: cents, line_total: z.number().nonnegative().nullish(),
    promotions: z.array(z.string()).default([]),
  })),
  subtotal: z.union([z.string(), z.number()]).nullish(),
  total_to_pay: z.union([z.string(), z.number()]).nullish(),
  currency: z.literal("EUR").nullish().transform(value => value ?? "EUR"),
});
export type JumboBasketData = z.infer<typeof jumboBasketSchema>;
export const euroLabel = (value: number | null | undefined) => value == null ? "Niet beschikbaar" : new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR" }).format(value / 100);

// The MCP exposes line prices as integer cents, but these basket totals as euro values.
export function euroAmountToCents(value: string | number | null | undefined): number | null {
  if (value == null || (typeof value === "string" && !/^\d+(?:[.,]\d{1,2})?$/.test(value.trim()))) return null;
  const amount = typeof value === "number" ? value : Number(value.trim().replace(",", "."));
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : null;
}
