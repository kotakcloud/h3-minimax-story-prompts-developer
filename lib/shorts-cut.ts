import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { probe } from "./compare";
import { localOutputFile } from "./comfyui";
import { fetchVideo } from "./join";
import { segmentBounds } from "./segment-clips";
import { shortTakes, takeIsLandscape, type ShortCut, type ShortCutMode } from "./shorts";
import type { Story, VideoRun } from "./types";

// Cuts a Short (whole segments `from`..`to`, 1-based) out of a take: portrait 1080x1920 by default (also from a
// landscape take; landscape 1920x1080 only when the owner picks it), a short fade in/out,
// loudness -14 LUFS / -1.5 dBTP. Kept in data/shorts/<story id>/<name>.mp4 with <name>.json beside it.

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const SAFE = /^[a-zA-Z0-9_-]+$/;

export function shortsDir(storyId: string): string {
  if (!SAFE.test(storyId)) throw new Error("Invalid story id.");
  return path.join(process.cwd(), "data", "shorts", storyId);
}

export function shortFile(storyId: string, name: string): string {
  if (!/^[a-zA-Z0-9_-]+\.mp4$/.test(name)) throw new Error("Invalid Short name.");
  return path.join(shortsDir(storyId), name);
}

export async function listShortCuts(storyId: string): Promise<ShortCut[]> {
  const dir = shortsDir(storyId);
  const names = await readdir(dir).catch(() => [] as string[]);
  const cuts: ShortCut[] = [];
  for (const name of names.filter((n) => n.endsWith(".json"))) {
    try {
      cuts.push(JSON.parse(await readFile(path.join(dir, name), "utf8")) as ShortCut);
    } catch {
      // A half-written file: skip it.
    }
  }
  return cuts.sort((a, b) => a.from - b.from || b.at.localeCompare(a.at));
}

// The whole frame fitted into W x H over a blurred, filled copy of itself.
const blurFit = (w: number, h: number, fades: string) =>
  `[0:v]split[a][b];[a]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=24:2[bg];` +
  `[b]scale=${w}:${h}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,${fades}[v]`;

function videoFilter(landscapeSource: boolean, mode: ShortCutMode, seconds: number): string {
  const fades = `fade=t=in:st=0:d=0.25,fade=t=out:st=${Math.max(0, seconds - 0.4).toFixed(2)}:d=0.4`;
  if (mode === "landscape") {
    return landscapeSource ? `[0:v]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,${fades}[v]` : blurFit(1920, 1080, fades);
  }
  if (!landscapeSource) {
    return `[0:v]scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,setsar=1,${fades}[v]`;
  }
  if (mode === "crop") return `[0:v]crop=ih*9/16:ih,scale=1080:1920,setsar=1,${fades}[v]`;
  return blurFit(1080, 1920, fades);
}

// A finished take of some of the story's segments only (nothing from another story).
function rangeTake(story: Story, runId: string): VideoRun | undefined {
  return story.videos.find(
    (r) => r.id === runId && r.status === "done" && Boolean(r.video) && !r.startedFrom && !r.continuedInto && (r.durations?.length ?? 0) === r.segmentCount,
  );
}

export async function cutShort(story: Story, runId: string, from: number, to: number, mode: ShortCutMode): Promise<ShortCut> {
  // A take of the whole story, or a take of just some segments (a test range, e.g. a Short rendered again in 9:16) that
  // holds from..to. from/to are the story's segment numbers; `first` maps them into the take.
  const take = shortTakes(story).find((r) => r.id === runId) ?? rangeTake(story, runId);
  if (!take || !take.video || !take.durations) throw new Error("Pick a finished take of the whole story to cut from.");
  const first = take.firstSegment || 1;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < first || to < from || to > first + take.durations.length - 1) {
    throw new Error(`Segments ${from}-${to} are not in that take (it has ${first === 1 ? take.durations.length : `${first}–${first + take.durations.length - 1}`}).`);
  }
  let source = await localOutputFile(take.video);
  const dir = shortsDir(story.id);
  await mkdir(dir, { recursive: true });
  if (!source) {
    source = path.join(dir, `${runId}.source.mp4`);
    await fetchVideo(take.video, `${source}.part`);
    await rename(`${source}.part`, source);
  }
  const bounds = await segmentBounds(story.id, runId, take.video, take.durations);
  const start = bounds[from - first];
  const seconds = Math.max(0.5, bounds[to - first + 1] - start);
  const landscape = takeIsLandscape(take);
  // A portrait take needs no crop: "crop" and "blur" give the same portrait Short.
  const usedMode: ShortCutMode = !landscape && mode === "blur" ? "crop" : mode;
  const portrait = usedMode !== "landscape";
  const name = `${runId.slice(0, 8)}-s${from}-${to}-${portrait ? (landscape ? usedMode : "portrait") : "landscape"}.mp4`;
  const out = shortFile(story.id, name);
  const info = await probe(source);
  const audio = info.audio
    ? ["-af", `afade=t=in:st=0:d=0.25,afade=t=out:st=${Math.max(0, seconds - 0.4).toFixed(2)}:d=0.4,loudnorm=I=-14:TP=-1.5:LRA=11`, "-c:a", "aac", "-b:a", "192k", "-ar", "48000"]
    : ["-an"];
  const part = `${out}.part.mp4`;
  await run(
    FFMPEG,
    [
      "-y", "-v", "error", "-ss", start.toFixed(3), "-i", source, "-t", seconds.toFixed(3),
      "-filter_complex", videoFilter(landscape, usedMode, seconds), "-map", "[v]", ...(info.audio ? ["-map", "0:a:0"] : []),
      "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", ...audio, "-movflags", "+faststart", part,
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  await rename(part, out);
  const cut: ShortCut = {
    name, runId, from, to, mode: usedMode, seconds: Math.round(seconds * 10) / 10,
    width: portrait ? 1080 : 1920, height: portrait ? 1920 : 1080, at: new Date().toISOString(),
  };
  await writeFile(out.replace(/\.mp4$/, ".json"), JSON.stringify(cut, null, 2));
  return cut;
}
