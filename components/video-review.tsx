"use client";

import { useEffect, useRef, useState } from "react";
import { copyText, newId } from "@/lib/browser-safe";
import { VideoPlayer } from "@/components/video-player";
import { REVIEW_CHECKS, checkLabel, clock, reviewReport, reviewTakes, segmentAt, takeName } from "@/lib/review";
import type { ReviewNote, Story } from "@/lib/types";
import { MentionInput } from "./mention-input";

const viewSrc = (video: { filename: string; subfolder: string; type: string }) =>
  `/api/image/view?${new URLSearchParams({ filename: video.filename, subfolder: video.subfolder, type: video.type })}`;

// Video step › Review: watch a take, pause on a problem, tick what is wrong (checklist ids) and/or type a note; the
// notes are saved on the story and turn into a report for an AI tool (what to fix around which second).
export function VideoReview({ story, onChange }: { story: Story; onChange: (notes: ReviewNote[]) => void }) {
  const takes = reviewTakes(story);
  const [runId, setRunId] = useState(takes[0]?.id || "");
  const take = takes.find((t) => t.id === runId) || takes[0];
  const player = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const [fileSeconds, setFileSeconds] = useState(0);
  const [checks, setChecks] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [showReport, setShowReport] = useState(false);
  const [includeFixed, setIncludeFixed] = useState(false);
  const [copied, setCopied] = useState(false);
  // The take's real segment boundaries (snapped to its cuts), so a note lands in the right segment.
  const [bounds, setBounds] = useState<{ runId: string; values: number[] }>({ runId: "", values: [] });
  const takeId = take?.id || "";
  useEffect(() => {
    if (!takeId) return;
    let alive = true;
    fetch(`/api/segments/bounds?storyId=${encodeURIComponent(story.id)}&runId=${encodeURIComponent(takeId)}`)
      .then((response) => (response.ok ? response.json() : { bounds: [] }))
      .then((data: { bounds?: number[] }) => {
        if (alive) setBounds({ runId: takeId, values: data.bounds || [] });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [story.id, takeId]);

  if (!take?.video) {
    return (
      <section className="mb-6 rounded-2xl border border-line bg-card p-5 text-sm text-muted">
        Review: render a take first; finished takes can be watched and marked here.
      </section>
    );
  }
  const all = story.reviewNotes || [];
  const notes = all.filter((n) => n.runId === take.id).sort((a, b) => a.time - b.time);
  const open = notes.filter((n) => !n.fixed).length;
  const takeBounds = bounds.runId === take.id ? bounds.values : undefined;
  const currentSegment = segmentAt(take, time, fileSeconds, takeBounds);
  // Characters in the segment under the playhead (its prompt's <Subject N> = character SN), offered first after "@".
  const shotPrompt = currentSegment !== null ? story.segments?.[currentSegment - 1]?.prompt || "" : "";
  const inShot = [...new Set([...shotPrompt.matchAll(/<Subject (\d+)>/g)].map((match) => `S${match[1]}`))];

  const seek = (t: number) => {
    const v = player.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(t, v.duration || t));
    setTime(v.currentTime);
  };
  const add = () => {
    if (!checks.length && !note.trim()) return;
    const v = player.current;
    v?.pause();
    const at = v ? v.currentTime : time;
    const entry: ReviewNote = {
      id: newId(),
      runId: take.id,
      time: Math.round(at * 10) / 10,
      segment: segmentAt(take, at, v?.duration || fileSeconds, takeBounds),
      checks,
      note: note.trim(),
      at: new Date().toISOString(),
    };
    onChange([...all, entry]);
    setChecks([]);
    setNote("");
  };
  const update = (id: string, patch: Partial<ReviewNote>) => onChange(all.map((n) => (n.id === id ? { ...n, ...patch } : n)));
  const remove = (id: string) => onChange(all.filter((n) => n.id !== id));
  const report = reviewReport(story, take.id, { includeFixed, fileSeconds, bounds: takeBounds });
  const download = () => {
    const blob = new Blob([report], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `review-${story.code || story.id}-${take.id.slice(0, 8)}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <section className="mb-6 rounded-2xl border border-line bg-card p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium uppercase tracking-wider text-muted">Review</h2>
          <p className="mt-1 text-xs text-muted">
            Pause on a problem, tick what is wrong and/or write a note, then <b>Add</b>. The report tells an AI what to fix around which second.
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs text-muted">
          Take
          <select
            value={take.id}
            onChange={(event) => {
              setRunId(event.target.value);
              setTime(0);
            }}
            className="max-w-[26rem] rounded-lg border border-line bg-background px-2 py-1 text-foreground"
          >
            {takes.map((t) => {
              const count = all.filter((n) => n.runId === t.id && !n.fixed).length;
              return (
                <option key={t.id} value={t.id}>
                  {takeName(t)}
                  {count ? ` · ${count} open` : ""}
                </option>
              );
            })}
          </select>
        </label>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <VideoPlayer
            key={take.id}
            ref={player}
            layout="split"
            src={viewSrc(take.video)}
            preload="metadata"
            onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
            onSeeked={(event) => setTime(event.currentTarget.currentTime)}
            onLoadedMetadata={(event) => setFileSeconds(event.currentTarget.duration)}
            className="max-h-[60vh] w-full rounded-xl border border-line bg-black object-contain"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono text-sm text-foreground">{clock(time)}</span>
            <span className="text-muted">{currentSegment !== null ? `segment ${currentSegment}` : ""}</span>
            <span className="ml-auto flex gap-1">
              {[-1, -0.1, 0.1, 1].map((step) => (
                <button
                  key={step}
                  type="button"
                  onClick={() => seek(time + step)}
                  className="rounded-full border border-line px-2 py-0.5 text-muted hover:text-foreground"
                  title={`${step > 0 ? "Forward" : "Back"} ${Math.abs(step)} s`}
                >
                  {step > 0 ? "+" : "−"}
                  {Math.abs(step)}s
                </button>
              ))}
            </span>
          </div>
        </div>

        <div>
          <div className="space-y-2">
            {REVIEW_CHECKS.map((group) => (
              <div key={group.group}>
                <p className="text-[11px] uppercase tracking-wider text-muted">{group.group}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {group.items.map((item) => {
                    const on = checks.includes(item.id);
                    return (
                      <label
                        key={item.id}
                        className={`flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${
                          on ? "border-accent bg-accent/15 text-accent" : "border-line text-muted hover:text-foreground"
                        }`}
                        title={item.id}
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => setChecks((list) => (on ? list.filter((c) => c !== item.id) : [...list, item.id]))}
                          className="h-3 w-3"
                        />
                        {item.label}
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <MentionInput
              value={note}
              onChange={setNote}
              onEnter={add}
              characters={story.characters || []}
              firstIds={inShot}
              placeholder={story.characters?.length ? "What is wrong / what it should be (optional) · @ = character" : "What is wrong / what it should be (optional)"}
              className="w-full rounded-lg border border-line bg-background px-3 py-1.5 text-sm outline-none focus:border-accent"
            />
            <button
              type="button"
              onClick={add}
              disabled={!checks.length && !note.trim()}
              className="whitespace-nowrap rounded-full bg-foreground px-4 py-1.5 text-sm font-medium text-background disabled:opacity-40"
            >
              Add at {clock(time)}
            </button>
          </div>
        </div>
      </div>

      <div className="mt-4">
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <p className="text-xs uppercase tracking-wider text-muted">
            Issues in this take · {open} open{notes.length > open ? ` · ${notes.length - open} fixed` : ""}
          </p>
          <button
            type="button"
            onClick={() => setShowReport((v) => !v)}
            disabled={!notes.length}
            className="ml-auto rounded-full border border-line px-3 py-1 text-xs disabled:opacity-40"
          >
            {showReport ? "Hide report" : "Report for AI"}
          </button>
        </div>
        {notes.length === 0 ? (
          <p className="text-xs text-muted">No issues marked in this take yet.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {notes.map((n) => (
              <li key={n.id} className={`flex flex-wrap items-start gap-2 rounded-lg border border-line/60 px-3 py-1.5 ${n.fixed ? "opacity-50" : ""}`}>
                <button type="button" onClick={() => seek(n.time)} className="font-mono text-accent underline" title="Jump there">
                  {clock(n.time)}
                </button>
                <span className="text-xs text-muted">{n.segment !== null ? `seg ${n.segment}` : ""}</span>
                <span className="min-w-0 flex-1">
                  {n.checks.map((c) => (
                    <span key={c} className="mr-1 inline-block rounded-full border border-line px-2 text-[11px]" title={c}>
                      {checkLabel(c)}
                    </span>
                  ))}
                  {n.note && <span className={n.fixed ? "line-through" : ""}>{n.note}</span>}
                </span>
                <label className="flex items-center gap-1 text-xs text-muted">
                  <input type="checkbox" checked={Boolean(n.fixed)} onChange={(event) => update(n.id, { fixed: event.target.checked })} />
                  fixed
                </label>
                <button type="button" onClick={() => remove(n.id)} className="text-xs text-muted hover:text-red-300" title="Delete">
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
        {showReport && notes.length > 0 && (
          <div className="mt-3 rounded-xl border border-line p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <p className="text-xs text-muted">Give this to the AI tool (Claude Code, Codex…): it says what to fix around which second.</p>
              <label className="ml-auto flex items-center gap-1 text-xs text-muted">
                <input type="checkbox" checked={includeFixed} onChange={(event) => setIncludeFixed(event.target.checked)} />
                include fixed
              </label>
              <button
                type="button"
                onClick={() => {
                  void copyText(report);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="rounded-full border border-line px-3 py-1 text-xs"
              >
                {copied ? "Copied" : "Copy"}
              </button>
              <button type="button" onClick={download} className="rounded-full border border-line px-3 py-1 text-xs">
                Download .md
              </button>
            </div>
            <textarea readOnly value={report} rows={Math.min(20, report.split("\n").length + 1)} className="w-full rounded-lg border border-line bg-background p-2 font-mono text-xs" />
          </div>
        )}
      </div>
    </section>
  );
}
