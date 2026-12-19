// ComfyUI's queue, read and changed live: list it, cancel a job, and move a waiting job up, down or to the top.
// ComfyUI has no reorder call, so a move takes the waiting jobs out and queues them again with new "number"s (ComfyUI
// runs the lowest number first). Each job keeps its prompt id, so the takes that wait on it still find it.

export const QUEUE_URL = (process.env.COMFYUI_URL || "http://127.0.0.1:8188").replace(/\/+$/, "");

// One ComfyUI queue item: [number, prompt_id, prompt (API workflow), extra_data, outputs_to_execute].
type RawItem = [number, string, Record<string, { class_type?: string; inputs?: Record<string, unknown> }>, Record<string, unknown>, unknown[]];

export type QueueEntry = {
  promptId: string;
  state: "running" | "pending";
  // 1 = next to run among the waiting jobs; 0 while running.
  position: number;
  // The H3 project folder this job writes to, when it is one (empty for other ComfyUI jobs).
  project: string;
};

export type QueueMove = "up" | "down" | "top";

async function comfyRequest(pathname: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${QUEUE_URL}${pathname}`, init);
  } catch {
    throw new Error(`ComfyUI is not reachable at ${QUEUE_URL}. Start ComfyUI or set COMFYUI_URL.`);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`ComfyUI request failed (${response.status}): ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}

async function readQueue(): Promise<{ running: RawItem[]; pending: RawItem[] }> {
  const queue = (await comfyRequest("/queue")) as { queue_running?: RawItem[]; queue_pending?: RawItem[] };
  return {
    running: queue.queue_running || [],
    pending: (queue.queue_pending || []).slice().sort((a, b) => a[0] - b[0]),
  };
}

// The H3 project folder a job writes to: its Easy-Media video-combine node's project name.
function projectOf(prompt: RawItem[2]): string {
  for (const node of Object.values(prompt)) {
    if (node.class_type !== "easy multitrackProjectVideoCombine") continue;
    try {
      const data = JSON.parse(String(node.inputs?.project_data ?? "{}")) as { project_name?: string };
      if (data.project_name) return data.project_name;
    } catch {
      // Not the project data: keep looking.
    }
  }
  return "";
}

export async function listQueue(): Promise<QueueEntry[]> {
  const { running, pending } = await readQueue();
  return [
    ...running.map((item) => ({ promptId: item[1], state: "running" as const, position: 0, project: projectOf(item[2]) })),
    ...pending.map((item, index) => ({ promptId: item[1], state: "pending" as const, position: index + 1, project: projectOf(item[2]) })),
  ];
}

// Serializes changes: two clicks at once must not interleave their deletes and re-queues.
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(task, task);
  chain = run.catch(() => undefined);
  return run;
}

// Removes a job: a running one is interrupted (ComfyUI ignores the call when another prompt runs), a waiting one is
// taken out of the queue. Other jobs are not touched.
export function cancelQueueJob(promptId: string): Promise<"interrupted" | "removed" | "not-found"> {
  return serial(async () => {
    const { running, pending } = await readQueue();
    if (running.some((item) => item[1] === promptId)) {
      await comfyRequest("/interrupt", jsonPost({ prompt_id: promptId }));
      return "interrupted";
    }
    if (pending.some((item) => item[1] === promptId)) {
      await comfyRequest("/queue", jsonPost({ delete: [promptId] }));
      return "removed";
    }
    return "not-found";
  });
}

function jsonPost(body: unknown): RequestInit {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

// Queues one waiting job again with a new number, keeping its prompt id and extra data.
async function queueAgain(item: RawItem, number: number): Promise<void> {
  await comfyRequest("/prompt", jsonPost({ prompt: item[2], prompt_id: item[1], extra_data: item[3], number }));
}

// Moves a waiting job: up or down swaps it with its neighbour; top puts it before every other waiting job.
// Returns "unchanged" when it is already there (or is not waiting).
export function moveQueueJob(promptId: string, move: QueueMove): Promise<"moved" | "unchanged" | "not-found"> {
  return serial(async () => {
    const { pending } = await readQueue();
    const index = pending.findIndex((item) => item[1] === promptId);
    if (index < 0) return "not-found";
    const neighbour = move === "up" ? index - 1 : move === "down" ? index + 1 : -1;
    if (move !== "top" && (neighbour < 0 || neighbour >= pending.length)) return "unchanged";
    if (move === "top" && index === 0) return "unchanged";

    // The jobs to take out and queue again, each with its new number.
    const changes: { item: RawItem; number: number }[] =
      move === "top"
        ? [{ item: pending[index], number: pending[0][0] - 1 }]
        : [
            { item: pending[index], number: pending[neighbour][0] },
            { item: pending[neighbour], number: pending[index][0] },
          ];

    for (const { item } of changes) {
      await comfyRequest("/queue", jsonPost({ delete: [item[1]] }));
    }
    try {
      for (const { item, number } of changes) await queueAgain(item, number);
    } catch (error) {
      // Put the queue back as it was: take out whatever was queued again, then queue every job at its old number.
      await comfyRequest("/queue", jsonPost({ delete: changes.map(({ item }) => item[1]) })).catch(() => undefined);
      for (const { item } of changes) await queueAgain(item, item[0]).catch(() => undefined);
      throw error;
    }
    return "moved";
  });
}

// Which story job a queue entry belongs to: a take's video (its promptIds, one per range of segments) or a take's
// 2K / DEV finish ("Finish (Open-H3 Regenerate)", one job per segment, or a single job).
export type JobOwner = {
  kind: "video" | "finish";
  storyId: string;
  code: string;
  title: string;
  runId: string;
  // Every ComfyUI job of this video or finish (the ones "reused" or "-" are not in ComfyUI).
  promptIds: string[];
};

type StoryLike = {
  id: string;
  code: string;
  title: string;
  videos: {
    id: string;
    promptId?: string;
    promptIds?: string[];
    finish?: { promptId?: string; promptIds?: string[] } | null;
  }[];
};

export function ownersOf(stories: StoryLike[]): Map<string, JobOwner> {
  const owner = new Map<string, JobOwner>();
  for (const story of stories) {
    for (const run of story.videos) {
      const videoIds = (run.promptIds || [run.promptId]).filter((id): id is string => Boolean(id) && id !== "-");
      for (const id of videoIds) {
        owner.set(id, { kind: "video", storyId: story.id, code: story.code, title: story.title, runId: run.id, promptIds: videoIds });
      }
      const finishIds = (run.finish?.promptIds || [run.finish?.promptId]).filter((id): id is string => typeof id === "string" && id !== "-" && !id.startsWith("reused-"));
      for (const id of finishIds) {
        owner.set(id, { kind: "finish", storyId: story.id, code: story.code, title: story.title, runId: run.id, promptIds: finishIds });
      }
    }
  }
  return owner;
}
