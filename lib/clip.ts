import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";

// The longest part one download may cut (keeps a request bounded).
export const MAX_CLIP_SECONDS = 600;

// Cuts start..end (seconds) out of a video this app serves (an /api/ address on this server) and returns it as an MP4.
// The video is re-encoded, so the clip starts on the frame asked for (not on the nearest keyframe). The source is copied
// into a temporary folder for the cut and removed afterwards.
export async function cutClip(source: URL, start: number, end: number): Promise<Buffer> {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
    throw new Error("The clip's start and end are not valid.");
  }
  const seconds = end - start;
  if (seconds > MAX_CLIP_SECONDS) throw new Error(`A clip can be ${MAX_CLIP_SECONDS / 60} minutes at most.`);

  const dir = await mkdtemp(path.join(os.tmpdir(), "h3-clip-"));
  try {
    const input = path.join(dir, "source.mp4");
    const output = path.join(dir, "clip.mp4");
    const response = await fetch(source);
    if (!response.ok) throw new Error(`The video could not be read (${response.status}).`);
    await writeFile(input, Buffer.from(await response.arrayBuffer()));
    await run(
      FFMPEG,
      [
        "-y", "-v", "error", "-ss", start.toFixed(3), "-i", input, "-t", seconds.toFixed(3),
        "-map", "0:v:0", "-map", "0:a?",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", output,
      ],
      { maxBuffer: 16 * 1024 * 1024 },
    );
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
