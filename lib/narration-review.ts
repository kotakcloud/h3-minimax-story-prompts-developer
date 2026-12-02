// Narration review (Video step › Narration, under the mixed video): the owner pauses the mix on a problem, ticks what is
// wrong (section N of C:\myfiles\projects\my\ai-handoffs\AI-CHECKLIST-video-review.md) and/or writes a note. The notes
// are saved with the narration (data/narration/<story id>/narration.json) and become a report for an AI tool
// (lib/narration.ts narrationReviewReport): which narration line, what is wrong, and how to fix it. Browser-safe.

export const NARRATION_CHECKS: { id: string; label: string; fix: string }[] = [
  {
    id: "N1",
    label: "Narrator voice in the video",
    fix: "H3 spoke narration in the take itself. Not a narration-track fix: the story needs narrationOutside and an active \"(no narrator)\" prompt set (h3_narration narrator_out), then re-render only those segments of the take (h3_rerender_segments, one seed) and mix onto the new take.",
  },
  {
    id: "N2",
    label: "Lips move during narration",
    fix: "Someone on screen talks along while the narration plays. Make sure each narration window in that segment's prompt says everyone on screen keeps their mouth closed (narrator_out writes it), give the characters something that keeps the mouth shut (smiling, listening, nodding), re-render only that segment, then mix onto the new take.",
  },
  {
    id: "N3",
    label: "Words unclear / wrong / name said wrong",
    fix: "Fix the line's text (names written in the line's own script, e.g. छोटू in Hindi lines; no English words in an IndicF5 line), then speak that line again (speak {ids, force: true}) and mix again. Check the narrator voice's transcript if every line slurs the same way.",
  },
  {
    id: "N4",
    label: "Talks over a character line",
    fix: "Shorten the line so it ends by its \"may run until\" time, or move it (its `at` seconds in the segment) into the gap; speak it again and mix again. Don't re-render the video for it.",
  },
  {
    id: "N5",
    label: "Off its shot (late / runs into next)",
    fix: "The line waited for the one before or is longer than its shot. Shorten this line or the one before it, or move its `at`; speak again and mix again.",
  },
  {
    id: "N6",
    label: "Voice / pace / tone off",
    fix: "Adjust the line's tone (and the narration pace setting `speed` if every line is too fast or slow), then speak the line again with force (a new take of the same voice). A different-sounding voice: check the narration's voice id; ask the owner before changing the voice.",
  },
  {
    id: "N7",
    label: "Balance (too loud / quiet, pumping, click)",
    fix: "Change the mix settings, not the lines: `duck` (dB the video's own sound dips under the narration, default 10) and `gain` (narration loudness in dB). save {duck, gain}, then mix again; no speaking needed.",
  },
  {
    id: "N8",
    label: "Ending (cut off / held too long)",
    fix: "The narration runs past the video (the last frame is held) or is cut: shorten the last line(s) or move them earlier; speak again and mix again.",
  },
  { id: "NX", label: "Other", fix: "Read the owner's note." },
];

const LABELS = new Map(NARRATION_CHECKS.map((item) => [item.id, item.label] as const));
export const narrationCheckLabel = (id: string) => LABELS.get(id) || id;

export type NarrationReviewNote = {
  id: string;
  // The take the mix was made on, and that mix's createdAt (a note made on an older mix shows as such).
  runId: string;
  mixAt: string;
  // Seconds into the mixed video.
  time: number;
  // The narration line playing (or about to play) at that time, and the story segment.
  lineId: string | null;
  segment: number | null;
  checks: string[];
  note: string;
  at: string;
  fixed?: boolean;
};

type Placed = { id: string; segment: number; start: number; end: number };

// The narration line at `time` in a mix: the one playing (with 0.3 s slack), else the next one starting within 1 s.
export function lineAt(placed: Placed[], time: number): Placed | null {
  const playing = placed.find((item) => time >= item.start - 0.3 && time <= item.end + 0.3);
  if (playing) return playing;
  return placed.find((item) => item.start > time && item.start - time <= 1) || null;
}

// Notes from the page or an AI tool, cleaned before saving.
export function cleanReviewNotes(value: unknown): NarrationReviewNote[] {
  if (!Array.isArray(value)) return [];
  const known = new Set(NARRATION_CHECKS.map((item) => item.id));
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item) => ({
      id: String(item.id || "").slice(0, 64),
      runId: String(item.runId || "").slice(0, 64),
      mixAt: String(item.mixAt || ""),
      time: Math.max(0, Math.round(Number(item.time) * 10) / 10 || 0),
      lineId: typeof item.lineId === "string" && item.lineId ? item.lineId.slice(0, 64) : null,
      segment: Number.isInteger(item.segment) && Number(item.segment) > 0 ? Number(item.segment) : null,
      checks: Array.isArray(item.checks) ? [...new Set(item.checks.map(String).filter((id) => known.has(id)))] : [],
      note: String(item.note || "").slice(0, 2000),
      at: String(item.at || new Date().toISOString()),
      ...(item.fixed ? { fixed: true } : {}),
    }))
    .filter((item) => item.id && item.runId && (item.checks.length || item.note));
}
