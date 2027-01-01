import { after, NextResponse } from "next/server";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { db, readState, messages, menuRuns } from "@/lib/db";
import { apiError, checkOrigin, readJson } from "@/lib/http";
import { monthlyTokenLimits } from "@/lib/ai";
import { actionSchema, applyAction } from "@/lib/actions";
import { preselectRecipeProducts, productSuggestions } from "@/lib/jumbo-suggestions";
import { imageUsage, recipeImages } from "@/lib/recipe-images";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const member = await requireMember();
    const usage = db().prepare("SELECT input,output FROM usage WHERE month=?").get(new Date().toISOString().slice(0, 7)) ?? { input: 0, output: 0 };
    return NextResponse.json({ ...readState(), jumboSuggestions: productSuggestions(), menuRuns: menuRuns(), recipeImages: recipeImages(), imageUsage: imageUsage(), member, members: db().prepare("SELECT id,name FROM members").all(), messages: messages(member.id).map(({ recipeProposal, ...message }) => ({ ...message, canSuggestAlternative: !!recipeProposal })), aiConfigured: !!process.env.OPENAI_API_KEY, aiModel: process.env.OPENAI_MODEL || "gpt-4.1-mini", usage, aiLimits: monthlyTokenLimits() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
export async function POST(request: Request) {
  try {
    checkOrigin(request); await requireMember();
    // applyAction validates the raw action; retaining absent fields preserves older settings clients.
    const { revision, action } = z.object({ revision: z.number().int().min(0), action: z.unknown() }).parse(await readJson(request));
    const state = applyAction(revision, action);
    if (process.env.JUMBO_MCP_URL) {
      const saved = actionSchema.parse(action);
      if (saved.type === "meal" || saved.type === "recipe" || saved.type === "acceptMenuProposal") {
        const recipeId = saved.type === "meal" ? saved.meal.recipeId : saved.type === "recipe" ? saved.recipe.id : undefined;
        const recipe = recipeId ? state.recipes.find(item => item.id === recipeId) : state.recipes.at(-1);
        const servings = saved.type === "meal" ? saved.meal.servings : undefined;
        if (recipe) after(async () => { await preselectRecipeProducts(recipe, state.jumboProducts, servings); });
      }
    }
    return NextResponse.json(state);
  } catch (error) { return apiError(error); }
}
