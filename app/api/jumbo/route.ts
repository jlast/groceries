import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, requireMember } from "@/lib/auth";
import { apiError, checkOrigin, readJson } from "@/lib/http";
import { callJumbo, jumboStatus } from "@/lib/jumbo";
import { readState, weekShopping } from "@/lib/db";
import { ingredientSchema } from "@/lib/schema";
import { ingredientKey } from "@/lib/planning";
import { selectJumboProduct } from "@/lib/jumbo-selection";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  try { await requireMember(); return NextResponse.json(await jumboStatus()); }
  catch (error) { return apiError(error); }
}
export async function POST(request: Request) {
  try {
    checkOrigin(request); const member = await requireMember(); checkRateLimit(`jumbo:${member.id}`, 60, 60000);
    const data = z.discriminatedUnion("operation", [
      z.object({ operation: z.literal("basket") }),
      z.object({ operation: z.literal("list") }),
      z.object({ operation: z.literal("search"), query: z.string().trim().min(1).max(120) }),
      z.object({ operation: z.literal("productOptions"), query: z.string().trim().min(1).max(120) }),
      z.object({ operation: z.literal("selectProduct"), ingredient: ingredientSchema.pick({ name: true, unit: true }), sku: z.string().min(1).max(80).nullable(), revision: z.number().int() }),
      z.object({ operation: z.literal("syncList"), week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), revision: z.number().int() }),
    ]).parse(await readJson(request));
    if (data.operation === "basket") return NextResponse.json(await callJumbo("jumbo_get_basket"));
    if (data.operation === "list") return NextResponse.json(await callJumbo("jumbo_read_shopping_list"));
    if (data.operation === "search") return NextResponse.json(await callJumbo("jumbo_search_products", { query: data.query, limit: 12 }));
    if (data.operation === "productOptions") return NextResponse.json(await callJumbo("jumbo_search_catalog", { query: data.query }));
    if (data.operation === "selectProduct") return NextResponse.json(await selectJumboProduct(data.revision, data.ingredient, data.sku));
    const state = readState();
    if (state.revision !== data.revision) throw new Error("De boodschappenlijst is gewijzigd. Vernieuw de pagina voordat je de lijst naar Jumbo stuurt.");
    const items = weekShopping(state, data.week).filter(i => !i.completed).map(item => ({ name: item.name, amount: item.amount, unit: item.unit, sku: state.jumboProducts?.[ingredientKey(item)]?.sku ?? null }));
    if (!items.length) throw new Error("Er zijn geen niet-afgevinkte producten om te versturen.");
    if (items.length > 100) throw new Error("Verstuur een kleinere lijst (maximaal 100 producten).");
    return NextResponse.json(await callJumbo("jumbo_sync_shopping_list", { items }));
  } catch (error) { return apiError(error); }
}
