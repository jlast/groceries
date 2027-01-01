import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, requireMember } from "@/lib/auth";
import { apiError, checkOrigin, readJson } from "@/lib/http";
import { callJumbo, getJumboProducts, jumboStatus, searchJumboProducts } from "@/lib/jumbo";
import { readState } from "@/lib/db";
import { jumboBasketSchema, withBasketImages } from "@/lib/jumbo-basket";
import { rankJumboProducts } from "@/lib/jumbo-matching";
import { ingredientSchema } from "@/lib/schema";
import { selectJumboProduct } from "@/lib/jumbo-selection";
import { prepareProductBatch, productDemands, sendProductsToBasket } from "@/lib/jumbo-send";
import { preselectProducts, recipeProductSuggestions } from "@/lib/jumbo-suggestions";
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
      z.object({ operation: z.literal("recipeSuggestions"), recipeId: z.string().min(1).max(120) }),
      z.object({ operation: z.literal("weekSuggestions"), week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
      z.object({ operation: z.literal("prepareProducts"), week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), revision: z.number().int(), offset: z.number().int().min(0).max(100) }),
      z.object({ operation: z.literal("syncBasket"), week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), revision: z.number().int() }),
    ]).parse(await readJson(request));
    if (data.operation === "basket") {
      const basket = jumboBasketSchema.parse(await callJumbo("jumbo_get_basket"));
      const known = Object.values(readState().jumboProducts ?? {}).filter(product => product.image);
      const missing = [...new Set(basket.lines.flatMap(line => line.sku && !line.image && !known.some(product => product.sku === line.sku) ? [line.sku] : []))];
      const signal = AbortSignal.timeout(6000);
      for (let offset = 0; offset < missing.length && !signal.aborted; offset += 25) {
        await getJumboProducts(missing.slice(offset, offset + 25), signal).then(products => known.push(...products)).catch(() => {});
      }
      return NextResponse.json(withBasketImages(basket, known));
    }
    if (data.operation === "list") return NextResponse.json(await callJumbo("jumbo_read_shopping_list"));
    if (data.operation === "search") {
      const products = await searchJumboProducts(data.query);
      return NextResponse.json({ products: rankJumboProducts(data.query, products).map(match => match.product) });
    }
    if (data.operation === "productOptions") return NextResponse.json({ products: await searchJumboProducts(data.query) });
    if (data.operation === "selectProduct") return NextResponse.json(await selectJumboProduct(data.revision, data.ingredient, data.sku));
    if (data.operation === "recipeSuggestions") return NextResponse.json(await recipeProductSuggestions(data.recipeId));
    if (data.operation === "weekSuggestions") {
      const state = readState();
      const matches = await preselectProducts(productDemands(state, data.week).slice(0, 100).map(demand => demand.ingredient), state.jumboProducts);
      return NextResponse.json({ suggestions: Object.fromEntries(matches.flatMap(match => match.selected ? [[match.key, match.selected]] : [])) });
    }
    if (data.operation === "prepareProducts") return NextResponse.json(await prepareProductBatch(data.week, data.revision, data.offset));
    return NextResponse.json(await sendProductsToBasket(data.week, data.revision));
  } catch (error) { return apiError(error); }
}
