import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { throwIfCancelled } from "@/lib/check-jobs";
import type { ContinuityFlag, VideoRun } from "@/lib/types";
import { CHECK_SUBFOLDER, COMFY_MODELS_DIR, fetchTake, uploadFrame } from "@/lib/vlm-check";

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const CLIP_PYTHON = process.env.CLIP_PYTHON || "C:/myfiles/VNCCS_Easy-Install/ComfyUI-Easy-Install/python_embeded/python.exe";
const CLIP_WEIGHTS = `${COMFY_MODELS_DIR}/clip_vision/clip_vision_h.safetensors`;
const EMBED_SCRIPT = join(process.cwd(), "scripts", "continuity-embed.py");

// Thresholds, set on four takes (story 10164's table that grows out of the floor at 31 s is the known fault).
// Recalibrate on takes the owner has approved and rejected.
const PIXEL_FPS = 8; // frames sampled for the pixel measures
const PIX_W = 64;
const PIX_H = 36;
const CUT_MULT = 8; // one-step change this many times the take's typical change = a hard cut
const JUMP_MULT = 3; // change this many times typical, held for JUMP_MIN_SECONDS = a sudden change
const JUMP_MIN_SECONDS = 0.75;
const JUMP_GAP_STEPS = 2; // calmer steps allowed inside one sudden change
const STATIC_LEVEL = 0.004; // mean pixel change below this = nearly still
const STATIC_SHARE = 0.3; // share of the take that is nearly still before it is flagged
const REPEAT_LEVEL = 0.012; // frames this alike, 3+ seconds apart, are a repeated shot
const REPEAT_LAG = 3; // seconds
const DRIFT_STEP = 2; // seconds between the frames CLIP compares (CPU: about 3 s per frame)
const DRIFT_LAG = 2; // compare with the frame this many steps earlier (4 s)
const DRIFT_SIMILARITY = 0.85; // below this = character or scene drift
const MAX_FLAGS = 6;
const PICTURE_HEIGHT = 240;

export type ContinuityReport = { seconds: number; flags: ContinuityFlag[] };

// How strongly a flag should be shown first when there are more than MAX_FLAGS.
type Ranked = ContinuityFlag & { weight: number; before?: number; after?: number };

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] || 0;
}

// Mean absolute difference of two grey frames, 0..1.
function frameDiff(frames: Float32Array, a: number, b: number): number {
  const size = PIX_W * PIX_H;
  let total = 0;
  for (let k = 0; k < size; k++) total += Math.abs(frames[a * size + k] - frames[b * size + k]);
  return total / size;
}

async function pixelFlags(take: string, signal?: AbortSignal): Promise<{ flags: Ranked[]; seconds: number }> {
  const { stdout } = await run(
    FFMPEG,
    ["-v", "error", "-i", take, "-vf", `fps=${PIXEL_FPS},scale=${PIX_W}:${PIX_H}`, "-f", "rawvideo", "-pix_fmt", "gray", "-"],
    { encoding: "buffer", maxBuffer: 256 * 1024 * 1024, signal },
  );
  const size = PIX_W * PIX_H;
  const count = Math.floor(stdout.length / size);
  const frames = new Float32Array(count * size);
  for (let k = 0; k < count * size; k++) frames[k] = stdout[k] / 255;
  const seconds = count / PIXEL_FPS;
  const flags: Ranked[] = [];
  if (count < 3) return { flags, seconds };

  // Change from each frame to the next.
  const change: number[] = [];
  for (let i = 0; i < count - 1; i++) change.push(frameDiff(frames, i, i + 1));
  const typical = Math.max(median(change), 1e-4);

  // Hard cuts: every segment join is one, so they are listed together and only for reference.
  const isCut = change.map((value) => value > CUT_MULT * typical && value > 0.08);
  const cuts = isCut.flatMap((cut, i) => (cut ? [(i + 1) / PIXEL_FPS] : []));
  if (cuts.length) {
    flags.push({
      kind: "cut",
      at: cuts[0],
      detail: `Hard cut${cuts.length > 1 ? "s" : ""} at ${cuts.map((at) => `${at.toFixed(1)} s`).join(", ")}. Normal at segment joins; look only if one falls inside a shot.`,
      weight: 0,
    });
  }

  // Sustained changes that are not one cut: things that pop in, grow out of nowhere or morph (or a fast camera move).
  const high = change.map((value, i) => !isCut[i] && value > JUMP_MULT * typical);
  let i = 0;
  while (i < change.length) {
    if (!high[i]) {
      i++;
      continue;
    }
    let j = i + 1;
    let last = i;
    while (j < change.length && !isCut[j] && j - last <= JUMP_GAP_STEPS + 1) {
      if (high[j]) last = j;
      j++;
    }
    const start = i / PIXEL_FPS;
    const end = (last + 1) / PIXEL_FPS;
    if (end - start >= JUMP_MIN_SECONDS) {
      const peak = Math.max(...change.slice(i, last + 1));
      flags.push({
        kind: "jump",
        at: start,
        end,
        detail: `Big change held for ${(end - start).toFixed(1)} s (up to ${(peak / typical).toFixed(1)}x the usual): something may appear, vanish or morph, or the camera moves fast. Compare the two pictures.`,
        weight: (end - start) * (peak / typical),
        before: Math.max(0, start - 0.4),
        after: Math.min(seconds - 0.05, end + 0.4),
      });
    }
    i = last + 1;
  }

  // Nearly still for most of the take.
  const still = change.filter((value) => value < STATIC_LEVEL).length / change.length;
  if (still > STATIC_SHARE) {
    flags.push({ kind: "static", at: 0, end: seconds, detail: `${Math.round(still * 100)}% of the take is nearly still. Reads like a slideshow.`, weight: 5 });
  }

  // Repeated shots: a frame that matches one 3+ seconds away almost exactly.
  const lag = REPEAT_LAG * PIXEL_FPS;
  let lastRepeat = -Infinity;
  for (let a = 0; a + lag < count; a += 4) {
    let best = Infinity;
    let bestAt = -1;
    for (let b = a + lag; b < count; b += 4) {
      const value = frameDiff(frames, a, b);
      if (value < best) {
        best = value;
        bestAt = b;
      }
    }
    if (best >= REPEAT_LEVEL || a / PIXEL_FPS - lastRepeat < 1) continue;
    lastRepeat = a / PIXEL_FPS;
    flags.push({
      kind: "repeat",
      at: a / PIXEL_FPS,
      detail: `Looks the same as the picture at ${(bestAt / PIXEL_FPS).toFixed(1)} s: a reused or frozen shot?`,
      weight: 3,
      before: a / PIXEL_FPS,
      after: bestAt / PIXEL_FPS,
    });
  }
  return { flags, seconds };
}

// Character and scene drift: CLIP embeddings (on the CPU, so a render keeps the GPU) of one frame every DRIFT_STEP s.
async function driftFlags(take: string, signal?: AbortSignal): Promise<Ranked[]> {
  const work = await mkdtemp(join(tmpdir(), "h3-continuity-"));
  try {
    await run(FFMPEG, ["-v", "error", "-i", take, "-vf", `fps=1/${DRIFT_STEP},scale=320:-2`, join(work, "f%04d.png")], { signal });
    const names = (await readdir(work)).filter((name) => name.endsWith(".png")).sort();
    if (names.length <= DRIFT_LAG) return [];
    const list = join(work, "list.txt");
    await writeFile(list, names.map((name) => join(work, name)).join("\n"), "utf-8");
    const out = join(work, "embeddings.json");
    await run(CLIP_PYTHON, ["-X", "utf8", EMBED_SCRIPT, CLIP_WEIGHTS, list, out], { maxBuffer: 16 * 1024 * 1024, timeout: 10 * 60 * 1000, signal });
    const { embeddings } = JSON.parse(await readFile(out, "utf-8")) as { embeddings: number[][] };
    const flags: Ranked[] = [];
    for (let t = DRIFT_LAG; t < embeddings.length; t++) {
      const similarity = embeddings[t].reduce((sum, value, k) => sum + value * embeddings[t - DRIFT_LAG][k], 0);
      if (similarity >= DRIFT_SIMILARITY) continue;
      // fps=1/N gives the frames at 0, N, 2N ... seconds.
      const at = t * DRIFT_STEP;
      const earlier = at - DRIFT_LAG * DRIFT_STEP;
      flags.push({
        kind: "drift",
        at,
        detail: `Looks clearly different from ${earlier.toFixed(0)} s (similarity ${similarity.toFixed(2)}): a character, outfit or place may have changed.`,
        weight: (1 - similarity) * 40,
        before: earlier,
        after: at,
      });
    }
    return flags;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

// One picture per flag: the frame before on the left, the frame after on the right.
async function flagPicture(take: string, work: string, flag: Ranked, index: number, tag: string, signal?: AbortSignal) {
  if (flag.before === undefined || flag.after === undefined) return undefined;
  const file = join(work, `flag${index}.jpg`);
  await run(FFMPEG, [
    "-v", "error", "-y",
    "-ss", flag.before.toFixed(2), "-i", take,
    "-ss", flag.after.toFixed(2), "-i", take,
    "-filter_complex", `[0:v]scale=-2:${PICTURE_HEIGHT}[a];[1:v]scale=-2:${PICTURE_HEIGHT}[b];[a][b]hstack=inputs=2`,
    "-frames:v", "1", "-q:v", "4", file,
  ], { signal });
  const filename = await uploadFrame(file, `${tag}_flag${index}.jpg`, "image/jpeg");
  return { filename, subfolder: CHECK_SUBFOLDER, type: "input", before: flag.before, after: flag.after };
}

// Continuity measures for one finished take. Each flag says what was seen and when, with a before/after picture.
// A cancelled check (signal) kills the running ffmpeg / CLIP process and stops here.
export async function analyzeContinuity(video: NonNullable<VideoRun["video"]>, tag: string, signal?: AbortSignal): Promise<ContinuityReport> {
  const work = await mkdtemp(join(tmpdir(), "h3-continuity-take-"));
  try {
    const take = join(work, "take.mp4");
    await fetchTake(video, take, signal);
    const [pixels, drift] = await Promise.all([pixelFlags(take, signal), driftFlags(take, signal)]);
    const ranked = [...pixels.flags, ...drift]
      .sort((a, b) => b.weight - a.weight)
      .slice(0, MAX_FLAGS)
      .sort((a, b) => a.at - b.at);
    const flags: ContinuityFlag[] = [];
    for (const [index, flag] of ranked.entries()) {
      const { weight: _weight, before: _before, after: _after, ...plain } = flag;
      throwIfCancelled(signal);
      flags.push({ ...plain, picture: await flagPicture(take, work, flag, index + 1, tag, signal) });
    }
    return { seconds: pixels.seconds, flags };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
