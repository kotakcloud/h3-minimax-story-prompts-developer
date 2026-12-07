import { execFile } from "node:child_process";
import { access, copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { comfyViewUrl, localOutputFile, promptState, queueApiWorkflow, uploadInputFile, type ApiNode, type ComfyImage } from "./comfyui";
import { probe } from "./compare";
import { segmentClip } from "./segment-clips";
import type { VideoRun } from "./types";

// 2K finish: a second pass over a finished take with Open-H3 Regenerate 2K (NVIDIA / Efficient-Large-Model LoRA +
// Sharp curve branches, ComfyUI nodes ComfyUI-OpenH3-Regenerate2K + ComfyUI-OpenH3-VideoTools). The take is
// latent-upscaled and refined in 2 tiled steps on the same ref2va pruned w4a8 model; its sound is kept (locked).
// Template: comfy/openh3-2k-finish.json (from Tensor Alchemist's "OpenH3_Regenerate2K Final" workflow).
// Measured 2026-12-04 on the 5060 Ti 16 GB: 13 s 768x1344 -> 1088x1920 in 27:30 (2 steps x 11 min, 6 tiles);
// visibly sharper hair, lashes, skin and lace, same identity and motion.
// 2026-12-07: 1 step from sigma 0.667 (ManualSigmas, node 22) instead of 2 steps: 10 s 1344x768 -> 1920x1088 in 8.8 min
// instead of 18.4, same look in a face close-up (old template: comfy/archived/openh3-2k-finish v1 (2 steps).json).
//
// 720p "DEV finish" (2026-12-05): a DEV take (960x544) refined to 1280x736, one ComfyUI job per segment (a whole
// chapter is too long for one pass), then joined into one video with the take's sound. Measured: 5 s segment in
// 2:15. Keeps the approved DEV take (same poses, framing, lip sync) and re-draws face detail - unlike a FULL
// re-render, which is a new take. Research: FableYatra 09 RESUME.md, video/compare/Ch11 upscale comparison*.mp4.

// "1080p-vsr": the 720p finish, then each refined segment is scaled 1.5x to 1080p by NVIDIA RTX Video Super
// Resolution (KJNodes ImageResizeKJv2, ~5 s per segment) inside the same job. Regenerate does the re-drawing at 720p;
// VSR only sharpens the scale-up - far cheaper than refining at 1080p (about 2 min per second of video).
export type FinishSize = "720p" | "1080p-vsr" | "1080p" | "1440p";

export function finishSize(value: unknown): FinishSize {
  return value === "720p" || value === "1080p-vsr" || value === "1440p" ? value : "1080p";
}

// Long side the Regenerate pass refines at; the short side follows the take's shape, rounded to H3's 32-pixel grid.
const LONG_SIDE: Record<FinishSize, number> = { "720p": 1280, "1080p-vsr": 1280, "1080p": 1920, "1440p": 2560 };

// Long side of the RTX VSR scale-up after the refine, for the sizes that have one.
const VSR_LONG_SIDE: Partial<Record<FinishSize, number>> = { "1080p-vsr": 1920 };

// 720p (and 720p + VSR) is finished segment by segment; the 2K sizes as one job (tested on 13 s takes).
export function finishBySegments(size: FinishSize): boolean {
  return size === "720p" || size === "1080p-vsr";
}

// The finished file's size: the refine canvas, scaled by the VSR step when there is one (even numbers for H.264).
export function outputSize(canvas: { width: number; height: number }, size: FinishSize): { width: number; height: number } {
  const long = VSR_LONG_SIDE[size];
  if (!long) return canvas;
  const scale = long / Math.max(canvas.width, canvas.height);
  const even = (value: number) => Math.round((value * scale) / 2) * 2;
  return { width: even(canvas.width), height: even(canvas.height) };
}

export function finishCanvas(width: number, height: number, size: FinishSize): { width: number; height: number } {
  const long = LONG_SIDE[size];
  const scale = long / Math.max(1, width, height);
  const round = (value: number) => Math.max(256, Math.round((value * scale) / 32) * 32);
  return width >= height ? { width: long, height: round(height) } : { width: round(width), height: long };
}

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";

async function fetchVideo(video: ComfyImage, target: string) {
  const local = await localOutputFile(video);
  if (local) {
    await copyFile(local, target);
    return;
  }
  const response = await fetch(comfyViewUrl(video));
  if (!response.ok) throw new Error(`ComfyUI could not return the take (${response.status}).`);
  await writeFile(target, Buffer.from(await response.arrayBuffer()));
}

// Uploads one clip and queues the Regenerate workflow on it.
async function queueFinishJob(source: string, options: {
  inputName: string;
  canvas: { width: number; height: number };
  seed?: number;
  prefix: string;
  vsrLongSide?: number;
}): Promise<string> {
  // Top level of ComfyUI's input folder: the Prepare Video node only reads uploaded files from there.
  const inputName = await uploadInputFile(new Blob([new Uint8Array(await readFile(source))]), options.inputName);
  const template = JSON.parse(
    await readFile(path.join(process.cwd(), "comfy", "openh3-2k-finish.json"), "utf8"),
  ) as Record<string, ApiNode>;
  template["1"].inputs.file = inputName;
  template["6"].inputs.width = options.canvas.width;
  template["6"].inputs.height = options.canvas.height;
  template["20"].inputs.noise_seed = Math.max(0, Math.floor(options.seed ?? 2026110101));
  template["26"].inputs.filename_prefix = options.prefix;
  if (options.vsrLongSide) {
    // RTX VSR between the trimmed refined frames (1061) and Video Combine (26); the sound is untouched. The decoder
    // gives half-precision frames and RTX VSR takes float32 only: H3ImageToFloat32 (node pack comfyui-h3-story-chain).
    const landscape = options.canvas.width >= options.canvas.height;
    template["1999"] = { class_type: "H3ImageToFloat32", inputs: { images: ["1061", 0] } } as ApiNode;
    template["2000"] = {
      class_type: "ImageResizeKJv2",
      inputs: {
        image: ["1999", 0],
        width: landscape ? options.vsrLongSide : 0,
        height: landscape ? 0 : options.vsrLongSide,
        upscale_method: "nvidia_rtx_vsr",
        keep_proportion: "resize",
        pad_color: "0, 0, 0",
        crop_position: "center",
        divisible_by: 2,
        device: "gpu",
      },
    } as ApiNode;
    template["26"].inputs.images = ["2000", 0];
  }
  return queueApiWorkflow(template);
}

const tagOf = (storyId: string, runId: string) => `${storyId}_${runId}`.replace(/[^a-zA-Z0-9_]/g, "").slice(0, 40);

export async function queueFinish(options: {
  storyId: string;
  runId: string;
  video: ComfyImage;
  size: FinishSize;
  seed?: number;
}): Promise<{ promptId: string; width: number; height: number; duration: number }> {
  const work = await mkdtemp(path.join(os.tmpdir(), "h3-finish-"));
  try {
    const source = path.join(work, "take.mp4");
    await fetchVideo(options.video, source);
    const info = await probe(source);
    if (!info.width || !info.height) throw new Error("Could not read the take's size.");
    const canvas = finishCanvas(info.width, info.height, options.size);
    const promptId = await queueFinishJob(source, {
      inputName: `h3finish_${tagOf(options.storyId, options.runId)}.mp4`,
      canvas,
      seed: options.seed,
      prefix: `h3-story/${options.storyId}/finish_${options.size}_${options.runId}`,
    });
    return { promptId, ...canvas, duration: info.duration };
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => undefined);
  }
}

// Where a take's refined segments are saved: <ComfyUI output>/h3-story/<story>/finish_<size>_<take>/seg_NN_*.mp4.
function segmentDir(storyId: string, size: FinishSize, runId: string): string | null {
  const root = process.env.COMFYUI_OUTPUT_DIR;
  return root ? path.join(root, "h3-story", storyId, `finish_${size}_${runId}`) : null;
}

const pad2 = (value: number) => String(value).padStart(2, "0");

// The newest refined file of segment n (1-based) in a take's finish folder: Video Combine's "-audio" MP4 (with sound)
// or a copy reused from an earlier take ("seg_NN_reused.mp4"). Null when there is none.
async function latestSegmentFile(dir: string | null, n: number): Promise<string | null> {
  if (!dir) return null;
  const names = await readdir(dir).catch(() => [] as string[]);
  const pattern = new RegExp(`^seg_${pad2(n)}_(\\d+-audio|reused)\\.mp4$`);
  let best: { file: string; time: number } | null = null;
  for (const name of names.filter((item) => pattern.test(item))) {
    const file = path.join(dir, name);
    const time = (await stat(file)).mtimeMs;
    if (!best || time > best.time) best = { file, time };
  }
  return best?.file || null;
}

const sameLength = (a: number | undefined, b: number | undefined) =>
  typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 0.02;

// The takes segment n (1-based) is the same picture in, nearest first: a re-render (basedOn + rerendered) keeps the
// segments it did not render anew from the take it was made from, and so on back. Only followed while the segment's
// length is the same. The take itself is not included.
function segmentAncestors(take: VideoRun, n: number, takes: VideoRun[]): VideoRun[] {
  const found: VideoRun[] = [];
  let current = take;
  for (let hop = 0; hop < 50; hop += 1) {
    const baseId = current.basedOn?.runId;
    if (!baseId || (current.rerendered || []).includes(n)) break;
    const base = takes.find((item) => item.id === baseId);
    if (!base || found.includes(base) || !sameLength(base.durations?.[n - 1], current.durations?.[n - 1])) break;
    found.push(base);
    current = base;
  }
  return found;
}

// Segment-by-segment finish of a finished take. Only the segments that need it go to ComfyUI:
//  - segments (1-based) given: those are refined again; every other one keeps this take's own refined file.
//  - otherwise every segment is refined, except the ones a re-render took unchanged from an earlier take whose
//    refined file (same size) is still on disk: that file is reused, so after fixing one segment with "Re-render
//    segments" only that segment is refined again.
// A reused segment is copied into this take's finish folder as seg_NN_reused.mp4 and stands as "-" in promptIds.
export async function queueSegmentFinish(options: {
  storyId: string;
  run: VideoRun;
  takes?: VideoRun[];
  size: FinishSize;
  seed?: number;
  segments?: number[];
}): Promise<{ promptIds: string[]; width: number; height: number; duration: number; refined: number[]; reused: number[] }> {
  const { storyId, run: take, size } = options;
  if (take.status !== "done" || !take.video) throw new Error("Only a finished take can be finished.");
  const durations = take.durations || [];
  if (!durations.length) throw new Error("This take has no segment lengths recorded, so it cannot be finished segment by segment.");
  const only = (options.segments || []).filter((n) => Number.isInteger(n) && n >= 1 && n <= durations.length);
  if (options.segments?.length && !only.length) throw new Error(`Pick a segment between 1 and ${durations.length}.`);
  const ownDir = segmentDir(storyId, size, take.id);

  // Decide every segment first, so a missing file fails before anything is queued.
  const reuse = new Map<number, string>();
  for (let n = 1; n <= durations.length; n += 1) {
    if (only.length) {
      if (only.includes(n)) continue;
      const file = await latestSegmentFile(ownDir, n);
      if (!file) throw new Error(`Segment ${n} has no ${size} finish yet; finish the whole take first.`);
      reuse.set(n, file);
      continue;
    }
    for (const ancestor of segmentAncestors(take, n, options.takes || [])) {
      const file = await latestSegmentFile(segmentDir(storyId, size, ancestor.id), n);
      if (file) {
        reuse.set(n, file);
        break;
      }
    }
  }

  const info = await probe(await segmentClip(storyId, take.id, take.video, durations, 0));
  if (!info.width || !info.height) throw new Error("Could not read the take's size.");
  const canvas = finishCanvas(info.width, info.height, size);
  const tag = tagOf(storyId, take.id);
  const promptIds: string[] = [];
  const refined: number[] = [];
  for (let index = 0; index < durations.length; index += 1) {
    const n = index + 1;
    const file = reuse.get(n);
    if (file) {
      if (!ownDir) throw new Error("COMFYUI_OUTPUT_DIR is not set, so finished segments cannot be reused.");
      const copy = path.join(ownDir, `seg_${pad2(n)}_reused.mp4`);
      if (path.resolve(file) !== path.resolve(copy)) {
        await mkdir(ownDir, { recursive: true });
        await copyFile(file, copy);
      }
      promptIds.push("-");
      continue;
    }
    const clip = await segmentClip(storyId, take.id, take.video, durations, index);
    promptIds.push(
      await queueFinishJob(clip, {
        inputName: `h3finish_${tag}_s${n}.mp4`,
        canvas,
        seed: options.seed,
        prefix: `h3-story/${storyId}/finish_${size}_${take.id}/seg_${pad2(n)}`,
        vsrLongSide: VSR_LONG_SIDE[size],
      }),
    );
    refined.push(n);
  }
  return {
    promptIds,
    ...outputSize(canvas, size),
    duration: durations.reduce((sum, value) => sum + value, 0),
    refined,
    reused: [...reuse.keys()].sort((a, b) => a - b),
  };
}

// The finished file among a done job's outputs: Video Combine saves the picture-only MP4 and the one with sound
// ("-audio"); the input clip ComfyUI echoes back from Load Video is type "input".
export function finishedVideo(files: ComfyImage[]): ComfyImage | null {
  const videos = files.filter((file) => file.type === "output" && /\.mp4$/i.test(file.filename));
  return videos.find((file) => /-audio\.mp4$/i.test(file.filename)) || videos[0] || null;
}

export type SegmentFinishState = {
  status: "queued" | "running" | "done" | "error" | "cancelled";
  queuePosition: number;
  segmentsDone: number;
  segments: number;
  video: ComfyImage | null;
  error: string;
};

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

// Where a segment-by-segment finish stands; once every segment is refined, joins them into
// <ComfyUI output>/h3-story/<story>/finish_<size>_<take>.mp4 with each segment's sound. The join is redone whenever
// the segment files change (a re-finished or reused segment); finish_<size>_<take>.json records what was joined.
// "-" in promptIds = a segment reused from an earlier finish (its file is already in the take's finish folder).
export async function segmentFinishState(options: {
  storyId: string;
  runId: string;
  size: FinishSize;
  promptIds: string[];
}): Promise<SegmentFinishState> {
  const { storyId, runId, size, promptIds } = options;
  const result: ComfyImage = { filename: `finish_${size}_${runId}.mp4`, subfolder: `h3-story/${storyId}`, type: "output" };
  const segments = promptIds.length;
  const dir = segmentDir(storyId, size, runId);
  const states = [];
  for (const promptId of promptIds) {
    states.push(promptId === "-" ? { status: "done" as const, queuePosition: 0, files: [] as ComfyImage[], error: "" } : await promptState(promptId));
  }
  const failed = states.find((state) => state.status === "error" || state.status === "cancelled");
  const segmentsDone = states.filter((state) => state.status === "done").length;
  if (failed) {
    return { status: failed.status === "cancelled" ? "cancelled" : "error", queuePosition: 0, segmentsDone, segments, video: null, error: failed.error || "" };
  }
  if (segmentsDone < segments) {
    const anyRunning = states.some((state) => state.status === "running") || segmentsDone > 0;
    const waiting = states.find((state) => state.status === "queued");
    return {
      status: anyRunning ? "running" : "queued",
      queuePosition: anyRunning ? 0 : waiting?.queuePosition || 0,
      segmentsDone,
      segments,
      video: null,
      error: "",
    };
  }
  const root = process.env.COMFYUI_OUTPUT_DIR;
  if (!root) throw new Error("COMFYUI_OUTPUT_DIR is not set, so the finished segments cannot be joined.");
  const target = path.join(root, "h3-story", storyId, result.filename);

  const files: string[] = [];
  for (const [index, state] of states.entries()) {
    const video = finishedVideo(state.files);
    // ComfyUI forgets its history on a restart: then the segment's newest file in the finish folder is used.
    const local = (video ? await localOutputFile(video) : null) || (await latestSegmentFile(dir, index + 1));
    if (!local) throw new Error(`Segment ${index + 1}'s finished file is missing.`);
    files.push(local);
  }
  const stamp = JSON.stringify(
    await Promise.all(files.map(async (file) => [path.basename(file), Math.round((await stat(file)).mtimeMs)])),
  );
  const record = target.replace(/\.mp4$/, ".json");
  if (await exists(target)) {
    const joined = await readFile(record, "utf8").catch(() => "");
    if (joined === stamp) return { status: "done", queuePosition: 0, segmentsDone, segments, video: result, error: "" };
    if (!joined) {
      // Joined before this record existed: still current when it is newer than every segment file.
      const targetTime = (await stat(target)).mtimeMs;
      const newest = Math.max(...(await Promise.all(files.map(async (file) => (await stat(file)).mtimeMs))));
      if (targetTime >= newest) {
        await writeFile(record, stamp);
        return { status: "done", queuePosition: 0, segmentsDone, segments, video: result, error: "" };
      }
    }
  }

  const inputs = files.flatMap((file) => ["-i", file]);
  const chain = files.map((_, index) => `[${index}:v]setsar=1,format=yuv420p[v${index}];[${index}:a]aresample=48000,aformat=channel_layouts=stereo[a${index}]`);
  const pairs = files.map((_, index) => `[v${index}][a${index}]`).join("");
  const part = `${target}.part.mp4`;
  await mkdir(path.dirname(target), { recursive: true });
  await run(
    FFMPEG,
    [
      "-y", "-v", "error", ...inputs,
      "-filter_complex", `${chain.join(";")};${pairs}concat=n=${files.length}:v=1:a=1[v][a]`,
      "-map", "[v]", "-map", "[a]",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", part,
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  await rename(part, target);
  await writeFile(record, stamp);
  return { status: "done", queuePosition: 0, segmentsDone, segments, video: result, error: "" };
}
