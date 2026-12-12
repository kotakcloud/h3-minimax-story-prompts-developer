"use client";

import { useMemo, useState } from "react";
import { segmentTitle } from "@/lib/segment-ids";
import type { Story, VideoRun } from "@/lib/types";
import { rerenderProblem, rerenderRanges } from "@/lib/video-run";

// The segments whose prompt differs from the take's prompt set (what a re-render would change).
import { takeQuality } from "@/lib/types";
export function changedSinceTake(story: Story, run: VideoRun): number[] {
  const revision = story.promptRevisions.find((item) => item.id === run.revisionId);
  if (!revision) return [];
  return story.segments.flatMap((segment, index) => {
    const then = revision.segments.find((item) => item.id === segment.id) ?? revision.segments[index];
    return then && then.prompt === segment.prompt ? [] : [index + 1];
  });
}

const rangeText = (range: { start: number; count: number }) =>
  range.count > 1 ? `${range.start}–${range.start + range.count - 1}` : String(range.start);

// "Re-render segments": pick segments of a finished take to render anew; the others are reused from the take.
export function RerenderDialog({
  story,
  run,
  busy,
  onClose,
  onStart,
}: {
  story: Story;
  run: VideoRun;
  busy: boolean;
  onClose: () => void;
  onStart: (numbers: number[], newSeed: boolean) => void;
}) {
  const changed = useMemo(() => changedSinceTake(story, run), [story, run]);
  const [picked, setPicked] = useState<number[]>(changed);
  const [newSeed, setNewSeed] = useState(true);
  const ranges = rerenderRanges(story, picked);
  const rendered = new Set(ranges.flatMap((range) => Array.from({ length: range.count }, (_, index) => range.start + index)));
  const problem = rerenderProblem(story, run, false, rendered);
  const seconds = story.segments.reduce((sum, segment, index) => sum + (rendered.has(index + 1) ? segment.duration : 0), 0);
  const total = story.segments.reduce((sum, segment) => sum + segment.duration, 0);
  const toggle = (number: number) =>
    setPicked((list) => (list.includes(number) ? list.filter((item) => item !== number) : [...list, number].sort((a, b) => a - b)));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Re-render segments"
        className="max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-line bg-card p-5 text-sm"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 className="text-base font-semibold text-foreground">Re-render segments</h3>
        <p className="mt-1 text-xs text-muted">
          Only the ticked segments are rendered again (with the current prompts and pictures); every other segment is
          reused from this take as it is, and the result is the whole video as a new take. Same workflow,{" "}
          {takeQuality(run)} quality and canvas as this take.
        </p>
        {problem ? (
          <p className="mt-3 rounded-lg border border-amber-400/50 bg-amber-400/10 p-2 text-amber-200">{problem}</p>
        ) : (
          <>
            <ul className="mt-3 space-y-1">
              {story.segments.map((segment, index) => {
                const number = index + 1;
                const joinedOn = !picked.includes(number) && rendered.has(number);
                return (
                  <li key={segment.id}>
                    <label className="flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-background">
                      <input type="checkbox" checked={picked.includes(number)} onChange={() => toggle(number)} />
                      <span className="text-foreground">
                        {number}. {segmentTitle(story.frames, segment.id)}
                      </span>
                      <span className="text-xs text-muted">{segment.duration} s</span>
                      {changed.includes(number) && (
                        <span className="rounded-full border border-amber-400/60 px-2 text-xs text-amber-200">prompt changed</span>
                      )}
                      {joinedOn && (
                        <span className="rounded-full border border-sky-400/60 px-2 text-xs text-sky-200">
                          also: continues from {number - 1}
                        </span>
                      )}
                    </label>
                  </li>
                );
              })}
            </ul>
            <label className="mt-3 flex items-center gap-2 text-foreground">
              <input type="checkbox" checked={newSeed} onChange={(event) => setNewSeed(event.target.checked)} />
              New seed (untick to keep the take&apos;s seed {run.seed}; the same seed and prompt give much the same result)
            </label>
            <p className="mt-3 text-xs text-muted">
              {ranges.length
                ? `Renders ${ranges.map(rangeText).join(" and ")} (${seconds} s of ${total} s) · reuses the other ${story.segments.length - rendered.size} segments.`
                : "Tick the segments to render again."}
            </p>
          </>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-full border border-line px-4 py-1.5 text-muted hover:text-foreground">
            Cancel
          </button>
          <button
            type="button"
            disabled={Boolean(problem) || !ranges.length || busy}
            onClick={() => onStart(picked, newSeed)}
            className="rounded-full bg-accent px-4 py-1.5 font-medium text-background disabled:opacity-50"
          >
            {busy ? "Starting…" : "Re-render"}
          </button>
        </div>
      </div>
    </div>
  );
}
