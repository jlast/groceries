import { after, NextResponse } from "next/server";
import { z } from "zod";
import { requireMember, checkRateLimit } from "@/lib/auth";
import { checkOrigin, apiError, readJson } from "@/lib/http";
import { generateRecipeImage, startRecipeImage } from "@/lib/recipe-images";
export const runtime = "nodejs";
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    checkOrigin(request); const member = await requireMember(); checkRateLimit(`images:${member.id}`, 3, 60000);
    const { id } = await context.params;
    const { regenerate } = z.object({ regenerate: z.boolean().default(false) }).parse(await readJson(request));
    const task = startRecipeImage(id, regenerate);
    if (task) after(() => generateRecipeImage(task));
    return NextResponse.json({ status: task ? "running" : "ready" }, { status: task ? 202 : 200 });
  } catch (error) { return apiError(error); }
}
