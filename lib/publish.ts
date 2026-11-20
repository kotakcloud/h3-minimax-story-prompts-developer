import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import type { ComfyImage } from "./comfyui";
import { probe } from "./compare";
import { fetchVideo } from "./join";

// Published versions: a finished video with the channel's intro before it and outro after it. The intro and outro
// are uploaded once (Settings), one pair for landscape videos and one for portrait ones; a video gets the pair of its
// own orientation.

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";

export const SLOTS = ["intro-landscape", "outro-landscape", "intro-portrait", "outro-portrait"] as const;
export type Slot = (typeof SLOTS)[number];
export type Orientation = "landscape" | "portrait";

export type BrandingClip = {
  name: string;
  file: string;
  size: number;
  uploadedAt: string;
  duration: number;
  width: number;
  height: number;
  audio: boolean;
};
export type Branding = Partial<Record<Slot, BrandingClip>>;

// How a published version is put together (Settings): a fade from black at the start and to black at the end of the
// whole combined video (sound too), and how many times the outro plays (outros are often loops).
export type PublishOptions = {
  fadeIn: { on: boolean; seconds: number };
  fadeOut: { on: boolean; seconds: number };
  outroLoops: Record<Orientation, number>;
};
export const DEFAULT_PUBLISH_OPTIONS: PublishOptions = {
  fadeIn: { on: false, seconds: 1 },
  fadeOut: { on: false, seconds: 1 },
  outroLoops: { landscape: 1, portrait: 1 },
};
// What one published version was made with: fade seconds (0 = none) and outro plays.
export type PublishUsed = { fadeIn: number; fadeOut: number; outroLoops: number };

export function publishUsed(options: PublishOptions, orientation: Orientation, hasOutro: boolean): PublishUsed {
  return {
    fadeIn: options.fadeIn.on ? options.fadeIn.seconds : 0,
    fadeOut: options.fadeOut.on ? options.fadeOut.seconds : 0,
    outroLoops: hasOutro ? options.outroLoops[orientation] : 0,
  };
}

export type PublishedVideo = {
  runId: string;
  createdAt: string;
  orientation: Orientation;
  duration: number;
  width: number;
  height: number;
  // The intro and outro it was made with (uploadedAt tells whether they were replaced since).
  intro: { name: string; uploadedAt: string } | null;
  outro: { name: string; uploadedAt: string } | null;
  // The fades and outro plays it was made with (older ones lack it).
  used?: PublishUsed;
};

const VIDEO_EXTENSIONS = [".mp4", ".mov", ".webm", ".m4v", ".mkv"];

export function isSlot(value: unknown): value is Slot {
  return SLOTS.includes(value as Slot);
}

const brandingDir = () => path.join(process.cwd(), "data", "branding");
const brandingIndex = () => path.join(brandingDir(), "branding.json");

export async function readBranding(): Promise<Branding> {
  try {
    const data = JSON.parse(await readFile(brandingIndex(), "utf8")) as Branding;
    return Object.fromEntries(Object.entries(data).filter(([slot]) => isSlot(slot))) as Branding;
  } catch {
    return {};
  }
}

const optionsFile = () => path.join(brandingDir(), "publish-options.json");

const seconds = (value: unknown, fallback: number) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(10, Math.max(0.1, Math.round(number * 10) / 10)) : fallback;
};
const loops = (value: unknown) => {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.min(20, Math.max(1, number)) : 1;
};

// Any input made safe: seconds 0.1-10, outro plays 1-20.
export function cleanPublishOptions(raw: unknown): PublishOptions {
  const data = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof PublishOptions, Record<string, unknown>>>;
  const fade = (value: Record<string, unknown> | undefined, fallback: PublishOptions["fadeIn"]) => ({
    on: typeof value?.on === "boolean" ? value.on : fallback.on,
    seconds: seconds(value?.seconds, fallback.seconds),
  });
  return {
    fadeIn: fade(data.fadeIn, DEFAULT_PUBLISH_OPTIONS.fadeIn),
    fadeOut: fade(data.fadeOut, DEFAULT_PUBLISH_OPTIONS.fadeOut),
    outroLoops: { landscape: loops(data.outroLoops?.landscape ?? 1), portrait: loops(data.outroLoops?.portrait ?? 1) },
  };
}

export async function readPublishOptions(): Promise<PublishOptions> {
  try {
    return cleanPublishOptions(JSON.parse(await readFile(optionsFile(), "utf8")));
  } catch {
    return DEFAULT_PUBLISH_OPTIONS;
  }
}

export async function writePublishOptions(raw: unknown): Promise<PublishOptions> {
  const options = cleanPublishOptions(raw);
  await mkdir(brandingDir(), { recursive: true });
  await writeFile(optionsFile(), JSON.stringify(options, null, 2));
  return options;
}

async function writeBranding(branding: Branding) {
  await mkdir(brandingDir(), { recursive: true });
  await writeFile(brandingIndex(), JSON.stringify(branding, null, 2));
}

export async function brandingFile(slot: Slot): Promise<string | null> {
  const clip = (await readBranding())[slot];
  return clip ? path.join(brandingDir(), clip.file) : null;
}

// Saves an uploaded video as the intro or outro of `slot` (replacing the one there). Rejects files ffprobe cannot read
// as a video.
export async function saveBrandingClip(slot: Slot, name: string, body: ReadableStream<Uint8Array>): Promise<Branding> {
  const extension = path.extname(name).toLowerCase();
  if (!VIDEO_EXTENSIONS.includes(extension)) throw new Error(`Upload a video file (${VIDEO_EXTENSIONS.join(", ")}).`);
  await mkdir(brandingDir(), { recursive: true });
  const upload = path.join(brandingDir(), `${slot}.uploading${extension}`);
  try {
    await pipeline(Readable.fromWeb(body as import("node:stream/web").ReadableStream), createWriteStream(upload));
    const info = await probe(upload).catch(() => null);
    if (!info || !info.width || !info.height || !info.duration) throw new Error("That file is not a video ffmpeg can read.");
    const branding = await readBranding();
    const old = branding[slot];
    const file = `${slot}-${Date.now()}${extension}`;
    await rename(upload, path.join(brandingDir(), file));
    if (old) await unlink(path.join(brandingDir(), old.file)).catch(() => {});
    const { size } = await stat(path.join(brandingDir(), file));
    branding[slot] = {
      name: path.basename(name).slice(0, 200),
      file,
      size,
      uploadedAt: new Date().toISOString(),
      duration: info.duration,
      width: info.width,
      height: info.height,
      audio: info.audio,
    };
    await writeBranding(branding);
    return branding;
  } finally {
    await rm(upload, { force: true });
  }
}

export async function removeBrandingClip(slot: Slot): Promise<Branding> {
  const branding = await readBranding();
  const old = branding[slot];
  if (old) {
    delete branding[slot];
    await writeBranding(branding);
    await unlink(path.join(brandingDir(), old.file)).catch(() => {});
  }
  return branding;
}

// Published videos live in the app's data folder, one file per generation, under the story that made it, with a
// small JSON beside each.
export function publishedDir(storyId: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(storyId)) throw new Error("Invalid story id.");
  return path.join(process.cwd(), "data", "published", storyId);
}

export function publishedFile(storyId: string, runId: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(runId)) throw new Error("Invalid generation id.");
  return path.join(publishedDir(storyId), `${runId}.mp4`);
}

export async function listPublished(storyId: string): Promise<PublishedVideo[]> {
  const dir = publishedDir(storyId);
  const names = await readdir(dir).catch(() => [] as string[]);
  const items: PublishedVideo[] = [];
  for (const name of names.filter((item) => item.endsWith(".json"))) {
    try {
      items.push(JSON.parse(await readFile(path.join(dir, name), "utf8")) as PublishedVideo);
    } catch {
      // A half-written entry: skipped.
    }
  }
  return items;
}

export async function deletePublished(storyId: string, runId: string) {
  const file = publishedFile(storyId, runId);
  await rm(file, { force: true });
  await rm(file.replace(/\.mp4$/, ".json"), { force: true });
}

const making = new Set<string>();

// Intro + video + outro as one MP4. The result takes the intro's size (else the outro's), so every published video of
// one orientation has the same size; a part of another shape is scaled to fit with black bars. 24 fps (H3's rate);
// a part without sound gets silence so the sound stays in step. The outro plays outroLoops times; the fades (Settings)
// cover the whole result, picture and sound.
export async function publishVideo(storyId: string, runId: string, video: ComfyImage): Promise<PublishedVideo> {
  const output = publishedFile(storyId, runId);
  if (making.has(output)) throw new Error("This published version is already being made.");
  making.add(output);
  const work = await mkdtemp(path.join(os.tmpdir(), "h3-publish-"));
  try {
    await fetchVideo(video, path.join(work, "main.mp4"));
    const main = await probe(path.join(work, "main.mp4"));
    if (!main.width || !main.height) throw new Error("Could not read the video's size.");
    if (main.width === main.height) throw new Error("This video is square: intros and outros are set for landscape and portrait only.");
    const orientation: Orientation = main.width > main.height ? "landscape" : "portrait";
    const branding = await readBranding();
    const intro = branding[`intro-${orientation}`];
    const outro = branding[`outro-${orientation}`];
    if (!intro && !outro) throw new Error(`No ${orientation} intro or outro yet: upload them in Settings.`);
    const used = publishUsed(await readPublishOptions(), orientation, Boolean(outro));

    const parts = [
      ...(intro ? [{ file: path.join(brandingDir(), intro.file), info: intro, loops: 1 }] : []),
      { file: path.join(work, "main.mp4"), info: main, loops: 1 },
      ...(outro ? [{ file: path.join(brandingDir(), outro.file), info: outro, loops: used.outroLoops }] : []),
    ];
    const sized = intro || outro!;
    const width = Math.round(sized.width / 2) * 2;
    const height = Math.round(sized.height / 2) * 2;
    const withAudio = parts.some((part) => part.info.audio);
    const filters: string[] = [];
    // Each part's length as played (a looped outro counts every play).
    const lengths = parts.map((part) => part.info.duration * part.loops);
    const total = lengths.reduce((sum, value) => sum + value, 0);
    parts.forEach((part, index) => {
      filters.push(
        `[${index}:v]fps=24,scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos,` +
          `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p[v${index}]`,
      );
      if (withAudio) {
        const duration = lengths[index].toFixed(3);
        filters.push(
          part.info.audio
            ? `[${index}:a]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration=${duration}[a${index}]`
            : `anullsrc=r=48000:cl=stereo,atrim=duration=${duration}[a${index}]`,
        );
      }
    });
    const inputs = parts.map((_, index) => (withAudio ? `[v${index}][a${index}]` : `[v${index}]`)).join("");
    filters.push(`${inputs}concat=n=${parts.length}:v=1:a=${withAudio ? 1 : 0}${withAudio ? "[vcat][acat]" : "[vcat]"}`);
    // The fades, over the whole result (each no longer than half of it).
    const fadeIn = Math.min(used.fadeIn, total / 2);
    const fadeOut = Math.min(used.fadeOut, total / 2);
    const videoFades = [
      fadeIn > 0 ? `fade=t=in:st=0:d=${fadeIn.toFixed(3)}` : "",
      fadeOut > 0 ? `fade=t=out:st=${(total - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}` : "",
    ].filter(Boolean);
    const audioFades = [
      fadeIn > 0 ? `afade=t=in:st=0:d=${fadeIn.toFixed(3)}` : "",
      fadeOut > 0 ? `afade=t=out:st=${(total - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}` : "",
    ].filter(Boolean);
    filters.push(`[vcat]${videoFades.join(",") || "null"}[vout]`);
    if (withAudio) filters.push(`[acat]${audioFades.join(",") || "anull"}[aout]`);

    await mkdir(path.dirname(output), { recursive: true });
    const temp = path.join(work, "published.mp4");
    await run(
      FFMPEG,
      [
        "-y", "-v", "error",
        // A looped outro is read loops times over (-stream_loop counts the extra plays).
        ...parts.flatMap((part) => [...(part.loops > 1 ? ["-stream_loop", String(part.loops - 1)] : []), "-i", part.file]),
        "-filter_complex", filters.join(";"),
        "-map", "[vout]",
        ...(withAudio ? ["-map", "[aout]", "-c:a", "aac", "-b:a", "192k"] : []),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        temp,
      ],
      { cwd: work, maxBuffer: 16 * 1024 * 1024 },
    );
    const result = await probe(temp);
    await rm(output, { force: true });
    await rename(temp, output).catch(async () => {
      // Another drive than the temp folder: copy instead.
      await writeFile(output, await readFile(temp));
    });
    const published: PublishedVideo = {
      runId,
      createdAt: new Date().toISOString(),
      orientation,
      duration: result.duration,
      width: result.width,
      height: result.height,
      intro: intro ? { name: intro.name, uploadedAt: intro.uploadedAt } : null,
      outro: outro ? { name: outro.name, uploadedAt: outro.uploadedAt } : null,
      used,
    };
    await writeFile(output.replace(/\.mp4$/, ".json"), JSON.stringify(published, null, 2));
    return published;
  } finally {
    making.delete(output);
    await rm(work, { recursive: true, force: true });
  }
}
