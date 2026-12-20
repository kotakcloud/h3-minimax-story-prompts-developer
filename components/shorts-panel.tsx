"use client";

import { useEffect, useState } from "react";
import { copyText } from "@/lib/browser-safe";
import {
  SHORT_CUT_MODES,
  SHORTS_WORTHY_SCORE,
  candidateTimes,
  shortTakes,
  shortsSignal,
  takeIsLandscape,
  type ShortCut,
  type ShortCutMode,
  type ShortsSignal,
} from "@/lib/shorts";
import type { ShortsCandidate, Story, VideoRun } from "@/lib/types";

import { takeQuality } from "@/lib/types";
const LEVEL_STYLE: Record<ShortsSignal["level"], string> = {
  none: "border-red-500/60 bg-red-500/15 text-red-300",
  one: "border-amber-400/60 bg-amber-400/15 text-amber-300",
  few: "border-sky-400/50 bg-sky-400/10 text-sky-300",
  good: "border-emerald-400/50 bg-emerald-400/10 text-emerald-300",
};

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

// Small pill for the story header: "Shorts: 1 Short only". Clicking opens the panel.
export function ShortsBadge({ story, onClick }: { story: Story; onClick: () => void }) {
  const signal = shortsSignal(story);
  if (!signal) {
    return (
      <button type="button" onClick={onClick} className="rounded-full border border-line px-2.5 py-0.5 text-[11px] text-muted hover:text-foreground"
        title="How many YouTube Shorts / Reels this story can give (needed for monetisation). Click to check.">
        Shorts: not checked
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${LEVEL_STYLE[signal.level]}`}
      title={`${signal.from === "check" ? "Shorts check" : "Quick estimate from the story analysis"}${signal.stale ? " (made before the prompts: check again)" : ""}. Click for details and how to get more.`}
    >
      Shorts: {signal.label}
      {signal.from === "analysis" ? " (estimate)" : ""}
      {signal.stale ? " · old" : ""}
    </button>
  );
}

// Warning under the header when the story gives no or one Short.
export function ShortsWarning({ story, onOpen, onDismiss }: { story: Story; onOpen: () => void; onDismiss: () => void }) {
  const signal = shortsSignal(story);
  if (!signal || (signal.level !== "none" && signal.level !== "one")) return null;
  return (
    <div className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2 text-sm ${LEVEL_STYLE[signal.level]}`}>
      <p>
        {signal.level === "none" ? "This story gives no YouTube Short." : "This story gives only 1 YouTube Short."} Monetisation
        needs Shorts views (10 M in 90 days): aim for 3 or more per story.
      </p>
      <div className="flex gap-2">
        <button type="button" onClick={onOpen} className="rounded-full border border-current px-4 py-1 text-foreground">
          How to get more
        </button>
        <button type="button" onClick={onDismiss} className="rounded-full px-3 py-1 text-muted hover:text-foreground" title="Hide until the next check">
          Hide
        </button>
      </div>
    </div>
  );
}

export function ShortsPanel({
  story,
  busy,
  onRun,
  onUseGist,
  onGenerate,
  generating,
  onClose,
}: {
  story: Story;
  busy: boolean;
  onRun: () => void;
  onUseGist: (gist: string) => void;
  // Generate 9:16: render the Short's segments anew on a portrait canvas (with the settings of the take picked below).
  onGenerate?: (c: ShortsCandidate, take: VideoRun | undefined) => void;
  generating?: boolean;
  onClose: () => void;
}) {
  const check = story.shortsCheck;
  const quick = story.analysis?.shorts;
  const signal = shortsSignal(story);
  const cutter = useShortCutter(story);
  const canCut = check?.source === "segments" && cutter.takes.length > 0;
  const canGenerate = check?.source === "segments" && Boolean(onGenerate);
  return (
    <section className="mb-6 rounded-2xl border border-line bg-card p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium uppercase tracking-wider text-muted">Shorts potential</h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">
            How many moments of this story can be published alone as a YouTube Short / Reel: understandable with no
            context, a hook in the first 1–2 s, one payoff, about 15–45 s, works in 9:16. Monetisation needs 10 M Shorts
            views in 90 days (20 M for new channels from Feb 2027), so aim for 3+ Shorts per story.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {signal && <span className={`rounded-full border px-3 py-1 text-xs font-medium ${LEVEL_STYLE[signal.level]}`}>{signal.label}</span>}
          <button
            type="button"
            onClick={onRun}
            disabled={busy || !story.gist.trim()}
            className="rounded-full bg-foreground px-4 py-1.5 text-sm font-medium text-background disabled:opacity-50"
          >
            {busy ? "Checking…" : check ? "Check again" : "Check Shorts"}
          </button>
          <button type="button" onClick={onClose} className="rounded-full border border-line px-3 py-1.5 text-sm text-muted">
            Close
          </button>
        </div>
      </div>

      {!check && quick && (
        <div className="rounded-xl border border-line p-3 text-sm">
          <p className="text-xs uppercase tracking-wider text-muted">Quick estimate (from Analyse)</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 leading-6">
            {quick.moments.length ? quick.moments.map((m) => <li key={m}>{m}</li>) : <li className="text-muted">No moment stands alone as a Short.</li>}
          </ul>
          {quick.tip && <p className="mt-2 text-amber-300">Tip: {quick.tip}</p>}
          <p className="mt-2 text-xs text-muted">Run <b>Check Shorts</b> for exact cut points, scores and a Shorts-ready version of the story.</p>
        </div>
      )}
      {!check && !quick && <p className="text-sm text-muted">Not checked yet. Run <b>Check Shorts</b> (one AI call, a few cents).</p>}

      {check && (
        <div className="space-y-4 text-sm">
          <p className="text-xs text-muted">
            Checked {new Date(check.at).toLocaleString()} on the {check.source === "segments" ? "written segments (exact cut points)" : "gist (before the prompts)"}.
            {signal?.stale && " The prompts are written now: check again for exact cut points."} Shorts-worthy = score {SHORTS_WORTHY_SCORE}+.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead className="text-muted">
                <tr className="border-b border-line">
                  <th className="py-1 pr-2">Score</th>
                  <th className="py-1 pr-2">Short</th>
                  <th className="py-1 pr-2">{check.source === "segments" ? "Segments / time" : "Moments"}</th>
                  <th className="py-1 pr-2">Hook → payoff</th>
                  <th className="py-1 pr-2">Alone · loop</th>
                  <th className="py-1">Why / fix</th>
                  {(canCut || canGenerate) && <th className="py-1 pl-2">{canCut && canGenerate ? "Cut · 9:16" : canCut ? "Cut" : "9:16"}</th>}
                </tr>
              </thead>
              <tbody>
                {check.candidates.map((c, i) => {
                  const t = candidateTimes(story, c);
                  return (
                    <tr key={i} className={`border-b border-line/60 align-top ${c.overlaps ? "opacity-60" : ""}`}>
                      <td className={`py-1.5 pr-2 font-semibold ${c.score >= SHORTS_WORTHY_SCORE && !c.overlaps ? "text-emerald-300" : "text-muted"}`}>{c.score}</td>
                      <td className="py-1.5 pr-2 text-foreground">
                        {c.title}
                        {c.overlaps && <span className="block text-[11px] text-muted">mostly the same moment as a better one: not counted</span>}
                      </td>
                      <td className="py-1.5 pr-2 whitespace-nowrap">
                        {c.from === c.to ? c.from : `${c.from}–${c.to}`} · {c.seconds}s{t ? <span className="text-muted"> ({clock(t.start)}–{clock(t.end)})</span> : null}
                      </td>
                      <td className="py-1.5 pr-2">{c.hook}{c.payoff ? <span className="text-muted"> → {c.payoff}</span> : null}</td>
                      <td className="py-1.5 pr-2 whitespace-nowrap">{c.standalone ? "✓" : "✗"} · {c.loop ? "✓" : "–"}</td>
                      <td className="py-1.5">{c.why}{c.fix ? <span className="block text-amber-300">Fix: {c.fix}</span> : null}</td>
                      {(canCut || canGenerate) && (
                        <td className="py-1.5 pl-2">
                          <div className="flex flex-col items-start gap-1">
                            {canCut && (
                              <button
                                type="button"
                                onClick={() => void cutter.cut([c])}
                                disabled={cutter.busy !== ""}
                                title="Cut this Short out of the take picked below (no new render)"
                                className="rounded-full border border-line px-3 py-0.5 whitespace-nowrap disabled:opacity-50"
                              >
                                {cutter.busy === `${c.from}-${c.to}` ? "Cutting…" : "Cut"}
                              </button>
                            )}
                            {canGenerate && (
                              <button
                                type="button"
                                onClick={() => onGenerate?.(c, cutter.take)}
                                disabled={generating}
                                title="Render these segments again on a portrait 9:16 canvas (a new H3 render, framed for mobile), with the settings of the take picked below"
                                className="rounded-full border border-sky-400/50 px-3 py-0.5 whitespace-nowrap text-sky-300 disabled:opacity-50"
                              >
                                Generate 9:16
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {check.source === "segments" && <PortraitShorts story={story} cutter={cutter} />}
          {check.source === "segments" && <ShortCutter story={story} cutter={cutter} candidates={check.candidates} />}
          {check.issues.length > 0 && (
            <div>
              <p className="text-xs uppercase tracking-wider text-muted">What limits Shorts</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 leading-6">{check.issues.map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
          )}
          {check.suggestions.length > 0 && (
            <div>
              <p className="text-xs uppercase tracking-wider text-muted">How to get more Shorts</p>
              <ol className="mt-1 list-decimal space-y-0.5 pl-5 leading-6">{check.suggestions.map((x) => <li key={x}>{x}</li>)}</ol>
            </div>
          )}
          {check.shortsGist && (
            <div className="rounded-xl border border-emerald-400/40 bg-emerald-400/5 p-3">
              <p className="text-xs uppercase tracking-wider text-muted">Shorts-ready version of the story</p>
              <p className="mt-1 whitespace-pre-wrap leading-6">{check.shortsGist}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => void copyText(check.shortsGist)} className="rounded-full border border-line px-3 py-1 text-xs">
                  Copy
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (confirm("Replace this story's gist with the Shorts-ready version? Frames and prompts already written are not changed; run the steps again for them.")) onUseGist(check.shortsGist);
                  }}
                  className="rounded-full border border-line px-3 py-1 text-xs"
                >
                  Use as the gist
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// Cutting Shorts out of a take: the take, the framing (portrait by default, also from a landscape take), the cuts made.
function useShortCutter(story: Story) {
  const takes = shortTakes(story);
  const [runId, setRunId] = useState("");
  // Portrait by default; for a landscape take the whole frame on a blurred background (a centre crop can cut people).
  const [mode, setMode] = useState<ShortCutMode>("blur");
  const [cuts, setCuts] = useState<ShortCut[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const take = takes.find((t) => t.id === runId) || takes[0];
  useEffect(() => {
    let alive = true;
    fetch(`/api/shorts/cut?storyId=${encodeURIComponent(story.id)}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : { cuts: [] }))
      .then((data: { cuts?: ShortCut[] }) => {
        if (alive) setCuts(data.cuts || []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [story.id, reload]);
  const cut = async (list: ShortsCandidate[]) => {
    if (!take) return;
    setError("");
    for (const c of list) {
      setBusy(`${c.from}-${c.to}`);
      try {
        const response = await fetch("/api/shorts/cut", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ storyId: story.id, runId: take.id, from: c.from, to: c.to, mode }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not cut the Short.");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not cut the Short.");
        break;
      }
    }
    setBusy("");
    setReload((n) => n + 1);
  };
  // A Short rendered anew in 9:16 (Generate 9:16): its whole take becomes the Short file (fades, loudness, 1080x1920).
  const cutRun = async (run: VideoRun) => {
    if (!run.short) return;
    setError("");
    setBusy(`run-${run.id}`);
    try {
      const response = await fetch("/api/shorts/cut", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storyId: story.id, runId: run.id, from: run.short.from, to: run.short.to, mode: "crop" }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not make the Short.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not make the Short.");
    }
    setBusy("");
    setReload((n) => n + 1);
  };
  return { takes, take, setRunId, mode, setMode, cuts, busy, error, cut, cutRun };
}

// Shorts rendered anew in 9:16 from this panel: status, and "Make Short" once done.
function PortraitShorts({ story, cutter }: { story: Story; cutter: ReturnType<typeof useShortCutter> }) {
  const runs = story.videos.filter((run) => run.short && !run.archived);
  if (runs.length === 0) return null;
  return (
    <div className="rounded-xl border border-sky-400/40 p-3">
      <p className="text-xs uppercase tracking-wider text-muted">Shorts generated in 9:16</p>
      <ul className="mt-2 space-y-1.5 text-xs">
        {runs.map((run) => {
          const short = run.short!;
          const made = cutter.cuts.some((c) => c.runId === run.id);
          const label = run.status === "done" ? "done" : run.status === "running" ? `rendering ${run.segmentsDone}/${run.segmentCount}` : run.status;
          return (
            <li key={run.id} className="flex flex-wrap items-center gap-2">
              <span className="text-foreground">{short.title}</span>
              <span className="text-muted">
                segments {short.from === short.to ? short.from : `${short.from}–${short.to}`} · {takeQuality(run)}
                {run.width && run.height ? ` · ${run.width}×${run.height}` : ""} · {new Date(run.createdAt).toLocaleString()}
              </span>
              <span className={run.status === "done" ? "text-emerald-300" : run.status === "error" || run.status === "cancelled" ? "text-red-300" : "text-amber-300"}>{label}</span>
              {run.status === "done" && (
                <button
                  type="button"
                  onClick={() => void cutter.cutRun(run)}
                  disabled={cutter.busy !== ""}
                  title="The 1080×1920 Short file from this render: fade in/out, loudness −14 LUFS (listed under Cut the Shorts)"
                  className="rounded-full border border-line px-3 py-0.5 disabled:opacity-50"
                >
                  {cutter.busy === `run-${run.id}` ? "Making…" : made ? "Make Short again" : "Make Short"}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-1 text-[11px] text-muted">Watch each one on the Video step first: a new render can bring new mistakes (duplicates, wrong faces).</p>
    </div>
  );
}

function ShortCutter({ story, cutter, candidates }: { story: Story; cutter: ReturnType<typeof useShortCutter>; candidates: ShortsCandidate[] }) {
  const worthy = candidates.filter((c) => c.score >= SHORTS_WORTHY_SCORE && !c.overlaps);
  if (cutter.takes.length === 0 && cutter.cuts.length === 0) {
    return <p className="text-xs text-muted">Render the whole story once (a finished take with all its segments) to cut these Shorts here, or use Generate 9:16.</p>;
  }
  const fileUrl = (name: string) => `/api/shorts/file?storyId=${encodeURIComponent(story.id)}&name=${encodeURIComponent(name)}`;
  const landscapeTake = cutter.take ? takeIsLandscape(cutter.take) : false;
  return (
    <div className="rounded-xl border border-line p-3">
      <p className="text-xs uppercase tracking-wider text-muted">Cut the Shorts</p>
      {cutter.takes.length > 0 && (<>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1">
          From take
          <select
            value={cutter.take?.id || ""}
            onChange={(event) => cutter.setRunId(event.target.value)}
            className="rounded-lg border border-line bg-background px-2 py-1"
          >
            {cutter.takes.map((t) => (
              <option key={t.id} value={t.id}>
                {new Date(t.finishedAt || t.createdAt).toLocaleString()} · {takeQuality(t)} · seed {t.seed}
                {t.aspectRatio ? ` · ${t.aspectRatio.split(" ")[0]}` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1">
          Framing
          <select
            value={landscapeTake || cutter.mode === "landscape" ? cutter.mode : "crop"}
            onChange={(event) => cutter.setMode(event.target.value as ShortCutMode)}
            className="rounded-lg border border-line bg-background px-2 py-1"
          >
            {SHORT_CUT_MODES.filter((m) => landscapeTake || m.id !== "blur").map((m) => (
              <option key={m.id} value={m.id}>
                {landscapeTake || m.id !== "crop" ? m.label : "Portrait 9:16"}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => void cutter.cut(worthy)}
          disabled={cutter.busy !== "" || worthy.length === 0}
          className="rounded-full bg-foreground px-4 py-1 font-medium text-background disabled:opacity-50"
        >
          {cutter.busy && !cutter.busy.startsWith("run-") ? `Cutting ${cutter.busy}…` : `Cut all Shorts-worthy (${worthy.length})`}
        </button>
      </div>
      <p className="mt-1 text-[11px] text-muted">
        Whole segments, 1080×1920 portrait (1920×1080 only with Landscape), short fade in/out, loudness −14 LUFS. Add
        subtitles and the end card in your editor before posting.
        {landscapeTake && cutter.mode === "crop" ? " Centre crop: check nobody important is cut at the side edges." : ""}
      </p>
      </>)}
      {cutter.error && <p className="mt-1 text-xs text-red-300">{cutter.error}</p>}
      {cutter.cuts.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-3">
          {cutter.cuts.map((c) => (
            <div key={c.name} className="w-40 text-[11px]">
              <video
                src={fileUrl(c.name)}
                controls
                preload="metadata"
                className={`${c.width > c.height ? "aspect-video" : "aspect-[9/16]"} w-40 rounded-lg border border-line bg-black object-contain`}
              />
              <p className="mt-1">
                Segments {c.from === c.to ? c.from : `${c.from}–${c.to}`} · {c.seconds}s · {c.width > c.height ? "landscape" : "portrait"}
              </p>
              <a href={fileUrl(c.name)} download={`${story.code || story.id}-short-${c.from}-${c.to}.mp4`} className="text-accent underline">
                Download
              </a>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
