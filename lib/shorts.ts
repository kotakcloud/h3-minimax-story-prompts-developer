import { parseDialogue } from "./dialogue";
import type { ShortsCandidate, ShortsCheck, Story, VideoRun } from "./types";
import { effectiveGist } from "./types";

// Shorts check: how many YouTube Shorts / Reels a story can give (the channel needs Shorts views for monetisation).
// Client-safe: builds the AI input from a story, normalises the answer, and turns it into the badge on story pages.

export const SHORTS_WORTHY_SCORE = 7;

type Unit = { n: number; seconds: number; text: string };

// What the AI reads: the gist plus the written segments (exact cut points and lines) or, before prompts, the frames
// or the analysis beats.
export function shortsInput(story: Story): { source: ShortsCheck["source"]; unit: ShortsCandidate["unit"]; text: string } {
  // The video's shape, like the Video step picks it: the latest take, else the storyboard panels, else the picture.
  const picture = story.referenceImages.find((image) => image.id === story.selectedImageId);
  const aspect = story.videos[0]?.aspectRatio || picture?.grid?.panelAspectRatio || story.imageSettings?.aspectRatio || "16:9";
  let units: Unit[] = [];
  let source: ShortsCheck["source"] = "gist";
  let unit: ShortsCandidate["unit"] = "beat";
  if (story.segments.length > 0) {
    source = "segments";
    unit = "segment";
    units = story.segments.map((segment, index) => {
      const frame = story.frames[index];
      const lines = parseDialogue(segment.prompt)
        .map((line) => `${line.speakers.join("+") || "?"}: ${line.text}`)
        .join(" | ");
      return { n: index + 1, seconds: segment.duration, text: [frame?.summary, lines && `Lines: ${lines}`].filter(Boolean).join(" — ") };
    });
  } else if (story.frames.length > 0) {
    unit = "segment";
    units = story.frames.map((frame, index) => ({ n: index + 1, seconds: frame.duration, text: `${frame.title}: ${frame.summary}` }));
  } else if (story.analysis?.beats.length) {
    units = story.analysis.beats.map((beat, index) => ({ n: index + 1, seconds: beat.seconds, text: `${beat.purpose} (${beat.delivery}): ${beat.content}` }));
  }
  const total = units.reduce((sum, u) => sum + u.seconds, 0);
  const label = unit === "segment" ? "SEGMENTS" : "BEATS";
  const text = [
    `TITLE: ${story.title}`,
    `ASPECT RATIO: ${aspect}`,
    `GIST:\n${effectiveGist(story)}`,
    units.length
      ? `${label} (${units.length}, ${total} s total; use these numbers for from/to):\n${units.map((u) => `${u.n}. [${u.seconds} s] ${u.text}`).join("\n")}`
      : "No beats or segments yet: judge the gist; number its moments 1, 2, 3… in order for from/to.",
  ].join("\n\n");
  return { source, unit, text };
}

const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const strings = (value: unknown) => (Array.isArray(value) ? value.map(str).filter(Boolean) : []);

export function normalizeShortsCheck(data: unknown, source: ShortsCheck["source"], unit: ShortsCandidate["unit"]): ShortsCheck {
  if (!data || typeof data !== "object") throw new Error("The Shorts check did not return an object.");
  const raw = data as Record<string, unknown>;
  const candidates: ShortsCandidate[] = (Array.isArray(raw.candidates) ? raw.candidates : [])
    .map((item) => {
      const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      const from = Math.max(1, Math.round(Number(row.from) || 1));
      const to = Math.max(from, Math.round(Number(row.to) || from));
      const score = Math.min(10, Math.max(1, Math.round(Number(row.score) || 1)));
      return {
        title: str(row.title) || `Moment ${from}${to > from ? `–${to}` : ""}`,
        from,
        to,
        unit,
        seconds: Math.max(0, Math.round(Number(row.seconds) || 0)),
        hook: str(row.hook),
        payoff: str(row.payoff),
        standalone: row.standalone === true,
        loop: row.loop === true,
        score,
        why: str(row.why),
        fix: str(row.fix),
      };
    })
    .sort((a, b) => b.score - a.score);
  // Count distinct moments only: a candidate more than half covered by a better one is the same Short cut differently.
  const kept: ShortsCandidate[] = [];
  for (const c of candidates) {
    const len = c.to - c.from + 1;
    const covered = kept.some((k) => Math.min(c.to, k.to) - Math.max(c.from, k.from) + 1 > len / 2);
    if (covered) c.overlaps = true;
    else kept.push(c);
  }
  const count = kept.filter((c) => c.score >= SHORTS_WORTHY_SCORE).length;
  return {
    at: new Date().toISOString(),
    source,
    count,
    candidates,
    issues: strings(raw.issues),
    suggestions: strings(raw.suggestions),
    shortsGist: count >= 3 ? "" : str(raw.shortsGist),
  };
}

export type ShortsSignal = {
  count: number;
  level: "none" | "one" | "few" | "good";
  label: string;
  // Where the number comes from: the full check, or the quick estimate of the analysis.
  from: "check" | "analysis";
  stale: boolean;
};

// The badge on story pages. null = nothing checked yet.
export function shortsSignal(story: Story): ShortsSignal | null {
  const check = story.shortsCheck;
  const quick = story.analysis?.shorts;
  if (!check && !quick) return null;
  const count = check ? check.count : (quick?.count ?? 0);
  const level = count === 0 ? "none" : count === 1 ? "one" : count === 2 ? "few" : "good";
  const label = count === 0 ? "No Shorts" : count === 1 ? "1 Short only" : `${count} Shorts`;
  // A check made on the gist before the prompts existed is out of date once segments are written.
  const stale = Boolean(check && check.source === "gist" && story.segments.length > 0);
  return { count, level, label, from: check ? "check" : "analysis", stale };
}

// Takes a Short can be cut from: finished, the whole story (all its segments, nothing from another story), newest first.
export function shortTakes(story: Story): VideoRun[] {
  return story.videos.filter(
    (run) =>
      run.status === "done" &&
      Boolean(run.video) &&
      (run.durations?.length ?? 0) === story.segments.length &&
      run.segmentCount === story.segments.length &&
      !run.firstSegment &&
      !run.startedFrom &&
      !run.continuedInto,
  );
}

// "9:16 (Portrait…)" or a canvas size → is the take landscape (needs a crop or blurred background for a Short)?
export function takeIsLandscape(run: VideoRun): boolean {
  if (run.width && run.height) return run.width > run.height;
  const match = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)/.exec(run.aspectRatio || "");
  return match ? Number(match[1]) > Number(match[2]) : true;
}

// Shorts are portrait (1080x1920) by default, also from a landscape take: "blur" (default) = the whole frame on a
// blurred copy of itself, "crop" = centre crop (can cut people at the sides). "landscape" (owner's choice) = 1920x1080 (a portrait take gets blurred side bars).
export type ShortCutMode = "crop" | "blur" | "landscape";

export const SHORT_CUT_MODES: { id: ShortCutMode; label: string }[] = [
  { id: "crop", label: "Portrait 9:16 · centre crop" },
  { id: "blur", label: "Portrait 9:16 · whole frame, blurred background" },
  { id: "landscape", label: "Landscape 16:9" },
];

// A Short cut from a take (lib/shorts-cut.ts), listed from its JSON next to the MP4.
export type ShortCut = {
  name: string;
  runId: string;
  from: number;
  to: number;
  mode: ShortCutMode;
  seconds: number;
  width: number;
  height: number;
  at: string;
};

// Start and end time of a candidate inside the full video (segments only).
export function candidateTimes(story: Story, c: ShortsCandidate): { start: number; end: number } | null {
  if (c.unit !== "segment" || story.segments.length === 0) return null;
  const durations = story.segments.map((s) => s.duration);
  const start = durations.slice(0, c.from - 1).reduce((a, b) => a + b, 0);
  const end = durations.slice(0, c.to).reduce((a, b) => a + b, 0);
  return { start, end };
}
