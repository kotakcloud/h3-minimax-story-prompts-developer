import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { localOutputFile, type ComfyImage } from "./comfyui";
import { probe } from "./compare";
import { fetchVideo, joinFile } from "./join";

// Segment studio (Video step): one segment of a take as its own clip, and a new video assembled from the takes picked
// for each segment. Clips are cut once and kept in data/segment-clips/<story id>/ (<run id>-<index>.mp4), with the
// take's worked-out segment boundaries (<run id>.bounds.json).

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const SAFE = /^[a-zA-Z0-9_-]+$/;

export function clipDir(storyId: string): string {
  if (!SAFE.test(storyId)) throw new Error("Invalid story id.");
  return path.join(process.cwd(), "data", "segment-clips", storyId);
}

export function clipFile(storyId: string, runId: string, index: number): string {
  if (!SAFE.test(runId)) throw new Error("Invalid take id.");
  if (!Number.isInteger(index) || index < 0 || index > 999) throw new Error("Invalid segment index.");
  return path.join(clipDir(storyId), `${runId}-${index}.mp4`);
}

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

// The take's file: straight from ComfyUI's output folder when the app knows it, else a copy fetched once over HTTP.
export async function sourceFile(storyId: string, runId: string, video: ComfyImage): Promise<string> {
  const local = await localOutputFile(video);
  if (local) return local;
  const cached = path.join(clipDir(storyId), `${runId}.source.mp4`);
  if (await exists(cached)) return cached;
  await mkdir(path.dirname(cached), { recursive: true });
  await fetchVideo(video, `${cached}.part`);
  await rename(`${cached}.part`, cached);
  return cached;
}

// Where each segment starts and ends in a take (seconds, segments + 1 values): the recorded segment lengths scaled to
// the file's real length (H3 segments can run a few frames longer than asked), each inner boundary moved onto the
// nearest hard cut within 0.8 s. Segments joined without a cut keep the scaled time.
export async function segmentBounds(storyId: string, runId: string, video: ComfyImage, durations: number[]): Promise<number[]> {
  const cache = path.join(clipDir(storyId), `${runId}.bounds.json`);
  const key = durations.join(",");
  try {
    const saved = JSON.parse(await readFile(cache, "utf8")) as { key?: string; bounds?: number[] };
    if (saved.key === key && Array.isArray(saved.bounds) && saved.bounds.length === durations.length + 1) return saved.bounds;
  } catch {
    // Not worked out yet.
  }
  const file = await sourceFile(storyId, runId, video);
  const info = await probe(file);
  const sum = durations.reduce((total, value) => total + value, 0);
  const total = info.duration || sum;
  const { stderr } = await run(
    FFMPEG,
    ["-hide_banner", "-i", file, "-an", "-vf", "scale=192:-2,select='gt(scene,0.25)',showinfo", "-f", "null", "-"],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  const cuts = [...stderr.matchAll(/pts_time:([\d.]+)/g)].map((match) => Number(match[1]));
  const scale = sum > 0 ? total / sum : 1;
  const bounds = [0];
  let at = 0;
  for (const length of durations.slice(0, -1)) {
    at += length * scale;
    const near = cuts.filter((cut) => Math.abs(cut - at) < 0.8);
    bounds.push(near.length ? near.reduce((best, cut) => (Math.abs(cut - at) < Math.abs(best - at) ? cut : best)) : at);
  }
  bounds.push(total);
  await mkdir(path.dirname(cache), { recursive: true });
  await writeFile(cache, JSON.stringify({ key, bounds }));
  return bounds;
}

// Two requests for the same clip (a player asks for byte ranges) share one ffmpeg run.
const pending = new Map<string, Promise<string>>();

// Segment `index` (0-based, counting every segment the take rendered) of a take, cut to its own MP4.
export function segmentClip(storyId: string, runId: string, video: ComfyImage, durations: number[], index: number): Promise<string> {
  const out = clipFile(storyId, runId, index);
  const running = pending.get(out);
  if (running) return running;
  const job = (async () => {
    if (await exists(out)) return out;
    const bounds = await segmentBounds(storyId, runId, video, durations);
    if (index >= bounds.length - 1) throw new Error("That take has no such segment.");
    const file = await sourceFile(storyId, runId, video);
    const start = bounds[index];
    const length = Math.max(0.1, bounds[index + 1] - start);
    const part = `${out}.part.mp4`;
    await run(
      FFMPEG,
      [
        "-y", "-v", "error", "-ss", start.toFixed(3), "-i", file, "-t", length.toFixed(3),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", part,
      ],
      { maxBuffer: 16 * 1024 * 1024 },
    );
    await rename(part, out);
    return out;
  })().finally(() => pending.delete(out));
  pending.set(out, job);
  return job;
}

export type AssemblePart = { runId: string; video: ComfyImage; durations: number[]; index: number };

// One video from the picked take of every segment, in order (data/joins/<story id>/<id>.mp4, listed with the joined
// videos). Parts of another size are scaled to fit the first one, with bars if their shape differs; a part without
// sound gets silence so the sound stays in step.
export async function assembleClips(storyId: string, id: string, parts: AssemblePart[]): Promise<{ duration: number; width: number; height: number }> {
  if (parts.length < 1 || parts.length > 40) throw new Error("Assemble 1 to 40 segments.");
  const files: string[] = [];
  for (const part of parts) files.push(await segmentClip(storyId, part.runId, part.video, part.durations, part.index));
  const probes = [];
  for (const file of files) probes.push(await probe(file));
  const width = Math.round(probes[0].width / 2) * 2 || 1280;
  const height = Math.round(probes[0].height / 2) * 2 || 720;
  const withAudio = probes.some((item) => item.audio);
  const filters: string[] = [];
  probes.forEach((item, index) => {
    filters.push(
      `[${index}:v]fps=24,scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p[v${index}]`,
    );
    if (withAudio) {
      filters.push(
        item.audio
          ? `[${index}:a]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration=${item.duration.toFixed(3)}[a${index}]`
          : `anullsrc=r=48000:cl=stereo,atrim=duration=${item.duration.toFixed(3)}[a${index}]`,
      );
    }
  });
  const inputs = probes.map((_, index) => (withAudio ? `[v${index}][a${index}]` : `[v${index}]`)).join("");
  filters.push(`${inputs}concat=n=${probes.length}:v=1:a=${withAudio ? 1 : 0}${withAudio ? "[vout][aout]" : "[vout]"}`);
  const output = joinFile(storyId, id);
  await mkdir(path.dirname(output), { recursive: true });
  // The filter graph goes in a file: with many parts it can pass Windows' command-line limit.
  const work = await mkdtemp(path.join(os.tmpdir(), "h3-assemble-"));
  try {
    const script = path.join(work, "graph.txt");
    await writeFile(script, filters.join(";\n"));
    await run(
      FFMPEG,
      [
        "-y", "-v", "error",
        ...files.flatMap((file) => ["-i", file]),
        "-filter_complex_script", script,
        "-map", "[vout]",
        ...(withAudio ? ["-map", "[aout]", "-c:a", "aac", "-b:a", "160k"] : []),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
        output,
      ],
      { maxBuffer: 16 * 1024 * 1024 },
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  const result = await probe(output);
  return { duration: result.duration, width: result.width, height: result.height };
}
