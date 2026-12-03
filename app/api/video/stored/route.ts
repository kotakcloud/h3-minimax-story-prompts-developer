import { readStory } from "@/lib/story-store";
import { storedSegments } from "@/lib/take-projects";

// GET ?storyId=&runId= — how many segments of a take, from the first, are still stored in its folder and can be reused:
// a stopped or failed take resumes from the next one (Resume on the Video step, MCP h3_resume_video).
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  try {
    const story = await readStory(params.get("storyId") || "");
    const run = story?.videos.find((r) => r.id === params.get("runId"));
    if (!story || !run) return Response.json({ error: "Take not found." }, { status: 404 });
    const stored = await storedSegments({
      project: run.project,
      segmentCount: run.segmentCount,
      createdAt: run.createdAt,
      runningSince: run.runningSince,
      finishedAt: run.finishedAt,
    });
    return Response.json({ stored, segmentCount: run.segmentCount });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not read the take's segments." }, { status: 500 });
  }
}
