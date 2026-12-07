import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { probe } from "./compare";

// Background music under a finished video (the Adhiya recipe, bgm_mix.py): one track per section (sections start at
// chapters), each looped with cross-fades when short and levelled, the sections cross-faded at their boundaries, the
// bed ducked under the video's own dialogue, lowered and faded out at the end. The video stream is copied untouched.

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
export const MUSIC_DIR = process.env.BGM_DIR || "E:\\ml-apps\\ai-assets\\background music";
const AUDIO = /\.(mp3|m4a|wav|ogg|flac|aac)$/i;

export type BgmSection = { start: number; track: string; tempo?: number };
export type BgmOptions = {
  // Bed level before ducking (dialogue is about -19 LUFS).
  lufs?: number;
  // Cross-fade between sections (centred on the boundary) and when a track loops.
  crossfade?: number;
  loopCrossfade?: number;
  // Silent lead-in skipped at the start of each file.
  head?: number;
  // Last seconds of the video where the music is lowered by tailDb, then the final fade.
  tailSeconds?: number;
  tailDb?: number;
  fadeOut?: number;
};

// Music files under the library folder (relative paths), for pickers and AI tools.
export async function listMusic(dir = MUSIC_DIR): Promise<string[]> {
  const found: string[] = [];
  async function walk(folder: string) {
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (AUDIO.test(entry.name)) found.push(path.relative(dir, full));
    }
  }
  await walk(dir);
  return found.sort();
}

export function musicPath(track: string): string {
  const full = path.isAbsolute(track) ? track : path.join(MUSIC_DIR, track);
  if (!AUDIO.test(full)) throw new Error(`${track} is not a music file.`);
  return full;
}

// One section's music: `seconds` long, the track looped with cross-fades as often as needed, levelled.
async function sectionBed(work: string, index: number, track: string, tempo: number, seconds: number, o: Required<BgmOptions>): Promise<string> {
  const file = musicPath(track);
  await stat(file);
  const length = (await probe(file)).duration;
  if (!(length > o.head + o.loopCrossfade + 1)) throw new Error(`${track} is too short.`);
  const usable = (length - o.head) / tempo;
  let copies = 1;
  while (copies * usable - (copies - 1) * o.loopCrossfade < seconds) copies += 1;
  const inputs = Array.from({ length: copies }, () => ["-ss", String(o.head), "-i", file]).flat();
  const chain = Array.from({ length: copies }, (_, c) => `[${c}:a]atempo=${tempo},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[t${c}]`);
  let label = "[t0]";
  for (let c = 1; c < copies; c++) {
    chain.push(`${label}[t${c}]acrossfade=d=${o.loopCrossfade}:c1=tri:c2=tri[l${c}]`);
    label = `[l${c}]`;
  }
  chain.push(`${label}atrim=0:${seconds.toFixed(3)},asetpts=PTS-STARTPTS,loudnorm=I=${o.lufs}:TP=-6:LRA=7,aresample=48000[out]`);
  const out = path.join(work, `bed${index}.wav`);
  await run(FFMPEG, ["-v", "error", "-y", ...inputs, "-filter_complex", chain.join(";"), "-map", "[out]", out], { maxBuffer: 16 * 1024 * 1024 });
  return out;
}

// Mixes the music under `video` into `output`. sections: start seconds (the first is 0) and the track for each.
export async function mixBgm(video: string, output: string, sections: BgmSection[], options: BgmOptions = {}): Promise<{ duration: number }> {
  const o: Required<BgmOptions> = { lufs: -22, crossfade: 6, loopCrossfade: 4, head: 0.8, tailSeconds: 30, tailDb: -5, fadeOut: 6, ...options };
  if (!sections.length) throw new Error("Give at least one music section.");
  const total = (await probe(video)).duration;
  const starts = [...sections].sort((a, b) => a.start - b.start);
  starts[0] = { ...starts[0], start: 0 };
  const work = await mkdtemp(path.join(os.tmpdir(), "h3-bgm-"));
  try {
    const beds: string[] = [];
    for (const [index, section] of starts.entries()) {
      const end = index + 1 < starts.length ? starts[index + 1].start : total;
      // Each inner edge is half a cross-fade longer, so the cross-fade is centred on the boundary.
      const seconds = end - section.start + (index > 0 ? o.crossfade / 2 : 0) + (index + 1 < starts.length ? o.crossfade / 2 : 0);
      beds.push(await sectionBed(work, index, section.track, section.tempo || 1, seconds, o));
    }
    const chain: string[] = [];
    let label = "[1:a]";
    for (let i = 1; i < beds.length; i++) {
      chain.push(`${label}[${i + 1}:a]acrossfade=d=${o.crossfade}:c1=qsin:c2=qsin[s${i}]`);
      label = `[s${i}]`;
    }
    const tailStart = Math.max(0, total - o.tailSeconds);
    const tailGain = Math.pow(10, o.tailDb / 20).toFixed(4);
    chain.push(
      `${label}apad,atrim=0:${total.toFixed(3)},afade=t=in:d=3,` +
        `volume='1-(1-${tailGain})*clip((t-${tailStart.toFixed(3)})/3,0,1)':eval=frame,` +
        `afade=t=out:st=${Math.max(0, total - o.fadeOut).toFixed(3)}:d=${o.fadeOut}[bed]`,
    );
    chain.push("[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asplit=2[voice][key]");
    chain.push("[bed][key]sidechaincompress=threshold=0.06:ratio=6:attack=80:release=900:makeup=1[duck]");
    chain.push("[voice][duck]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.9:level=0[a]");
    await run(
      FFMPEG,
      [
        "-v", "error", "-y", "-i", video,
        ...beds.flatMap((bed) => ["-i", bed]),
        "-filter_complex", chain.join(";"),
        "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
        output,
      ],
      { maxBuffer: 16 * 1024 * 1024 },
    );
    return { duration: (await probe(output)).duration };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
