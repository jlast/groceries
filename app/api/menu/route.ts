import { NextResponse } from "next/server";
import { z } from "zod";
import { requireMember, checkRateLimit } from "@/lib/auth";
import { apiError, checkOrigin, readJson } from "@/lib/http";
import { mealSchema } from "@/lib/schema";
import { generateDinnerMenu } from "@/lib/menu";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    checkOrigin(request); const member = await requireMember(); checkRateLimit(`menu:${member.id}`, 3, 60000);
    const data = z.object({ week: mealSchema.shape.date, revision: z.number().int().min(0) }).parse(await readJson(request));
    return NextResponse.json(await generateDinnerMenu(data.week, data.revision));
  } catch (error) { return apiError(error); }
}
