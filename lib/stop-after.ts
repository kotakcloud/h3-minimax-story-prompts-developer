// "Stop after this segment": the server watches a running take and stops its ComfyUI job as soon as segment `after` is
// written, so no finished work is lost and the GPU is free at a segment boundary. The take can be resumed later from the
// next segment (Resume). Requests live in data/stop-after.json, so they survive a restart of this app; watchers start
// again on the next status check or request. Server only.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { cancelPrompt, longTakeStatus } from "./comfyui";
import { readStory, updateStory } from "./story-store";
import { videoCountStart } from "./video-run";
import type { VideoRun } from "./types";

export type StopRequest = { storyId: string; runId: string; after: number; requestedAt: string };

const FILE = path.join(process.cwd(), "data", "stop-after.json");
const TICK_MS = 4000;

// Kept on globalThis so dev-server reloads do not start a second set of timers.
const state = ((globalThis as { __h3StopAfter?: { timers: Map<string, NodeJS.Timeout>; loaded: boolean } }).__h3StopAfter ??= {
  timers: new Map(),
  loaded: false,
});

async function readRequests(): Promise<Record<string, StopRequest>> {
  try {
    return JSON.parse(await readFile(FILE, "utf8")) as Record<string, StopRequest>;
  } catch {
    return {};
  }
}

async function writeRequests(requests: Record<string, StopRequest>) {
  await mkdir(path.dirname(FILE), { recursive: true });
  await writeFile(FILE, JSON.stringify(requests, null, 2), "utf8");
}

export async function stopRequests(storyId?: string): Promise<StopRequest[]> {
  await ensureStopWatchers();
  return Object.values(await readRequests()).filter((r) => !storyId || r.storyId === storyId);
}

function runStatus(run: VideoRun) {
  return longTakeStatus(
    run.promptId,
    run.project,
    run.segmentCount,
    videoCountStart(run),
    run.promptIds && run.promptIds.length > 1 ? run.promptIds.slice(0, -1) : [],
    run.rerendered || [],
  );
}

// after: stop once this many segments of the take are done (default: the one rendering now, i.e. done + 1).
export async function requestStopAfter(storyId: string, runId: string, after?: number): Promise<StopRequest & { done: number }> {
  const story = await readStory(storyId);
  const run = story?.videos.find((r) => r.id === runId);
  if (!story || !run) throw new Error("Take not found.");
  const status = await runStatus(run);
  if (status.status !== "running" && status.status !== "queued") throw new Error("This take is not rendering.");
  const done = status.status === "running" ? status.segmentsDone : 0;
  const target = Math.round(after ?? done + 1);
  if (!(target >= 1 && target < run.segmentCount)) {
    throw new Error(
      target >= run.segmentCount
        ? "That is the last segment: the take finishes then anyway."
        : `Choose a segment from 1 to ${run.segmentCount - 1}.`,
    );
  }
  if (target <= done) throw new Error(`Segment ${target} is already done: use Stop to stop now.`);
  const request: StopRequest = { storyId, runId, after: target, requestedAt: new Date().toISOString() };
  const requests = await readRequests();
  requests[runId] = request;
  await writeRequests(requests);
  watch(request);
  return { ...request, done };
}

export async function clearStopAfter(runId: string) {
  const timer = state.timers.get(runId);
  if (timer) clearInterval(timer);
  state.timers.delete(runId);
  const requests = await readRequests();
  if (requests[runId]) {
    delete requests[runId];
    await writeRequests(requests);
  }
}

// Starts the watchers of saved requests once per server process (called from the status and stop-after routes).
export async function ensureStopWatchers() {
  if (state.loaded) return;
  state.loaded = true;
  for (const request of Object.values(await readRequests())) watch(request);
}

function watch(request: StopRequest) {
  if (state.timers.has(request.runId)) clearInterval(state.timers.get(request.runId));
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await tick(request);
    } catch {
      // ComfyUI or the story briefly unreadable: try again on the next tick.
    } finally {
      busy = false;
    }
  }, TICK_MS);
  state.timers.set(request.runId, timer);
}

async function tick(request: StopRequest) {
  const story = await readStory(request.storyId);
  const run = story?.videos.find((r) => r.id === request.runId);
  if (!story || !run) return clearStopAfter(request.runId);
  const status = await runStatus(run);
  if (status.status === "queued") return;
  if (status.status !== "running") return clearStopAfter(request.runId);
  if (status.segmentsDone < request.after) return;
  // Segment `after` is written: stop every job of the take (later ones first, so ComfyUI does not start them).
  for (const id of (run.promptIds || [run.promptId]).slice().reverse()) await cancelPrompt(id).catch(() => "not-found");
  await clearStopAfter(request.runId);
  const latest = await readStory(request.storyId);
  if (!latest) return;
  await updateStory(latest.id, {
    videos: latest.videos.map((item) =>
      item.id === run.id
        ? {
            ...item,
            status: "cancelled",
            error: "",
            segmentsDone: request.after,
            finishedAt: new Date().toISOString(),
          }
        : item,
    ),
  });
}
