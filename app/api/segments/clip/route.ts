import { segmentClip } from "@/lib/segment-clips";
import { serveFile } from "@/lib/serve-file";

export const maxDuration = 300;

// GET ?storyId=&runId=&index=&durations=8,13,7&filename=&subfolder=&type= — segment `index` (0-based, counting every
// segment the take rendered) of a take, cut once and cached, with Range support so the player can seek.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const storyId = params.get("storyId") || "";
  const runId = params.get("runId") || "";
  const index = Number(params.get("index"));
  const durations = (params.get("durations") || "").split(",").map(Number);
  const filename = params.get("filename") || "";
  const subfolder = params.get("subfolder") || "";
  const type = params.get("type") === "temp" ? "temp" : params.get("type") === "input" ? "input" : "output";
  if (
    !filename ||
    /[\\/]/.test(filename) ||
    subfolder.includes("..") ||
    !durations.length ||
    durations.some((value) => !Number.isFinite(value) || value <= 0 || value > 600)
  ) {
    return Response.json({ error: "Invalid clip reference." }, { status: 400 });
  }
  try {
    const file = await segmentClip(storyId, runId, { filename, subfolder, type }, durations, index);
    const response = await serveFile(request, file, "private, max-age=86400");
    return response || Response.json({ error: "Clip not found." }, { status: 404 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not cut the clip.";
    return Response.json({ error: message.slice(0, 600) }, { status: 500 });
  }
}
