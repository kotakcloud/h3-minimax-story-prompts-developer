import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { probe } from "./compare";
import { segmentBounds, sourceFile } from "./segment-clips";
import type { Story, VideoRun } from "./types";

// Narration as its own voice-over track (Video step › Narration): the narrator's lines are spoken by a TTS engine in a
// narrator voice from the shared voice library, placed on a take at their segment's real start, and mixed over the
// take's own sound, which dips under each line. H3 then renders the story without the narrator (a prompt set made by
// "Prompts without narrator", lib/narration-text.ts), so the voice stays the same across segments and can be changed
// without a new render.
//
// Engines, both in the local TTS service (my\indic-tts, port 49430, its own Python): IndicF5 for Hindi, Gujarati and 9
// more Indian languages, Qwen3-TTS 1.7B Base for English and other languages. Both clone the narrator voice's recording.
//
// Files: data/narration/voices/ (the voice library), data/narration/<story id>/narration.json, lines/*.wav (one per
// line) and mixes/<take id>.mp4 (+ .narration.wav, the narration alone for an outside editor, and .srt subtitles).

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
export const INDIC_TTS_URL = (process.env.INDIC_TTS_URL || "http://127.0.0.1:49430").replace(/\/+$/, "");

const root = () => path.join(process.cwd(), "data", "narration");
const voicesDir = () => path.join(root(), "voices");
const storyDir = (storyId: string) => path.join(root(), safeId(storyId, "story id"));

export const NARRATION_ENGINES = ["auto", "indicf5", "qwen"] as const;
export type NarrationEngine = (typeof NARRATION_ENGINES)[number];
export type SpeechEngine = Exclude<NarrationEngine, "auto">;

// IndicF5's languages, with the codes Whisper uses.
const INDIC: Record<string, string> = {
  assamese: "as", bengali: "bn", bangla: "bn", gujarati: "gu", hindi: "hi", kannada: "kn", malayalam: "ml",
  marathi: "mr", odia: "or", oriya: "or", punjabi: "pa", tamil: "ta", telugu: "te",
};
const QWEN_LANGUAGES = ["Chinese", "English", "Japanese", "Korean", "French", "German", "Spanish", "Portuguese", "Russian", "Italian"];

export type NarratorVoice = {
  id: string;
  name: string;
  // WAV in data/narration/voices/.
  file: string;
  // What the recording says (the engines need it; Whisper writes it when none is given).
  text: string;
  language: string;
  seconds: number;
  source: string;
  createdAt: string;
};

export type NarrationAudio = {
  file: string;
  seconds: number;
  // What it was made from; a line whose text, voice or speed changed since needs new audio.
  text: string;
  voiceId: string;
  speed: number;
  engine: SpeechEngine;
  createdAt: string;
  // Recorded by hand instead of spoken by an engine.
  uploaded?: boolean;
};

export type NarrationLine = {
  id: string;
  // 1-based segment of the story the line plays in, and the seconds after that segment starts.
  segment: number;
  at: number;
  text: string;
  language: string;
  audio?: NarrationAudio;
};

export type PlacedLine = { id: string; segment: number; start: number; end: number; pushed: number };

export type NarrationMix = {
  runId: string;
  file: string;
  createdAt: string;
  duration: number;
  placed: PlacedLine[];
  // Lines whose segment the take does not have, or that have no audio yet.
  skipped: { id: string; why: string }[];
  // Seconds of the last frame held at the end so the narration can finish.
  extended: number;
};

export type StoryNarration = {
  voiceId: string;
  engine: NarrationEngine;
  // Speaking pace (1 = natural).
  speed: number;
  // How far the take's own sound dips under the narration, in dB (0 = not at all).
  duck: number;
  // Narration loudness change, in dB.
  gain: number;
  // Shortest pause between two lines when one would otherwise start before the last ended.
  gap: number;
  lines: NarrationLine[];
  mixes: NarrationMix[];
  updatedAt: string;
};

export const DEFAULT_NARRATION: StoryNarration = {
  voiceId: "",
  engine: "auto",
  speed: 1,
  duck: 10,
  gain: 0,
  gap: 0.25,
  lines: [],
  mixes: [],
  updatedAt: "",
};

function safeId(value: string, what: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(value)) throw new Error(`Invalid ${what}.`);
  return value;
}

const clamp = (value: unknown, min: number, max: number, fallback: number) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};

const stamp = () => new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);

export function languageCode(language: string): string | null {
  const key = language.trim().toLowerCase();
  if (INDIC[key]) return INDIC[key];
  if (key === "english") return "en";
  return null;
}

// Which engine speaks a line: IndicF5 for Indian languages, Qwen3-TTS for the rest (unless the story picks one).
export function engineFor(language: string, choice: NarrationEngine): SpeechEngine {
  if (choice !== "auto") return choice;
  return INDIC[language.trim().toLowerCase()] ? "indicf5" : "qwen";
}

export function lineNeedsAudio(line: NarrationLine, narration: Pick<StoryNarration, "voiceId" | "speed">): boolean {
  const audio = line.audio;
  if (!audio) return true;
  if (audio.uploaded) return audio.text !== line.text;
  return audio.text !== line.text || audio.voiceId !== narration.voiceId || audio.speed !== narration.speed;
}

// ---------- the voice library ----------

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

async function writeJson(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
  await writeFile(temp, JSON.stringify(value, null, 2));
  await rename(temp, file);
}

export async function listVoices(): Promise<NarratorVoice[]> {
  return readJson<NarratorVoice[]>(path.join(voicesDir(), "voices.json"), []);
}

export function voiceFile(voice: NarratorVoice): string {
  return path.join(voicesDir(), voice.file);
}

async function transcribe(file: string, language: string): Promise<string> {
  const data = await ttsService<{ text: string }>("/transcribe", { audio: file, language: languageCode(language) });
  return data.text.trim();
}

// A narrator voice from a recording (an upload, a take, a voice sample): the part from start to end (at most 12 s),
// mono, edges trimmed, one loudness. Without `text`, Whisper (in the Indic TTS service) writes what it says.
export async function addVoice(options: {
  name: string;
  input: string;
  start?: number;
  end?: number;
  text?: string;
  language: string;
  source: string;
}): Promise<NarratorVoice> {
  const name = options.name.trim().slice(0, 60) || "Narrator";
  const id = `v${stamp()}${randomUUID().slice(0, 4)}`;
  const file = `${id}.wav`;
  await mkdir(voicesDir(), { recursive: true });
  const target = path.join(voicesDir(), file);
  const range = [
    ...(options.start && options.start > 0 ? ["-ss", options.start.toFixed(3)] : []),
    ...(options.end && options.end > (options.start || 0) ? ["-to", options.end.toFixed(3)] : []),
  ];
  await run(FFMPEG, [
    "-y", "-v", "error", ...range, "-i", options.input, "-vn",
    "-af", "silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,loudnorm=I=-20:TP=-2",
    "-ac", "1", "-ar", "24000", "-t", "12", target,
  ]);
  const seconds = Math.round((await probe(target)).duration * 10) / 10;
  if (seconds < 2) {
    await rm(target, { force: true });
    throw new Error("The voice recording is shorter than 2 s; give 4-12 s of clear speech.");
  }
  const text = options.text?.trim() || (await transcribe(target, options.language));
  const voice: NarratorVoice = {
    id, name, file, text, language: options.language, seconds, source: options.source, createdAt: new Date().toISOString(),
  };
  await writeJson(path.join(voicesDir(), "voices.json"), [...(await listVoices()), voice]);
  return voice;
}

export async function updateVoice(id: string, patch: { name?: string; text?: string; language?: string }): Promise<NarratorVoice> {
  const voices = await listVoices();
  const voice = voices.find((item) => item.id === id);
  if (!voice) throw new Error("No such narrator voice.");
  if (typeof patch.name === "string" && patch.name.trim()) voice.name = patch.name.trim().slice(0, 60);
  if (typeof patch.text === "string" && patch.text.trim()) voice.text = patch.text.trim();
  if (typeof patch.language === "string") voice.language = patch.language.trim();
  await writeJson(path.join(voicesDir(), "voices.json"), voices);
  return voice;
}

export async function deleteVoice(id: string): Promise<void> {
  const voices = await listVoices();
  const voice = voices.find((item) => item.id === id);
  if (!voice) return;
  await writeJson(path.join(voicesDir(), "voices.json"), voices.filter((item) => item.id !== id));
  await rm(voiceFile(voice), { force: true });
}

// ---------- a story's narration ----------

function cleanLine(raw: Partial<NarrationLine>, index: number): NarrationLine | null {
  const text = String(raw.text ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  return {
    id: typeof raw.id === "string" && /^[a-zA-Z0-9_-]{1,40}$/.test(raw.id) ? raw.id : `n${stamp()}${index}`,
    segment: Math.round(clamp(raw.segment, 1, 999, 1)),
    at: Math.round(clamp(raw.at, 0, 60, 0.5) * 100) / 100,
    text: text.slice(0, 600),
    language: String(raw.language ?? "").trim().slice(0, 30),
    ...(raw.audio ? { audio: raw.audio } : {}),
  };
}

export async function readNarration(storyId: string): Promise<StoryNarration> {
  const saved = await readJson<Partial<StoryNarration>>(path.join(storyDir(storyId), "narration.json"), {});
  return { ...DEFAULT_NARRATION, ...saved, lines: saved.lines || [], mixes: saved.mixes || [] };
}

async function writeNarration(storyId: string, narration: StoryNarration): Promise<StoryNarration> {
  const next = { ...narration, updatedAt: new Date().toISOString() };
  await writeJson(path.join(storyDir(storyId), "narration.json"), next);
  return next;
}

// One writer at a time per story (the page saves while lines are being spoken).
const queues = new Map<string, Promise<unknown>>();
function serial<T>(storyId: string, job: () => Promise<T>): Promise<T> {
  const previous = queues.get(storyId) || Promise.resolve();
  const next = previous.catch(() => undefined).then(job);
  queues.set(storyId, next);
  return next.finally(() => {
    if (queues.get(storyId) === next) queues.delete(storyId);
  });
}

// Settings and lines from the page or an AI tool. A line keeps its audio while its id stays (the audio is then marked
// out of date by lineNeedsAudio when its text changed).
export function saveNarration(storyId: string, patch: Partial<StoryNarration>): Promise<StoryNarration> {
  return serial(storyId, async () => {
    const current = await readNarration(storyId);
    const next: StoryNarration = { ...current };
    if (typeof patch.voiceId === "string") next.voiceId = patch.voiceId;
    if (NARRATION_ENGINES.includes(patch.engine as NarrationEngine)) next.engine = patch.engine as NarrationEngine;
    if (patch.speed !== undefined) next.speed = Math.round(clamp(patch.speed, 0.7, 1.4, 1) * 100) / 100;
    if (patch.duck !== undefined) next.duck = clamp(patch.duck, 0, 30, 10);
    if (patch.gain !== undefined) next.gain = clamp(patch.gain, -12, 12, 0);
    if (patch.gap !== undefined) next.gap = clamp(patch.gap, 0, 2, 0.25);
    if (Array.isArray(patch.lines)) {
      const audioById = new Map(current.lines.map((line) => [line.id, line.audio]));
      const lines = patch.lines
        .map((line, index) => cleanLine({ ...line, audio: audioById.get(String(line.id)) }, index))
        .filter((line): line is NarrationLine => Boolean(line))
        .sort((a, b) => a.segment - b.segment || a.at - b.at);
      // Audio files of lines that are gone.
      const kept = new Set(lines.map((line) => line.audio?.file).filter(Boolean));
      for (const line of current.lines) {
        if (line.audio && !kept.has(line.audio.file)) await rm(path.join(storyDir(storyId), "lines", line.audio.file), { force: true });
      }
      next.lines = lines;
    }
    return writeNarration(storyId, next);
  });
}

// ---------- speaking the lines ----------

async function ttsService<T>(route: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${INDIC_TTS_URL}${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(`The Indic TTS service is not running at ${INDIC_TTS_URL}. Start it: my\\indic-tts\\start.ps1.`);
  }
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(`Indic TTS: ${data.error || response.status}`);
  return data;
}

// The TTS service runs both engines (IndicF5 and Qwen3-TTS).
export async function ttsStatus(): Promise<{ ok: boolean; engines?: string[]; loaded?: string | null; busy?: boolean; error?: string }> {
  return fetch(`${INDIC_TTS_URL}/health`, { signal: AbortSignal.timeout(3000) })
    .then(async (response) => ({ ok: response.ok, ...((await response.json()) as { engines?: string[]; loaded?: string | null; busy?: boolean }) }))
    .catch(() => ({ ok: false, error: `not running at ${INDIC_TTS_URL}` }));
}

// One loudness, trimmed edges, mono 48 kHz; `tempo` changes the pace without changing the pitch.
async function finishLine(input: string, output: string, tempo: number) {
  const filters = [
    "silenceremove=start_periods=1:start_threshold=-45dB",
    "areverse",
    "silenceremove=start_periods=1:start_threshold=-45dB",
    "areverse",
    ...(Math.abs(tempo - 1) > 0.01 ? [`atempo=${tempo.toFixed(3)}`] : []),
    "loudnorm=I=-18:TP=-2",
  ];
  await run(FFMPEG, ["-y", "-v", "error", "-i", input, "-af", filters.join(","), "-ac", "1", "-ar", "48000", output]);
}

// Speaks the lines that need audio (or `ids`, or every line with `force`), one after another. Each finished line is
// saved at once, so a page polling the narration sees them arrive.
export async function speakLines(storyId: string, options: { ids?: string[]; force?: boolean; seed?: number } = {}) {
  const narration = await readNarration(storyId);
  const voice = (await listVoices()).find((item) => item.id === narration.voiceId);
  if (!voice) throw new Error("Pick a narrator voice first (or add one to the voice library).");
  const targets = narration.lines.filter((line) =>
    options.ids?.length ? options.ids.includes(line.id) : options.force || lineNeedsAudio(line, narration),
  );
  const done: { id: string; seconds: number; engine: SpeechEngine; took: number }[] = [];
  for (const line of targets) {
    const started = Date.now();
    const engine = engineFor(line.language || voice.language, narration.engine);
    const name = `${line.id}-${stamp()}.wav`;
    const target = path.join(storyDir(storyId), "lines", name);
    await mkdir(path.dirname(target), { recursive: true });
    const raw = path.join(os.tmpdir(), `h3-narr-${randomUUID()}.wav`);
    try {
      if (engine === "indicf5") {
        await ttsService("/tts", {
          text: line.text,
          ref_audio: voiceFile(voice),
          ref_text: voice.text,
          language: languageCode(voice.language),
          speed: narration.speed,
          seed: options.seed ?? 7,
          out: raw,
        });
        await finishLine(raw, target, 1);
      } else {
        await ttsService("/tts", {
          engine: "qwen",
          text: line.text,
          ref_audio: voiceFile(voice),
          ref_text: voice.text,
          qwen_language: QWEN_LANGUAGES.find((name) => name.toLowerCase() === (line.language || voice.language).trim().toLowerCase()) || "Auto",
          speed: narration.speed,
          seed: options.seed ?? 7,
          out: raw,
        });
        await finishLine(raw, target, 1);
      }
    } finally {
      await rm(raw, { force: true });
    }
    const seconds = Math.round((await probe(target)).duration * 100) / 100;
    const audio: NarrationAudio = {
      file: name, seconds, text: line.text, voiceId: voice.id, speed: narration.speed, engine, createdAt: new Date().toISOString(),
    };
    await setLineAudio(storyId, line.id, audio);
    done.push({ id: line.id, seconds, engine, took: Math.round((Date.now() - started) / 100) / 10 });
  }
  return { spoken: done, narration: await readNarration(storyId) };
}

function setLineAudio(storyId: string, lineId: string, audio: NarrationAudio) {
  return serial(storyId, async () => {
    const current = await readNarration(storyId);
    const line = current.lines.find((item) => item.id === lineId);
    if (!line) {
      await rm(path.join(storyDir(storyId), "lines", audio.file), { force: true });
      return current;
    }
    if (line.audio && line.audio.file !== audio.file) await rm(path.join(storyDir(storyId), "lines", line.audio.file), { force: true });
    line.audio = audio;
    return writeNarration(storyId, current);
  });
}

// A line recorded by hand (any audio or video file): used as it is, apart from trimming and loudness.
export async function uploadLineAudio(storyId: string, lineId: string, input: string) {
  const narration = await readNarration(storyId);
  const line = narration.lines.find((item) => item.id === lineId);
  if (!line) throw new Error("No such narration line.");
  const name = `${line.id}-${stamp()}-rec.wav`;
  const target = path.join(storyDir(storyId), "lines", name);
  await mkdir(path.dirname(target), { recursive: true });
  await finishLine(input, target, 1);
  const seconds = Math.round((await probe(target)).duration * 100) / 100;
  return setLineAudio(storyId, lineId, {
    file: name, seconds, text: line.text, voiceId: "", speed: 1, engine: "indicf5", createdAt: new Date().toISOString(), uploaded: true,
  });
}

// Files for an outside editor (OpenReel, CapCut, DaVinci…): the take, one WAV per placed line (numbered in order),
// the SRT and placement.json (where each line starts, and volume points that dip the take's sound under the lines).
// OpenReel's MCP cannot read local files: the owner drags the folder's files into the project, then an AI places
// them from placement.json (add_track, add_clip at start, add_audio_automation on the take clip, import_srt).
export async function exportEditorKit(story: Story, runId: string) {
  const take = story.videos.find((item) => item.id === runId);
  if (!take || take.status !== "done" || !take.video) throw new Error("Pick a finished take.");
  const narration = await readNarration(story.id);
  const { placed, skipped, total } = await placeLines(story, take, narration);
  if (!placed.length) throw new Error("No narration line can be placed on this take (speak the lines first).");
  const folder = path.join(storyDir(story.id), "kits", `${story.code || story.id}-take-${runId.slice(0, 8)}`);
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  const takeName = `${story.code || "story"}-take.mp4`;
  await copyFile(await sourceFile(story.id, take.id, take.video), path.join(folder, takeName));
  const g = Math.round(Math.pow(10, -narration.duck / 20) * 1000) / 1000;
  const lines = placed.map((item, index) => {
    const line = narration.lines.find((entry) => entry.id === item.id)!;
    return { file: `line${String(index + 1).padStart(2, "0")}-seg${item.segment}.wav`, start: item.start, end: item.end, segment: item.segment, text: line.text, source: line.audio!.file };
  });
  for (const line of lines) await copyFile(lineFile(story.id, line.source), path.join(folder, line.file));
  const duck = narration.duck > 0
    ? lines.flatMap((line) => [
        { time: round(Math.max(0, line.start - 0.3)), value: 1 },
        { time: line.start, value: g },
        { time: line.end, value: g },
        { time: round(line.end + 0.4), value: 1 },
      ])
    : [];
  const srt = lines.map((line, index) => `${index + 1}\n${srtTime(line.start)} --> ${srtTime(line.end)}\n${line.text}\n`).join("\n");
  await writeFile(path.join(folder, "narration.srt"), srt);
  const placement = {
    story: `#${story.code}`,
    take: takeName,
    seconds: round(total),
    narrationGainDb: narration.gain,
    lines: lines.map(({ file, start, end, segment, text }) => ({ file, start, end, segment, text })),
    takeVolumeAutomation: duck,
    steps: [
      "Drag every file of this folder into the editor's project.",
      "Video track: the take at 0 s. Audio track: each line file at its start.",
      "On the take clip: volume automation takeVolumeAutomation (clip seconds, 1 = full).",
      "Subtitles: narration.srt.",
    ],
    skipped,
  };
  await writeFile(path.join(folder, "placement.json"), JSON.stringify(placement, null, 2));
  return { folder, ...placement };
}

export function lineFile(storyId: string, name: string): string {
  if (!/^[a-zA-Z0-9_.-]+\.wav$/.test(name)) throw new Error("Invalid file name.");
  return path.join(storyDir(storyId), "lines", name);
}

export function mixFile(storyId: string, name: string): string {
  if (!/^[a-zA-Z0-9_-]+(\.narration\.wav|\.mp4|\.srt)$/.test(name)) throw new Error("Invalid file name.");
  return path.join(storyDir(storyId), "mixes", name);
}

// ---------- placing the lines on a take ----------

// Where every line plays in a take: its segment's real start (cut points found in the file) + its own offset; a line
// that would start before the previous one ends waits for it (plus `gap`).
export async function placeLines(story: Story, take: VideoRun, narration: StoryNarration) {
  if (!take.video || !take.durations?.length) throw new Error("That take has no finished video with segment lengths.");
  const bounds = await segmentBounds(story.id, take.id, take.video, take.durations);
  const before = take.startedFrom?.segments || 0;
  const first = take.firstSegment || 1;
  const own = take.durations.length - before - (take.continuedInto?.segments || 0);
  const placed: PlacedLine[] = [];
  const skipped: { id: string; why: string }[] = [];
  let lastEnd = -Infinity;
  for (const line of narration.lines) {
    if (!line.audio) {
      skipped.push({ id: line.id, why: "no audio yet" });
      continue;
    }
    const index = before + line.segment - first;
    if (line.segment < first || line.segment - first >= own) {
      skipped.push({ id: line.id, why: `segment ${line.segment} is not in this take` });
      continue;
    }
    const planned = bounds[index] + line.at;
    const start = Math.max(planned, lastEnd + narration.gap);
    const end = start + line.audio.seconds;
    placed.push({ id: line.id, segment: line.segment, start: round(start), end: round(end), pushed: round(start - planned) });
    lastEnd = end;
  }
  const total = bounds[bounds.length - 1];
  return { placed, skipped, total, bounds };
}

const round = (value: number) => Math.round(value * 1000) / 1000;

function srtTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const pad = (value: number, size = 2) => String(value).padStart(size, "0");
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

// The take with the narration mixed in: the take's sound dips by `duck` dB under each line (0.3 s ramps), the
// narration plays over it, and the last frame holds when the narration runs past the end. Also writes the narration
// alone (same length as the result, for an outside editor) and an .srt of the lines.
export async function mixNarration(story: Story, runId: string): Promise<NarrationMix> {
  const take = story.videos.find((item) => item.id === runId);
  if (!take || take.status !== "done" || !take.video) throw new Error("Pick a finished take.");
  const narration = await readNarration(story.id);
  const stale = narration.lines.filter((line) => line.audio && lineNeedsAudio(line, narration));
  if (stale.length) throw new Error(`${stale.length} line(s) changed since they were spoken: speak them again first.`);
  const { placed, skipped, total } = await placeLines(story, take, narration);
  if (!placed.length) throw new Error("No narration line can be placed on this take (speak the lines first).");
  const extended = round(Math.max(0, placed[placed.length - 1].end + 0.6 - total));
  const length = total + extended;
  const source = await sourceFile(story.id, take.id, take.video);
  const info = await probe(source);
  const lines = placed.map((item) => narration.lines.find((line) => line.id === item.id)!);
  const dir = path.join(storyDir(story.id), "mixes");
  await mkdir(dir, { recursive: true });
  const work = path.join(os.tmpdir(), `h3-narr-mix-${randomUUID()}`);
  await mkdir(work, { recursive: true });
  try {
    // The narration alone, the full length of the result.
    const inputs = lines.flatMap((line) => ["-i", lineFile(story.id, line.audio!.file)]);
    const delayed = placed.map((item, index) => {
      const ms = Math.round(item.start * 1000);
      return `[${index}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${ms}|${ms}[n${index}]`;
    });
    const mixLines =
      placed.length === 1
        ? `[n0]anull[nm]`
        : `${placed.map((_, index) => `[n${index}]`).join("")}amix=inputs=${placed.length}:normalize=0:dropout_transition=0[nm]`;
    const narrationWav = path.join(work, "narration.wav");
    await run(FFMPEG, [
      "-y", "-v", "error", ...inputs,
      "-filter_complex", `${delayed.join(";")};${mixLines};[nm]volume=${narration.gain}dB,apad=whole_dur=${length.toFixed(3)},atrim=0:${length.toFixed(3)}[out]`,
      "-map", "[out]", "-c:a", "pcm_s16le", narrationWav,
    ], { maxBuffer: 16 * 1024 * 1024 });

    // The take's sound, dipped under each line: gain 1 - (1 - g) * w(t), w ramping 0→1 over 0.3 s before a line and
    // 1→0 over 0.4 s after it.
    const g = Math.pow(10, -narration.duck / 20);
    const windows = placed.map(
      (item) => `clip((t-${(item.start - 0.3).toFixed(3)})/0.3\\,0\\,1)*clip((${(item.end + 0.4).toFixed(3)}-t)/0.4\\,0\\,1)`,
    );
    const envelope = windows.reduce((acc, w) => (acc ? `max(${acc}\\,${w})` : w), "");
    const takeSound = info.audio
      ? `[0:a]aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${length.toFixed(3)},atrim=0:${length.toFixed(3)}` +
        (narration.duck > 0 ? `,volume=eval=frame:volume=1-${(1 - g).toFixed(4)}*(${envelope})` : "") + `[ta]`
      : `anullsrc=r=48000:cl=stereo,atrim=0:${length.toFixed(3)}[ta]`;
    const video = extended > 0 ? `[0:v]tpad=stop_mode=clone:stop_duration=${extended.toFixed(3)}[vout]` : "";
    const filter = [takeSound, `[1:a]anull[na]`, `[ta][na]amix=inputs=2:normalize=0:duration=first[aout]`, video].filter(Boolean).join(";");
    const out = path.join(work, "mix.mp4");
    await run(FFMPEG, [
      "-y", "-v", "error", "-i", source, "-i", narrationWav,
      "-filter_complex", filter,
      "-map", extended > 0 ? "[vout]" : "0:v", "-map", "[aout]",
      ...(extended > 0 ? ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p"] : ["-c:v", "copy"]),
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out,
    ], { maxBuffer: 16 * 1024 * 1024 });

    const srt = placed
      .map((item, index) => `${index + 1}\n${srtTime(item.start)} --> ${srtTime(item.end)}\n${lines[index].text}\n`)
      .join("\n");
    await copyFile(out, mixFile(story.id, `${runId}.mp4`));
    await copyFile(narrationWav, mixFile(story.id, `${runId}.narration.wav`));
    await writeFile(mixFile(story.id, `${runId}.srt`), srt);
    const duration = round((await probe(mixFile(story.id, `${runId}.mp4`))).duration);
    const mix: NarrationMix = { runId, file: `${runId}.mp4`, createdAt: new Date().toISOString(), duration, placed, skipped, extended };
    await serial(story.id, async () => {
      const current = await readNarration(story.id);
      return writeNarration(story.id, { ...current, mixes: [mix, ...current.mixes.filter((item) => item.runId !== runId)] });
    });
    return mix;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
