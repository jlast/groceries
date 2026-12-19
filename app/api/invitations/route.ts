import { NextResponse } from "next/server";
import { checkRateLimit, createHouseholdInvite, requireMember } from "@/lib/auth";
import { apiError, checkOrigin } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const member = await requireMember();
    checkRateLimit(`invite:${member.id}`, 10, 60 * 60 * 1000);
    return NextResponse.json({ token: createHouseholdInvite() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
