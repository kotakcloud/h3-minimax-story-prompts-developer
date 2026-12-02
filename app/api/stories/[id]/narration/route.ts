import { NextResponse } from "next/server";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { newId } from "@/lib/browser-safe";
import {
  exportEditorKit,
  lineNeedsAudio,
  listVoices,
  mixNarration,
  placeLines,
  readNarration,
  saveNarration,
  speakLines,
  ttsStatus,
  uploadLineAudio,
  type NarrationLine,
} from "@/lib/narration";
import { narrationLines, narratorIds, stripNarratorSegments } from "@/lib/narration-text";
import { writeNarrationLines } from "@/lib/narration-write";
import { readStoryByRef, updateStory } from "@/lib/story-store";
import { storyRevisions, type PromptRevision, type Story } from "@/lib/types";

export const maxDuration = 1800;

type RouteContext = { params: Promise<{ id: string }> };

// The prompt set narration lines come from: the one asked for, else the active one when it has narrator lines, else
// the newest set that has them (a "no narrator" copy is usually the active one).
function sourceRevision(story: Story, revisionId?: string): PromptRevision | null {
  const ids = narratorIds(story.characters);
  const revisions = storyRevisions(story);
  if (revisionId) return revisions.find((revision) => revision.id === revisionId) || null;
  const active = revisions.find((revision) => revision.id === story.activeRevisionId);
  if (active && narrationLines(active.segments, ids).length) return active;
  return [...revisions].reverse().find((revision) => narrationLines(revision.segments, ids).length) || active || null;
}

async function overview(story: Story) {
  const narration = await readNarration(story.id);
  const ids = narratorIds(story.characters);
  const source = sourceRevision(story);
  return {
    storyId: story.id,
    code: story.code,
    narration: {
      ...narration,
      lines: narration.lines.map((line) => ({ ...line, needsAudio: lineNeedsAudio(line, narration) })),
    },
    voices: await listVoices(),
    narratorIds: ids,
    inPrompts: {
      revisionId: source?.id || null,
      active: source?.id === story.activeRevisionId,
      lines: source ? narrationLines(source.segments, ids).length : 0,
      activeLines: narrationLines(story.segments, ids).length,
    },
    status: await ttsStatus(),
  };
}

// GET: the story's narration, the voice library, how many narrator lines the prompts have, and whether the TTS
// engines are up.
export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  const story = await readStoryByRef(id);
  if (!story) return NextResponse.json({ error: "Story not found." }, { status: 404 });
  return NextResponse.json(await overview(story));
}

// POST JSON { action, … }:
//   save   { voiceId?, engine?, speed?, duck?, gain?, gap?, lines? }        settings and lines
//   pull   { revisionId?, append? }   lines from the narrator's lines in the prompts (replaces the list unless append)
//   write  { language, instructions?, append? }   lines written by AI for prompts without narration
//   speak  { ids?, force? }           TTS for lines that need audio (or the ids)
//   place  { runId }                  where each line would play on a take (no files written)
//   mix    { runId }                  the take with the narration mixed in
//   kit    { runId }                  files for an outside editor (take, line WAVs, SRT, placement.json) -> {folder, …}
//   strip  { revisionId? }            a new active prompt set without the narrator's lines (H3 then renders none)
// POST multipart { lineId, file }: a recording of one line made by hand.
export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;
  const story = await readStoryByRef(id);
  if (!story) return NextResponse.json({ error: "Story not found." }, { status: 404 });
  try {
    if ((request.headers.get("content-type") || "").includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      const lineId = String(form.get("lineId") || "");
      if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Choose an audio file." }, { status: 400 });
      if (file.size > 100 * 1024 * 1024) return NextResponse.json({ error: "The file is over 100 MB." }, { status: 400 });
      const work = await mkdtemp(path.join(os.tmpdir(), "h3-narr-up-"));
      try {
        const input = path.join(work, `in${path.extname(file.name).replace(/[^.a-z0-9]/gi, "") || ".wav"}`);
        await writeFile(input, Buffer.from(await file.arrayBuffer()));
        await uploadLineAudio(story.id, lineId, input);
      } finally {
        await rm(work, { recursive: true, force: true });
      }
      return NextResponse.json(await overview(story));
    }

    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action || "");
    const current = await readNarration(story.id);

    if (action === "save") {
      await saveNarration(story.id, body as never);
      return NextResponse.json(await overview(story));
    }

    if (action === "pull" || action === "write") {
      let fresh: Omit<NarrationLine, "id">[];
      if (action === "pull") {
        const revision = sourceRevision(story, typeof body.revisionId === "string" ? body.revisionId : undefined);
        fresh = revision ? narrationLines(revision.segments, narratorIds(story.characters)) : [];
        if (!fresh.length) {
          return NextResponse.json(
            { error: "The prompts have no narrator lines (a voice-only narrator character speaking <d> lines). Use Write with AI or add lines by hand." },
            { status: 400 },
          );
        }
      } else {
        const language = String(body.language || "").trim();
        if (!/^[\p{L} ()-]{2,40}$/u.test(language)) return NextResponse.json({ error: "Name the language, e.g. Hindi." }, { status: 400 });
        fresh = await writeNarrationLines(story, { language, instructions: String(body.instructions || "") });
      }
      const lines = [
        ...(body.append ? current.lines : []),
        ...fresh.map((line, index) => ({ ...line, id: `n${newId().slice(0, 8)}${index}` })),
      ];
      await saveNarration(story.id, { lines });
      return NextResponse.json(await overview(story));
    }

    if (action === "speak") {
      const ids = Array.isArray(body.ids) ? body.ids.map(String) : undefined;
      const result = await speakLines(story.id, { ids, force: body.force === true });
      return NextResponse.json({ ...(await overview(story)), spoken: result.spoken });
    }

    if (action === "place") {
      const take = story.videos.find((item) => item.id === body.runId);
      if (!take) return NextResponse.json({ error: "No such take." }, { status: 404 });
      return NextResponse.json(await placeLines(story, take, current));
    }

    if (action === "mix") {
      const mix = await mixNarration(story, String(body.runId || ""));
      return NextResponse.json({ ...(await overview(story)), mix });
    }

    if (action === "kit") {
      return NextResponse.json(await exportEditorKit(story, String(body.runId || "")));
    }

    if (action === "strip") {
      const revision = sourceRevision(story, typeof body.revisionId === "string" ? body.revisionId : undefined);
      const ids = narratorIds(story.characters);
      if (!revision || !ids.length) {
        return NextResponse.json({ error: "No narrator to take out (the story needs a voice-only narrator character with lines)." }, { status: 400 });
      }
      const stripped = stripNarratorSegments(revision.segments, ids);
      if (!stripped.removed) return NextResponse.json({ error: "That prompt set has no narrator lines." }, { status: 400 });
      const prior = storyRevisions(story);
      const next: PromptRevision = {
        id: newId(),
        createdAt: new Date().toISOString(),
        segments: stripped.segments,
        ...(revision.promptStyle ? { promptStyle: revision.promptStyle } : {}),
        ...(revision.language ? { language: revision.language } : {}),
        variant: "no narrator",
      };
      const saved = await updateStory(story.id, {
        segments: stripped.segments,
        promptRevisions: [...prior, next],
        activeRevisionId: next.id,
        promptsReviewed: false,
        baseUpdatedAt: story.updatedAt,
      } as Partial<Story>);
      return NextResponse.json({ revisionId: next.id, removed: stripped.removed, leftover: stripped.leftover, updatedAt: saved?.updatedAt });
    }

    return NextResponse.json({ error: `Unknown action: ${action || "(none)"}` }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Narration failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
