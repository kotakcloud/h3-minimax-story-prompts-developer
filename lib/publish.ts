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
// (each a video or a still image) are uploaded once (Settings), one pair for landscape videos and one for portrait
// ones; a video gets the pair of its own orientation. Each publish can change them for itself only (another file, none,
// other seconds, fades or outro plays) without touching Settings.

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";

export const SLOTS = ["intro-landscape", "outro-landscape", "intro-portrait", "outro-portrait"] as const;
export type Slot = (typeof SLOTS)[number];
export type Orientation = "landscape" | "portrait";
export type ClipKind = "video" | "image";

export type BrandingClip = {
  name: string;
  file: string;
  size: number;
  uploadedAt: string;
  // Missing on clips uploaded before images were allowed: a video.
  kind?: ClipKind;
  // 0 for an image (it shows for its seconds, set apart).
  duration: number;
  width: number;
  height: number;
  audio: boolean;
};
export type Branding = Partial<Record<Slot, BrandingClip>>;

// How a published version is put together (Settings): a fade from black at the start and to black at the end of the
// whole combined video (sound too), how many times a video outro plays (outros are often loops) and how long an image
// intro or outro shows.
// mascot: the channel mascot drawn at the bottom right of the story video (not the intro or outro); file is a PNG on
// this PC. speed: how fast the story video plays (1 = as made; the intro and outro keep their own speed).
// logo: a second picture (e.g. a sponsor's logo) at the top left of the story video; size = its width as a percent
// of the video's short side; file empty until set.
// disclaimer: a short text shown small at the bottom of the story video for its first seconds (e.g. a health notice);
// on = ticked by default on new publishes.
export type PublishOptions = {
  fadeIn: { on: boolean; seconds: number };
  fadeOut: { on: boolean; seconds: number };
  outroLoops: Record<Orientation, number>;
  imageSeconds: Record<Slot, number>;
  mascot: { on: boolean; file: string };
  logo: { on: boolean; file: string; size: number };
  speed: number;
  disclaimer: { on: boolean; text: string; seconds: number };
};
export const DEFAULT_DISCLAIMER_TEXT =
  "Disclaimer: This content is for general health awareness and educational purposes only. It does not replace professional medical consultation, diagnosis, or treatment. Always consult your doctor for individual medical advice.";
export const DEFAULT_MASCOT_FILE =
  "G:\\My Drive\\Obsidian Locations\\default vault - mac\\brands\\FableYatra brand\\youtube\\FableYatra-watermark-150.png";
export const DEFAULT_PUBLISH_OPTIONS: PublishOptions = {
  fadeIn: { on: false, seconds: 1 },
  fadeOut: { on: false, seconds: 1 },
  outroLoops: { landscape: 1, portrait: 1 },
  imageSeconds: { "intro-landscape": 3, "outro-landscape": 3, "intro-portrait": 3, "outro-portrait": 3 },
  mascot: { on: false, file: DEFAULT_MASCOT_FILE },
  logo: { on: false, file: "", size: 15 },
  speed: 1,
  disclaimer: { on: false, text: DEFAULT_DISCLAIMER_TEXT, seconds: 6 },
};
// The disclaimer's font (Windows' Segoe UI; copied next to the work files so ffmpeg needs no escaped path).
const DISCLAIMER_FONT = process.env.DISCLAIMER_FONT || "C:\\Windows\\Fonts\\segoeui.ttf";
export const SPEED_MIN = 0.5;
export const SPEED_MAX = 2;

// One publish's intro or outro: the one in Settings, none, or a file uploaded for this publish only.
export type ClipChoice = { source: "settings" } | { source: "none" } | { source: "file"; file: string };
// Everything one publish is made with. Seconds apply when that part is an image; fades are 0 when off. main: a
// version of the video edited outside the app, uploaded for this publish (missing = the generation itself).
export type PublishChoice = {
  main?: { source: "file"; file: string };
  intro: ClipChoice;
  outro: ClipChoice;
  introSeconds: number;
  outroSeconds: number;
  outroLoops: number;
  fadeIn: number;
  fadeOut: number;
  // Missing on versions made before these existed: no mascot, speed 1.
  mascot?: boolean;
  logo?: boolean;
  speed?: number;
  // The disclaimer as used (missing or off = none): its text is kept so a later Settings change shows as out of date.
  disclaimer?: { on: boolean; text: string; seconds: number };
};

// An intro or outro as a published version used it.
export type PublishedPart = {
  name: string;
  // uploadedAt: the Settings clip's (tells whether it was replaced since).
  uploadedAt?: string;
  kind?: ClipKind;
  source?: "settings" | "file";
  // source "file": the file kept beside the published version.
  file?: string;
  // An image's seconds; a video outro's plays.
  seconds?: number;
  loops?: number;
};

export type PublishedVideo = {
  runId: string;
  createdAt: string;
  orientation: Orientation;
  duration: number;
  width: number;
  height: number;
  intro: PublishedPart | null;
  outro: PublishedPart | null;
  // Set when the middle was a version edited outside the app (not the generation itself).
  main?: PublishedPart;
  // The fades (0 = none) and outro plays it was made with (older ones lack it).
  used?: { fadeIn: number; fadeOut: number; outroLoops: number };
  // The full choice, so Remake can start from it.
  choice?: PublishChoice;
  // Made with choices other than Settings' (then Settings changes do not mark it out of date).
  custom?: boolean;
};

const VIDEO_EXTENSIONS = [".mp4", ".mov", ".webm", ".m4v", ".mkv"];
const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp"];
export const CLIP_EXTENSIONS = [...VIDEO_EXTENSIONS, ...IMAGE_EXTENSIONS];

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

const clamp = (value: unknown, min: number, max: number, fallback: number, step = 0.1) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number / step) * step));
};
const tenth = (value: number) => Math.round(value * 10) / 10;
const fadeSeconds = (value: unknown, fallback: number) => tenth(clamp(value, 0.1, 10, fallback));
const imageSeconds = (value: unknown, fallback: number) => tenth(clamp(value, 0.5, 60, fallback));
const loops = (value: unknown) => clamp(value, 1, 20, 1, 1);
const speedOf = (value: unknown, fallback: number) => Math.round(clamp(value, SPEED_MIN, SPEED_MAX, fallback, 0.05) * 100) / 100;
const MASCOT_EXTENSIONS = [".png", ".webp"];
const mascotFile = (value: unknown) =>
  typeof value === "string" && value.trim() && MASCOT_EXTENSIONS.includes(path.extname(value.trim()).toLowerCase())
    ? value.trim().slice(0, 500)
    : DEFAULT_MASCOT_FILE;
const logoFile = (value: unknown) =>
  typeof value === "string" && value.trim() && MASCOT_EXTENSIONS.includes(path.extname(value.trim()).toLowerCase())
    ? value.trim().slice(0, 500)
    : "";
const logoSize = (value: unknown, fallback: number) => Math.round(clamp(value, 5, 40, fallback, 1));
// Plain text up to 600 characters; line breaks kept (at most 2 in a row), other control characters removed.
const disclaimerText = (value: unknown) =>
  typeof value === "string"
    ? value
        .replace(/\r\n?/g, "\n")
        .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
        .slice(0, 600)
    : DEFAULT_DISCLAIMER_TEXT;
const disclaimerSeconds = (value: unknown, fallback: number) => tenth(clamp(value, 1, 60, fallback, 0.5));

// Any input made safe: fades 0.1-10 s, outro plays 1-20, image seconds 0.5-60, speed 0.5-2, mascot and logo .png/.webp paths
// (logo 5-40% of the short side), disclaimer text up to 600 characters shown 1-60 s.
export function cleanPublishOptions(raw: unknown): PublishOptions {
  const data = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof PublishOptions, Record<string, unknown>>>;
  const mascot = (data.mascot && typeof data.mascot === "object" ? data.mascot : {}) as { on?: unknown; file?: unknown };
  const logo = (data.logo && typeof data.logo === "object" ? data.logo : {}) as { on?: unknown; file?: unknown; size?: unknown };
  const disclaimer = (data.disclaimer && typeof data.disclaimer === "object" ? data.disclaimer : {}) as {
    on?: unknown;
    text?: unknown;
    seconds?: unknown;
  };
  const fade = (value: Record<string, unknown> | undefined, fallback: PublishOptions["fadeIn"]) => ({
    on: typeof value?.on === "boolean" ? value.on : fallback.on,
    seconds: fadeSeconds(value?.seconds, fallback.seconds),
  });
  return {
    fadeIn: fade(data.fadeIn, DEFAULT_PUBLISH_OPTIONS.fadeIn),
    fadeOut: fade(data.fadeOut, DEFAULT_PUBLISH_OPTIONS.fadeOut),
    outroLoops: { landscape: loops(data.outroLoops?.landscape ?? 1), portrait: loops(data.outroLoops?.portrait ?? 1) },
    imageSeconds: Object.fromEntries(
      SLOTS.map((slot) => [slot, imageSeconds(data.imageSeconds?.[slot], DEFAULT_PUBLISH_OPTIONS.imageSeconds[slot])]),
    ) as Record<Slot, number>,
    mascot: { on: mascot.on === true, file: mascotFile(mascot.file) },
    logo: { on: logo.on === true, file: logoFile(logo.file), size: logoSize(logo.size, DEFAULT_PUBLISH_OPTIONS.logo.size) },
    speed: speedOf((raw as { speed?: unknown } | null)?.speed, 1),
    disclaimer: {
      on: disclaimer.on === true,
      text: disclaimer.text === undefined ? DEFAULT_DISCLAIMER_TEXT : disclaimerText(disclaimer.text),
      seconds: disclaimerSeconds(disclaimer.seconds, DEFAULT_PUBLISH_OPTIONS.disclaimer.seconds),
    },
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

// What a publish uses when nothing is changed for it: Settings.
export function defaultChoice(options: PublishOptions, orientation: Orientation): PublishChoice {
  return {
    intro: { source: "settings" },
    outro: { source: "settings" },
    introSeconds: options.imageSeconds[`intro-${orientation}`],
    outroSeconds: options.imageSeconds[`outro-${orientation}`],
    outroLoops: options.outroLoops[orientation],
    fadeIn: options.fadeIn.on ? options.fadeIn.seconds : 0,
    fadeOut: options.fadeOut.on ? options.fadeOut.seconds : 0,
    mascot: options.mascot.on,
    logo: options.logo.on && Boolean(options.logo.file),
    speed: options.speed,
    disclaimer: { ...options.disclaimer },
  };
}

const FILE_NAME = /^[a-zA-Z0-9_-]+\.[a-z0-9]+$/;

// A publish's choice from the browser, made safe; missing parts take Settings' (fallback).
export function cleanChoice(raw: unknown, fallback: PublishChoice): PublishChoice {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const clip = (value: unknown, own: ClipChoice): ClipChoice => {
    const item = (value && typeof value === "object" ? value : {}) as { source?: unknown; file?: unknown };
    if (item.source === "none") return { source: "none" };
    if (item.source === "settings") return { source: "settings" };
    if (item.source === "file" && typeof item.file === "string" && FILE_NAME.test(item.file)) return { source: "file", file: item.file };
    return own;
  };
  const fade = (value: unknown, own: number) => (Number(value) > 0 ? fadeSeconds(value, own || 1) : value === undefined ? own : 0);
  const main = (data.main && typeof data.main === "object" ? data.main : {}) as { source?: unknown; file?: unknown };
  const edited =
    main.source === "file" && typeof main.file === "string" && FILE_NAME.test(main.file) && VIDEO_EXTENSIONS.includes(path.extname(main.file))
      ? { source: "file" as const, file: main.file }
      : undefined;
  return {
    ...(edited ? { main: edited } : {}),
    intro: clip(data.intro, fallback.intro),
    outro: clip(data.outro, fallback.outro),
    introSeconds: imageSeconds(data.introSeconds, fallback.introSeconds),
    outroSeconds: imageSeconds(data.outroSeconds, fallback.outroSeconds),
    outroLoops: data.outroLoops === undefined ? fallback.outroLoops : loops(data.outroLoops),
    fadeIn: fade(data.fadeIn, fallback.fadeIn),
    fadeOut: fade(data.fadeOut, fallback.fadeOut),
    mascot: typeof data.mascot === "boolean" ? data.mascot : Boolean(fallback.mascot),
    logo: typeof data.logo === "boolean" ? data.logo : Boolean(fallback.logo),
    speed: data.speed === undefined ? (fallback.speed ?? 1) : speedOf(data.speed, fallback.speed ?? 1),
    disclaimer: cleanDisclaimerChoice(data.disclaimer, fallback.disclaimer),
  };
}

// A publish's disclaimer: true/false (Settings' text and seconds) or {on, text?, seconds?}.
function cleanDisclaimerChoice(raw: unknown, fallback: PublishChoice["disclaimer"]): PublishChoice["disclaimer"] {
  const own = fallback || { ...DEFAULT_PUBLISH_OPTIONS.disclaimer };
  if (typeof raw === "boolean") return { ...own, on: raw };
  if (!raw || typeof raw !== "object") return { ...own };
  const item = raw as { on?: unknown; text?: unknown; seconds?: unknown };
  return {
    on: typeof item.on === "boolean" ? item.on : own.on,
    text: item.text === undefined ? own.text : disclaimerText(item.text),
    seconds: item.seconds === undefined ? own.seconds : disclaimerSeconds(item.seconds, own.seconds),
  };
}

async function writeBranding(branding: Branding) {
  await mkdir(brandingDir(), { recursive: true });
  await writeFile(brandingIndex(), JSON.stringify(branding, null, 2));
}

export async function brandingFile(slot: Slot): Promise<string | null> {
  const clip = (await readBranding())[slot];
  return clip ? path.join(brandingDir(), clip.file) : null;
}

// Writes an uploaded video or image into `dir` as `<base>-<time><ext>` and reads its size (and a video's length and
// sound). Rejects files ffprobe cannot read.
async function saveClip(dir: string, base: string, name: string, body: ReadableStream<Uint8Array>): Promise<BrandingClip> {
  const extension = path.extname(name).toLowerCase();
  if (!CLIP_EXTENSIONS.includes(extension)) throw new Error(`Upload a video or image (${CLIP_EXTENSIONS.join(", ")}).`);
  const kind: ClipKind = IMAGE_EXTENSIONS.includes(extension) ? "image" : "video";
  await mkdir(dir, { recursive: true });
  const upload = path.join(dir, `${base}.uploading${extension}`);
  try {
    await pipeline(Readable.fromWeb(body as import("node:stream/web").ReadableStream), createWriteStream(upload));
    const info = await probe(upload).catch(() => null);
    if (!info || !info.width || !info.height || (kind === "video" && !info.duration)) {
      throw new Error(`That file is not ${kind === "image" ? "an image" : "a video"} ffmpeg can read.`);
    }
    const file = `${base}-${Date.now()}${extension === ".jpeg" ? ".jpg" : extension}`;
    await rename(upload, path.join(dir, file));
    const { size } = await stat(path.join(dir, file));
    return {
      name: path.basename(name).slice(0, 200),
      file,
      size,
      uploadedAt: new Date().toISOString(),
      kind,
      duration: kind === "image" ? 0 : info.duration,
      width: info.width,
      height: info.height,
      audio: kind === "video" && info.audio,
    };
  } finally {
    await rm(upload, { force: true });
  }
}

// Saves an uploaded video or image as the intro or outro of `slot` (replacing the one there).
export async function saveBrandingClip(slot: Slot, name: string, body: ReadableStream<Uint8Array>): Promise<Branding> {
  const clip = await saveClip(brandingDir(), slot, name, body);
  const branding = await readBranding();
  const old = branding[slot];
  branding[slot] = clip;
  await writeBranding(branding);
  if (old) await unlink(path.join(brandingDir(), old.file)).catch(() => {});
  return branding;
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
// small JSON beside each and a folder for intros/outros uploaded for that publish only.
export function publishedDir(storyId: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(storyId)) throw new Error("Invalid story id.");
  return path.join(process.cwd(), "data", "published", storyId);
}

export function publishedFile(storyId: string, runId: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(runId)) throw new Error("Invalid generation id.");
  return path.join(publishedDir(storyId), `${runId}.mp4`);
}

function partsDir(storyId: string, runId: string): string {
  return publishedFile(storyId, runId).replace(/\.mp4$/, "-parts");
}

export function publishPartFile(storyId: string, runId: string, file: string): string {
  if (!FILE_NAME.test(file)) throw new Error("Invalid file name.");
  return path.join(partsDir(storyId, runId), file);
}

// An intro or outro uploaded for one publish only (kept beside it, removed with it).
export async function savePublishPart(storyId: string, runId: string, name: string, body: ReadableStream<Uint8Array>): Promise<BrandingClip> {
  return saveClip(partsDir(storyId, runId), "part", name, body);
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
  await rm(partsDir(storyId, runId), { recursive: true, force: true });
}

const making = new Set<string>();

type Part = { file: string; info: BrandingClip | (Awaited<ReturnType<typeof probe>> & { kind: ClipKind }); length: number; loops: number };

// Intro + video + outro as one MP4. The video is the generation's, or a version of it edited outside the app
// (choice.main, uploaded for this publish). The result takes the size of the intro or outro video (else of the intro or
// outro image, at most 1920 on its long side), so every published video of one orientation has the same size; a part
// of another shape is scaled to fit with black bars. 24 fps (H3's rate); a part without sound gets silence so the
// sound stays in step. A video outro plays outroLoops times; an image shows for its seconds; the fades cover the whole
// result, picture and sound.
export async function publishVideo(storyId: string, runId: string, video: ComfyImage, rawChoice?: unknown): Promise<PublishedVideo> {
  const output = publishedFile(storyId, runId);
  if (making.has(output)) throw new Error("This published version is already being made.");
  making.add(output);
  const work = await mkdtemp(path.join(os.tmpdir(), "h3-publish-"));
  try {
    // Which video sits in the middle: an edited version uploaded for this publish, else the generation.
    const editedName = (rawChoice as { main?: { source?: unknown; file?: unknown } } | undefined)?.main;
    const editedFile =
      editedName?.source === "file" && typeof editedName.file === "string" && FILE_NAME.test(editedName.file)
        ? publishPartFile(storyId, runId, editedName.file)
        : null;
    let mainFile = path.join(work, "main.mp4");
    if (editedFile) {
      if (!VIDEO_EXTENSIONS.includes(path.extname(editedFile))) throw new Error("The edited version must be a video.");
      mainFile = editedFile;
    } else {
      await fetchVideo(video, mainFile);
    }
    const main = await probe(mainFile).catch(() => null);
    if (!main?.width || !main.height || !main.duration) {
      throw new Error(editedFile ? "The edited video uploaded for this publish is gone or unreadable: choose it again." : "Could not read the video's size.");
    }
    if (main.width === main.height) throw new Error("This video is square: intros and outros are set for landscape and portrait only.");
    const orientation: Orientation = main.width > main.height ? "landscape" : "portrait";
    const branding = await readBranding();
    const options = await readPublishOptions();
    const settingsChoice = defaultChoice(options, orientation);
    const choice = rawChoice === undefined ? settingsChoice : cleanChoice(rawChoice, settingsChoice);
    const names = await readFile(path.join(partsDir(storyId, runId), "names.json"), "utf8")
      .then((text) => JSON.parse(text) as Record<string, string>)
      .catch(() => ({}) as Record<string, string>);

    // The clip a choice points at, and how it is recorded.
    const pick = async (which: "intro" | "outro"): Promise<{ file: string; clip: BrandingClip; record: PublishedPart } | null> => {
      const own = choice[which];
      if (own.source === "none") return null;
      if (own.source === "settings") {
        const clip = branding[`${which}-${orientation}`];
        if (!clip) return null;
        return {
          file: path.join(brandingDir(), clip.file),
          clip,
          record: { name: clip.name, uploadedAt: clip.uploadedAt, kind: clip.kind || "video", source: "settings" },
        };
      }
      const file = publishPartFile(storyId, runId, own.file);
      const info = await probe(file).catch(() => null);
      if (!info?.width) throw new Error(`The ${which} uploaded for this publish is gone: choose it again.`);
      const kind: ClipKind = IMAGE_EXTENSIONS.includes(path.extname(file).toLowerCase()) ? "image" : "video";
      const clip: BrandingClip = { name: own.file, file: own.file, size: 0, uploadedAt: "", kind, ...info, audio: kind === "video" && info.audio };
      return { file, clip, record: { name: names[own.file] || own.file, kind, source: "file", file: own.file } };
    };
    const intro = await pick("intro");
    const outro = await pick("outro");
    if (!intro && !outro) {
      throw new Error(
        rawChoice === undefined
          ? `No ${orientation} intro or outro yet: upload them in Settings.`
          : "Pick an intro or an outro (both are set to none).",
      );
    }
    const isImage = (clip: BrandingClip) => clip.kind === "image";
    const parts: Part[] = [];
    if (intro) {
      const image = isImage(intro.clip);
      parts.push({ file: intro.file, info: intro.clip as Part["info"], length: image ? choice.introSeconds : intro.clip.duration, loops: 1 });
      intro.record.seconds = image ? choice.introSeconds : undefined;
    }
    // The story video at its chosen speed: picture and sound faster or slower, the voices keep their pitch.
    const speed = choice.speed ?? 1;
    const mainIndex = parts.length;
    parts.push({ file: mainFile, info: { ...main, kind: "video" }, length: main.duration / speed, loops: 1 });
    // The mascot, drawn on the story video only.
    let mascot: { file: string; width: number; height: number } | null = null;
    if (choice.mascot) {
      const info = await probe(options.mascot.file).catch(() => null);
      if (!info?.width || !info.height) throw new Error(`The mascot picture was not found or is unreadable: ${options.mascot.file} (set it in Settings).`);
      mascot = { file: options.mascot.file, width: info.width, height: info.height };
    }
    // The logo (top left), also on the story video only.
    let logo: { file: string; width: number; height: number } | null = null;
    if (choice.logo) {
      if (!options.logo.file) throw new Error("No logo picture is set: choose one in Settings (PNG or WebP).");
      const info = await probe(options.logo.file).catch(() => null);
      if (!info?.width || !info.height) throw new Error(`The logo picture was not found or is unreadable: ${options.logo.file} (set it in Settings).`);
      logo = { file: options.logo.file, width: info.width, height: info.height };
    }
    if (outro) {
      const image = isImage(outro.clip);
      const plays = image ? 1 : choice.outroLoops;
      parts.push({ file: outro.file, info: outro.clip as Part["info"], length: image ? choice.outroSeconds : outro.clip.duration * plays, loops: plays });
      if (image) outro.record.seconds = choice.outroSeconds;
      else outro.record.loops = plays;
    }

    // Size: from an intro/outro video first, else from an intro/outro image (capped).
    const sizeFrom = [intro, outro].find((item) => item && !isImage(item.clip)) || intro || outro!;
    let width = sizeFrom.clip.width;
    let height = sizeFrom.clip.height;
    if (isImage(sizeFrom.clip) && Math.max(width, height) > 1920) {
      const scale = 1920 / Math.max(width, height);
      width *= scale;
      height *= scale;
    }
    width = Math.round(width / 2) * 2;
    height = Math.round(height / 2) * 2;

    const withAudio = parts.some((part) => part.info.audio);
    const filters: string[] = [];
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    // The mascot's size follows the result: its own pixels at 1080 on the short side (150 px for the default file),
    // with a margin of 3% of the short side from the bottom right corner.
    const short = Math.min(width, height);
    const mascotWidth = mascot ? Math.max(2, Math.round((mascot.width * short) / 1080 / 2) * 2) : 0;
    const margin = Math.round(short * 0.03);
    // The logo's width is a share of the short side (Settings), whatever its own pixels.
    const logoWidth = logo ? Math.max(2, Math.round((short * options.logo.size) / 100 / 2) * 2) : 0;
    // The disclaimer: small centred lines on a dark box near the bottom of the story video for its first seconds, above
    // the mascot (and, in portrait, above the Shorts buttons and caption), fading in and out.
    const disclaimer = choice.disclaimer?.on && choice.disclaimer.text.trim() ? choice.disclaimer : null;
    let disclaimerFilter = "";
    if (disclaimer) {
      const fontSize = Math.max(12, Math.round(short * 0.026));
      // Segoe UI's average letter is about half its size wide: lines wrapped to fit 86% of the width.
      const perLine = Math.max(20, Math.floor((width * 0.86) / (fontSize * 0.5)));
      const lines = disclaimer.text.split("\n").flatMap((paragraph) => {
        const out: string[] = [];
        let line = "";
        for (const word of paragraph.split(/\s+/).filter(Boolean)) {
          if (line && line.length + 1 + word.length > perLine) {
            out.push(line);
            line = word;
          } else line = line ? `${line} ${word}` : word;
        }
        out.push(line);
        return out;
      });
      await writeFile(path.join(work, "disclaimer.txt"), lines.join("\n"));
      await writeFile(path.join(work, "disclaimer.ttf"), await readFile(DISCLAIMER_FONT));
      const mascotHeight = mascot ? Math.round((mascotWidth * mascot.height) / mascot.width) : 0;
      const bottom = Math.max(
        orientation === "portrait" ? Math.round(height * 0.16) : Math.round(height * 0.06),
        mascot ? margin + mascotHeight + Math.round(short * 0.02) : 0,
      );
      const seconds = Math.min(disclaimer.seconds, main.duration / speed);
      const fade = Math.min(0.5, seconds / 4).toFixed(2);
      const end = seconds.toFixed(2);
      disclaimerFilter =
        `,drawtext=fontfile=disclaimer.ttf:textfile=disclaimer.txt:expansion=none:fontsize=${fontSize}:fontcolor=white:` +
        `line_spacing=${Math.round(fontSize * 0.3)}:text_align=center:box=1:boxcolor=black@0.55:` +
        `boxborderw=${Math.round(fontSize * 0.6)}:x=(w-text_w)/2:y=h-${bottom}-text_h:enable='lt(t,${end})':` +
        `alpha='if(lt(t,${fade}),t/${fade},if(gt(t,${end}-${fade}),max(0,(${end}-t)/${fade}),1))'`;
    }
    parts.forEach((part, index) => {
      const isMain = index === mainIndex;
      const fitted =
        `${isMain && speed !== 1 ? `setpts=PTS/${speed},` : ""}fps=24,scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos,` +
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`;
      if (isMain && (mascot || logo)) {
        // Pictures are read after the parts: the mascot first, then the logo.
        let last = `base${index}`;
        filters.push(`[${index}:v]${fitted}[${last}]`);
        const pictures = [
          mascot ? { name: "mascot", width: mascotWidth, at: `W-w-${margin}:H-h-${margin}` } : null,
          logo ? { name: "logo", width: logoWidth, at: `${margin}:${margin}` } : null,
        ].filter(Boolean) as { name: string; width: number; at: string }[];
        pictures.forEach((picture, number) => {
          filters.push(`[${parts.length + number}:v]scale=${picture.width}:-1:flags=lanczos,format=rgba[${picture.name}]`);
          const next = `${picture.name}${index}`;
          filters.push(`[${last}][${picture.name}]overlay=${picture.at}:format=auto[${next}]`);
          last = next;
        });
        filters.push(`[${last}]null${disclaimerFilter},format=yuv420p[v${index}]`);
      } else {
        filters.push(`[${index}:v]${fitted}${isMain ? disclaimerFilter : ""},format=yuv420p[v${index}]`);
      }
      if (withAudio) {
        const duration = part.length.toFixed(3);
        const tempo = isMain && speed !== 1 ? `atempo=${speed},` : "";
        filters.push(
          part.info.audio
            ? `[${index}:a]${tempo}aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration=${duration}[a${index}]`
            : `anullsrc=r=48000:cl=stereo,atrim=duration=${duration}[a${index}]`,
        );
      }
    });
    const inputs = parts.map((_, index) => (withAudio ? `[v${index}][a${index}]` : `[v${index}]`)).join("");
    filters.push(`${inputs}concat=n=${parts.length}:v=1:a=${withAudio ? 1 : 0}${withAudio ? "[vcat][acat]" : "[vcat]"}`);
    // The fades, over the whole result (each no longer than half of it).
    const fadeIn = Math.min(choice.fadeIn, total / 2);
    const fadeOut = Math.min(choice.fadeOut, total / 2);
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
        ...parts.flatMap((part) =>
          part.info.kind === "image"
            ? // A still image repeated for its seconds.
              ["-loop", "1", "-framerate", "24", "-t", part.length.toFixed(3), "-i", part.file]
            : // A looped outro is read loops times over (-stream_loop counts the extra plays).
              [...(part.loops > 1 ? ["-stream_loop", String(part.loops - 1)] : []), "-i", part.file],
        ),
        // The mascot and logo pictures come last; each overlay repeats its one frame over the whole story video.
        ...(mascot ? ["-i", mascot.file] : []),
        ...(logo ? ["-i", logo.file] : []),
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
    // Files uploaded for this publish that it no longer uses are removed.
    const kept = [intro?.record.file, outro?.record.file, choice.main?.file].filter(Boolean);
    for (const name of await readdir(partsDir(storyId, runId)).catch(() => [] as string[])) {
      if (name !== "names.json" && !kept.includes(name)) await rm(path.join(partsDir(storyId, runId), name), { force: true });
    }
    const published: PublishedVideo = {
      runId,
      createdAt: new Date().toISOString(),
      orientation,
      duration: result.duration,
      width: result.width,
      height: result.height,
      intro: intro?.record || null,
      outro: outro?.record || null,
      ...(choice.main ? { main: { name: names[choice.main.file] || choice.main.file, kind: "video" as const, source: "file" as const, file: choice.main.file } } : {}),
      used: { fadeIn: choice.fadeIn, fadeOut: choice.fadeOut, outroLoops: outro?.record.loops || 0 },
      choice,
      custom: JSON.stringify(choice) !== JSON.stringify(settingsChoice),
    };
    await writeFile(output.replace(/\.mp4$/, ".json"), JSON.stringify(published, null, 2));
    return published;
  } finally {
    making.delete(output);
    await rm(work, { recursive: true, force: true });
  }
}

// Remembers the original name of a file uploaded for one publish (shown instead of the stored name).
export async function rememberPartName(storyId: string, runId: string, file: string, name: string) {
  const index = path.join(partsDir(storyId, runId), "names.json");
  const names = await readFile(index, "utf8").then(JSON.parse).catch(() => ({}));
  names[file] = name;
  await writeFile(index, JSON.stringify(names, null, 2));
}
