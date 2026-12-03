import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { comfyViewUrl, localOutputFile, queueApiWorkflow, uploadInputFile, type ApiNode, type ComfyImage } from "./comfyui";
import { probe } from "./compare";

// 2K finish: a second pass over a finished take with Open-H3 Regenerate 2K (NVIDIA / Efficient-Large-Model LoRA +
// Sharp curve branches, ComfyUI nodes ComfyUI-OpenH3-Regenerate2K + ComfyUI-OpenH3-VideoTools). The take is
// latent-upscaled and refined in 2 tiled steps on the same ref2va pruned w4a8 model; its sound is kept (locked).
// Template: comfy/openh3-2k-finish.json (from Tensor Alchemist's "OpenH3_Regenerate2K Final" workflow).
// Measured 2026-12-04 on the 5060 Ti 16 GB: 13 s 768x1344 -> 1088x1920 in 27:30 (2 steps x 11 min, 6 tiles);
// visibly sharper hair, lashes, skin and lace, same identity and motion.

export type FinishSize = "1080p" | "1440p";

// Long side of each size; the short side follows the take's shape, rounded to H3's 32-pixel grid.
const LONG_SIDE: Record<FinishSize, number> = { "1080p": 1920, "1440p": 2560 };

export function finishCanvas(width: number, height: number, size: FinishSize): { width: number; height: number } {
  const long = LONG_SIDE[size];
  const scale = long / Math.max(1, width, height);
  const round = (value: number) => Math.max(256, Math.round((value * scale) / 32) * 32);
  return width >= height ? { width: long, height: round(height) } : { width: round(width), height: long };
}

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
    const tag = `${options.storyId}_${options.runId}`.replace(/[^a-zA-Z0-9_]/g, "").slice(0, 40);
    // Top level of ComfyUI's input folder: the Prepare Video node only reads uploaded files from there.
    const inputName = await uploadInputFile(new Blob([new Uint8Array(await readFile(source))]), `h3finish_${tag}.mp4`);

    const template = JSON.parse(
      await readFile(path.join(process.cwd(), "comfy", "openh3-2k-finish.json"), "utf8"),
    ) as Record<string, ApiNode>;
    template["1"].inputs.file = inputName;
    template["6"].inputs.width = canvas.width;
    template["6"].inputs.height = canvas.height;
    template["20"].inputs.noise_seed = Math.max(0, Math.floor(options.seed ?? 2026110101));
    template["26"].inputs.filename_prefix = `h3-story/${options.storyId}/finish_${options.size}_${options.runId}`;
    const promptId = await queueApiWorkflow(template);
    return { promptId, ...canvas, duration: info.duration };
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => undefined);
  }
}

// The finished file among a done job's outputs: Video Combine saves the picture-only MP4 and the one with sound
// ("-audio"); the input clip ComfyUI echoes back from Load Video is type "input".
export function finishedVideo(files: ComfyImage[]): ComfyImage | null {
  const videos = files.filter((file) => file.type === "output" && /\.mp4$/i.test(file.filename));
  return videos.find((file) => /-audio\.mp4$/i.test(file.filename)) || videos[0] || null;
}
