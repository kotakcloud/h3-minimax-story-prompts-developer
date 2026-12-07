import type { ReviewNote, Story, VideoRun } from "./types";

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

// Hard failures: a take with one of these still open is not approvable, however good the rest looks.
export const HARD_CHECKS = new Set(["A2", "A3", "B1", "B2", "B3", "F1"]);

// Open hard-failure notes of a take (unfixed).
export function hardFailures(story: Story, runId: string) {
  return (story.reviewNotes || []).filter((n) => n.runId === runId && !n.fixed && n.checks.some((c) => HARD_CHECKS.has(c)));
}

// A ready sentence to work into the segment's prompt for each check (positive wording; H3 can add, not subtract).
export const FIX_PATCHES: Record<string, string> = {
  A1: "End the line at least 1.5 s before the segment ends: give the segment 1-2 s more, or split it.",
  A2: "Quote the script line word for word, once, in its <d> line; nobody says anything else.",
  A3: "The speaker's face is in frame for the whole line; every other character's lips stay closed.",
  A4: "Give the speaker the same voice description as in the other segments (or a voice reference).",
  A5: "Keep the speaker facing the camera, mouth clearly visible, while speaking.",
  A6: "State 'the only speech in this segment is <line>' in the soundscape.",
  B1: "Write 'exactly one <name>' and, for 3+ people, the left-to-right order; make the prompt match the panel (pose, place, props in hand).",
  B2: "Name exactly who is in frame ('only <A> and <B> are in the frame').",
  B3: "Paste the character's cast-library look word for word; keep the reference sheet attached.",
  B4: "Paste the exact outfit text from the cast library.",
  C2: "Keep hands simple: resting, holding one object, no fast finger movement.",
  C4: "Keep a small gap between characters; touches are brief and gentle.",
  D1: "'only one <prop>', held in <which hand> from the first frame (only if the panel shows it).",
  D2: "'<prop> stays in <hand> for the whole segment'.",
  D5: "Describe the prop exactly as the panel shows it at the first frame.",
  E1: "Number the actions in order with times ('first…, then at 00:04…').",
  E3: "Give the planned action its own sentence with a time.",
  E4: "Describe the pose exactly as the panel shows it (standing / sitting, facing).",
  F1: "One continuous shot with no cut: the segment opens on what the previous one ended on.",
  F2: "Static camera (or name the one camera move wanted).",
  F5: "Clear air, crisp light; leave smoke, mist and steam out of the prompt entirely.",
  F6: "Steady even light for the whole segment.",
  S1: "Open on the most surprising image or line; end on a clear payoff.",
};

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
// 0-based index of a story segment inside the take's Easy-Media project (video_<index>_1.mp4).
function fileIndex(run: VideoRun, segment: number): number {
  return segment - (run.firstSegment || 1) + (run.startedFrom?.segments || 0);
}

export const CHECK_SCRIPT = "C:\\myfiles\\projects\\my\\ai-handoffs\\tools\\check_segment.py";
export const EMBEDDED_PYTHON = "C:\\myfiles\\VNCCS_Easy-Install\\ComfyUI-Easy-Install\\python_embeded\\python.exe";

// projectDir: the take's Easy-Media folder on disk (server only); without it the report names it under ComfyUI's output.
// Review rounds: a take re-rendered from another (basedOn + rerendered segments) is the next round. The owner re-checks
// only the re-rendered segments; open notes of earlier rounds on segments that were not re-rendered still apply (same
// footage) and are carried over.
export type ReviewRound = {
  round: number;
  basedOn?: string;
  recheck: number[];
  carried: ReviewNote[];
};

export function reviewRound(story: Story, runId: string): ReviewRound {
  const byId = new Map(story.videos.map((run) => [run.id, run]));
  const chain = [];
  let current = byId.get(runId);
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.push(current);
    current = current.basedOn ? byId.get(current.basedOn.runId) : undefined;
  }
  const take = chain[0];
  // Segments replaced since an ancestor: everything re-rendered in the takes between it and this one.
  const carried: ReviewNote[] = [];
  const replaced = new Set<number>();
  for (let i = 0; i < chain.length - 1; i++) {
    for (const n of chain[i].rerendered || []) replaced.add(n);
    const parent = chain[i + 1];
    for (const note of story.reviewNotes || []) {
      if (note.runId === parent.id && !note.fixed && note.segment !== null && !replaced.has(note.segment)) carried.push(note);
    }
  }
  return { round: chain.length, ...(take?.basedOn ? { basedOn: take.basedOn.runId } : {}), recheck: [...(take?.rerendered || [])].sort((a, b) => a - b), carried };
}

export function reviewReport(
  story: Story,
  runId: string,
  options: { includeFixed?: boolean; fileSeconds?: number; bounds?: number[]; projectDir?: string } = {},
): string {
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
  // Where a time falls inside its segment, for checking the segment's own file.
  const inSegment = (time: number, segment: number | null) => {
    if (segment === null) return "";
    const start = starts[segment - first];
    return start === undefined ? "" : ` (${(time - start).toFixed(1)} s into the segment)`;
  };
  const revision = run ? story.promptRevisions.find((r) => r.id === run.revisionId) : undefined;
  const folder = run ? options.projectDir || `<ComfyUI output>\\easy_media\\projects\\${run.project}` : "";
  const when = (iso?: string) => (iso ? new Date(iso).toLocaleString() : "?");
  const lines: string[] = [
    `# Video review: #${story.code || story.id} "${story.title}"`,
    "",
    `- Story: H3 Story Prompt Workshop, id ${story.id} (http://localhost:38217/stories/${story.code || story.id}/video)`,
    run
      ? `- Take: take id ${run.id} · ${run.ultraFast ? "ULTRA FAST" : run.devMode ? "DEV" : "FULL"} · seed ${run.seed}${run.aspectRatio ? ` · ${run.aspectRatio.split(" ")[0]}` : ""} · ${run.segmentCount} segments · started ${when(run.createdAt)}, finished ${when(run.finishedAt)}`
      : `- Take: ${runId}`,
    ...(run
      ? [
          `- Prompts that rendered this take: prompt set ${run.revisionId}${run.revisionId === story.activeRevisionId ? " (the active set)" : " (NOT the active set: h3_get_story shows a newer one; start from the text below)"}`,
          `- Segment files: ${folder}\\video_<n>_1.mp4 (n = segment − 1; check these, not the joined video)`,
        ]
      : []),
    ...(() => {
      const r = run ? reviewRound(story, runId) : null;
      if (!r || r.round < 2) return [];
      return [
        `- Review round ${r.round}: re-rendered from take ${r.basedOn} — the owner re-checks only segment${r.recheck.length === 1 ? "" : "s"} ${r.recheck.join(", ") || "?"}` +
          (r.carried.length ? `; ${r.carried.length} open note(s) from earlier rounds on untouched segments still apply (${[...new Set(r.carried.map((n) => n.segment))].join(", ")})` : ""),
      ];
    })(),
    `- Reviewed: ${new Date().toLocaleString()} · ${notes.length} issue${notes.length === 1 ? "" : "s"} to fix${fixedCount ? ` · ${fixedCount} already fixed${options.includeFixed ? " (listed, marked FIXED)" : " (not listed)"}` : ""}`,
    "",
  ];
  const hard = notes.filter((n) => !n.fixed && n.checks.some((c) => HARD_CHECKS.has(c)));
  lines.push(
    hard.length
      ? `**Verdict: BLOCKED.** ${hard.length} hard failure${hard.length === 1 ? "" : "s"} (${[...new Set(hard.flatMap((n) => n.checks.filter((c) => HARD_CHECKS.has(c))))].map((c) => `${c} ${checkLabel(c)}`).join(", ")}): this take must not be approved or sent to FULL until they are fixed, whatever else looks good.`
      : notes.length
        ? "**Verdict: fixable.** No hard failures open; fix the notes below."
        : "**Verdict: no open notes.**",
    "",
    "## What to fix (time in this take · segment · problem · owner's note)",
    "",
  );
  if (!notes.length) lines.push("Nothing open: the owner found no problems in this take.");
  notes.forEach((n, i) => {
    const checks = n.checks.map((c) => `${c} ${checkLabel(c)}`).join("; ");
    lines.push(
      `${i + 1}. **${clock(n.time)}**${inSegment(n.time, n.segment)} · ${segmentText(n.segment)} · ${checks || "issue"}${n.note ? ` — "${n.note}"` : ""}${n.fixed ? " · FIXED" : ""}`,
    );
  });
  const segments = [...new Set(notes.filter((n) => !n.fixed && n.segment !== null).map((n) => n.segment as number))].sort((a, b) => a - b);
  if (segments.length) {
    lines.push(
      "",
      `## Segments to fix: ${segments.join(", ")}`,
      "",
      "How to fix:",
      `1. Start from the prompts below (the set that rendered this take) and change only these segments. Use the fix table in ${CHECKLIST_PATH} (section 3) for each check id above; keep everything the owner did not mark. Describe what should be there; never write "no person / no steam" (negatives tend to cause it).`,
      `2. Save the changes as a new prompt set (keep the old one), then re-render all these segments on this take with ONE seed (h3_rerender_segments with this take id). Follow it with h3_video_status, always passing its runId and wait. A segment followed by one with join "continuous" re-renders that one too.`,
      `3. Check each new segment against the notes: \`"${EMBEDDED_PYTHON}" ${CHECK_SCRIPT} --story ${story.id} --take <new take id> --segment <n> --times <seconds into the segment>\` gives frames, the Whisper transcript and the loudness of each line.`,
      "4. Re-render only the segments that still fail, on the new take with the next seed (up to 3 more seeds). Then tell the owner which take to watch and what is still not right.",
    );
    lines.push("", "## Prompt patches per segment (work these into the prompt; rewrite every line that contradicts them)", "");
    for (const segment of segments) {
      const checks = [...new Set(notes.filter((n) => !n.fixed && n.segment === segment).flatMap((n) => n.checks))];
      const patches = checks.filter((c) => FIX_PATCHES[c]).map((c) => `  - ${c}${HARD_CHECKS.has(c) ? " (HARD)" : ""}: ${FIX_PATCHES[c]}`);
      lines.push(`- Segment ${segment}:`, ...(patches.length ? patches : ["  - (no ready patch: follow the owner's note)"]));
    }
    if (run) {
      lines.push("", "## Prompts of these segments as rendered in this take", "");
      for (const segment of segments) {
        const prompt = revision?.segments[segment - 1];
        lines.push(
          `### Segment ${segment} · file video_${fileIndex(run, segment)}_1.mp4${prompt ? ` · ${prompt.duration} s${prompt.join ? ` · join ${prompt.join}` : ""}` : ""}`,
          "",
          prompt ? "```text\n" + prompt.prompt.trim() + "\n```" : "(prompt set not found on the story)",
          "",
        );
      }
    }
  }
  return lines.join("\n");
}
