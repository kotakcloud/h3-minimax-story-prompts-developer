import { serveFile } from "@/lib/serve-file";
import { shortFile } from "@/lib/shorts-cut";

// GET ?storyId=&name= — a Short cut from a take (Range support for the player).
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  try {
    const file = shortFile(params.get("storyId") || "", params.get("name") || "");
    const response = await serveFile(request, file, "private, max-age=3600");
    return response || Response.json({ error: "Short not found." }, { status: 404 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Invalid Short." }, { status: 400 });
  }
}
