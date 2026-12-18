import { isReleaseSection, releaseFile } from "@/lib/release";
import { serveFile } from "@/lib/serve-file";

type RouteContext = { params: Promise<{ id: string }> };

// GET ?section=dev|prod — the section's joined video, with Range support so the player can seek.
export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params;
  const section = new URL(request.url).searchParams.get("section");
  if (!isReleaseSection(section)) return Response.json({ error: "Section must be dev or prod." }, { status: 400 });
  let file: string;
  try {
    file = releaseFile(id, section);
  } catch {
    return Response.json({ error: "Invalid project reference." }, { status: 400 });
  }
  const response = await serveFile(request, file, "no-cache");
  return response || Response.json({ error: "Joined video not found." }, { status: 404 });
}
