import { z } from "zod";

export const jumboProductSchema = z.object({
  sku: z.string().min(1).max(80), title: z.string().min(1).max(400),
  pack_size: z.string().nullable(), image: z.string().nullable(),
  price: z.number().nonnegative().nullable(), promo_price: z.number().nonnegative().nullable(), is_available: z.boolean(),
});
export type JumboProduct = z.infer<typeof jumboProductSchema>;
export const jumboProductResultsSchema = z.object({ products: z.array(jumboProductSchema) });
