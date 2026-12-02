import { NextResponse } from "next/server";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { newId } from "@/lib/browser-safe";
import {
  exportEditorKit,
  lineNeedsAudio,
  listVoices,
  mixNarration,
  narrationReviewReport,
  narrationScript,
  placeLines,
  timedLines,
  readNarration,
  saveNarration,
  speakLines,
  ttsStatus,
  uploadLineAudio,
  type NarrationLine,
} from "@/lib/narration";
import { narrationLines, narratorIds, stripNarratorSegments } from "@/lib/narration-text";
import { translateNarrationLines, writeNarrationLines } from "@/lib/narration-write";
import { readStoryByRef, updateStory } from "@/lib/story-store";
import { storyRevisions, type PromptRevision, type Story } from "@/lib/types";

export const maxDuration = 1800;

type RouteContext = { params: Promise<{ id: string }> };

// The prompt set narration lines come from: the one asked for, else the active one when it has narrator lines, else
// the newest set that has them (a "no narrator" copy is usually the active one).
// The active set is read from story.segments: hand edits change those in place, so the saved revision can be older.
function sourceRevision(story: Story, revisionId?: string): PromptRevision | null {
  const ids = narratorIds(story.characters);
  const revisions = storyRevisions(story).map((revision) =>
    revision.id === story.activeRevisionId ? { ...revision, segments: story.segments } : revision,
  );
  if (revisionId) return revisions.find((revision) => revision.id === revisionId) || null;
  const active = revisions.find((revision) => revision.id === story.activeRevisionId);
  if (active && narrationLines(active.segments, ids).length) return active;
  return [...revisions].reverse().find((revision) => narrationLines(revision.segments, ids).length) || active || null;
}

// A new active prompt set: `revisionId` (default the narration source set) without the narrator's lines.
async function stripActive(story: Story, revisionId?: string) {
  const revision = sourceRevision(story, revisionId);
  const ids = narratorIds(story.characters);
  if (!revision || !ids.length) return { error: "No narrator to take out (the story needs a voice-only narrator character with lines)." };
  const stripped = stripNarratorSegments(revision.segments, ids);
  if (!stripped.removed) return { error: "That prompt set has no narrator lines." };
  const next: PromptRevision = {
    id: newId(),
    createdAt: new Date().toISOString(),
    segments: stripped.segments,
    ...(revision.promptStyle ? { promptStyle: revision.promptStyle } : {}),
    ...(revision.language ? { language: revision.language } : {}),
    variant: "no narrator",
  };
  // Hand edits change the active set in place, so its saved copy can be older than story.segments: keep the edited
  // version (with the narrator) as a set of its own first, so nothing is lost. The old set stays as it was, because
  // earlier takes point at it.
  const prior = storyRevisions(story);
  const savedActive = prior.find((item) => item.id === story.activeRevisionId);
  const edited: PromptRevision[] =
    revision.id === story.activeRevisionId && savedActive && JSON.stringify(savedActive.segments) !== JSON.stringify(story.segments)
      ? [{
          id: newId(),
          createdAt: new Date().toISOString(),
          segments: story.segments,
          ...(savedActive.promptStyle ? { promptStyle: savedActive.promptStyle } : {}),
          ...(savedActive.language ? { language: savedActive.language } : {}),
          variant: "edited, with narrator",
        }]
      : [];
  const saved = await updateStory(story.id, {
    segments: stripped.segments,
    promptRevisions: [...prior, ...edited, next],
    activeRevisionId: next.id,
    promptsReviewed: false,
    baseUpdatedAt: story.updatedAt,
  } as Partial<Story>);
  return { revisionId: next.id, removed: stripped.removed, leftover: stripped.leftover, updatedAt: saved?.updatedAt };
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
    narrationOutside: story.narrationOutside === true,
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
//   review { reviewNotes }            the owner's notes on the mixed videos (whole list; lib/narration-review.ts)
//   review_report { runId?, includeFixed? }   those notes as a fix report for an AI -> {runId, markdown, open, fixed}
//                                     (default take: the mix with the most open notes)
//   strip  { revisionId? }            a new active prompt set without the narrator's lines (H3 then renders none)
//   narrator_out                      the active set's narrator lines -> the track (timing, tone), then strip
//   script { runId? }                 the narration script (when, what, tone, max seconds, voice) as Markdown + JSON
//   translate { language, instructions?, runId? }   every line into another language in one AI call (fits each
//                                     line's time; tone and timing kept; the old lines are kept for undo)
//   undo_translation                  puts the lines from before the last translation back
//   upload_line { lineId, path }      a line's audio made outside, by its absolute path on this PC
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
      await saveNarration(story.id, { lines, beforeTranslation: null } as never);
      return NextResponse.json(await overview(story));
    }

    // Every line into another language in one AI call (the whole narration as one text, each line within its time).
    if (action === "translate") {
      const language = String(body.language || "").trim();
      if (!/^[\p{L} ()-]{2,40}$/u.test(language)) return NextResponse.json({ error: "Name the language, e.g. Hindi." }, { status: 400 });
      if (!current.lines.length) return NextResponse.json({ error: "No narration lines to translate." }, { status: 400 });
      const ordered = [...current.lines].sort((a, b) => a.segment - b.segment || a.at - b.at);
      const { lines: timed } = await timedLines(story, ordered, typeof body.runId === "string" && body.runId ? body.runId : undefined);
      const texts = await translateNarrationLines(
        story,
        ordered.map((line) => {
          const time = timed.find((item) => item.id === line.id);
          return { text: line.text, tone: line.tone, segment: line.segment, maxSeconds: time?.maxSeconds ?? 6, shot: time?.shot || "" };
        }),
        { language, instructions: String(body.instructions || "") },
      );
      const from = [...new Set(ordered.map((line) => line.language).filter(Boolean))].join(" + ") || "?";
      await saveNarration(story.id, {
        lines: ordered.map((line, index) => ({ ...line, text: texts[index], language })),
        beforeTranslation: { language: from, lines: ordered, at: new Date().toISOString() },
      });
      return NextResponse.json({ ...(await overview(story)), translated: texts.length, from, to: language });
    }

    if (action === "undo_translation") {
      if (!current.beforeTranslation) return NextResponse.json({ error: "There is no translation to undo." }, { status: 400 });
      await saveNarration(story.id, { lines: current.beforeTranslation.lines, beforeTranslation: null } as never);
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

    // The owner's review notes on the mixed videos (the full list, as the page keeps it).
    if (action === "review") {
      if (!Array.isArray(body.reviewNotes)) return NextResponse.json({ error: "reviewNotes must be a list." }, { status: 400 });
      await saveNarration(story.id, { reviewNotes: body.reviewNotes } as never);
      return NextResponse.json(await overview(story));
    }

    if (action === "review_report") {
      const runId =
        String(body.runId || "") ||
        [...current.mixes].sort(
          (a, b) =>
            current.reviewNotes.filter((note) => note.runId === b.runId && !note.fixed).length -
            current.reviewNotes.filter((note) => note.runId === a.runId && !note.fixed).length,
        )[0]?.runId ||
        "";
      if (!runId) return NextResponse.json({ error: "No mixed video to review yet: mix the narration onto a take first." }, { status: 400 });
      return NextResponse.json({ runId, ...(await narrationReviewReport(story, runId, { includeFixed: body.includeFixed === true })) });
    }

    if (action === "script") {
      return NextResponse.json(await narrationScript(story, typeof body.runId === "string" && body.runId ? body.runId : undefined));
    }

    // A WAV made outside (an AI tool with TTS, a recording) for one line, by its path on this PC.
    if (action === "upload_line") {
      const file = String(body.path || "");
      if (!path.isAbsolute(file) || !/\.(wav|mp3|flac|m4a|ogg|aac)$/i.test(file) || !(await stat(file).catch(() => null))?.isFile()) {
        return NextResponse.json({ error: "Give the absolute path of an audio file (wav, mp3, flac, m4a, ogg) on this PC." }, { status: 400 });
      }
      await uploadLineAudio(story.id, String(body.lineId || ""), file);
      return NextResponse.json(await overview(story));
    }

    if (action === "strip") {
      const result = await stripActive(story, typeof body.revisionId === "string" ? body.revisionId : undefined);
      return NextResponse.json(result, { status: "error" in result ? 400 : 200 });
    }

    // Narration added outside the video: the narrator's lines of the active prompt set become the narration track
    // (timing and tone kept), then a new active prompt set without them (mouths closed while the narration plays).
    if (action === "narrator_out") {
      const ids = narratorIds(story.characters);
      const fresh = narrationLines(story.segments, ids);
      if (!fresh.length) {
        return NextResponse.json({ removed: 0, lines: 0, note: "The active prompt set has no narrator lines: nothing to move." });
      }
      await saveNarration(story.id, { lines: fresh.map((line, index) => ({ ...line, id: `n${newId().slice(0, 8)}${index}` })) });
      const result = await stripActive(story);
      if ("error" in result) return NextResponse.json(result, { status: 400 });
      return NextResponse.json({ ...result, lines: fresh.length });
    }

    return NextResponse.json({ error: `Unknown action: ${action || "(none)"}` }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Narration failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
