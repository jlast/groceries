import { requireMember } from "@/lib/auth";
import { apiError } from "@/lib/http";
import { readRecipeImage } from "@/lib/recipe-images";
export const runtime = "nodejs";
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await requireMember(); const { id } = await context.params; const image = await readRecipeImage(id);
    if (!image) return new Response("Niet gevonden", { status: 404 });
    return new Response(new Uint8Array(image), { headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
  } catch (error) { return apiError(error); }
}
