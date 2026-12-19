import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, clearSession, createMember, setSession, verifyPassword } from "@/lib/auth";
import { db } from "@/lib/db";
import { apiError, checkOrigin, readJson } from "@/lib/http";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const data = z.object({ mode: z.enum(["login", "register", "logout"]), name: z.string().trim().min(1).max(60).optional(), password: z.string().min(10).max(128).optional(), invite: z.string().max(200).optional(), inviteLink: z.string().regex(/^link_[A-Za-z0-9_-]{43}$/).optional() }).parse(await readJson(request));
    if (data.mode === "logout") { await clearSession(); return NextResponse.json({ ok: true }); }
    if (!data.name || !data.password) throw new Error("Vul een naam en een wachtwoord van minimaal 10 tekens in.");
    checkRateLimit("auth-global", 100);
    checkRateLimit(`auth:${data.name.toLowerCase()}`, 12);
    let id: string;
    if (data.mode === "register") id = createMember(data.name, data.password, data.inviteLink ?? data.invite ?? "", !!data.inviteLink);
    else {
      const member = db().prepare("SELECT * FROM members WHERE name=? COLLATE NOCASE").get(data.name) as { id: string; password: string } | undefined;
      // Always run the password hash, even for an unknown account.
      const valid = verifyPassword(data.password, member?.password || "00000000000000000000000000000000:" + "0".repeat(128));
      if (!member || !valid) throw new Error("De naam of het wachtwoord is onjuist.");
      id = member.id;
    }
    await setSession(id);
    return NextResponse.json({ ok: true });
  } catch (error) { return apiError(error); }
}
