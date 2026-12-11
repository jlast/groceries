import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { ConflictError } from "./db";
export function checkOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== request.headers.get("host")) throw new Error("Ongeldige herkomst van het verzoek.");
}
export async function readJson(request: Request) {
  const text = await request.text();
  if (text.length > 100000) throw new Error("Het verzoek is te groot.");
  return JSON.parse(text);
}
export function apiError(error: unknown) {
  if (error instanceof ZodError) return NextResponse.json({ error: error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  const message = error instanceof SyntaxError ? "Ongeldige gegevens. Controleer je invoer." : error instanceof Error ? error.message : "Onverwachte serverfout";
  if (message === "UNAUTHORIZED") return NextResponse.json({ error: "Log eerst in." }, { status: 401 });
  return NextResponse.json({ error: message }, { status: error instanceof ConflictError ? 409 : 400 });
}
