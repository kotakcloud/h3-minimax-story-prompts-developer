"use client";

import { copyText } from "@/lib/browser-safe";
import { SHORTS_WORTHY_SCORE, candidateTimes, shortsSignal, type ShortsSignal } from "@/lib/shorts";
import type { Story } from "@/lib/types";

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
  onClose,
}: {
  story: Story;
  busy: boolean;
  onRun: () => void;
  onUseGist: (gist: string) => void;
  onClose: () => void;
}) {
  const check = story.shortsCheck;
  const quick = story.analysis?.shorts;
  const signal = shortsSignal(story);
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
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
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
