import { readStory } from "@/lib/story-store";
import { analyzeContinuity } from "@/lib/continuity";
import { endCheckJob, startCheckJob } from "@/lib/check-jobs";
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
  const started = Date.now();
  // Frames and pictures of one check share a name stem, so a re-check of the take overwrites the old files.
  const tag = `${runId.slice(0, 8)}_${model}`;
  const failure = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);
  // POST /api/video/check/cancel (or the browser going away) stops both parts.
  const job = startCheckJob(runId);
  const { signal } = job;
  const onClientGone = () => job.abort();
  request.signal.addEventListener("abort", onClientGone);
  try {
    // The model reads frames in ComfyUI (GPU) while the continuity measures run here (ffmpeg, CLIP on the CPU).
    const [answer, continuity] = await Promise.all([
      checkVideo(take.video, model, tag, signal).then(
        (text) => ({ text, error: "" }),
        (error: unknown) => ({ text: "", error: failure(error, "The check failed.") }),
      ),
      analyzeContinuity(take.video, tag, signal).then(
        (report) => ({ flags: report.flags, flagsError: "" }),
        (error: unknown) => ({ flags: [], flagsError: failure(error, "Continuity measures failed.") }),
      ),
    ]);
    if (signal.aborted) return Response.json({ cancelled: true, error: "The check was cancelled." }, { status: 409 });
    if (answer.error && continuity.flagsError) return Response.json({ error: answer.error }, { status: 502 });
    const seconds = Math.round((Date.now() - started) / 1000);
    return Response.json({ model, at: new Date().toISOString(), seconds, ...answer, ...continuity });
  } finally {
    request.signal.removeEventListener("abort", onClientGone);
    endCheckJob(runId, job);
  }
}
