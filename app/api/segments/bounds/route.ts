import { readStory } from "@/lib/story-store";
import { segmentBounds } from "@/lib/segment-clips";

export const maxDuration = 120;

// GET ?storyId=&runId= — where each segment of a take really starts and ends in its file (seconds, segments + 1
// values; snapped to the hard cuts, cached like the Segment studio's clips). Empty when the take has no lengths.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  try {
    const story = await readStory(params.get("storyId") || "");
    const run = story?.videos.find((r) => r.id === params.get("runId"));
    if (!story || !run?.video) return Response.json({ error: "Take not found." }, { status: 404 });
    if (!run.durations?.length) return Response.json({ bounds: [] });
    return Response.json({ bounds: await segmentBounds(story.id, run.id, run.video, run.durations) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not read the segments." }, { status: 500 });
  }
}
