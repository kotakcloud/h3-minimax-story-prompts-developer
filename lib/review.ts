import type { Story, VideoRun } from "./types";

// Video review (Video step › Review): the owner marks problems at a time of a take; the report tells an AI what to fix
// around which second. Check ids follow C:\myfiles\projects\my\ai-handoffs\AI-CHECKLIST-video-review.md.

export const CHECKLIST_PATH = "C:\\myfiles\\projects\\my\\ai-handoffs\\AI-CHECKLIST-video-review.md";

export const REVIEW_CHECKS: { group: string; items: { id: string; label: string }[] }[] = [
  {
    group: "Dialogue & voice",
    items: [
      { id: "A1", label: "Line cut off" },
      { id: "A2", label: "Line missing / wrong words" },
      { id: "A3", label: "Wrong or two characters speak" },
      { id: "A4", label: "Voice changed" },
      { id: "A5", label: "Lip sync off" },
      { id: "A6", label: "Extra sound / talking along" },
      { id: "A7", label: "Line timing" },
      { id: "A8", label: "Audio glitch at join" },
    ],
  },
  {
    group: "Characters",
    items: [
      { id: "B1", label: "Duplicate character" },
      { id: "B2", label: "Extra / missing person" },
      { id: "B3", label: "Face / identity changed" },
      { id: "B4", label: "Outfit / accessory wrong" },
      { id: "B5", label: "Unwanted feature (tail…)" },
    ],
  },
  {
    group: "Bodies",
    items: [
      { id: "C1", label: "Joint / limb deformed" },
      { id: "C2", label: "Hands / fingers" },
      { id: "C3", label: "Extra / missing arm or leg" },
      { id: "C4", label: "Bodies merge on contact" },
      { id: "C5", label: "Face distorted" },
      { id: "C6", label: "Sliding / floating" },
    ],
  },
  {
    group: "Props",
    items: [
      { id: "D1", label: "Prop duplicated / split" },
      { id: "D2", label: "Prop changes / vanishes" },
      { id: "D3", label: "Prop through hand / floating" },
      { id: "D4", label: "Wrong physics" },
      { id: "D5", label: "Prop wrong at shot start" },
    ],
  },
  {
    group: "Action",
    items: [
      { id: "E1", label: "Events in wrong order" },
      { id: "E2", label: "Should be still but moves" },
      { id: "E3", label: "Planned action missing" },
      { id: "E4", label: "Pose not as storyboard" },
      { id: "E5", label: "Wrong expression" },
    ],
  },
  {
    group: "Camera & scene",
    items: [
      { id: "F1", label: "Hidden cut / jump" },
      { id: "F2", label: "Unwanted zoom / pan" },
      { id: "F3", label: "Background morphs" },
      { id: "F4", label: "Light jump" },
      { id: "F5", label: "Haze / mist" },
      { id: "F6", label: "Flicker" },
    ],
  },
  {
    group: "Other",
    items: [
      { id: "G1", label: "Garbled text" },
      { id: "S1", label: "Weak for Shorts (hook / payoff)" },
    ],
  },
];

const LABELS = new Map(REVIEW_CHECKS.flatMap((g) => g.items.map((i) => [i.id, i.label] as const)));
export const checkLabel = (id: string) => LABELS.get(id) || id;

export function clock(seconds: number, decimals = 1): string {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(decimals).padStart(decimals ? 3 + decimals : 2, "0")}`;
}

// Finished takes that can be reviewed (anything with a video), newest first.
export function reviewTakes(story: Story): VideoRun[] {
  return story.videos.filter((run) => run.status === "done" && Boolean(run.video));
}

// Where each segment starts in the played file (segments + 1 values; empty when the take has no recorded lengths):
// the real cut points from GET /api/segments/bounds when known, else the recorded lengths scaled to the file's length
// (H3 segments run a few frames long, so that guess can be ~0.3 s off at a boundary).
export function segmentStarts(run: VideoRun, fileSeconds: number, bounds?: number[]): number[] {
  const durations = run.durations || [];
  if (bounds && bounds.length === durations.length + 1) return bounds;
  if (!durations.length) return [];
  const sum = durations.reduce((a, b) => a + b, 0);
  const scale = fileSeconds > 0 && sum > 0 ? fileSeconds / sum : 1;
  const starts = [0];
  for (const d of durations) starts.push(starts[starts.length - 1] + d * scale);
  return starts;
}

// 1-based segment number of the story at `time` (a take that started later in the story counts from firstSegment).
export function segmentAt(run: VideoRun, time: number, fileSeconds: number, bounds?: number[]): number | null {
  const starts = segmentStarts(run, fileSeconds, bounds);
  if (!starts.length) return null;
  let index = starts.findIndex((start, i) => i < starts.length - 1 && time >= start && time < starts[i + 1]);
  if (index < 0) index = starts.length - 2;
  return index + (run.firstSegment || 1);
}

export function takeName(run: VideoRun): string {
  const quality = run.ultraFast ? "ULTRA FAST" : run.devMode ? "DEV" : "FULL";
  return `${new Date(run.finishedAt || run.createdAt).toLocaleString()} · ${quality} · seed ${run.seed}${run.aspectRatio ? ` · ${run.aspectRatio.split(" ")[0]}` : ""}`;
}

// The report to give an AI tool (Claude Code, Codex…): what to fix around which second, segment by segment.
export function reviewReport(story: Story, runId: string, options: { includeFixed?: boolean; fileSeconds?: number; bounds?: number[] } = {}): string {
  const run = story.videos.find((r) => r.id === runId);
  const all = (story.reviewNotes || []).filter((n) => n.runId === runId).sort((a, b) => a.time - b.time);
  const notes = options.includeFixed ? all : all.filter((n) => !n.fixed);
  const fixedCount = all.filter((n) => n.fixed).length;
  const starts = run ? segmentStarts(run, options.fileSeconds || 0, options.bounds) : [];
  const first = run?.firstSegment || 1;
  const segmentText = (segment: number | null) => {
    if (segment === null) return "segment ?";
    const i = segment - first;
    const range = starts.length > i + 1 ? ` (${clock(starts[i], 0)}–${clock(starts[i + 1], 0)})` : "";
    const title = story.frames[segment - 1]?.title;
    return `segment ${segment}${range}${title ? ` "${title}"` : ""}`;
  };
  const lines: string[] = [
    `# Video review: #${story.code || story.id} "${story.title}"`,
    "",
    `- Story: H3 Story Prompt Workshop, id ${story.id} (http://localhost:38217/stories/${story.id}/video)`,
    run ? `- Take: ${takeName(run)} · ${run.segmentCount} segments · take id ${run.id}` : `- Take: ${runId}`,
    `- Reviewed: ${new Date().toLocaleString()} · ${notes.length} issue${notes.length === 1 ? "" : "s"} to fix${fixedCount ? ` · ${fixedCount} already fixed${options.includeFixed ? " (listed, marked FIXED)" : " (not listed)"}` : ""}`,
    "",
    "## What to fix (time in this take · segment · problem · owner's note)",
    "",
  ];
  if (!notes.length) lines.push("Nothing open: the owner found no problems in this take.");
  notes.forEach((n, i) => {
    const checks = n.checks.map((c) => `${c} ${checkLabel(c)}`).join("; ");
    lines.push(
      `${i + 1}. **${clock(n.time)}** · ${segmentText(n.segment)} · ${checks || "issue"}${n.note ? ` — "${n.note}"` : ""}${n.fixed ? " · FIXED" : ""}`,
    );
  });
  const segments = [...new Set(notes.filter((n) => !n.fixed && n.segment !== null).map((n) => n.segment as number))].sort((a, b) => a - b);
  if (segments.length) {
    lines.push(
      "",
      `## Segments to fix: ${segments.join(", ")}`,
      "",
      "How to fix:",
      `1. Read the prompts of those segments (h3_get_story) and change only them. Use the fix table in ${CHECKLIST_PATH} (section 3) for each check id above; keep everything the owner did not mark.`,
      "2. Save the changes as a new prompt set (keep the old one), then re-render only those segments on this take (h3_rerender_segments with this take id, 2–4 seeds for hard cases).",
      "3. Check each new segment against the notes (frames around the times above; Whisper for dialogue) before telling the owner which take to watch.",
    );
  }
  return lines.join("\n");
}
