import { NextResponse } from "next/server";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fetchVideo } from "@/lib/join";
import { addVoice, deleteVoice, listVoices, updateVoice } from "@/lib/narration";
import { sourceFile } from "@/lib/segment-clips";
import { readStoryByRef } from "@/lib/story-store";

export const maxDuration = 300;

// GET: the narrator voice library (shared by every story, so a series keeps one narrator).
export async function GET() {
  return NextResponse.json({ voices: await listVoices() });
}

// POST multipart { name, language, text?, start?, end?, file } — a voice from a recording.
// POST JSON { name, language, text?, story, sample: "S3" } — from a character's voice sample of a story, or
//      { name, language, text?, story, runId, start, end } — from seconds of a take.
// text: what the recording says (Whisper writes it when missing; check it, the engines follow it closely).
export async function POST(request: Request) {
  const work = await mkdtemp(path.join(os.tmpdir(), "h3-narr-voice-"));
  try {
    let fields: Record<string, unknown>;
    let input = "";
    let source = "";
    if ((request.headers.get("content-type") || "").includes("multipart/form-data")) {
      const form = await request.formData();
      fields = Object.fromEntries([...form.entries()].filter(([, value]) => typeof value === "string"));
      const file = form.get("file");
      if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Choose an audio or video file." }, { status: 400 });
      if (file.size > 200 * 1024 * 1024) return NextResponse.json({ error: "The file is over 200 MB." }, { status: 400 });
      input = path.join(work, `in${path.extname(file.name).replace(/[^.a-z0-9]/gi, "") || ".wav"}`);
      await writeFile(input, Buffer.from(await file.arrayBuffer()));
      source = `upload: ${file.name}`.slice(0, 160);
    } else {
      fields = (await request.json()) as Record<string, unknown>;
      const story = await readStoryByRef(String(fields.story || ""));
      if (!story) return NextResponse.json({ error: "Story not found." }, { status: 404 });
      if (typeof fields.sample === "string") {
        const sample = story.voiceSamples?.[fields.sample];
        if (!sample) return NextResponse.json({ error: `Story #${story.code} has no voice sample for ${fields.sample}.` }, { status: 400 });
        input = path.join(work, `sample${path.extname(sample.filename) || ".wav"}`);
        await fetchVideo(sample, input);
        source = `voice sample ${fields.sample} of #${story.code}`;
      } else {
        const take = story.videos.find((item) => item.id === fields.runId);
        if (!take?.video) return NextResponse.json({ error: "No such finished take." }, { status: 400 });
        input = await sourceFile(story.id, take.id, take.video);
        source = `take of #${story.code} · ${Number(fields.start).toFixed(1)}–${Number(fields.end).toFixed(1)} s`;
      }
    }
    const start = Number(fields.start);
    const end = Number(fields.end);
    const voice = await addVoice({
      name: String(fields.name || ""),
      language: String(fields.language || "Hindi"),
      text: typeof fields.text === "string" ? fields.text : undefined,
      input,
      ...(Number.isFinite(start) && start >= 0 ? { start } : {}),
      ...(Number.isFinite(end) && end > 0 ? { end } : {}),
      source,
    });
    return NextResponse.json({ voice, voices: await listVoices() });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not add the voice.";
    return NextResponse.json({ error: message }, { status: 500 });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

// PATCH { id, name?, text?, language? }
export async function PATCH(request: Request) {
  try {
    const body = (await request.json()) as { id?: string; name?: string; text?: string; language?: string };
    const voice = await updateVoice(String(body.id || ""), body);
    return NextResponse.json({ voice, voices: await listVoices() });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save the voice." }, { status: 500 });
  }
}

// DELETE ?id=…
export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get("id") || "";
  await deleteVoice(id);
  return NextResponse.json({ voices: await listVoices() });
}
