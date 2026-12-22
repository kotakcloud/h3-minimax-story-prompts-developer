import type { ImportedFrom } from "./video-package";

export type Character = {
  id: string;
  name: string;
  look: string;
  voiceOnly?: boolean;
};

export const STORY_FORMATS = [
  "dialogue_reversal",
  "logic_twist",
  "visual_gag",
  "misunderstanding",
  "escalation",
  "callback",
  "narrative",
  "emotional_moment",
] as const;

export type StoryBeat = {
  id: string;
  purpose: string;
  delivery: string;
  content: string;
  seconds: number;
};

export type StoryAnalysis = {
  format: string;
  formatReason: string;
  premise: string;
  payoff: string;
  logicOk: boolean;
  logicIssue: string;
  suggestedGist: string;
  narrator: boolean;
  tone: string;
  sensitivity: string;
  beats: StoryBeat[];
  // Quick estimate written by the same Analyze call (older analyses have none): how many moments could stand alone as
  // a YouTube Short / Reel. The Shorts check (story.shortsCheck) is the detailed version.
  shorts?: { count: number; moments: string[]; tip: string };
};

// One problem the owner marked while watching a take: the time, the segment it falls in, checklist ids
// (AI-CHECKLIST-video-review.md: A1, B1, …) and a note.
export type ReviewNote = {
  id: string;
  runId: string;
  time: number;
  // 1-based segment at that time; null when the take has no recorded segment lengths.
  segment: number | null;
  checks: string[];
  note: string;
  at: string;
  fixed?: boolean;
};

// One moment of the story that could be published as its own Short (vertical, under a minute, makes sense alone).
export type ShortsCandidate = {
  title: string;
  // 1-based segments (or beats, when the story has no segments yet) the Short is cut from, inclusive.
  from: number;
  to: number;
  unit: "segment" | "beat";
  seconds: number;
  // What grabs the viewer in the first 1–2 seconds, and what pays off at the end.
  hook: string;
  payoff: string;
  standalone: boolean;
  loop: boolean;
  // 1–10; 7 or more counts as Shorts-worthy.
  score: number;
  why: string;
  // The smallest change that would make this moment a (better) Short; empty when none is needed.
  fix: string;
  // More than half of it is inside a better-scored candidate: the same Short cut differently, not counted again.
  overlaps?: boolean;
};

// The Shorts check: an AI review of how many Shorts the story can give and how to get more. Saved on the story.
export type ShortsCheck = {
  at: string;
  // What it read: the gist and beats only, or the written segments (exact cut points).
  source: "gist" | "segments";
  count: number;
  candidates: ShortsCandidate[];
  issues: string[];
  suggestions: string[];
  // The story rewritten so it gives 3+ Shorts; empty when it already does.
  shortsGist: string;
};

export type StoryLocation = {
  // L1 = the story's main location (Story.location, id often unset), L2, L3… = Story.moreLocations.
  id?: string;
  name: string;
  description: string;
  generated: boolean;
  // Pictures of the place (Image tab), stored in the story's ComfyUI folder; view = the camera view, e.g. master,
  // reverse. They show in the Prompts tab's picture picker; the AI steps never get them.
  images?: LocationImage[];
};

export type LocationImage = { filename: string; subfolder: string; type: string; view?: string; originalName?: string };

// An object that recurs and must look the same in every segment (a magic watch, a gift box). P1, P2…
export type StoryProp = {
  id: string;
  name: string;
  look: string;
};

export const IMAGE_ASPECT_RATIOS = [
  "16:9 (Widescreen)",
  "9:16 (Portrait Widescreen)",
  "1:1 (Square)",
  "4:3 (Standard)",
  "3:4 (Portrait Standard)",
  "3:2 (Photo)",
  "2:3 (Portrait Photo)",
  "21:9 (Ultrawide)",
] as const;

export type ImageSettings = {
  aspectRatio: string;
  megapixels: number;
  seed: number;
};

export type ReferenceImage = {
  id: string;
  filename: string;
  subfolder: string;
  type: string;
  prompt: string;
  seed: number;
  aspectRatio: string;
  megapixels: number;
  createdAt: string;
  // "upload" = the user's own picture (no prompt or seed); missing = generated in ComfyUI.
  source?: "upload";
  originalName?: string;
  // A storyboard grid of scene panels (read left to right, top to bottom). The panels are also
  // stored cut out, for the one-panel-per-segment feed.
  grid?: {
    rows: number;
    cols: number;
    panelAspectRatio: string;
    panels: { filename: string; subfolder: string; type: string }[];
  };
};

export type VideoEngine =
  | "long-take"
  | "story-v2"
  | "veda-turbo"
  | "veda-turbo-mt"
  | "veda-turbo8"
  | "pika-flex"
  | "singularity-veda"
  | "sage-sla";

// How Ref2VA prompts are written: timestamped beats for the long take, or the
// timestamp-free style the Story V2 workflow was proven with.
export type PromptStyle = "long-take" | "story-v2";

export function isPromptStyle(value: unknown): value is PromptStyle {
  return value === "long-take" || value === "story-v2";
}

// Story V2 prompts carry no timestamps; the workflow was proven only without them.
const TIMESTAMP = /\b\d{2}:\d{2}(?:\.\d{1,3})?\b/g;

export function promptTimestamps(prompt: string): string[] {
  return [...new Set(prompt.match(TIMESTAMP) || [])];
}

// The style the current prompt set was written in: as recorded on its revision, else
// inferred (older sets were all written for the long take, with timestamps).
export function activePromptStyle(story: Pick<Story, "segments" | "promptRevisions" | "activeRevisionId">): PromptStyle {
  const recorded = story.promptRevisions.find((revision) => revision.id === story.activeRevisionId)?.promptStyle;
  if (recorded) return recorded;
  return story.segments.some((segment) => promptTimestamps(segment.prompt).length > 0) ? "long-take" : "story-v2";
}

export type TwoPassMode = "" | "fast" | "sharp";

// A take counts as FULL when it is a FULL render, or DEV with the 2nd pass (x1.5): "DEV 1.5", or DEV+ with it: "DEV-PLUS 1.5".
export function isFullTake(run: { devMode: boolean; devPlus?: boolean; devTwoPass?: boolean }): boolean {
  return !run.devMode || Boolean(run.devTwoPass);
}

// DEV 2nd pass (Sharp) upscale factors. 1.5 is the default and every take before 2026-12-19 used it. Tested on Sherdil
// ch02 seg 14 (5 s, 2nd pass only): 1.5x 1440x832 284 s, 1.7x 1632x928 352 s (+24%), 2x 1920x1088 467 s (+64%, 3 tiles);
// a larger factor gives finer detail but drifts a little more from the DEV take.
export const DEV_UPSCALES = [1.5, 1.7, 2] as const;
export function devUpscale(value: unknown): number {
  const n = Number(value);
  return (DEV_UPSCALES as readonly number[]).includes(n) ? n : 1.5;
}
// "1.5", "1.7" or "2", for labels such as "DEV 1.7".
export function upscaleLabel(value: unknown): string {
  return String(devUpscale(value));
}

// The quality word shown for a take.
export function takeQuality(run: { ultraFast?: boolean; devMode: boolean; devPlus?: boolean; devTwoPass?: boolean; devUpscale?: number }): string {
  if (run.ultraFast) return "ULTRA FAST";
  if (run.devMode && run.devPlus && run.devTwoPass) return `DEV-PLUS ${upscaleLabel(run.devUpscale)}`;
  if (run.devMode && run.devTwoPass) return `DEV ${upscaleLabel(run.devUpscale)}`;
  if (run.devMode && run.devPlus) return "DEV+";
  return isFullTake(run) ? "FULL" : "DEV";
}

export type VideoSettings = {
  devMode: boolean;
  // Fast workflows only, on top of DEV: a small preview canvas and fewer steps, for trying out a story.
  ultraFast: boolean;
  // Fast workflows only, with DEV: DEV+ = a larger draft canvas (~0.74 MP, 1152x640 at 16:9) that is good enough to
  // finish with "1080p fast", so the approved take itself becomes the final (no FULL re-roll).
  devPlus?: boolean;
  // Fast workflows only, FULL only: the render node's second pass (latent upscale x1.5 + a short refine).
  // "fast" = first pass at FULL/2.25 pixels, same final size as FULL; "sharp" = first pass at FULL size, final x1.5.
  twoPass?: TwoPassMode;
  // Fast workflows, DEV only (not with ultra or DEV+): a second pass on the DEV canvas, latent upscale x1.5 + refine.
  devTwoPass?: boolean;
  // With devTwoPass: the upscale factor of the 2nd pass (1.5, 1.7 or 2; missing = 1.5).
  devUpscale?: number;
  // One render only (not saved): every segment gets the seed it had in this take's project folder (Sharp 1.5x from a
  // DEV take), so the first pass repeats the approved take instead of rolling a new one.
  seedsFromTake?: string;
  // One render only (not saved), with devTwoPass: the 2nd pass runs on this take's own clips (Sharp 1.5x · 2nd pass
  // only); a segment whose clip does not fit renders its first pass as usual.
  firstPassFromTake?: string;
  seed: number;
  engine: VideoEngine;
  // Story V2 only: pass-1 megapixels and steps for FULL and DEV renders.
  v2Megapixels: number;
  v2Steps: number;
  v2DevMegapixels: number;
  v2DevSteps: number;
  // Enhancement LoRAs chosen in the LoRA popup (enabled or not, so strengths are remembered).
  loras: { name: string; strength: number; enabled: boolean }[];
  // First-pass sampler (KSamplerSelect sampler_name) to try instead of the workflow's own; unset = the workflow's.
  sampler?: string;
  // First-pass scheduler (BasicScheduler) to try instead of the workflow's own; unset = the workflow's.
  scheduler?: string;
  // The video's shape (ref2va workflows): one of IMAGE_ASPECT_RATIOS, e.g. "9:16 (Portrait Widescreen)" for Shorts;
  // unset = the reference picture's (a storyboard's panel shape). The pictures are references, not first frames.
  aspectRatio?: string;
  // Test mode: render only segments onlyFrom..onlyFirst (1-based; onlyFirst 0 = all, onlyFrom 0 = from the first).
  onlyFirst: number;
  onlyFrom: number;
  // Continue into another story: its first `segments` segments are rendered right after this story's, in the same
  // take, so the workflow joins them as it joins any two segments (ref2va workflows).
  continueInto?: { storyId: string; code: string; title: string; segments: number };
  // Start from another story: its last `segments` segments are rendered first, then this story's, in the same take.
  startFrom?: { storyId: string; code: string; title: string; segments: number };
  // New videos play a sound when they are done (each run keeps its own tick, changeable while it runs).
  notifySound: boolean;
  // Local vision-model check run on each take when it finishes (a model id from lib/vlm-models.ts); empty = off.
  autoCheckModel?: string;
  // New videos start playing when they are done (on this story's page), or play in picture in picture.
  autoPlay: boolean;
  autoPlayPip: boolean;
  // New DEV takes get the 720p DEV finish (Open-H3 Regenerate, segment by segment) as soon as they are done.
  autoFinish720?: boolean;
  // Which finish that is: 720p, or 720p + RTX VSR to 1080p ("1080p-vsr"). Missing = 720p.
  autoFinishSize?: "720p" | "1080p-vsr";
  // Give H3 the story's voice samples (story.voiceSamples) on every segment, so each character keeps one voice
  // across cut segments (ref2va workflows).
  useVoiceSamples?: boolean;
  // Each take renders into a project folder of its own (ref2va workflows), so some of its segments can be re-rendered
  // later and the rest reused (Re-render segments). Unset = on.
  keepTakeSegments?: boolean;
};

// A character's voice sample: a short clean recording of the voice (up to 15 s are used) in ComfyUI's input folder.
export type VoiceSample = {
  filename: string;
  subfolder: string;
  type: string;
  seconds: number;
  createdAt: string;
  // Where it came from, for people: "upload: x.wav" or "take #10070 · segment 4 · 30.8–35.1 s".
  source: string;
};

export type VideoRunStatus = "queued" | "running" | "done" | "error" | "cancelled";

// One local-model check of a take: the model's answer about its frames (or why it failed).
export type VideoCheck = {
  model: string;
  at: string;
  text: string;
  error?: string;
  // How long the check took, in seconds. It runs on this PC only (ComfyUI + ffmpeg), so it costs no AI credit.
  seconds?: number;
  // Continuity flags measured on the take (lib/continuity.ts): what was seen and when.
  flags?: ContinuityFlag[];
  flagsError?: string;
};

// One moment the continuity measures want a person to look at. `picture` is the frame before (left) and after (right),
// stored in ComfyUI's input folder.
export type ContinuityFlag = {
  kind: "jump" | "cut" | "static" | "repeat" | "drift";
  at: number;
  end?: number;
  detail: string;
  picture?: { filename: string; subfolder: string; type: string; before: number; after: number };
};

export type VideoRun = {
  id: string;
  promptId: string;
  project: string;
  devMode: boolean;
  ultraFast?: boolean;
  devPlus?: boolean;
  twoPass?: "fast" | "sharp";
  devTwoPass?: boolean;
  // The 2nd pass factor when not 1.5 (1.7 or 2).
  devUpscale?: number;
  // Rendered with each segment's own seed from this take's project folder (Sharp 1.5x from a DEV take).
  seedsFrom?: string;
  // The 2nd pass ran on this take's clips (Sharp 1.5x · 2nd pass only).
  firstPassFrom?: string;
  // Queued with "Play a sound when done".
  notifySound?: boolean;
  // Play when done (opens the Video step), or play in picture in picture.
  autoPlay?: boolean;
  autoPlayPip?: boolean;
  seed: number;
  engine?: VideoEngine;
  megapixels?: number;
  steps?: number;
  // Veda Turbo / Sage SLA canvas.
  width?: number;
  height?: number;
  segmentCount: number;
  revisionId: string;
  // Recorded at queue time (older runs lack them; the list derives what it can).
  promptStyle?: PromptStyle;
  durations?: number[];
  aspectRatio?: string;
  imageId?: string;
  imageFilename?: string;
  // Set when the reference was a storyboard grid: what H3 got on each segment.
  gridFeed?: "whole" | "panels";
  // Enhancement LoRAs used, and how many of the prompt set's segments were rendered.
  loras?: { name: string; strength: number }[];
  // Characters whose voice samples were given to H3 (names, in <Audio k> order).
  voices?: string[];
  // Set when the run used another first-pass sampler than the workflow's own.
  sampler?: string;
  // Set when the run used another first-pass scheduler than the workflow's own.
  scheduler?: string;
  totalSegments?: number;
  // 1-based number of the first segment rendered, when the test range did not start at 1.
  firstSegment?: number;
  // Rendered together with the first segments of another story (Continue into), after this story's segments;
  // segmentCount and durations include them.
  continuedInto?: { storyId: string; code: string; title: string; segments: number };
  // Rendered after the last segments of another story (Start from), before this story's segments; segmentCount and
  // durations include them.
  startedFrom?: { storyId: string; code: string; title: string; segments: number; firstSegment: number };
  // The owner's own rating (1-5 stars) and note.
  rating?: number;
  note?: string;
  // Local-model checks of this take (one per model), and whether the owner has reviewed it by hand.
  checks?: VideoCheck[];
  reviewed?: boolean;
  // Set when the card was expanded or collapsed by hand (otherwise rated = collapsed).
  collapsed?: boolean;
  status: VideoRunStatus;
  // When the app first saw it running (it may have waited in ComfyUI's queue behind others).
  runningSince?: string;
  segmentsDone: number;
  error: string;
  video: { filename: string; subfolder: string; type: string } | null;
  createdAt: string;
  finishedAt: string;
  // Set when "Prepare production files" copied this generation's backup (lib/production-files.ts).
  production?: ProductionFiles;
  // Every ComfyUI job of the take when there was more than one (a re-render: one per range of segments); promptId is
  // the last of them.
  promptIds?: string[];
  // Rendered into a project folder of its own (project), which keeps its segments for later re-renders.
  keptSegments?: boolean;
  // A re-render: the take it was made from, and the segments rendered anew (1-based); the others are that take's.
  // resumed: a stopped or failed take continued from its first missing segment (Resume).
  basedOn?: { runId: string; resumed?: boolean };
  rerendered?: number[];
  // "2K finish": the take refined at 1080p/1440p by Open-H3 Regenerate 2K (lib/finish2k.ts); the latest one only.
  finish?: VideoFinish;
  // Archived takes sit at the bottom of the Video tab until restored or deleted; they leave the release lists.
  archived?: boolean;
  // Release chunks (Release view of the project): this take is a chunk of the project's dev release and/or prod release.
  release?: { dev?: boolean; prod?: boolean };
  // Queued with "Finish in 720p when done": the 720p DEV finish starts by itself once the take is done.
  autoFinish?: "720p" | "1080p-vsr";
  // Rendered from the Shorts panel (Generate 9:16): this Short's segments again on a portrait 9:16 canvas.
  short?: { title: string; from: number; to: number };
};

export type VideoFinish = {
  promptId: string;
  size: "720p" | "1080p-vsr" | "1080p" | "1440p";
  width: number;
  height: number;
  status: "queued" | "running" | "done" | "error" | "cancelled";
  queuePosition?: number;
  video?: { filename: string; subfolder: string; type: string } | null;
  error?: string;
  startedAt: string;
  // When the app first saw it running (it may have waited behind other jobs).
  runningSince?: string;
  finishedAt?: string;
  // 720p DEV finish: one ComfyUI job per segment (promptId is the last), joined when all are done.
  promptIds?: string[];
  segmentsDone?: number;
  segments?: number;
  // Which segments (1-based) this finish sent to ComfyUI and which it reused from an earlier finish ("-" in promptIds).
  refined?: number[];
  reused?: number[];
  // The last finish that completed, kept while a newer one runs, or after it was stopped or failed (still on disk).
  previous?: FinishedVersion;
};

export type FinishedVersion = Pick<VideoFinish, "size" | "width" | "height" | "finishedAt" | "refined" | "reused"> & {
  video: { filename: string; subfolder: string; type: string };
};

export type ProductionFiles = {
  folder: string;
  preparedAt: string;
  files: number;
  bytes: number;
  warnings: string[];
};

// A side-by-side video of 2-4 generations (file in data/comparisons/<story id>/<id>.mp4). The labels are a
// snapshot, so a comparison stays readable after a compared generation is deleted.
export type Comparison = {
  id: string;
  createdAt: string;
  items: { letter: string; runId: string; lines: string[] }[];
  audioFrom: number;
  duration: number;
  width: number;
  height: number;
  note: string;
};

// Takes played one after another as one video (file in data/joins/<story id>/<id>.mp4), e.g. the end of one story and
// the start of the next. The parts are a snapshot, so it stays readable after a take or story is deleted.
export type JoinedVideo = {
  id: string;
  createdAt: string;
  // "assembled": made in the Segment studio from the take picked for each segment of this story (one part per
  // segment, label "segment N · …").
  kind?: "assembled";
  parts: { storyId: string; code: string; title: string; runId: string; label: string }[];
  // A generated bridge between the two takes (ComfyUI, first/last-frame H3): the joined file is made once it is
  // rendered (duration stays 0 until then).
  bridge?: {
    promptId: string;
    status: "queued" | "running" | "assembling" | "done" | "error" | "cancelled";
    prompt: string;
    seconds: number;
    steps: number;
    seed: number;
    width: number;
    height: number;
    pinnedHead: number;
    pinnedTail: number;
    from: { filename: string; subfolder: string; type: string };
    to: { filename: string; subfolder: string; type: string };
    video?: { filename: string; subfolder: string; type: string } | null;
    error?: string;
    startedAt: string;
    finishedAt?: string;
  };
  duration: number;
  width: number;
  height: number;
  note: string;
};

export type Frame = {
  id: string;
  title: string;
  summary: string;
  duration: number;
  // Storyboard grid stories: the panel this frame plays (1-based) and how it joins the previous
  // frame. Without a join every frame after the first continues the take (the long-take default).
  panel?: number;
  // The panel was filled in by "+" on an earlier frame, not chosen for this frame: a later "+" may change it.
  panelAuto?: boolean;
  join?: "cut" | "continuous";
  // The owner's camera for this frame (ids from lib/camera.ts); missing = the AI chooses.
  cameraShot?: string;
  cameraMove?: string;
  // Where this frame plays: a location id (L1 = the main location, L2… = Story.moreLocations); missing = L1.
  location?: string;
};

export type BreakdownResult = {
  title: string;
  characters: Character[];
  frames: Frame[];
};

export type PromptSegment = {
  id: string;
  duration: number;
  prompt: string;
  // Copied from the frame when the prompts are written (storyboard grid stories).
  panel?: number;
  join?: "cut" | "continuous";
};

export type PromptRevision = {
  id: string;
  createdAt: string;
  segments: PromptSegment[];
  promptStyle?: PromptStyle;
  // Set on a copy whose spoken lines were translated (e.g. "Gujarati").
  language?: string;
  // Set on a copy made for another purpose, e.g. "no narrator" (the narrator taken out for a separate voice-over).
  variant?: string;
};

export const STORY_STEPS = ["gist", "cast", "image", "frames", "prompts", "export", "review", "video"] as const;
export type StoryStep = (typeof STORY_STEPS)[number];

// Chosen when a story is created. type-1 skips Cast and Export (it renders straight from the Video step), keeps a
// title typed by hand, has no Frames from grid and no Story V2 length note.
export const STORY_TYPES = ["regular", "type-1"] as const;
export type StoryType = (typeof STORY_TYPES)[number];

export function isStoryType(value: unknown): value is StoryType {
  return STORY_TYPES.includes(value as StoryType);
}

// The steps a story shows.
export function storySteps(story: Pick<Story, "imported" | "storyType">): readonly StoryStep[] {
  if (story.imported) return ["video"];
  return story.storyType === "type-1" ? STORY_STEPS.filter((step) => step !== "cast" && step !== "export") : STORY_STEPS;
}

// The title after an AI step: type-1 keeps one typed by hand.
export function aiTitle(story: Pick<Story, "title" | "titleEdited" | "storyType">, title: unknown): string {
  if (story.storyType === "type-1" && story.titleEdited) return story.title;
  return typeof title === "string" && title.trim() ? title : story.title;
}

export function stepLabel(step: StoryStep): string {
  if (step === "gist") return "Gist";
  if (step === "cast") return "Cast";
  if (step === "image") return "Image";
  if (step === "frames") return "Frames";
  if (step === "prompts") return "Prompts";
  if (step === "export") return "Export";
  if (step === "review") return "Review";
  return "Video";
}

// The gist every later step works from: the analysis' corrected version when the
// original had a logic problem, unless the user chose to keep the original.
export function effectiveGist(story: Pick<Story, "gist" | "analysis" | "useOriginalGist">): string {
  const suggested = story.analysis && !story.analysis.logicOk ? story.analysis.suggestedGist.trim() : "";
  return suggested && !story.useOriginalGist ? suggested : story.gist;
}

export const DEFAULT_VIDEO_SETTINGS: VideoSettings = {
  devMode: true,
  ultraFast: false,
  seed: 907327329980779,
  // Veda Turbo is the fastest workflow and the default for new stories.
  engine: "veda-turbo",
  v2Megapixels: 0.3,
  v2Steps: 10,
  v2DevMegapixels: 0.3,
  v2DevSteps: 10,
  loras: [],
  onlyFirst: 0,
  onlyFrom: 0,
  notifySound: false,
  autoPlay: false,
  autoPlayPip: false,
};

// Story V2 is proven with 3–8 s segments only (Themed Transformation Pipeline renders).
export const STORY_V2_MAX_SEGMENT_SECONDS = 8;

export const DEFAULT_IMAGE_SETTINGS: ImageSettings = {
  aspectRatio: "16:9 (Widescreen)",
  megapixels: 0.6,
  seed: 42,
};

// A group of stories. Stories from before projects existed are in DEFAULT_PROJECT_ID.
// characterText: the character designs pasted for the project; characters: the cards read from it (S numbers shared by
// the project's stories).
// videoSeed: the video seed new stories in the project start with (each story can still change its own).
export type Project = {
  id: string;
  name: string;
  createdAt: string;
  characterText?: string;
  characters?: Character[];
  // A voice sample per character card (by S number), for the project's stories: a story whose character has the same
  // number and name gets it as its voice sample (lib/project-voices.ts).
  voices?: Record<string, VoiceSample>;
  // The reference sheet (a picture) per character card, in ComfyUI's input folder h3-cast/<project id>/.
  sheets?: Record<string, ProjectSheet>;
  // Automatic voice per card (lib/auto-voice.ts): the job that is making it, or how the last one ended.
  voiceJobs?: Record<string, VoiceJob>;
  videoSeed?: number;
  // Archived projects are folded away in the project list (their stories stay as they are).
  archived?: boolean;
  // When the project was marked complete (folded under Completed projects, like archived); missing = still open.
  completedAt?: string;
  // A long video made of the project's stories as chapters (lib/production.ts).
  production?: Production;
  // Release view: the order of each section's clips (takes marked with release), and the last full join of each section.
  releaseOrder?: Partial<Record<ReleaseSection, ReleaseRef[]>>;
  releaseJoins?: Partial<Record<ReleaseSection, ReleaseJoin>>;
};
export type ProjectSheet = { filename: string; subfolder: string; type: string; source: string; createdAt: string };
// Auto voice: the first mid-to-long line the character speaks alone is rendered ULTRA FAST, its voice is cut out, cleaned
// and set as the card's voice; the throwaway take is deleted.
export type VoiceJob = {
  status: "queued" | "rendering" | "extracting" | "done" | "error";
  storyId?: string;
  code?: string;
  segment?: number;
  line?: string;
  runId?: string;
  error?: string;
  startedAt: string;
  updatedAt: string;
};
export type ReleaseSection = "dev" | "prod";
export type ReleaseRef = { storyId: string; runId: string };
export type ReleaseJoin = { createdAt: string; duration: number; width: number; height: number; clips: number };
export const DEFAULT_PROJECT_ID = "unknown";

// One chapter of a production: a story, its YouTube chapter title, and the take that is its final (missing = the
// Latest FULL take, else best-rated, else newest finished take).
export type ProductionChapter = { storyId: string; title?: string; runId?: string };
export type ProductionJoin = {
  id: string;
  createdAt: string;
  duration: number;
  width: number;
  height: number;
  video: { filename: string; subfolder: string; type: string };
  // YouTube chapter list ("0:00 Title" per line), with the intro's length added when published with one.
  chapters: string;
  // Which chapter files went in (chapter number -> "DEV 1080p-vsr" etc.).
  sources: string[];
  copiedTo?: string;
  // Each chapter's start in the joined video (seconds).
  starts?: number[];
  // The join with the background music mixed in (Production bgm).
  bgm?: { video: { filename: string; subfolder: string; type: string }; createdAt: string; tracks: string[]; copiedTo?: string };
};
// Background music for a production: the track from each listed chapter on (chapter 1 first); tracks are paths under
// the music library (lib/bgm.ts MUSIC_DIR) or absolute.
export type ProductionBgm = { sections: { chapter: number; track: string; tempo?: number }[]; lufs?: number };
export type Production = {
  title?: string;
  // The production folder on disk (e.g. G:\My Drive\FableYatra - Video Productions/09 - Title); joins are copied to its video folder.
  folder?: string;
  chapters: ProductionChapter[];
  // The finish every chapter gets before joining (missing = none: the takes as rendered).
  finishSize?: "720p" | "1080p-vsr" | "1080p" | "1440p";
  bgm?: ProductionBgm;
  joins?: ProductionJoin[];
};

// A step's own AI model instead of the story's (blank or missing = the story's model).
export type StepModels = { frames?: string; prompts?: string };

// A note moved out of a prompt block's current note, kept as its history.
export type PromptNoteEntry = { text: string; at: string };

export type Story = {
  id: string;
  // A short unique number for people (10001, 10002…), given once and never changed; the id stays the real key.
  code: string;
  projectId: string;
  // False right after the AI wrote the frames, until they are approved or edited by hand.
  framesApproved: boolean;
  // False right after Write H3 prompts, until the reminder to review them in Dialogue view is answered.
  promptsReviewed: boolean;
  // Reviewed up to here (Prompts step): segment id → its prompt when marked. A segment shows as reviewed while its
  // saved prompt is still that text, so an edited one drops out on its own.
  reviewedPrompts?: Record<string, string>;
  // Internal notes on prompt blocks (Prompts step): segment id → note. Only for you; never sent to a model or video.
  promptNotes?: Record<string, string>;
  // Past notes on prompt blocks: segment id → notes moved out of the current note (issue found, issue fixed, …),
  // newest first, each with when it was filed.
  promptNoteHistory?: Record<string, PromptNoteEntry[]>;
  // A picture chosen for one prompt block (Prompts step): segment id → the uploaded image. The video then starts that
  // segment from it instead of its storyboard panel or the reference image (ref2va workflows only).
  segmentImages?: Record<string, { filename: string; subfolder: string; type: string; originalName?: string }>;
  // Segments whose video gets no picture at all (Prompts step, ref2va workflows only): a continuing segment then starts
  // from the previous segment's last frames, so a character that moved stays where it ended. Wins over segmentImages.
  noReference?: string[];
  // Segment studio (Video step): segment id → the take (VideoRun id) picked for it, used by Assemble.
  segmentPicks?: Record<string, string>;
  // Voice samples: character id (S1, S2…) → its sample, used when videoSettings.useVoiceSamples is on.
  voiceSamples?: Record<string, VoiceSample>;
  // A free note, written in the story list.
  note: string;
  // Extra instructions sent with Break into frames ("do this, don't do that").
  frameInstructions: string;
  title: string;
  // The title was typed by hand.
  titleEdited: boolean;
  storyType: StoryType;
  step: StoryStep;
  gist: string;
  analysis: StoryAnalysis | null;
  // Latest Shorts check (lib/shorts.ts); missing until it is run.
  shortsCheck?: ShortsCheck;
  // The owner's review notes on takes (Video step › Review): what is wrong at which second (lib/review.ts).
  reviewNotes?: ReviewNote[];
  useOriginalGist: boolean;
  characters: Character[];
  // The main location (L1): the place of the reference image.
  location: StoryLocation;
  // Other places the story moves to (L2, L3…) and recurring props (P1…); frames say which location they play in.
  moreLocations?: StoryLocation[];
  props?: StoryProp[];
  imagePrompt: string;
  imageNegative: string;
  imageLayout: string;
  imageSettings: ImageSettings;
  referenceImages: ReferenceImage[];
  selectedImageId: string;
  videoSettings: VideoSettings;
  videos: VideoRun[];
  comparisons: Comparison[];
  joins?: JoinedVideo[];
  promptStyle: PromptStyle;
  // Include the optional H3 prompting tips (comedy, continuity, emotion…) when writing prompts.
  h3Tips: boolean;
  // OpenRouter model (or comma-separated fallback chain) for every AI step; blank = .env default.
  aiModel: string;
  // Frames / Prompts can use their own model instead.
  stepModels: StepModels;
  // Storyboard grid: give H3 the whole grid on every segment, or only the segment's own panel.
  gridFeed: "whole" | "panels";
  // Narration is added outside the video (TTS, Video step › Narration): H3 must not speak the narrator. Written prompts
  // then get their narrator lines moved to the narration track (with timing and tone), on-screen mouths stay closed
  // while the narration plays, and a render of a prompt set that still has narrator lines is refused.
  narrationOutside?: boolean;
  // A FULL take the owner made the "Latest FULL" by hand (Video step), and when: it stays the Latest FULL until a FULL
  // take finishes after that (latestFullTake in lib/video-run.ts).
  fullTakeMark?: { runId: string; at: string };
  // Archived stories are hidden from the story lists until unarchived.
  archived: boolean;
  // When the story was marked complete (listed under Completed instead of the open stories); missing = still open.
  completedAt?: string;
  // Production milestones the owner marks by hand: DEV done (one check on its pill), HQ done (two checks).
  devDone?: boolean;
  hqDone?: boolean;
  // Set when the story came from a video file: it then only has the Video step.
  imported: ImportedFrom | null;
  frames: Frame[];
  segments: PromptSegment[];
  promptRevisions: PromptRevision[];
  activeRevisionId: string;
  createdAt: string;
  updatedAt: string;
};

export function storyRevisions(story: Story): PromptRevision[] {
  if (story.promptRevisions.length > 0) return story.promptRevisions;
  if (story.segments.length === 0) return [];
  return [
    {
      id: story.activeRevisionId || "1",
      createdAt: story.updatedAt,
      segments: story.segments,
    },
  ];
}

export type StorySummary = {
  id: string;
  title: string;
  step: StoryStep;
  createdAt: string;
  updatedAt: string;
  frameCount: number;
  segmentCount: number;
  archived: boolean;
  completedAt?: string;
  devDone?: boolean;
  hqDone?: boolean;
  imported: boolean;
  storyType: StoryType;
  projectId: string;
  code: string;
  // The story's OpenRouter model (or chain); blank = the .env default.
  aiModel: string;
  stepModels: StepModels;
  note: string;
  // What its AI calls have cost so far (added by the story list route; 0 before the first counted call).
  aiCostUsd?: number;
  // How many characters the story has, and its picture (the selected reference image, else the newest one), for
  // pickers that show stories visually (Copy characters).
  characterCount?: number;
  picture?: { filename: string; subfolder: string; type: string } | null;
  // The most recently started generation that finished, for the story list.
  latestVideo: {
    filename: string;
    subfolder: string;
    type: string;
    createdAt: string;
    devMode: boolean;
    ultraFast: boolean;
    // Its stars (1-5), 0 when not rated.
    rating: number;
  } | null;
};

export function isStoryStep(value: string): value is StoryStep {
  return STORY_STEPS.includes(value as StoryStep);
}

// A story's page. The address shows its number (/stories/10078/video) when known; a bare id or number also works.
export function storyPath(ref: string | { id: string; code?: string }, step: StoryStep): string {
  return `/stories/${typeof ref === "string" ? ref : ref.code || ref.id}/${step}`;
}
