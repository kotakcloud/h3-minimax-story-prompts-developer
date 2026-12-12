import { NextResponse } from "next/server";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { segmentClip } from "@/lib/segment-clips";
import { makeVoiceSample, savedUpload, takeFile, type VoiceRange } from "@/lib/voice-samples";

export const maxDuration = 300;

const ID = /^[a-zA-Z0-9_-]+$/;

function ranges(value: unknown): VoiceRange[] {
  return (Array.isArray(value) ? value : [])
    .map((item) => ({ start: Number((item as VoiceRange)?.start), end: Number((item as VoiceRange)?.end) }))
    .filter((range) => Number.isFinite(range.start) && Number.isFinite(range.end) && range.end > range.start && range.end - range.start <= 60);
}

function video(value: unknown) {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const filename = String(raw.filename || "");
  const subfolder = String(raw.subfolder || "");
  if (!filename || /[\\/]/.test(filename) || subfolder.includes("..")) return null;
  return { filename, subfolder, type: raw.type === "input" || raw.type === "temp" ? String(raw.type) : "output" };
}

// A voice sample for one character (stored in ComfyUI's input folder; the client keeps it on story.voiceSamples).
// JSON { storyId, characterId, separate, source, clip: { runId, video, durations, index }, ranges } — parts of a
//   Segment studio clip (ranges in seconds from the clip's start), or { …, take: { video }, ranges } — parts of a take.
// multipart: storyId, characterId, separate ("1"), file — an uploaded recording (its first 15 s).
export async function POST(request: Request) {
  const work = await mkdtemp(path.join(os.tmpdir(), "h3-voice-in-"));
  try {
    let storyId = "";
    let projectId = "";
    let characterId = "";
    let separate = true;
    let source = "";
    let input = "";
    let parts: VoiceRange[] = [];
    if ((request.headers.get("content-type") || "").includes("multipart/form-data")) {
      const form = await request.formData();
      storyId = String(form.get("storyId") || "");
      projectId = String(form.get("projectId") || "");
      characterId = String(form.get("characterId") || "");
      separate = form.get("separate") === "1";
      const file = form.get("file");
      if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Choose an audio or video file." }, { status: 400 });
      if (file.size > 200 * 1024 * 1024) return NextResponse.json({ error: "The file is over 200 MB." }, { status: 400 });
      input = await savedUpload(file, work);
      source = `upload: ${file.name}`.slice(0, 160);
    } else {
      const body = (await request.json()) as Record<string, unknown>;
      storyId = String(body.storyId || "");
      characterId = String(body.characterId || "");
      separate = body.separate !== false;
      source = String(body.source || "").slice(0, 160);
      parts = ranges(body.ranges);
      const clip = (body.clip && typeof body.clip === "object" ? body.clip : null) as Record<string, unknown> | null;
      const take = (body.take && typeof body.take === "object" ? body.take : null) as Record<string, unknown> | null;
      if (clip) {
        const clipVideo = video(clip.video);
        const durations = Array.isArray(clip.durations) ? clip.durations.map(Number) : [];
        const index = Number(clip.index);
        if (!clipVideo || !ID.test(String(clip.runId || "")) || !durations.length || durations.some((value) => !(value > 0)) || !Number.isInteger(index)) {
          return NextResponse.json({ error: "Invalid clip." }, { status: 400 });
        }
        input = await segmentClip(storyId, String(clip.runId), clipVideo, durations, index);
      } else if (take) {
        const takeVideo = video(take.video);
        if (!takeVideo) return NextResponse.json({ error: "Invalid take." }, { status: 400 });
        input = await takeFile(takeVideo, work);
      } else {
        return NextResponse.json({ error: "Give a clip, a take or a file." }, { status: 400 });
      }
      if (!parts.length) return NextResponse.json({ error: "Give the seconds to use (start and end)." }, { status: 400 });
    }
    // A project's character card (project cast list): its file is kept under the project, not a story.
    if (!storyId && projectId) storyId = `project-${projectId}`;
    if (!ID.test(storyId) || !/^S\d+$/i.test(characterId)) {
      return NextResponse.json({ error: "Missing story or character." }, { status: 400 });
    }
    const sample = await makeVoiceSample({ storyId, characterId, input, ranges: parts, separate, source });
    return NextResponse.json({ sample });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not make the voice sample.";
    return NextResponse.json({ error: message.slice(0, 600) }, { status: 500 });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
