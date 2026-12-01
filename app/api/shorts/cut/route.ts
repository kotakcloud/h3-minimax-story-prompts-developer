import { readStory } from "@/lib/story-store";
import { cutShort, listShortCuts } from "@/lib/shorts-cut";

export const maxDuration = 600;

// GET ?storyId= — the Shorts cut so far. POST {storyId, runId, from, to, mode: "crop" | "blur" | "landscape"} (default blur = portrait, whole frame) — cut one.
export async function GET(request: Request) {
  const storyId = new URL(request.url).searchParams.get("storyId") || "";
  try {
    return Response.json({ cuts: await listShortCuts(storyId) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not list the Shorts." }, { status: 400 });
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { storyId?: string; runId?: string; from?: number; to?: number; mode?: string };
    const story = await readStory(body.storyId || "");
    if (!story) return Response.json({ error: "Story not found." }, { status: 404 });
    const cut = await cutShort(story, body.runId || "", Number(body.from), Number(body.to), body.mode === "crop" || body.mode === "landscape" ? body.mode : "blur");
    return Response.json({ cut });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not cut the Short.";
    return Response.json({ error: message.slice(0, 800) }, { status: 500 });
  }
}
