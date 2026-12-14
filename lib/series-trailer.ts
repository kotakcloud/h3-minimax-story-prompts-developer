import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { shortTakes } from "./shorts";
import { cutShort, shortFile } from "./shorts-cut";
import { readAllStories } from "./story-store";
import type { Story } from "./types";

// Series trailer (project level): one clip per chapter, its best moment, in chapter order, joined into one trailer.
// Each clip is cut in landscape from the chapter's latest finished whole-story take. The moment is the top segment
// candidate of the Shorts check (or the first two segments when there is no check yet).
// Output: data/trailers/<projectId>/series-trailer.mp4, with status.json beside it.

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const SAFE = /^[a-zA-Z0-9_-]+$/;

export type TrailerClip = {
  storyId: string;
  code: string;
  title: string;
  runId: string;
  from: number;
  to: number;
  seconds: number;
  why: string;
};

export type TrailerStatus = {
  state: "idle" | "building" | "done" | "error";
  at: string;
  message?: string;
  clips?: TrailerClip[];
  seconds?: number;
};

export function trailerDir(projectId: string): string {
  if (!SAFE.test(projectId)) throw new Error("Invalid project id.");
  return path.join(process.cwd(), "data", "trailers", projectId);
}

export function trailerFile(projectId: string): string {
  return path.join(trailerDir(projectId), "series-trailer.mp4");
}

async function writeStatus(projectId: string, status: TrailerStatus): Promise<void> {
  await writeFile(path.join(trailerDir(projectId), "status.json"), JSON.stringify(status, null, 2), "utf8");
}

export async function readStatus(projectId: string): Promise<TrailerStatus> {
  try {
    return JSON.parse(await readFile(path.join(trailerDir(projectId), "status.json"), "utf8")) as TrailerStatus;
  } catch {
    return { state: "idle", at: "" };
  }
}

// The chapter's moment: the top segment candidate of its Shorts check (highest score, then earliest), else the first
// two segments.
function bestMoment(story: Story, segmentCount: number): { from: number; to: number; why: string } {
  const best = (story.shortsCheck?.candidates || [])
    .filter((c) => c.unit === "segment" && c.from >= 1 && c.to >= c.from && c.to <= segmentCount)
    .sort((a, b) => b.score - a.score || a.from - b.from)[0];
  if (best) return { from: best.from, to: best.to, why: `${best.title}: ${best.hook}`.slice(0, 240) };
  return { from: 1, to: Math.min(2, segmentCount), why: "first segments (no Shorts check yet)" };
}

// The plan: what would be cut, chapter by chapter. Chapters with no finished whole-story take are listed as skipped.
// ultraOnly: only the newest finished ULTRA FAST take of each chapter (a rough preview of the whole series).
export async function trailerPlan(
  projectId: string,
  ultraOnly = false,
): Promise<{ clips: TrailerClip[]; skipped: string[] }> {
  if (!SAFE.test(projectId)) throw new Error("Invalid project id.");
  const stories = (await readAllStories())
    .filter((story) => story.projectId === projectId)
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const clips: TrailerClip[] = [];
  const skipped: string[] = [];
  for (const story of stories) {
    const takes = shortTakes(story);
    const take = ultraOnly
      ? takes.filter((run) => run.ultraFast).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
      : takes[0];
    if (!take || !take.durations?.length) {
      skipped.push(`#${story.code} ${story.title}: no finished whole-story take`);
      continue;
    }
    const moment = bestMoment(story, take.durations.length);
    const seconds = take.durations.slice(moment.from - 1, moment.to).reduce((sum, value) => sum + value, 0);
    clips.push({
      storyId: story.id,
      code: story.code,
      title: story.title,
      runId: take.id,
      from: moment.from,
      to: moment.to,
      seconds: Math.round(seconds * 10) / 10,
      why: moment.why,
    });
  }
  return { clips, skipped };
}

// Cuts every clip and joins them into the trailer. Runs in the background; progress is in status.json.
export async function buildSeriesTrailer(projectId: string, ultraOnly = false): Promise<void> {
  await mkdir(trailerDir(projectId), { recursive: true });
  const at = new Date().toISOString();
  await writeStatus(projectId, { state: "building", at, message: "Planning the clips…" });
  try {
    const { clips, skipped } = await trailerPlan(projectId, ultraOnly);
    if (clips.length === 0) throw new Error("No chapter has a finished whole-story take to cut from.");
    const stories = await readAllStories();
    const files: string[] = [];
    for (const [index, clip] of clips.entries()) {
      await writeStatus(projectId, { state: "building", at, message: `Cutting clip ${index + 1}/${clips.length}: #${clip.code}` });
      const story = stories.find((item) => item.id === clip.storyId);
      if (!story) throw new Error(`#${clip.code} is missing from the store.`);
      const cut = await cutShort(story, clip.runId, clip.from, clip.to, "landscape");
      files.push(shortFile(story.id, cut.name));
    }
    await writeStatus(projectId, { state: "building", at, message: "Joining the clips into one trailer…" });
    const args = ["-y"];
    for (const file of files) args.push("-i", file);
    const filter = `${files.map((_, index) => `[${index}:v][${index}:a]`).join("")}concat=n=${files.length}:v=1:a=1[v][a]`;
    args.push(
      "-filter_complex", filter,
      "-map", "[v]", "-map", "[a]",
      "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
      trailerFile(projectId),
    );
    await run(FFMPEG, args, { maxBuffer: 16 * 1024 * 1024 });
    const seconds = Math.round(clips.reduce((sum, clip) => sum + clip.seconds, 0) * 10) / 10;
    await writeStatus(projectId, {
      state: "done",
      at,
      clips,
      seconds,
      message: skipped.length ? `Skipped: ${skipped.join("; ")}` : undefined,
    });
  } catch (error) {
    await writeStatus(projectId, {
      state: "error",
      at,
      message: error instanceof Error ? error.message : "The trailer failed.",
    });
  }
}
