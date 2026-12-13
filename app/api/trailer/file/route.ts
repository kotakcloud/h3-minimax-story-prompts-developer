import { serveFile } from "@/lib/serve-file";
import { trailerFile } from "@/lib/series-trailer";

// GET ?projectId= — the finished series trailer (Range support for the player).
export async function GET(request: Request) {
  const projectId = new URL(request.url).searchParams.get("projectId") || "";
  try {
    const response = await serveFile(request, trailerFile(projectId), "no-store");
    return response || Response.json({ error: "No trailer yet." }, { status: 404 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Invalid project." }, { status: 400 });
  }
}
