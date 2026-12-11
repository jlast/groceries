import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { ConflictError } from "./db";
export function checkOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== request.headers.get("host")) throw new Error("Invalid request origin.");
}
export async function readJson(request: Request) {
  const text = await request.text();
  if (text.length > 100000) throw new Error("Request is too large.");
  return JSON.parse(text);
}
export function apiError(error: unknown) {
  if (error instanceof ZodError) return NextResponse.json({ error: error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  const message = error instanceof Error ? error.message : "Unexpected server error";
  if (message === "UNAUTHORIZED") return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  return NextResponse.json({ error: message }, { status: error instanceof ConflictError ? 409 : 400 });
}
