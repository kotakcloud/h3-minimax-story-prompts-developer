"use client";

import { useEffect, useRef, useState } from "react";
import { copyText, newId } from "@/lib/browser-safe";
import { VideoPlayer } from "@/components/video-player";
import { NARRATION_CHECKS, lineAt, narrationCheckLabel, type NarrationReviewNote } from "@/lib/narration-review";
import { clock, segmentAt } from "@/lib/review";
import type { VideoRun } from "@/lib/types";

// Narration card › the mixed video with a review: pause on a problem, tick what is wrong (checklist section N) and/or
// write a note, then Add. The note keeps the narration line playing there; "Report for AI" turns the notes into a fix
// report (server: lib/narration.ts narrationReviewReport, MCP h3_narration review_report).

type Placed = { id: string; segment: number; start: number; end: number; pushed: number };
type Mix = { runId: string; file: string; createdAt: string; duration: number; placed: Placed[] };
type Line = { id: string; segment: number; text: string; tone?: string };

export function NarrationReview({
  storyId,
  storyCode,
  mix,
  take,
  src,
  lines,
  notes: all,
  onSave,
}: {
  storyId: string;
  storyCode: string;
  mix: Mix;
  take: VideoRun | undefined;
  src: string;
  lines: Line[];
  notes: NarrationReviewNote[];
  onSave: (notes: NarrationReviewNote[]) => Promise<unknown>;
}) {
  const player = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const [checks, setChecks] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [report, setReport] = useState<string | null>(null);
  const [includeFixed, setIncludeFixed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // The take's real segment boundaries (the mix keeps the take's timing), so a note lands in the right segment.
  const [bounds, setBounds] = useState<{ runId: string; values: number[] }>({ runId: "", values: [] });
  useEffect(() => {
    let alive = true;
    fetch(`/api/segments/bounds?storyId=${encodeURIComponent(storyId)}&runId=${encodeURIComponent(mix.runId)}`)
      .then((response) => (response.ok ? response.json() : { bounds: [] }))
      .then((data: { bounds?: number[] }) => {
        if (alive) setBounds({ runId: mix.runId, values: data.bounds || [] });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [storyId, mix.runId]);

  const notes = all.filter((n) => n.runId === mix.runId).sort((a, b) => a.time - b.time);
  const open = notes.filter((n) => !n.fixed).length;
  const lineText = new Map(lines.map((line) => [line.id, line.text]));
  const takeBounds = bounds.runId === mix.runId ? bounds.values : undefined;
  const playing = lineAt(mix.placed, time);
  const segmentOf = (at: number) => {
    const line = lineAt(mix.placed, at);
    if (line) return line.segment;
    return take ? segmentAt(take, at, mix.duration, takeBounds) : null;
  };
  const currentSegment = segmentOf(time);

  const save = async (next: NarrationReviewNote[]) => {
    setSaving(true);
    setError("");
    try {
      await onSave(next);
      setReport(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the review.");
    } finally {
      setSaving(false);
    }
  };
  const seek = (t: number) => {
    const v = player.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(t, v.duration || t));
    setTime(v.currentTime);
  };
  const add = async () => {
    if (!checks.length && !note.trim()) return;
    const v = player.current;
    v?.pause();
    const at = v ? v.currentTime : time;
    const line = lineAt(mix.placed, at);
    const entry: NarrationReviewNote = {
      id: newId(),
      runId: mix.runId,
      mixAt: mix.createdAt,
      time: Math.round(at * 10) / 10,
      lineId: line?.id || null,
      segment: segmentOf(at),
      checks,
      note: note.trim(),
      at: new Date().toISOString(),
    };
    await save([...all, entry]);
    setChecks([]);
    setNote("");
  };
  const update = (id: string, patch: Partial<NarrationReviewNote>) => void save(all.map((n) => (n.id === id ? { ...n, ...patch } : n)));
  const remove = (id: string) => void save(all.filter((n) => n.id !== id));
  const loadReport = async (withFixed = includeFixed) => {
    setError("");
    const response = await fetch(`/api/stories/${storyId}/narration`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "review_report", runId: mix.runId, includeFixed: withFixed }),
    });
    const data = await response.json();
    if (!response.ok) {
      setError(data.error || "Could not build the report.");
      return;
    }
    setReport(data.markdown);
  };
  const download = () => {
    if (!report) return;
    const blob = new Blob([report], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `narration-review-${storyCode || storyId}-${mix.runId.slice(0, 8)}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <VideoPlayer
            key={mix.createdAt}
            ref={player}
            layout="split"
            preload="metadata"
            src={src}
            onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
            onSeeked={(event) => setTime(event.currentTarget.currentTime)}
            className="max-h-[22rem] w-full rounded-xl bg-black object-contain"
          />
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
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
          <p className="mt-1 min-h-[1.25rem] text-muted">
            {playing ? (
              <>
                Narration: <span className="text-foreground">{lineText.get(playing.id) || playing.id}</span>{" "}
                <span className="font-mono">({clock(playing.start)}–{clock(playing.end)})</span>
              </>
            ) : (
              "No narration line here."
            )}
          </p>
        </div>

        <div>
          <p className="text-[11px] uppercase tracking-wider text-muted">Review the narration (checklist section N)</p>
          <div className="mt-1 flex flex-wrap gap-1">
            {NARRATION_CHECKS.map((item) => {
              const on = checks.includes(item.id);
              return (
                <label
                  key={item.id}
                  className={`flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${
                    on ? "border-accent bg-accent/15 text-accent" : "border-line text-muted hover:text-foreground"
                  }`}
                  title={`${item.id}: ${item.fix}`}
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
          <div className="mt-2 flex gap-2">
            <input
              value={note}
              onChange={(event) => setNote(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void add();
              }}
              placeholder="What is wrong / what it should be (optional)"
              className="min-w-0 flex-1 rounded-lg border border-line bg-background px-2 py-1 text-xs outline-none focus:border-accent"
            />
            <button
              type="button"
              onClick={() => void add()}
              disabled={saving || (!checks.length && !note.trim())}
              className="whitespace-nowrap rounded-full bg-foreground px-3 py-1 text-xs font-medium text-background disabled:opacity-40"
            >
              Add at {clock(time)}
            </button>
          </div>
          <p className="mt-1 text-[11px] text-muted">Pause on the problem first; the note keeps the narration line playing there.</p>
        </div>
      </div>

      <div>
        <div className="mb-1.5 flex flex-wrap items-center gap-3">
          <p className="text-[11px] uppercase tracking-wider text-muted">
            Narration issues in this mix · {open} open{notes.length > open ? ` · ${notes.length - open} fixed` : ""}
          </p>
          <button
            type="button"
            onClick={() => (report === null ? void loadReport() : setReport(null))}
            disabled={!notes.length}
            className="ml-auto rounded-full border border-line px-3 py-1 text-xs disabled:opacity-40"
          >
            {report === null ? "Report for AI" : "Hide report"}
          </button>
        </div>
        {error && <p className="text-red-300">{error}</p>}
        {notes.length === 0 ? (
          <p className="text-muted">No issues marked in this mix yet.</p>
        ) : (
          <ul className="space-y-1">
            {notes.map((n) => (
              <li key={n.id} className={`flex flex-wrap items-start gap-2 rounded-lg border border-line/60 px-2 py-1 ${n.fixed ? "opacity-50" : ""}`}>
                <button type="button" onClick={() => seek(n.time)} className="font-mono text-accent underline" title="Jump there">
                  {clock(n.time)}
                </button>
                <span className="text-muted">{n.segment !== null ? `seg ${n.segment}` : ""}</span>
                <span className="min-w-0 flex-1">
                  {n.checks.map((c) => (
                    <span key={c} className="mr-1 inline-block rounded-full border border-line px-2 text-[11px]" title={c}>
                      {narrationCheckLabel(c)}
                    </span>
                  ))}
                  {n.note && <span className={n.fixed ? "line-through" : ""}>{n.note}</span>}
                  {n.lineId && <span className="block text-[11px] text-muted">Line: {lineText.get(n.lineId) || "(line no longer in the narration)"}</span>}
                  {n.mixAt && n.mixAt !== mix.createdAt && <span className="block text-[11px] text-amber-300">Marked on an older mix: check it is still there.</span>}
                </span>
                <label className="flex items-center gap-1 text-muted">
                  <input type="checkbox" checked={Boolean(n.fixed)} disabled={saving} onChange={(event) => update(n.id, { fixed: event.target.checked })} />
                  fixed
                </label>
                <button type="button" onClick={() => remove(n.id)} disabled={saving} className="text-muted hover:text-red-300" title="Delete">
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
        {report !== null && (
          <div className="mt-2 rounded-xl border border-line p-2">
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <p className="text-muted">Give this to the AI tool (Claude Code, Codex…): which narration line to fix and how. It can also read it with h3_narration review_report.</p>
              <label className="ml-auto flex items-center gap-1 text-muted">
                <input
                  type="checkbox"
                  checked={includeFixed}
                  onChange={(event) => {
                    setIncludeFixed(event.target.checked);
                    void loadReport(event.target.checked);
                  }}
                />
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
            <textarea readOnly value={report} rows={Math.min(20, report.split("\n").length + 1)} className="w-full rounded-lg border border-line bg-background p-2 font-mono text-[11px]" />
          </div>
        )}
      </div>
    </div>
  );
}
