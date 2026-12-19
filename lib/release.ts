import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fetchVideo, joinLocalFiles } from "./join";
import { readProject, setProjectReleaseJoin } from "./project-store";
import { readAllStories, readStory, setMilestone, updateStory } from "./story-store";
import { upscaleLabel, type ReleaseJoin, type ReleaseSection, type VideoRun } from "./types";

// Release chunks: finished takes marked for the project's dev release or prod release (VideoRun.release). The Release
// view of a project lists each section's marked takes in their saved order and joins them into one video per section.

export const RELEASE_SECTIONS: ReleaseSection[] = ["dev", "prod"];

export function isReleaseSection(value: unknown): value is ReleaseSection {
  return value === "dev" || value === "prod";
}

export type ReleaseClip = {
  storyId: string;
  runId: string;
  code: string;
  title: string;
  // Quality, size and seed, as the Video tab labels a take.
  label: string;
  seconds: number;
  video: { filename: string; subfolder: string; type: string };
};

// Joined videos live in the app's own data folder, one file per project and section (replaced by each join).
export function releaseFile(projectId: string, section: ReleaseSection): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(projectId)) throw new Error("Invalid project id.");
  return path.join(process.cwd(), "data", "releases", projectId, `${section}.mp4`);
}

function quality(run: VideoRun): string {
  if (run.ultraFast) return "ULTRA FAST";
  if (run.devMode && run.devTwoPass) return run.devPlus ? `DEV-PLUS ${upscaleLabel(run.devUpscale)}` : `DEV ${upscaleLabel(run.devUpscale)}`;
  if (run.devPlus) return "DEV+";
  if (run.devMode) return "DEV";
  return "FULL";
}

function takeLabel(run: VideoRun): string {
  return [quality(run), run.width && run.height ? `${run.width}×${run.height}` : "", `seed ${run.seed}`].filter(Boolean).join(" · ");
}

// Every marked take of a project, per section, in the saved order (takes not in it yet go last, by story number then
// by when they were made). Saved entries whose take is no longer marked, or was deleted, are dropped.
export async function releaseClips(projectId: string): Promise<Record<ReleaseSection, ReleaseClip[]>> {
  const stories = (await readAllStories())
    .filter((story) => story.projectId === projectId)
    .sort((a, b) => Number(a.code) - Number(b.code));
  const project = await readProject(projectId);
  const result = { dev: [] as ReleaseClip[], prod: [] as ReleaseClip[] };
  for (const section of RELEASE_SECTIONS) {
    const candidates: ReleaseClip[] = [];
    for (const story of stories) {
      const runs = story.videos.filter((run) => run.release?.[section] && run.status === "done" && run.video && !run.archived);
      for (const run of [...runs].reverse()) {
        if (!run.video) continue;
        candidates.push({
          storyId: story.id,
          runId: run.id,
          code: story.code,
          title: story.title,
          label: takeLabel(run),
          seconds: (run.durations || []).reduce((sum, value) => sum + value, 0),
          video: run.video,
        });
      }
    }
    const byKey = new Map(candidates.map((clip) => [`${clip.storyId}:${clip.runId}`, clip]));
    const placed = new Set<string>();
    for (const ref of project?.releaseOrder?.[section] || []) {
      const key = `${ref.storyId}:${ref.runId}`;
      const clip = byKey.get(key);
      if (clip && !placed.has(key)) {
        result[section].push(clip);
        placed.add(key);
      }
    }
    for (const clip of candidates) {
      const key = `${clip.storyId}:${clip.runId}`;
      if (!placed.has(key)) {
        result[section].push(clip);
        placed.add(key);
      }
    }
  }
  return result;
}

// Marks or unmarks one finished take for a release section. Marking a dev chunk makes the story DEV done, a prod chunk
// makes it HQ done. Unmarking leaves the milestones alone: a DEV or HQ done the owner set by hand is never cleared here.
export async function setRunRelease(
  storyId: string,
  runId: string,
  section: ReleaseSection,
  on: boolean,
): Promise<{ run: VideoRun; devDone: boolean; hqDone: boolean }> {
  const story = await readStory(storyId);
  if (!story) throw new Error("Story not found.");
  const run = story.videos.find((item) => item.id === runId);
  if (!run) throw new Error("Take not found.");
  if (on && (run.status !== "done" || !run.video)) throw new Error("Only a finished take can be a release chunk.");
  const release = { ...run.release, [section]: on };
  const videos = story.videos.map((item) => (item.id === runId ? { ...item, release } : item));
  const updated = await updateStory(storyId, { videos });
  const saved = updated?.videos.find((item) => item.id === runId);
  if (!saved || !updated) throw new Error("Could not save the take.");
  const milestone = section === "dev" ? "dev" : "hq";
  const current = milestone === "dev" ? updated.devDone === true : updated.hqDone === true;
  const final = on && !current ? await setMilestone(storyId, milestone, true) : await readStory(storyId);
  return { run: saved, devDone: final?.devDone === true, hqDone: final?.hqDone === true };
}

// Joins a section's clips, in their order, into one video (the whole section, every clip at its own size scaled to the
// first clip's size, sound kept).
export async function joinRelease(projectId: string, section: ReleaseSection): Promise<ReleaseJoin> {
  const clips = (await releaseClips(projectId))[section];
  if (clips.length === 0) throw new Error("No takes are marked for this release yet.");
  const work = await mkdtemp(path.join(os.tmpdir(), "h3-release-"));
  try {
    for (const [index, clip] of clips.entries()) await fetchVideo(clip.video, path.join(work, `in${index}.mp4`));
    const result = await joinLocalFiles(work, clips.length, releaseFile(projectId, section));
    const join: ReleaseJoin = {
      createdAt: new Date().toISOString(),
      duration: result.duration,
      width: result.width,
      height: result.height,
      clips: clips.length,
    };
    await setProjectReleaseJoin(projectId, section, join);
    return join;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
