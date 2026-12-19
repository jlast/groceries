import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { db, newId } from "./db";

const cookieName = "weektable_session";
function secret() {
  if (process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 32) return process.env.AUTH_SECRET;
  if (process.env.NODE_ENV === "production") throw new Error("Stel AUTH_SECRET in op minimaal 32 tekens voordat je de app in productie gebruikt.");
  return "weektable-local-development-only-secret";
}
function sign(value: string) { return createHmac("sha256", secret()).update(value).digest("base64url"); }
function safeEqual(a: string, b: string) { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); }
export function inviteCode() {
  if (process.env.HOUSEHOLD_INVITE_CODE) return process.env.HOUSEHOLD_INVITE_CODE;
  if (process.env.NODE_ENV === "production") throw new Error("Stel HOUSEHOLD_INVITE_CODE in voordat je de app in productie gebruikt.");
  return "welcome-home";
}
export function hashPassword(password: string, salt = randomBytes(16).toString("hex")) { return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`; }
export function verifyPassword(password: string, hash: string) { const [salt] = hash.split(":"); return safeEqual(hashPassword(password, salt), hash); }
export async function currentMember() {
  const token = (await cookies()).get(cookieName)?.value;
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !safeEqual(sign(payload), signature)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (typeof data.expires !== "number" || data.expires < Date.now()) return null;
    return db().prepare("SELECT id,name FROM members WHERE id=?").get(data.id) as { id: string; name: string } | undefined ?? null;
  } catch { return null; }
}
export async function requireMember() { const member = await currentMember(); if (!member) throw new Error("UNAUTHORIZED"); return member; }
export async function setSession(id: string) {
  const payload = Buffer.from(JSON.stringify({ id, expires: Date.now() + 7 * 86400000 })).toString("base64url");
  (await cookies()).set(cookieName, `${payload}.${sign(payload)}`, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 7 * 86400 });
}
export async function clearSession() { (await cookies()).delete(cookieName); }
const inviteLinkPrefix = "link_";
const inviteHash = (token: string) => createHash("sha256").update(token).digest("hex");

export function createHouseholdInvite() {
  const token = inviteLinkPrefix + randomBytes(32).toString("base64url");
  const now = Date.now();
  db().prepare("DELETE FROM household_invites WHERE expires <= ?").run(now);
  db().prepare("INSERT INTO household_invites VALUES (?,?)").run(inviteHash(token), now + 24 * 60 * 60 * 1000);
  return token;
}

export function createMember(name: string, password: string, invite: string, fromLink = false) {
  if (!fromLink && !safeEqual(invite, inviteCode())) throw new Error("De uitnodigingscode is onjuist.");
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    if (fromLink) {
      const used = database.prepare("DELETE FROM household_invites WHERE token_hash=? AND expires>?").run(inviteHash(invite), Date.now());
      if (!used.changes) throw new Error("Deze uitnodigingslink is verlopen of al gebruikt. Vraag een nieuwe link.");
    }
    if (database.prepare("SELECT id FROM members WHERE name=? COLLATE NOCASE").get(name)) throw new Error("Deze naam is al geregistreerd. Log in met je bestaande account.");
    const id = newId();
    database.prepare("INSERT INTO members VALUES (?,?,?)").run(id, name, hashPassword(password));
    database.exec("COMMIT");
    return id;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
export function checkRateLimit(key: string, limit: number, windowMs = 15 * 60000) {
  const now = Date.now();
  db().prepare("DELETE FROM login_attempts WHERE expires < ?").run(now);
  const row = db().prepare("INSERT INTO login_attempts VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=attempts+1 RETURNING attempts").get(key, now + windowMs) as { attempts: number };
  if (row.attempts > limit) throw new Error("Te veel verzoeken. Probeer het later opnieuw.");
}
