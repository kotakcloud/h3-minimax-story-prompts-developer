import type { VideoEngine } from "./types";

// Video workflows offered on the Video tab (client-safe; lib/comfyui.ts builds the graphs). `short` is the
// name shown app-wide (titles, run details, comparisons) and always carries the model family (ref2va / fl2va).
export const VIDEO_ENGINES: { id: VideoEngine; short: string; label: string; detail: string }[] = [
  {
    id: "veda-turbo",
    short: "Veda Turbo · ref2va",
    label: "Veda Turbo · ref2va (w4a8 mixed, 4 steps)",
    detail: "Veda Turbo · ref2va (ref2va w4a8 mixed + Taomate 3-step LoRA, Veda sparse attention, single pass)",
  },
  {
    id: "veda-turbo-mt",
    short: "Veda Turbo MT · ref2va",
    label: "Veda Turbo MT · ref2va (w4a8 mixed, 4 steps, fast decode)",
    detail: "Veda Turbo MT · ref2va (Veda Turbo + qwen3vl w4a8_convrot text encoder + mt int8 video VAE: decode ~2.6x faster)",
  },
  {
    id: "veda-turbo8",
    short: "Veda Turbo8 · ref2va",
    label: "Veda Turbo8 · ref2va (MT + ref2v turbo 8-step LoRA, 8 steps)",
    detail: "Veda Turbo8 · ref2va (Veda Turbo MT with the ref2v turbo 8-step LoRA, 8 steps, no sigma shift)",
  },
  {
    id: "pika-flex",
    short: "Pika Flex · ref2va",
    label: "Pika H3 Flex · ref2va (Pika Flex LoRA + Veda, 6 steps)",
    detail: "Pika H3 Flex · ref2va (ref2va w4a8 mixed + Pika H3 Flex LoRA 1.0 (Kijai avg rank 55), Pika's 6-step lcm schedule, shift 12/3, Veda sparse attention, MT TE + VAE)",
  },
  {
    id: "singularity-veda",
    short: "Singularity Veda · ref2va",
    label: "Singularity Veda · ref2va (Singularity v2, 3 steps)",
    detail: "Singularity Veda · ref2va (Singularity v2 ref2va w4a8 + Taomate 3-step LoRA, Veda sparse attention, single pass)",
  },
  {
    id: "sage-sla",
    short: "Sage SLA · ref2va",
    label: "Sage SLA · ref2va (w4a8 mixed, 10 steps)",
    detail: "Sage SLA · ref2va (ref2va w4a8 mixed + ref2v turbo 8-step LoRA, Sage + H3 SLA 0.85, single pass)",
  },
  {
    id: "story-v2",
    short: "Story V2 · ref2va",
    label: "Story V2 · ref2va (dual pass)",
    detail: "Story V2 · ref2va (dual pass, x1.25 refine)",
  },
  {
    id: "long-take",
    short: "Long take · fl2va",
    label: "Long take · fl2va (single pass + VSR)",
    detail: "Long take · fl2va (single pass + RTX VSR)",
  },
];

// The engines the channel ships with; the rest stay available under "Experimental" in the Workflow list.
export const MAIN_ENGINES: VideoEngine[] = ["veda-turbo", "veda-turbo-mt"];

export function engineInfo(engine: VideoEngine | undefined) {
  const id = engine || "long-take";
  return VIDEO_ENGINES.find((item) => item.id === id) || VIDEO_ENGINES.find((item) => item.id === "long-take")!;
}

export function isVideoEngine(value: unknown): value is VideoEngine {
  return VIDEO_ENGINES.some((item) => item.id === value);
}

// The two "Story Speed Tests" workflows: same graph layout, single pass, fixed steps.
export type FastStoryEngine = "veda-turbo" | "veda-turbo-mt" | "veda-turbo8" | "pika-flex" | "singularity-veda" | "sage-sla";

export function isFastEngine(engine: unknown): engine is FastStoryEngine {
  return (
    engine === "veda-turbo" ||
    engine === "veda-turbo-mt" ||
    engine === "veda-turbo8" ||
    engine === "pika-flex" ||
    engine === "singularity-veda" ||
    engine === "sage-sla"
  );
}

export const FAST_ENGINE_STEPS: Record<FastStoryEngine, number> = {
  "veda-turbo": 4,
  "veda-turbo-mt": 4,
  "veda-turbo8": 8,
  "pika-flex": 6,
  "singularity-veda": 3,
  "sage-sla": 10,
};

// Ultra fast, for trying out a story: a much smaller canvas, and fewer steps on Sage SLA. Rough look and lip-sync; DEV and FULL stay as
// they are. Veda Turbo and Singularity Veda keep their usual steps.
export const ULTRA_STEPS: Record<FastStoryEngine, number> = {
  "veda-turbo": 4,
  "veda-turbo-mt": 4,
  "veda-turbo8": 8,
  "pika-flex": 6,
  "singularity-veda": 3,
  "sage-sla": 6,
};

// Short tag in the ComfyUI project folder name (h3s_<id>_<tag>[_dev]).
export const FAST_ENGINE_TAG: Record<FastStoryEngine, string> = {
  "veda-turbo": "veda",
  "veda-turbo-mt": "vedamt",
  "veda-turbo8": "vturbo8",
  "pika-flex": "pika",
  "singularity-veda": "sveda",
  "sage-sla": "sage",
};

export type Size = { width: number; height: number };

// Editor presets the workflows were tuned with (FULL ~1.03 MP, DEV ~0.52 MP).
const FAST_PRESETS: Record<string, { size: string; devSize: string }> = {
  "9:16": { size: "768 x 1344 (9:16)", devSize: "544 x 960 (9:16)" },
  "16:9": { size: "1344 x 768 (16:9)", devSize: "960 x 544 (16:9)" },
};
const FULL_PIXELS = 768 * 1344;
const DEV_PIXELS = 544 * 960;
const ULTRA_PIXELS = 256 * 448;
// DEV+: between DEV and FULL, sharp enough for the "1080p fast" finish (16:9 -> 1152x640).
const DEV_PLUS_PIXELS = 1152 * 640;
// What 16 GB of VRAM holds, in pixels x seconds. Past this H3 spills into system RAM and sampling stalls: at 1344x768 a
// 15 s clip showed no progress after 21 min (15.6 GB VRAM + 4.7 GB spilled); at 1152x640 it sampled in 4.5 min.
const VRAM_PIXEL_SECONDS = 1152 * 640 * 16.5;
// Every clip after the first also carries the overlap with the clip before it.
const OVERLAP_SECONDS = 1.5;

function customSize(aspectRatio: string, pixels: number): Size {
  const [w, h] = aspectRatio.split(" ")[0].split(":").map(Number);
  const ratio = w > 0 && h > 0 ? w / h : 9 / 16;
  // The Easy-Media editor rounds to 32 (1136 rendered as 1152).
  const snap = (value: number) => Math.max(64, Math.round(value / 32) * 32);
  return { width: snap(Math.sqrt(pixels * ratio)), height: snap(Math.sqrt(pixels / ratio)) };
}

// The canvas for an aspect ratio: the editor preset when there is one, else a custom size with
// the same pixel count.
// FULL shrinks when the longest segment would not fit in VRAM.
// 2-pass (fast engines, FULL): the render node samples a first pass, upscales the latent x TWO_PASS_UPSCALE with the
// H3 latent upscaler and refines it. "fast": the first pass is FULL / 2.25 pixels, so the final is about FULL size.
// "sharp": the first pass is FULL size, the final x1.5. tiles: H3 spatial tiling for the high-res pass when the final
// canvas would not fit in VRAM (0 = off).
export const TWO_PASS_UPSCALE = 1.5;
// DEV 2nd pass: pass `base` (the DEV canvas) as the first pass, so the final is DEV x `scale` (default 1.5). `mode` is ignored then.
export function twoPassSizes(
  aspectRatio: string,
  mode: "fast" | "sharp",
  longestSegment = 0,
  base?: Size,
  // With base: the DEV 2nd pass factor (1.5, 1.7 or 2).
  scale = TWO_PASS_UPSCALE,
): { first: Size; final: Size; tiles: number } {
  const full = fastStorySize(aspectRatio, false, false, longestSegment).size;
  const first =
    base ?? (mode === "sharp" ? full : customSize(aspectRatio, (full.width * full.height) / (TWO_PASS_UPSCALE * TWO_PASS_UPSCALE)));
  const final = { width: Math.round((first.width * scale) / 16) * 16, height: Math.round((first.height * scale) / 16) * 16 };
  const load = (final.width * final.height * (longestSegment + OVERLAP_SECONDS)) / VRAM_PIXEL_SECONDS;
  const tiles = load > 1 ? Math.min(8, Math.max(2, Math.ceil(load))) : 0;
  return { first, final, tiles };
}

export function fastStorySize(
  aspectRatio: string,
  devMode: boolean,
  ultra = false,
  longestSegment = 0,
  plus = false,
): { preset: string | null; size: Size; reduced?: boolean } {
  if (ultra) return { preset: null, size: customSize(aspectRatio, ULTRA_PIXELS) };
  if (plus && devMode) return { preset: null, size: customSize(aspectRatio, DEV_PLUS_PIXELS) };
  const fitting = VRAM_PIXEL_SECONDS / (longestSegment + OVERLAP_SECONDS);
  if (!devMode && longestSegment > 0 && fitting < FULL_PIXELS) {
    return { preset: null, size: customSize(aspectRatio, fitting), reduced: true };
  }
  const preset = FAST_PRESETS[aspectRatio.split(" ")[0]];
  if (preset) {
    const name = devMode ? preset.devSize : preset.size;
    const [width, height] = name.split(" (")[0].split(" x ").map(Number);
    return { preset: name, size: { width, height } };
  }
  return { preset: null, size: customSize(aspectRatio, devMode ? DEV_PIXELS : FULL_PIXELS) };
}
