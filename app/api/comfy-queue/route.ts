import { cancelQueueJob, listQueue, moveQueueJob, type QueueEntry, type QueueMove } from "@/lib/comfy-queue";
import { readAllStories } from "@/lib/story-store";

export const dynamic = "force-dynamic";

export type QueueJob = QueueEntry & {
  // The story video this job belongs to (null for other ComfyUI jobs).
  story: { storyId: string; code: string; title: string; runId: string; promptIds: string[] } | null;
};

const MOVES: QueueMove[] = ["up", "down", "top"];

// Every job in ComfyUI's queue, running first, then the waiting ones in run order, each labelled with its story video.
async function snapshot(): Promise<QueueJob[]> {
  const entries = await listQueue();
  const stories = await readAllStories();
  const owner = new Map<string, QueueJob["story"]>();
  for (const story of stories) {
    for (const run of story.videos) {
      const promptIds = (run.promptIds || [run.promptId]).filter(Boolean);
      for (const id of promptIds) {
        owner.set(id, { storyId: story.id, code: story.code, title: story.title, runId: run.id, promptIds });
      }
    }
  }
  return entries.map((entry) => ({ ...entry, story: owner.get(entry.promptId) ?? null }));
}

function failure(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : fallback;
  return Response.json({ error: message }, { status: 502 });
}

// GET: the queue, live from ComfyUI.
export async function GET() {
  try {
    return Response.json({ jobs: await snapshot() });
  } catch (error) {
    return failure(error, "Could not read ComfyUI's queue.");
  }
}

// POST { promptId, action: "cancel" | "up" | "down" | "top" }. Cancelling a story video stops all its jobs (as its
// Video step does); moving a job changes only that job.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { promptId?: unknown; action?: unknown };
  const promptId = typeof body.promptId === "string" && /^[a-f0-9-]{8,}$/i.test(body.promptId) ? body.promptId : "";
  if (!promptId) return Response.json({ error: "Invalid job reference." }, { status: 400 });
  const action = body.action;
  try {
    let result: string;
    if (action === "cancel") {
      const jobs = await snapshot();
      const ids = (jobs.find((job) => job.promptId === promptId)?.story?.promptIds || [promptId]).slice().reverse();
      const results: string[] = [];
      for (const id of ids) results.push(await cancelQueueJob(id));
      result = results.find((item) => item !== "not-found") ?? "not-found";
    } else if (typeof action === "string" && (MOVES as string[]).includes(action)) {
      result = await moveQueueJob(promptId, action as QueueMove);
    } else {
      return Response.json({ error: "Unknown action." }, { status: 400 });
    }
    return Response.json({ result, jobs: await snapshot() });
  } catch (error) {
    return failure(error, "ComfyUI did not accept the change.");
  }
}
