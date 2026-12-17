import { NextResponse } from "next/server";
import { checkRateLimit, requireMember } from "@/lib/auth";
import { apiError, checkOrigin, readJson } from "@/lib/http";
import { emailConfigured, notificationDeliveryStatus, notificationPreferences, saveNotificationPreferences } from "@/lib/notifications";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const member = await requireMember();
    return NextResponse.json({ preferences: notificationPreferences(member.id), configured: emailConfigured(), delivery: notificationDeliveryStatus(member.id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
export async function POST(request: Request) {
  try {
    checkOrigin(request); const member = await requireMember(); checkRateLimit(`email-settings:${member.id}`, 20, 60000);
    return NextResponse.json({ preferences: saveNotificationPreferences(member.id, await readJson(request)) });
  } catch (error) { return apiError(error); }
}
