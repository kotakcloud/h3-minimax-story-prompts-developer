import { publishedFile } from "@/lib/publish";
import { serveFile } from "@/lib/serve-file";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET ?storyId=&runId= — the published version, with Range support so the player can seek.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  let file: string;
  try {
    file = publishedFile(params.get("storyId") || "", params.get("runId") || "");
  } catch {
    return Response.json({ error: "Invalid published video reference." }, { status: 400 });
  }
  // no-cache: a remake keeps the same address.
  const response = await serveFile(request, file, "no-cache");
  return response || Response.json({ error: "Published video not found." }, { status: 404 });
}
