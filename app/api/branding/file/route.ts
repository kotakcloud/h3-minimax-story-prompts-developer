import { brandingFile, isSlot } from "@/lib/publish";
import { serveFile } from "@/lib/serve-file";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET ?slot= — the intro or outro video, with Range support so the player can seek.
export async function GET(request: Request) {
  const slot = new URL(request.url).searchParams.get("slot");
  if (!isSlot(slot)) return Response.json({ error: "Unknown intro/outro slot." }, { status: 400 });
  const file = await brandingFile(slot);
  const response = file ? await serveFile(request, file, "no-cache") : null;
  return response || Response.json({ error: "No video set there." }, { status: 404 });
}
