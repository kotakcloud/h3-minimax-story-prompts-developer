import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { separateVocals, uploadInputAudio, type ComfyImage } from "./comfyui";
import { probe } from "./compare";
import { fetchVideo } from "./join";
import type { VoiceSample } from "./types";

// Voice samples (Video step): a short clean recording of one character's voice, made from parts of a take (or an
// uploaded file), optionally without its music (Mel-Band RoFormer in ComfyUI), loudness-matched, at most 15 s (what
// Easy-Media uses), mono WAV in ComfyUI's input folder h3-voices/<story id>/.

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
export const VOICE_MAX_SECONDS = 15;

export type VoiceRange = { start: number; end: number };

function safeId(value: string, what: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(value)) throw new Error(`Invalid ${what}.`);
  return value;
}

// `input`: a local media file (video or audio). `ranges`: seconds to keep, joined with short pauses; none = from the
// start. `separate`: remove the music first.
export async function makeVoiceSample(options: {
  storyId: string;
  characterId: string;
  input: string;
  ranges: VoiceRange[];
  separate: boolean;
  source: string;
}): Promise<VoiceSample> {
  const storyId = safeId(options.storyId, "story id");
  const characterId = safeId(options.characterId, "character id");
  const subfolder = `h3-voices/${storyId}`;
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  const work = await mkdtemp(path.join(os.tmpdir(), "h3-voice-"));
  try {
    // 1. The chosen parts, with 0.35 s of silence after each, as a stereo WAV.
    const raw = path.join(work, "raw.wav");
    const ranges = options.ranges.filter((range) => range.end > range.start).slice(0, 8);
    if (ranges.length) {
      const parts = ranges.map(
        (range, index) =>
          `[0:a]atrim=start=${Math.max(0, range.start).toFixed(3)}:end=${range.end.toFixed(3)},asetpts=PTS-STARTPTS,apad=pad_dur=0.35[c${index}]`,
      );
      const joined = `${ranges.map((_, index) => `[c${index}]`).join("")}concat=n=${ranges.length}:v=0:a=1[out]`;
      await run(FFMPEG, ["-y", "-v", "error", "-i", options.input, "-filter_complex", `${parts.join(";")};${joined}`, "-map", "[out]",
        "-ac", "2", "-ar", "44100", "-t", String(VOICE_MAX_SECONDS + 2), raw]);
    } else {
      await run(FFMPEG, ["-y", "-v", "error", "-i", options.input, "-vn", "-ac", "2", "-ar", "44100", "-t", String(VOICE_MAX_SECONDS + 2), raw]);
    }

    // 2. Without the music: the raw cut goes to ComfyUI, Mel-Band RoFormer keeps the voice.
    let voiced = raw;
    if (options.separate) {
      const uploaded = await uploadInputAudio(new Blob([await readFile(raw)], { type: "audio/wav" }), subfolder, `${characterId}-raw-${stamp}.wav`);
      const vocals = await separateVocals(uploaded, `${subfolder}/${characterId}-vocals-${stamp}`);
      if (vocals) {
        voiced = path.join(work, "vocals.flac");
        await fetchVideo(vocals as ComfyImage, voiced);
      }
    }

    // 3. One loudness for every sample, mono, at most 15 s.
    const final = path.join(work, "voice.wav");
    await run(FFMPEG, ["-y", "-v", "error", "-i", voiced, "-af", "loudnorm=I=-18:TP=-2", "-ac", "1", "-ar", "44100",
      "-t", String(VOICE_MAX_SECONDS), final]);
    const seconds = Math.round((await probe(final)).duration * 10) / 10;
    if (seconds < 1) throw new Error("The voice sample is shorter than a second; pick a longer part.");
    const file = await uploadInputAudio(new Blob([await readFile(final)], { type: "audio/wav" }), subfolder, `${characterId}-${stamp}.wav`);
    return { ...file, seconds, createdAt: new Date().toISOString(), source: options.source };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

// A take's file on this machine (for cutting parts of it).
export async function takeFile(video: ComfyImage, work: string): Promise<string> {
  const target = path.join(work, "take.mp4");
  await fetchVideo(video, target);
  return target;
}

// An uploaded file saved to a temporary folder (removed by the caller).
export async function savedUpload(file: File, work: string): Promise<string> {
  const name = (file.name || "voice").replace(/[^a-zA-Z0-9_.-]/g, "_").slice(-60);
  const target = path.join(work, name);
  await writeFile(target, Buffer.from(await file.arrayBuffer()));
  return target;
}
