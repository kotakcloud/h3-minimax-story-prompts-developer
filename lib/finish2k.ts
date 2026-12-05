import { execFile } from "node:child_process";
import { access, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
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

// One Regenerate job per segment of a finished take (cut with the segment studio's clipper, sound included).
export async function queueSegmentFinish(options: {
  storyId: string;
  run: VideoRun;
  size: FinishSize;
  seed?: number;
}): Promise<{ promptIds: string[]; width: number; height: number; duration: number }> {
  const { storyId, run: take } = options;
  if (take.status !== "done" || !take.video) throw new Error("Only a finished take can be finished.");
  const durations = take.durations || [];
  if (!durations.length) throw new Error("This take has no segment lengths recorded, so it cannot be finished segment by segment.");
  const info = await probe(await segmentClip(storyId, take.id, take.video, durations, 0));
  if (!info.width || !info.height) throw new Error("Could not read the take's size.");
  const canvas = finishCanvas(info.width, info.height, options.size);
  const tag = tagOf(storyId, take.id);
  const promptIds: string[] = [];
  for (let index = 0; index < durations.length; index += 1) {
    const clip = await segmentClip(storyId, take.id, take.video, durations, index);
    promptIds.push(
      await queueFinishJob(clip, {
        inputName: `h3finish_${tag}_s${index + 1}.mp4`,
        canvas,
        seed: options.seed,
        prefix: `h3-story/${storyId}/finish_${options.size}_${take.id}/seg_${String(index + 1).padStart(2, "0")}`,
        vsrLongSide: VSR_LONG_SIDE[options.size],
      }),
    );
  }
  return { promptIds, ...outputSize(canvas, options.size), duration: durations.reduce((sum, value) => sum + value, 0) };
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

// Where a segment-by-segment finish stands; once every segment is refined, joins them (once) into
// <ComfyUI output>/h3-story/<story>/finish_<size>_<take>.mp4 with each segment's sound.
export async function segmentFinishState(options: {
  storyId: string;
  runId: string;
  size: FinishSize;
  promptIds: string[];
}): Promise<SegmentFinishState> {
  const { storyId, runId, size, promptIds } = options;
  const result: ComfyImage = { filename: `finish_${size}_${runId}.mp4`, subfolder: `h3-story/${storyId}`, type: "output" };
  const segments = promptIds.length;
  const states = [];
  for (const promptId of promptIds) states.push(await promptState(promptId));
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
  if (await exists(target)) return { status: "done", queuePosition: 0, segmentsDone, segments, video: result, error: "" };

  const files: string[] = [];
  for (const [index, state] of states.entries()) {
    const video = finishedVideo(state.files);
    const local = video ? await localOutputFile(video) : null;
    if (!local) throw new Error(`Segment ${index + 1}'s finished file is missing.`);
    files.push(local);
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
  return { status: "done", queuePosition: 0, segmentsDone, segments, video: result, error: "" };
}
