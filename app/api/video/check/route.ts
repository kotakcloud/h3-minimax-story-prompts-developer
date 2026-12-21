import { readStory } from "@/lib/story-store";
import { checkVideo, findVlmModel } from "@/lib/vlm-check";

// Runs the local-model check on one finished take. The browser keeps the report with the take.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { storyId?: string; runId?: string; model?: string } | null;
  const storyId = body?.storyId || "";
  const runId = body?.runId || "";
  const model = body?.model || "";
  if (!/^[a-zA-Z0-9-]{8,}$/.test(storyId) || !/^[a-zA-Z0-9-]{8,}$/.test(runId)) {
    return Response.json({ error: "Invalid take reference." }, { status: 400 });
  }
  try {
    findVlmModel(model);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unknown model." }, { status: 400 });
  }
  const story = await readStory(storyId);
  const take = story?.videos.find((item) => item.id === runId);
  if (!take) return Response.json({ error: "Take not found." }, { status: 404 });
  if (take.status !== "done" || !take.video) return Response.json({ error: "Only a finished take can be checked." }, { status: 400 });
  try {
    const text = await checkVideo(take.video, model);
    return Response.json({ model, text, at: new Date().toISOString() });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The check failed.";
    return Response.json({ error: message }, { status: 502 });
  }
}
