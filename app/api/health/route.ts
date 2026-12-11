import { NextResponse } from "next/server";
import { db } from "@/lib/db";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    db().prepare("SELECT 1").get();
    if (process.env.NODE_ENV === "production" && (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.length < 32 || !process.env.HOUSEHOLD_INVITE_CODE)) throw new Error("Configuration incomplete");
    return NextResponse.json({ status: "ok" });
  } catch { return NextResponse.json({ status: "unavailable" }, { status: 503 }); }
}
