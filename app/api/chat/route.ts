import { NextResponse } from "next/server";
import { z } from "zod";
import { chat } from "@/lib/chat";
import { checkRateLimit, requireMember } from "@/lib/auth";
import { apiError, checkOrigin, readJson } from "@/lib/http";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    checkOrigin(request); const member = await requireMember(); checkRateLimit(`chat:${member.id}`, 10, 60000);
    const data = z.object({ text: z.string().trim().min(1).max(3000), week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), revision: z.number().int(), alternativeTo: z.number().int().positive().optional(), recipeId: z.string().trim().min(1).max(200).optional() }).parse(await readJson(request));
    return NextResponse.json(await chat(member.id, data.text, data.week, data.revision, data.alternativeTo, data.recipeId));
  } catch (error) { return apiError(error); }
}
