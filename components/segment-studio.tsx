"use client";

import { Fragment, useMemo, useState } from "react";
import { VideoPlayer } from "@/components/video-player";
import { engineInfo } from "@/lib/engines";
import { parseDialogue } from "@/lib/dialogue";
import { diffLines } from "@/lib/line-diff";
import { segmentTitle } from "@/lib/segment-ids";
import { storyRevisions, type PromptSegment, type Story, type VideoRun } from "@/lib/types";

// Segment studio (Video step): every segment's prompt next to its clip from a take, a per-segment AI update with a
// comment, a re-run of just that segment, a take picked per segment, and Assemble: one video from the picked takes.

export type SegmentTake = {
  run: VideoRun;
  // Position of the segment inside the take (0-based, counting every segment the take rendered).
  index: number;
  // Number of the prompt set the take was made from (1-based), and whether that prompt is still the current one.
  setNumber: number;
  samePrompt: boolean;
  // The prompt this take rendered for the segment.
  prompt: string;
};

const SPOKEN = /<d>[\s\S]*?<\/d>/g;

// A copy of `record` without `key`.
function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const next = { ...record };
  delete next[key];
  return next;
}

function Highlighted({ text }: { text: string }) {
  const parts: { spoken: boolean; text: string }[] = [];
  let last = 0;
  for (const match of text.matchAll(SPOKEN)) {
    if (match.index! > last) parts.push({ spoken: false, text: text.slice(last, match.index) });
    parts.push({ spoken: true, text: match[0] });
    last = match.index! + match[0].length;
  }
  if (last < text.length) parts.push({ spoken: false, text: text.slice(last) });
  return (
    <>
      {parts.map((part, index) =>
        part.spoken ? (
          <span key={index} className="text-yellow-300">
            {part.text}
          </span>
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}

export function takeLabel(take: SegmentTake): string {
  const run = take.run;
  const quality = run.ultraFast ? "ULTRA FAST" : run.devMode ? "DEV" : "FULL";
  return `${engineInfo(run.engine).short} · ${quality} · seed ${run.seed} · set ${take.setNumber} · ${new Date(run.createdAt).toLocaleString()}`;
}

// Every finished take that rendered each segment, newest first (segment id → takes). Takes are matched through the
// prompt set they were made from, so moved or added segments still find theirs.
export function segmentTakes(story: Story): Map<string, SegmentTake[]> {
  const revisions = storyRevisions(story);
  const current = new Map(story.segments.map((segment) => [segment.id, segment.prompt]));
  const map = new Map<string, SegmentTake[]>();
  for (const run of story.videos) {
    if (run.status !== "done" || !run.video || !run.durations?.length) continue;
    const revisionIndex = revisions.findIndex((revision) => revision.id === run.revisionId);
    const revision = revisionIndex >= 0 ? revisions[revisionIndex] : null;
    const segments = revision?.segments || (run.revisionId === story.activeRevisionId ? story.segments : null);
    if (!segments) continue;
    const before = run.startedFrom?.segments || 0;
    const first = run.firstSegment || 1;
    const rendered = run.segmentCount - before - (run.continuedInto?.segments || 0);
    for (let offset = 0; offset < rendered; offset += 1) {
      const segment = segments[first - 1 + offset];
      if (!segment || before + offset >= run.durations.length) continue;
      const list = map.get(segment.id) || [];
      list.push({
        run,
        index: before + offset,
        setNumber: revisionIndex >= 0 ? revisionIndex + 1 : revisions.length,
        samePrompt: current.get(segment.id) === segment.prompt,
        prompt: segment.prompt,
      });
      map.set(segment.id, list);
    }
  }
  for (const list of map.values()) list.sort((a, b) => Date.parse(b.run.createdAt) - Date.parse(a.run.createdAt));
  return map;
}

// The take shown and assembled for a segment: the picked one once it exists and is done (a re-run picks its own take
// when queued), else the newest take made from the current prompt, else the newest take.
export function chosenTake(story: Story, segmentId: string, takes: SegmentTake[]): SegmentTake | null {
  const picked = story.segmentPicks?.[segmentId];
  return takes.find((take) => take.run.id === picked) || takes.find((take) => take.samePrompt) || takes[0] || null;
}

export function clipUrl(story: Story, take: SegmentTake): string {
  const video = take.run.video!;
  return `/api/segments/clip?${new URLSearchParams({
    storyId: story.id,
    runId: take.run.id,
    index: String(take.index),
    durations: (take.run.durations || []).join(","),
    filename: video.filename,
    subfolder: video.subfolder,
    type: video.type,
  })}`;
}

type RerunQuality = "take" | "ultra";

export function SegmentStudio({
  story,
  busy,
  onPreviewUpdate,
  onApplyUpdate,
  onRerun,
  onPick,
  onAssemble,
  onVoiceFromLine,
  voiceWorking = null,
}: {
  story: Story;
  busy: string | null;
  onPreviewUpdate: (comment: string, segmentId: string) => Promise<PromptSegment | null>;
  onApplyUpdate: (segment: PromptSegment) => Promise<void>;
  onRerun: (segmentNumber: number, take: SegmentTake | null, options: { newSeed: boolean; quality: RerunQuality }) => Promise<boolean>;
  onPick: (segmentId: string, runId: string) => void;
  onAssemble: () => Promise<void>;
  // A spoken line of a take (seconds from the clip's start) as that character's voice sample.
  onVoiceFromLine?: (take: SegmentTake, characterId: string, start: number, end: number, text: string) => Promise<void>;
  // Character id a voice sample is being made for.
  voiceWorking?: string | null;
}) {
  const takes = useMemo(() => segmentTakes(story), [story]);
  const [comments, setComments] = useState<Record<string, string>>({});
  const [previews, setPreviews] = useState<Record<string, PromptSegment>>({});
  const [working, setWorking] = useState<string | null>(null);
  const [newSeed, setNewSeed] = useState(true);
  const [quality, setQuality] = useState<RerunQuality>("take");
  const [rerunSent, setRerunSent] = useState<Record<string, boolean>>({});
  const active = story.videos.filter((run) => run.status === "queued" || run.status === "running");
  const covered = story.segments.filter((segment) => (takes.get(segment.id) || []).length > 0).length;

  // Segments a queued or running take is rendering (by position in the current prompt set).
  function inProgress(number: number): VideoRun | null {
    return (
      active.find((run) => {
        if (run.revisionId !== story.activeRevisionId) return false;
        const first = run.firstSegment || 1;
        const rendered = run.segmentCount - (run.startedFrom?.segments || 0) - (run.continuedInto?.segments || 0);
        return number >= first && number < first + rendered;
      }) || null
    );
  }

  async function preview(segment: PromptSegment) {
    const comment = (comments[segment.id] || "").trim();
    if (!comment) return;
    setWorking(`update:${segment.id}`);
    try {
      const updated = await onPreviewUpdate(comment, segment.id);
      if (updated) setPreviews((current) => ({ ...current, [segment.id]: updated }));
    } catch {
      // The workshop shows the error.
    } finally {
      setWorking(null);
    }
  }

  async function accept(segment: PromptSegment) {
    const updated = previews[segment.id];
    if (!updated) return;
    setWorking(`apply:${segment.id}`);
    try {
      await onApplyUpdate(updated);
      setPreviews((current) => without(current, segment.id));
      setComments((current) => without(current, segment.id));
    } finally {
      setWorking(null);
    }
  }

  async function rerun(number: number, segment: PromptSegment, take: SegmentTake | null) {
    setWorking(`rerun:${segment.id}`);
    try {
      if (await onRerun(number, take, { newSeed, quality })) setRerunSent((current) => ({ ...current, [segment.id]: true }));
    } finally {
      setWorking(null);
    }
  }

  return (
    <div className="mb-6 rounded-2xl border border-accent/40 bg-card p-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium uppercase tracking-wider text-muted">Segment studio</h2>
          <p className="mt-1 text-xs text-muted">
            Each segment&apos;s prompt next to its clip. Update a prompt with AI, re-run just that segment, pick the best take per
            segment, then assemble them into one video ({covered} of {story.segments.length} segments have a take).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={newSeed} onChange={(event) => setNewSeed(event.target.checked)} />
            Re-run with a new seed
          </label>
          <label className="flex items-center gap-1.5">
            Quality
            <select
              value={quality}
              onChange={(event) => setQuality(event.target.value as RerunQuality)}
              className="rounded-md border border-line bg-background px-2 py-1 text-xs text-foreground"
            >
              <option value="take">Same as the shown take</option>
              <option value="ultra">Ultra fast check</option>
            </select>
          </label>
          <button
            type="button"
            disabled={covered === 0 || busy === "assemble"}
            onClick={() => void onAssemble()}
            title="One video from the picked take of every segment that has one (listed under Joined videos)"
            className="rounded-full bg-accent px-4 py-1.5 text-xs font-medium text-background disabled:opacity-40"
          >
            {busy === "assemble" ? "Assembling…" : "Assemble picked takes"}
          </button>
        </div>
      </div>

      <ol className="space-y-4">
        {story.segments.map((segment, position) => {
          const number = position + 1;
          const list = takes.get(segment.id) || [];
          const take = chosenTake(story, segment.id, list);
          const running = inProgress(number);
          const updated = previews[segment.id];
          const title = segmentTitle(story.frames, segment.id, `Segment ${number}`);
          return (
            <li key={segment.id} className="rounded-xl border border-line bg-background/40 p-3">
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium text-accent">{number}.</span>
                <span className="font-medium text-foreground">{title}</span>
                <span className="text-muted">· {segment.duration}s</span>
                {running && (
                  <span className="rounded-full border border-amber-400/50 px-2 py-0.5 text-amber-300">
                    {running.status === "queued" ? "Re-run queued" : `Rendering… ${running.segmentsDone}/${running.segmentCount}`}
                  </span>
                )}
                {take && !take.samePrompt && (
                  <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-amber-300" title="The prompt changed after this take">
                    take from an older prompt
                  </span>
                )}
              </div>
              <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <div className="min-w-0 space-y-2">
                  <pre className="max-h-80 overflow-y-auto whitespace-pre-wrap rounded-lg border border-line bg-background p-2 font-mono text-[12px] leading-5 text-foreground/90">
                    <Highlighted text={segment.prompt} />
                  </pre>
                  {updated ? (
                    <div className="space-y-2 rounded-lg border border-accent/40 p-2">
                      <p className="text-xs text-muted">
                        AI update preview{updated.duration !== segment.duration ? ` · ${segment.duration}s → ${updated.duration}s` : ""}
                      </p>
                      <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-5">
                        {diffLines(segment.prompt, updated.prompt)
                          .filter((line) => line.type !== "same")
                          .map((line, index) => (
                            <div key={index} className={line.type === "add" ? "bg-emerald-950/50 text-emerald-200" : "bg-red-950/50 text-red-300"}>
                              {line.type === "add" ? "+ " : "- "}
                              {line.text || " "}
                            </div>
                          ))}
                      </pre>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={working !== null}
                          onClick={() => void accept(segment)}
                          className="rounded-full bg-accent px-3 py-1 text-xs font-medium text-background disabled:opacity-40"
                        >
                          {working === `apply:${segment.id}` ? "Saving…" : "Accept (new prompt set)"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviews((current) => without(current, segment.id))}
                          className="rounded-full border border-line px-3 py-1 text-xs text-muted hover:text-foreground"
                        >
                          Discard
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-start gap-2">
                      <textarea
                        value={comments[segment.id] || ""}
                        onChange={(event) => setComments((current) => ({ ...current, [segment.id]: event.target.value }))}
                        placeholder="What should change in this segment? e.g. Kalu says the whole line, no second ghost, keep the courtyard background"
                        rows={2}
                        className="min-w-0 flex-1 rounded-md border border-line bg-background px-2 py-1 text-xs text-foreground"
                      />
                      <button
                        type="button"
                        disabled={working !== null || busy === "update" || !(comments[segment.id] || "").trim()}
                        onClick={() => void preview(segment)}
                        className="rounded-full border border-accent/60 px-3 py-1 text-xs text-accent hover:bg-accent/10 disabled:opacity-40"
                      >
                        {working === `update:${segment.id}` ? "Updating…" : "Update with AI"}
                      </button>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={working !== null || busy === "video" || Boolean(updated)}
                      onClick={() => void rerun(number, segment, take)}
                      title={updated ? "Accept or discard the AI update first" : "Render only this segment again (a new take)"}
                      className="rounded-full border border-line px-3 py-1 text-xs text-foreground hover:border-accent hover:text-accent disabled:opacity-40"
                    >
                      {working === `rerun:${segment.id}` ? "Sending…" : `Re-run segment ${number}`}
                    </button>
                    {rerunSent[segment.id] && !running && <span className="text-xs text-muted">Queued; its take appears here when done.</span>}
                  </div>
                </div>
                <div className="min-w-0 space-y-2">
                  {take ? (
                    <VideoPlayer
                      key={`${take.run.id}-${take.index}`}
                      src={clipUrl(story, take)}
                      layout="split"
                      preload="metadata"
                      className="w-full rounded-lg border border-line bg-black"
                    />
                  ) : (
                    <div className="flex aspect-video items-center justify-center rounded-lg border border-dashed border-line text-xs text-muted">
                      No take of this segment yet
                    </div>
                  )}
                  {list.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {list.map((item, index) => {
                        const selected = take?.run.id === item.run.id;
                        return (
                          <button
                            key={item.run.id}
                            type="button"
                            onClick={() => onPick(segment.id, item.run.id)}
                            title={takeLabel(item)}
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] ${
                              selected ? "border-accent bg-accent/15 text-accent" : "border-line text-muted hover:text-foreground"
                            }`}
                          >
                            Take {list.length - index}
                            {item.run.rating ? ` · ${"★".repeat(item.run.rating)}` : ""}
                            {item.samePrompt ? "" : " · old prompt"}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {take && <p className="text-[11px] text-muted">{takeLabel(take)}</p>}
                  {take && onVoiceFromLine && (
                    <div className="flex flex-wrap gap-1.5">
                      {parseDialogue(take.prompt)
                        .filter((line) => line.speakers.length === 1 && line.start !== undefined && line.end !== undefined && line.end > line.start)
                        .map((line, index) => {
                          const id = line.speakers[0].toUpperCase();
                          const character = story.characters.find((item) => item.id.toUpperCase() === id);
                          if (!character) return null;
                          const has = Boolean(story.voiceSamples?.[character.id]);
                          return (
                            <button
                              key={index}
                              type="button"
                              disabled={voiceWorking !== null}
                              onClick={() => void onVoiceFromLine(take, character.id, line.start!, line.end!, line.text)}
                              title={`Use this line of the shown take as ${character.name}'s voice sample${has ? " (replaces the current one)" : ""}: ${line.text}`}
                              className="max-w-full truncate rounded-full border border-line px-2.5 py-0.5 text-[11px] text-muted hover:border-accent hover:text-accent disabled:opacity-40"
                            >
                              {voiceWorking === character.id ? "Making…" : `🎙 ${character.name} ${line.start!.toFixed(1)}–${line.end!.toFixed(1)}s`}
                              {has ? " ✓" : ""}
                            </button>
                          );
                        })}
                    </div>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
