"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useLoggedFetch } from "@/components/debug-log";
import { IconButton, IconLink, Icons } from "@/components/icons";
import { DialogueView, type PromptParts } from "@/components/dialogue-view";
import { ReviewView } from "@/components/review-view";
import { renderEstimate, renderMode } from "@/lib/render-estimate";
import { ImportVideoFile } from "@/components/import-video-file";
import { OtherAiButton, runWithOtherAi, useOtherAi } from "@/components/other-ai";
import { ImportedDetails } from "@/components/imported-details";
import { Lightbox, type Slide } from "@/components/lightbox";
import { LoraDialog } from "@/components/lora-dialog";
import { ModelPicker } from "@/components/model-picker";
import { PromptDiffConfirm, PromptDiffLink } from "@/components/prompt-diff";
import { closePictureInPicture, VideoPlayer } from "@/components/video-player";
import { Finish2k, startFinish } from "@/components/finish-2k";
import { TakePicker, type PickedTake } from "@/components/take-picker";
import { GridScenePicker } from "@/components/grid-scene-picker";
import { LocationPictures, locationImageSrc } from "@/components/location-pictures";
import { SegmentPicturePicker, type PictureChoice, type PictureGroup } from "@/components/segment-picture-picker";
import { aspectNumber } from "@/lib/scene-join";
import { framesFromAnalysis } from "@/lib/beats";
import { applyLineDurations, applyLineTexts, dialogueText, parseDialogue, timingComment, timingFixes, type LineDuration, type LineText } from "@/lib/dialogue";
import { playDoneSound } from "@/lib/done-sound";
import { modelLabel, stepModel, storyModelsLabel } from "@/lib/models";
import { StepModelSelect } from "@/components/step-model-select";
import { CameraPicker } from "@/components/camera-picker";
import { DurationInput } from "@/components/duration-input";
import { SegmentListInput, SegmentRangeInput } from "@/components/segment-range-input";
import { clock, segmentAt } from "@/lib/review";
import { newId, copyText } from "@/lib/browser-safe";
import { duplicateSegmentId, frameFor, segmentTitle } from "@/lib/segment-ids";
import { CastEditor } from "@/components/cast-editor";
import { StoryPills } from "@/components/story-pills";
import { applyCast } from "@/lib/character-ids";
import { Money } from "@/components/money";
import { formatInr } from "@/lib/money";
import type { StoryCost } from "@/lib/story-cost";
import { nearestAspectRatio, panelPosition, selectedGrid } from "@/lib/grid";
import { allLocations, frameLocationId, hasManyLocations, keepPictures, placesOf } from "@/lib/locations";
import { FAST_ENGINE_STEPS, MAIN_ENGINES, ULTRA_STEPS, VIDEO_ENGINES, engineInfo, fastStorySize, isFastEngine, twoPassSizes } from "@/lib/engines";
import { UpdateCommentDialog } from "@/components/update-comment-dialog";
import { SegmentStudio, chosenTake, segmentTakes, takeLabel, type SegmentTake } from "@/components/segment-studio";
import { VoiceSamples } from "@/components/voice-samples";
import { NarrationPanel } from "@/components/narration-panel";
import { narratorSegments } from "@/lib/narration-text";
import { RerenderDialog } from "@/components/rerender-dialog";
import {
  isFastOrV2,
  isWholeFullTake,
  latestFullTake,
  latestWholeTake,
  otherOrientationRun,
  SHORT_ASPECT_RATIO,
  planRerender,
  planResume,
  planVideo,
  renderRange,
  rerenderProblem,
  rerenderRanges,
  runOrientation,
  sharpOverrides,
  sharpReuseOverrides,
  videoCardId,
  videoRunChanges,
  videoRunRecord,
  videoStatusQuery,
} from "@/lib/video-run";
import type { Branding, PublishChoice, PublishedVideo, PublishOptions } from "@/lib/publish";
import { PublishPanel } from "@/components/publish-panel";
import { ErrorText } from "@/components/error-text";
import { SectionRail } from "@/components/section-rail";
import { ShortsBadge, ShortsPanel, ShortsWarning } from "@/components/shorts-panel";
import { VideoReview } from "@/components/video-review";
import { shortsInput } from "@/lib/shorts";
import { TabStatus } from "@/lib/tab-status";
import { buildExportPayload, buildMarkdownExport, downloadJson, downloadMarkdown } from "@/lib/export";
import { movedIds } from "@/lib/prompt-diff";
import { PromptEditor } from "@/components/prompt-editor";
import { parsePromptsFile, type CutSegment, type PromptsFile, type PromptsImport } from "@/lib/prompt-exchange";
import type {
  JoinedVideo,
  Comparison,
  Character,
  Frame,
  PromptSegment,
  PromptRevision,
  PromptStyle,
  ReferenceImage,
  Story,
  StoryLocation,
  StoryProp,
  LocationImage,
  StoryStep,
  StoryAnalysis,
  StorySummary,
  Project,
  ProductionFiles,
  ShortsCandidate,
  VideoRun,
  VoiceSample,
} from "@/lib/types";
import {
  IMAGE_ASPECT_RATIOS,
  aiTitle,
  STORY_STEPS,
  storySteps,
  STORY_V2_MAX_SEGMENT_SECONDS,
  activePromptStyle,
  effectiveGist,
  promptTimestamps,
  stepLabel,
  storyPath,
  storyRevisions,
} from "@/lib/types";

import { DEV_UPSCALES, devUpscale, isFullTake, takeQuality, upscaleLabel } from "@/lib/types";
import type { VideoCheck } from "@/lib/types";
import { DEFAULT_VLM_MODEL, VLM_MODELS, vlmLabel } from "@/lib/vlm-models";
import { castCheck } from "@/lib/project-cast";
type Busy = "analyze" | "shorts" | "cast" | "imagePrompt" | "image" | "upload" | "translate" | "compare" | "breakdown" | "prompts" | "update" | "export" | "import" | "video" | "split" | "assemble" | null;

// Segment studio open on the Video step (remembered per browser).
const SEGMENT_STUDIO_KEY = "h3-segment-studio-open";

const VIDEO_POLL_MS = 5000;

// What the prompt routes need to know about a storyboard grid reference (null otherwise).
function gridForPrompts(story: Story) {
  const grid = selectedGrid(story)?.grid;
  return grid ? { rows: grid.rows, cols: grid.cols, feed: story.gridFeed } : null;
}

// Uploaded pictures are stored as PNG (the long take reads the size from the PNG header),
// scaled down to at most this many pixels.
const UPLOAD_MAX_PIXELS = 4_000_000;

async function toPng(file: File): Promise<{ blob: Blob; width: number; height: number; canvas: HTMLCanvasElement }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, Math.sqrt(UPLOAD_MAX_PIXELS / (bitmap.width * bitmap.height)));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot convert the image.");
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not convert the image to PNG.");
  return { blob, width, height, canvas };
}

// Cuts a storyboard grid into its panels (reading order), trimming near-white gutters and margins
// from each cell's edges so the panels hold picture only.
async function cutPanels(
  canvas: HTMLCanvasElement,
  rows: number,
  cols: number,
): Promise<{ blob: Blob; width: number; height: number }[]> {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot cut the grid.");
  const cellW = canvas.width / cols;
  const cellH = canvas.height / rows;
  const isBlank = (x: number, y: number, w: number, h: number) => {
    const data = context.getImageData(x, y, Math.max(1, w), Math.max(1, h)).data;
    let light = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 235 && data[i + 1] > 235 && data[i + 2] > 235) light += 1;
    }
    return light / (data.length / 4) > 0.97;
  };
  const panels: { blob: Blob; width: number; height: number }[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      let x0 = Math.round(col * cellW);
      let y0 = Math.round(row * cellH);
      let x1 = Math.round((col + 1) * cellW);
      let y1 = Math.round((row + 1) * cellH);
      const maxTrimX = Math.round(cellW * 0.08);
      const maxTrimY = Math.round(cellH * 0.08);
      for (let i = 0; i < maxTrimX && isBlank(x0, y0, 1, y1 - y0); i += 1) x0 += 1;
      for (let i = 0; i < maxTrimX && isBlank(x1 - 1, y0, 1, y1 - y0); i += 1) x1 -= 1;
      for (let i = 0; i < maxTrimY && isBlank(x0, y0, x1 - x0, 1); i += 1) y0 += 1;
      for (let i = 0; i < maxTrimY && isBlank(x0, y1 - 1, x1 - x0, 1); i += 1) y1 -= 1;
      const panel = document.createElement("canvas");
      panel.width = x1 - x0;
      panel.height = y1 - y0;
      panel.getContext("2d")?.drawImage(canvas, x0, y0, panel.width, panel.height, 0, 0, panel.width, panel.height);
      const blob = await new Promise<Blob | null>((resolve) => panel.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Could not cut the grid.");
      panels.push({ blob, width: panel.width, height: panel.height });
    }
  }
  return panels;
}

const BUSY_LABELS: Record<NonNullable<Busy>, string> = {
  analyze: "Story analysis",
  shorts: "Shorts check",
  cast: "Cast",
  imagePrompt: "Image prompt",
  image: "Reference image",
  upload: "Uploading image",
  translate: "Translating dialogue",
  compare: "Building comparison",
  breakdown: "Frames",
  prompts: "H3 prompts",
  update: "Prompt update",
  export: "Video file export",
  import: "Importing the new cut",
  video: "Sending video",
  split: "Splitting frame",
  assemble: "Assembling segments",
};

// The hibernate ticks live in this browser tab only and never in the story, so a forgotten tick cannot hibernate
// the machine after a later render. The tick under Generate video is the default for new videos; each video in
// progress has its own tick (its id in the tab's list), like Auto-play.
const HIBERNATE_COUNTDOWN_MS = 60_000;
const HIBERNATE_RETRY_MS = 30_000;

function hibernateKey(storyId: string) {
  return `h3-hibernate-${storyId}`;
}

function readHibernateTick(storyId: string) {
  try {
    return window.sessionStorage.getItem(hibernateKey(storyId)) === "1";
  } catch {
    return false;
  }
}

function hibernateRunsKey(storyId: string) {
  return `h3-hibernate-runs-${storyId}`;
}

function readHibernateRuns(storyId: string): string[] {
  try {
    const list = JSON.parse(window.sessionStorage.getItem(hibernateRunsKey(storyId)) || "[]");
    return Array.isArray(list) ? list.map(String) : [];
  } catch {
    return [];
  }
}

function writeHibernateRuns(storyId: string, ids: string[]) {
  try {
    if (ids.length) window.sessionStorage.setItem(hibernateRunsKey(storyId), JSON.stringify(ids));
    else window.sessionStorage.removeItem(hibernateRunsKey(storyId));
  } catch {
    // Storage blocked: the ticks just last until this page changes.
  }
}

function writeHibernateTick(storyId: string, on: boolean) {
  try {
    if (on) window.sessionStorage.setItem(hibernateKey(storyId), "1");
    else window.sessionStorage.removeItem(hibernateKey(storyId));
  } catch {
    // Storage blocked: the tick just lasts until this page changes.
  }
}

// The storyboard grid's rows x columns last used in this browser, for every story.
const GRID_SIZE_KEY = "h3-grid-size";

function lastGridSize(): { rows: number; cols: number } {
  try {
    const saved = JSON.parse(window.localStorage.getItem(GRID_SIZE_KEY) || "null") as { rows?: unknown; cols?: unknown } | null;
    const size = (value: unknown) => Math.max(1, Math.min(4, Math.round(Number(value) || 2)));
    return saved ? { rows: size(saved.rows), cols: size(saved.cols) } : { rows: 2, cols: 2 };
  } catch {
    return { rows: 2, cols: 2 };
  }
}

function rememberGridSize(rows: number, cols: number) {
  try {
    window.localStorage.setItem(GRID_SIZE_KEY, JSON.stringify({ rows, cols }));
  } catch {
    // Storage blocked: the size just resets next time.
  }
}

// Frames step: "+" on a panel also switches that frame to a Cut when it moves to a later panel (remembered here).
const CUT_ON_NEXT_PANEL_KEY = "h3-cut-on-next-panel";

function readCutOnNextPanel(): boolean {
  try {
    return window.localStorage.getItem(CUT_ON_NEXT_PANEL_KEY) !== "0";
  } catch {
    return true;
  }
}

// Disk space in KB / MB / GB, for the archived takes' estimates.
function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

function formatDuration(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function newFrameId(frames: Frame[]): string {
  return `f${Math.max(0, ...frames.map((frame) => Number(frame.id.replace(/\D/g, "")) || 0)) + 1}`;
}

// Under a take's player: the playhead time and the story segment it is in, as the Review shows them.
function TakeClock({
  storyId,
  run,
  time,
  length,
  onSegment,
}: {
  storyId: string;
  run: VideoRun;
  time: number;
  length: number;
  onSegment: (number: number) => void;
}) {
  const [bounds, setBounds] = useState<number[] | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    fetch(`/api/segments/bounds?storyId=${encodeURIComponent(storyId)}&runId=${encodeURIComponent(run.id)}`)
      .then((response) => (response.ok ? response.json() : { bounds: [] }))
      .then((data: { bounds?: number[] }) => {
        if (alive) setBounds(data.bounds || []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [storyId, run.id]);
  const segment = segmentAt(run, time, length, bounds);
  return (
    <span className="font-mono">
      {clock(time)}
      {segment !== null ? (
        <>
          <span className="font-sans"> · </span>
          <button
            type="button"
            onClick={() => onSegment(segment)}
            title={`Open segment ${segment} in the Prompts tab`}
            className="font-sans underline underline-offset-2 hover:text-foreground"
          >
            segment {segment}
          </button>
        </>
      ) : null}
    </span>
  );
}

// The quality name of a take, as its card shows it (DEV 1.5, DEV+, FULL 2P x1.5 ...).
function runQualityLabel(run: VideoRun): string {
  return run.ultraFast ? "ULTRA FAST" : run.devMode && run.devPlus && run.devTwoPass ? `DEV-PLUS ${upscaleLabel(run.devUpscale)}` : run.devMode && run.devTwoPass ? `DEV ${upscaleLabel(run.devUpscale)}` : run.devPlus ? "DEV+" : run.devMode ? (run.devTwoPass ? "DEV 2nd pass" : "DEV") : run.engine === "long-take" || !run.engine ? "Final" : run.twoPass ? `FULL 2P ${run.twoPass}` : "FULL";
}

// The lines that describe a generation in a comparison (burned into the video and listed under it).
function runLabelLines(run: VideoRun, story: Story, letter: string): string[] {
  const revisions = storyRevisions(story);
  const setNumber = revisions.findIndex((revision) => revision.id === run.revisionId) + 1;
  const revision = revisions[setNumber - 1];
  const durations = run.durations || revision?.segments.map((segment) => segment.duration) || [];
  const quality = [
    run.ultraFast ? "ULTRA FAST" : run.devMode && run.devPlus && run.devTwoPass ? `DEV-PLUS ${upscaleLabel(run.devUpscale)}` : run.devMode && run.devTwoPass ? `DEV ${upscaleLabel(run.devUpscale)}` : run.devPlus ? "DEV+" : run.devMode ? (run.devTwoPass ? "DEV 2nd pass" : "DEV") : run.engine === "long-take" || !run.engine ? "Final" : run.twoPass ? `FULL 2P ${run.twoPass}` : "FULL",
    run.width && run.height ? `${run.width}×${run.height}` : run.megapixels ? `${run.megapixels} MP` : "",
    run.steps ? `${run.steps} steps` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return [
    `${letter} · ${engineInfo(run.engine).short} · ${quality}`,
    [
      setNumber > 0 ? `set ${setNumber}${revision?.language ? ` (${revision.language})` : ""}${revision?.variant ? ` (${revision.variant})` : ""}` : "set deleted",
      durations.length ? `${durations.reduce((sum, value) => sum + value, 0)} s` : "",
      rangeLabel(run),
      `seed ${run.seed}`,
      run.sampler ? `sampler ${run.sampler}` : "",
      run.scheduler ? `scheduler ${run.scheduler}` : "",
    ]
      .filter(Boolean)
      .join(" · "),
    run.loras?.length
      ? `LoRA: ${run.loras.map((lora) => `${lora.name.replace(/^minimax-h3[\\/]/i, "").replace(/\.safetensors$/i, "")} ${lora.strength}`).join(", ")}`
      : "no LoRA",
    ...(run.voices?.length ? [`voices: ${run.voices.join(", ")}`] : []),
  ];
}

// Viewer slides for a reference image: the picture itself, then its storyboard panels if it is a grid.
function imageSlides(image: ReferenceImage): Slide[] {
  const name = image.originalName || image.filename;
  return [
    {
      src: imageSrc(image),
      title: image.grid ? `${name} · storyboard ${image.grid.rows}×${image.grid.cols}` : name,
      caption: image.prompt || undefined,
    },
    ...(image.grid?.panels || []).map((panel, index) => ({
      src: imageSrc({ ...image, ...panel }),
      title: `${name} · panel ${index + 1}`,
    })),
  ];
}

// The pictures a segment can start from (Prompts tab picker): its own place's pictures first, then the storyboard
// panels, the reference images, the other places' pictures and other segments' own pictures.
function pictureGroups(story: Story, segmentId: string): PictureGroup[] {
  const places = allLocations(story);
  const frame = story.frames.find((item) => item.id === segmentId);
  const hereId = frameLocationId(story, frame?.location);
  const placePictures = (place: (typeof places)[number]) =>
    (place.images ?? []).map((image) => ({ ...image, label: `${place.id} · ${place.name || "unnamed"}${image.view ? ` · ${image.view}` : ""}` }));
  const here = places.find((place) => place.id === hereId);
  const panels: PictureChoice[] = [];
  const references: PictureChoice[] = [];
  story.referenceImages.forEach((image, index) => {
    const name = image.originalName || `Reference image ${index + 1}`;
    references.push({ filename: image.filename, subfolder: image.subfolder, type: image.type, label: image.grid ? `Storyboard (${name})` : name });
    (image.grid?.panels ?? []).forEach((panel, at) => panels.push({ ...panel, label: `Panel ${at + 1}${story.referenceImages.length > 1 ? ` of ${name}` : ""}` }));
  });
  const seen = new Set<string>();
  const others: PictureChoice[] = [];
  for (const [id, image] of Object.entries(story.segmentImages || {})) {
    const key = `${image.subfolder}/${image.filename}`;
    if (id === segmentId || seen.has(key)) continue;
    seen.add(key);
    const number = story.segments.findIndex((segment) => segment.id === id) + 1;
    others.push({ filename: image.filename, subfolder: image.subfolder, type: image.type, label: `${number ? `Segment ${number}: ` : ""}${image.originalName || "own picture"}` });
  }
  return [
    ...(here ? [{ title: `This segment's place: ${here.id} · ${here.name || "unnamed"}`, pictures: placePictures(here) }] : []),
    { title: "Storyboard panels", pictures: panels },
    { title: "Reference images", pictures: references },
    { title: "Other places", pictures: places.filter((place) => place.id !== hereId).flatMap(placePictures) },
    { title: "Other segments' pictures", pictures: others },
  ];
}

// Cast step: a place's pictures (added on the Image tab), small, with a link there.
function PlaceThumbs({ images, onOpen }: { images?: LocationImage[]; onOpen: () => void }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {(images ?? []).map((image, index) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={`${image.filename}-${index}`} src={locationImageSrc(image)} alt={image.view || "place"} title={image.view || ""} className="h-10 w-16 rounded border border-line object-cover" />
      ))}
      <button type="button" onClick={onOpen} className="text-[11px] text-muted underline underline-offset-2 hover:text-foreground">
        {images?.length ? "Pictures on the Image tab" : "Add pictures on the Image tab"}
      </button>
    </div>
  );
}

function imageSrc(image: ReferenceImage) {
  const query = new URLSearchParams({
    filename: image.filename,
    subfolder: image.subfolder,
    type: image.type,
  });
  return `/api/image/view?${query}`;
}

// The header's AI cost tooltip: the calls, the split by step, and what a branched story carried over.
function costTooltip(cost: StoryCost): string {
  const lines = [
    `${cost.calls} AI ${cost.calls === 1 ? "call" : "calls"} since ${new Date(cost.since).toLocaleString()} (calls before that were not counted)`,
  ];
  const steps = STORY_STEPS.filter((step) => (cost.byStep?.[step]?.usd ?? 0) > 0);
  if (steps.length > 0) {
    lines.push("By step (counted since 5 Nov 2026):");
    for (const step of steps) lines.push(`  ${step}: ${formatInr(cost.byStep![step]!.usd)}`);
  }
  if (cost.copiedFrom) {
    lines.push(`Includes the costs up to ${stepLabel(cost.copiedUpTo || "frames")} of the story it was copied from (${cost.copiedFrom}).`);
  }
  return lines.join("\n");
}

// The routes that ask an AI (each also answers "… with another AI tool": lib/other-ai.ts).
const AI_PATHS = new Set([
  "/api/analyze",
  "/api/shorts",
  "/api/cast",
  "/api/image-prompt",
  "/api/breakdown",
  "/api/grid/frames",
  "/api/frames/split",
  "/api/prompts",
  "/api/prompts/translate",
  "/api/prompts/update",
]);

// The step whose work an AI API does, for the per-step AI cost.
// Which Shorts result the Shorts warning was hidden for: a new check or analysis shows it again.
function shortsKey(story: Story): string {
  return story.shortsCheck?.at || `analysis:${story.analysis?.shorts?.count ?? "-"}`;
}

function apiStep(url: string): StoryStep | null {
  const path = url.split("?")[0];
  if (path === "/api/analyze") return "gist";
  if (path === "/api/cast") return "cast";
  if (path === "/api/image-prompt") return "image";
  if (path === "/api/breakdown" || path === "/api/grid/frames" || path === "/api/frames/split") return "frames";
  if (path === "/api/prompts" || path.startsWith("/api/prompts/")) return "prompts";
  return null;
}

// The 1-based segments a video renders: the test range when set, else all of them.
// The sidebar starts open on wide windows (the same width that puts the Video halves side by side) and closed on
// narrow ones; the button's choice is kept per kind of window.
const WIDE_QUERY = "(min-width: 1280px)";
const SIDEBAR_KEY = "h3-sidebar";
// Set by the Review & save re-run: the Video step it opens shows the Generate video box closed (once).
const VIDEO_FORM_CLOSED_KEY = "h3-video-form-closed";
// Set when a test render (some segments only) goes into picture in picture: "<story id>:<segment number>", so the
// Prompts step it switches to scrolls to that render's first segment.
const SCROLL_SEGMENT_KEY = "h3-scroll-to-segment";
function subscribeWide(onChange: () => void) {
  // Resize too: some browsers (and emulated sizes) skip the media query's change event.
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener("change", onChange);
  window.addEventListener("resize", onChange);
  return () => {
    query.removeEventListener("change", onChange);
    window.removeEventListener("resize", onChange);
  };
}
function readSidebarChoice(): { wide?: boolean; narrow?: boolean } {
  try {
    return JSON.parse(window.localStorage.getItem(SIDEBAR_KEY) || "{}");
  } catch {
    return {};
  }
}

// "first 3 of 10" or "segments 3–6 of 10" for a test render; "" when it rendered everything.
function rangeLabel(run: VideoRun) {
  const extra = run.continuedInto;
  const before = run.startedFrom;
  const own = run.segmentCount - (extra?.segments || 0) - (before?.segments || 0);
  const into = extra ? ` + #${extra.code} ${extra.segments === 1 ? "segment 1" : `segments 1–${extra.segments}`}` : "";
  const lastBefore = before ? before.firstSegment + before.segments - 1 : 0;
  const from = before
    ? `#${before.code} ${before.segments === 1 ? `segment ${before.firstSegment}` : `segments ${before.firstSegment}–${lastBefore}`} + `
    : "";
  const first = run.firstSegment || 1;
  if (!run.totalSegments || (first === 1 && run.totalSegments <= own)) return from || into ? `${from}all${into}` : "";
  if (first === 1) return `${from}first ${own} of ${run.totalSegments}${into}`;
  const last = first + own - 1;
  return `${from}${first === last ? `segment ${first}` : `segments ${first}–${last}`} of ${run.totalSegments}${into}`;
}

// Shows or hides its children with a short slide (height, or width when horizontal) instead of an instant jump.
// Kept mounted while hidden, so nothing is re-created when it comes back.
function Collapse({ open, horizontal = false, children }: { open: boolean; horizontal?: boolean; children: ReactNode }) {
  // Full class names (not built from pieces), so Tailwind generates them. A horizontal one also closes its height,
  // or the children wrap into a tall, narrow column while they shrink.
  const track = horizontal
    ? open
      ? "grid-cols-[1fr] grid-rows-[1fr] transition-[grid-template-columns,grid-template-rows,opacity]"
      : "grid-cols-[0fr] grid-rows-[0fr] transition-[grid-template-columns,grid-template-rows,opacity]"
    : open
      ? "grid-rows-[1fr] transition-[grid-template-rows,opacity]"
      : "grid-rows-[0fr] transition-[grid-template-rows,opacity]";
  return (
    <div className={`grid duration-200 ease-out ${track} ${open ? "opacity-100" : "opacity-0"}`} inert={!open}>
      <div className="min-h-0 min-w-0 overflow-hidden">{children}</div>
    </div>
  );
}

export function Workshop({
  storyId,
  step,
}: {
  storyId: string;
  step: StoryStep;
}) {
  const router = useRouter();
  const loggedFetch = useLoggedFetch();
  // Every request from a story's page names the story, so the server can add AI costs to it, and the step the call
  // belongs to (by its API; else the step on screen), so costs are also kept per step.
  // "… with another AI tool": while otherMode is set (viaOther), the AI steps' requests go through the copy/paste panel
  // (components/other-ai.tsx) instead of the app's own AI; everything after the answer stays the same.
  const otherAi = useOtherAi();
  const askOther = otherAi.ask;
  const otherMode = useRef(false);
  const request = useCallback(
    (url: string, init: RequestInit = {}) => {
      const send = (body: RequestInit["body"]) =>
        loggedFetch(url, {
          ...init,
          body,
          headers: {
            ...(init.headers as Record<string, string> | undefined),
            "X-Story-Id": storyId,
            "X-Story-Step": apiStep(url) || step,
          },
        });
      if (!otherMode.current || !AI_PATHS.has(url.split("?")[0]) || typeof init.body !== "string") return send(init.body);
      const base = JSON.parse(init.body) as Record<string, unknown>;
      return runWithOtherAi((other) => send(JSON.stringify({ ...base, other })), askOther);
    },
    [loggedFetch, storyId, step, askOther],
  );
  // Runs an AI step (or a chain of them) answered by another AI tool.
  const viaOther = async (run: () => unknown) => {
    otherMode.current = true;
    try {
      await run();
    } finally {
      otherMode.current = false;
    }
  };
  const [aiCost, setAiCost] = useState<StoryCost | null>(null);
  const [story, setStory] = useState<Story | null>(null);
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [defaultModels, setDefaultModels] = useState<string[]>([]);
  const [busy, setBusy] = useState<Busy>(null);
  // Shorts potential panel (any step) and the hidden warning (per story, until the next check).
  const [shortsOpen, setShortsOpen] = useState(false);
  // A Short prepared in Generate video (Shorts panel · Generate 9:16), with the range and shape to go back to.
  const [pendingShort, setPendingShort] = useState<{
    title: string;
    from: number;
    to: number;
    prev: { onlyFrom: number; onlyFirst: number; aspectRatio?: string };
  } | null>(null);
  const [shortsHiddenKey, setShortsHiddenKey] = useState("");
  useEffect(() => {
    setShortsOpen(false);
    try {
      setShortsHiddenKey(localStorage.getItem(`h3-shorts-hidden-${storyId}`) || "");
    } catch {
      setShortsHiddenKey("");
    }
  }, [storyId]);
  const [error, setError] = useState("");
  const [copiedId, setCopiedId] = useState("");
  // Dialogue view: segments switched to their full prompt card (kept in memory only).
  const [fullPromptIds, setFullPromptIds] = useState<string[]>([]);
  const toggleFullPrompt = (id: string) =>
    setFullPromptIds((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]));
  // Prompt blocks whose internal note box is open (Prompts step).
  const [openNotes, setOpenNotes] = useState<string[]>([]);
  // The prompt block whose own picture is uploading.
  const [segmentImageBusy, setSegmentImageBusy] = useState("");
  // Pick from grid: the segment whose picture is being chosen from a storyboard sheet's scenes.
  const [gridPicker, setGridPicker] = useState<{ segmentId: string; number: number } | null>(null);
  // Prompts tab: choose one of the story's own pictures (place pictures, panels, reference images) for a segment.
  const [picturePicker, setPicturePicker] = useState<{ segmentId: string; number: number } | null>(null);
  // The project's stories, for the number pills in this story's header.
  const [pillStories, setPillStories] = useState<StorySummary[]>([]);
  const pillProject = story?.projectId ?? "";
  useEffect(() => {
    if (!pillProject) return;
    let stopped = false;
    fetch("/api/stories")
      .then((response) => response.json())
      .then((data: { stories?: StorySummary[] }) => {
        if (!stopped) setPillStories((data.stories || []).filter((item) => item.projectId === pillProject && !item.archived));
      })
      .catch(() => !stopped && setPillStories([]));
    return () => {
      stopped = true;
    };
  }, [pillProject]);
  // Other stories of this project, for Continue into (loaded when the Video step opens).
  const [projectStories, setProjectStories] = useState<StorySummary[] | null>(null);
  // Published versions (intro + video + outro) of this story's generations, and the intros and outros set in
  // Settings (loaded when the Video step opens).
  const [published, setPublished] = useState<Record<string, PublishedVideo>>({});
  // Disk space each archived take would free on Delete (lib/take-storage.ts), by take id.
  const [archivedStorage, setArchivedStorage] = useState<Record<string, { segmentBytes: number; videoBytes: number | null }>>({});
  const [branding, setBranding] = useState<Branding | null>(null);
  const [publishOptions, setPublishOptions] = useState<PublishOptions | null>(null);
  const [publishing, setPublishing] = useState<string[]>([]);
  const [publishErrors, setPublishErrors] = useState<Record<string, string>>({});
  const [preparingProduction, setPreparingProduction] = useState<string[]>([]);
  const [productionErrors, setProductionErrors] = useState<Record<string, string>>({});
  const [releasing, setReleasing] = useState<string | null>(null);
  const [showPublished, setShowPublished] = useState<string[]>([]);
  // The generation whose publish panel (intro, outro, fades for that publish only) is open.
  const [publishPanel, setPublishPanel] = useState<string | null>(null);
  const publishKey = step === "video" && story ? story.id : "";
  useEffect(() => {
    if (!publishKey) return;
    let stopped = false;
    Promise.all([
      fetch(`/api/publish?${new URLSearchParams({ storyId: publishKey })}`).then((response) => response.json()),
      fetch("/api/branding").then((response) => response.json()),
    ])
      .then(([made, set]: [{ published?: PublishedVideo[] }, { branding?: Branding; options?: PublishOptions }]) => {
        if (stopped) return;
        setPublished(Object.fromEntries((made.published || []).map((item) => [item.runId, item])));
        setBranding(set.branding || {});
        setPublishOptions(set.options || null);
      })
      .catch(() => {});
    return () => {
      stopped = true;
    };
  }, [publishKey]);
  const projectKey = step === "video" && story ? `${story.id}:${story.projectId}` : "";
  useEffect(() => {
    if (!projectKey) return;
    const [ownId, projectId] = projectKey.split(":");
    let stopped = false;
    fetch("/api/stories")
      .then((response) => response.json())
      .then((data: { stories?: StorySummary[] }) => {
        if (stopped) return;
        setProjectStories(
          (data.stories || [])
            .filter((item) => item.projectId === projectId && item.id !== ownId && !item.archived)
            .sort((a, b) => Number(a.code) - Number(b.code)),
        );
      })
      .catch(() => !stopped && setProjectStories([]));
    return () => {
      stopped = true;
    };
  }, [projectKey]);
  // Picking another story's take: for a prompt block's picture (its last frame), or to join with one of this story's takes.
  // Re-render segments: the take whose dialog is open.
  const [rerenderRunId, setRerenderRunId] = useState<string | null>(null);
  // A video card linked as #run-<id>: scrolled to once it is listed, and lit for a moment.
  const [flashRunId, setFlashRunId] = useState<string | null>(null);
  const scrolledHash = useRef("");
  // The run whose link was just copied (its icon says Copied for a moment).
  const [copiedRunId, setCopiedRunId] = useState<string | null>(null);
  useEffect(() => {
    function scrollToHashRun() {
      const hash = window.location.hash;
      const match = /^#run-(.+)$/.exec(hash);
      if (!match || scrolledHash.current === hash) return;
      const element = document.getElementById(`run-${match[1]}`);
      if (!element) return;
      scrolledHash.current = hash;
      element.scrollIntoView({ behavior: "smooth", block: "start" });
      setFlashRunId(match[1]);
      window.setTimeout(() => setFlashRunId((current) => (current === match[1] ? null : current)), 3000);
    }
    const onHash = () => {
      scrolledHash.current = "";
      scrollToHashRun();
    };
    scrollToHashRun();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [story?.id, story?.videos]);
  const [takePicker, setTakePicker] = useState<
    { mode: "last-frame"; segmentId: string } | { mode: "join"; runId: string } | null
  >(null);
  const [takeBusy, setTakeBusy] = useState(false);
  const [joinThisFirst, setJoinThisFirst] = useState(true);
  // Join window: a generated bridge (ComfyUI) or the two takes back to back, and the bridge's settings.
  const [joinBridge, setJoinBridge] = useState(true);
  const [bridgePrompt, setBridgePrompt] = useState("");
  const [bridgeSeconds, setBridgeSeconds] = useState(3);
  const [updateOpen, setUpdateOpen] = useState(false);
  // Prompts edited by hand on the Prompts step, by segment id: not saved until confirmed in the diff.
  const [promptDrafts, setPromptDrafts] = useState<Record<string, string>>({});
  // Segment lengths changed by hand on the Prompts step (seconds), saved with the prompt edits.
  const [durationDrafts, setDurationDrafts] = useState<Record<string, number>>({});
  // Duplicate and Delete before Review & save: the block list with the added copies, and the blocks marked deleted.
  const [segmentsDraft, setSegmentsDraft] = useState<PromptSegment[] | null>(null);
  const [deletedDrafts, setDeletedDrafts] = useState<string[]>([]);
  const [promptReviewOpen, setPromptReviewOpen] = useState(false);
  // The Image step's generate form (prompt, negative, layout, settings): closed until opened.
  const [imageFormOpen, setImageFormOpen] = useState(false);
  const wideWindow = useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE_QUERY).matches, () => true);
  const [sidebarChoice, setSidebarChoice] = useState(() => (typeof window === "undefined" ? {} : readSidebarChoice()));
  const sidebarOpen = (wideWindow ? sidebarChoice.wide : sidebarChoice.narrow) ?? wideWindow;
  function toggleSidebar() {
    const next = { ...sidebarChoice, [wideWindow ? "wide" : "narrow"]: !sidebarOpen };
    setSidebarChoice(next);
    try {
      window.localStorage.setItem(SIDEBAR_KEY, JSON.stringify(next));
    } catch {
      // Not kept: it opens the default way next time.
    }
  }
  const [promptSaving, setPromptSaving] = useState(false);
  // The pinned title row and step tabs: its height goes in --story-head-h, so bars pinned below it (Review & save) stay
  // in sight instead of sliding under it. It changes when the title wraps.
  const storyHeadObserver = useRef<ResizeObserver | null>(null);
  const watchStoryHead = useCallback((element: HTMLDivElement | null) => {
    storyHeadObserver.current?.disconnect();
    storyHeadObserver.current = null;
    if (!element) return;
    const update = () => {
      const style = document.documentElement.style;
      style.setProperty("--story-head-h", `${element.offsetHeight}px`);
      // The full (expanded) height is remembered so the compact header can keep the same space in the page.
      if (element.dataset.compact !== "true") style.setProperty("--story-head-full", `${element.offsetHeight}px`);
    };
    update();
    storyHeadObserver.current = new ResizeObserver(update);
    storyHeadObserver.current.observe(element);
  }, []);
  // Scrolled down, the title row and step tabs shrink to a compact bar, so more of the page shows under it.
  // Two thresholds so it does not flip back and forth near the edge.
  const [headScrolled, setHeadScrolled] = useState(false);
  // Set by the chevron in the step tabs: shows the full header again while scrolled. Any scroll closes it.
  const [headOpen, setHeadOpen] = useState(false);
  const headCompact = headScrolled && !headOpen;
  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setHeadOpen(false);
      setHeadScrolled((was) => (was ? y > 40 : y > 160));
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  // In Review & save: after saving, render the changed segments (from the one before) as a Veda Turbo DEV Ultra fast video.
  const [rerunAfterSave, setRerunAfterSave] = useState(true);
  // Instead of that: re-render the changed segments inside the Latest FULL take (the others reused, the take's seed).
  const [updateFullAfterSave, setUpdateFullAfterSave] = useState(true);
  // Move up / down: the moved block, and where it was on screen, to put it back there once the new order is drawn.
  const moveAnchor = useRef<{ id: string; top: number } | null>(null);
  useLayoutEffect(() => {
    const anchor = moveAnchor.current;
    moveAnchor.current = null;
    const card = anchor && (document.getElementById(`prompt-${anchor.id}`) || document.getElementById(`dialogue-${anchor.id}`));
    if (anchor && card) window.scrollBy(0, card.getBoundingClientRect().top - anchor.top);
  }, [segmentsDraft]);
  // What the last Import prompts did (shown under the Prompts toolbar until closed).
  const [importNote, setImportNote] = useState<{ text: string; warn: boolean } | null>(null);
  // KSamplerSelect's choices from ComfyUI, loaded when the Video step opens (null until then or when ComfyUI is off).
  const [samplerOptions, setSamplerOptions] = useState<{ samplers: string[]; schedulers: string[] } | null>(null);
  // A read prompts file waiting for "Update this story" or "Import into a copy".
  const [importChoice, setImportChoice] = useState<{ name: string; result: PromptsImport } | null>(null);
  // Import as a new cut: the pictures picked for it (matched to the file's segments by file name).
  const [cutPictures, setCutPictures] = useState<File[]>([]);
  // The segments to re-run as typed in the Review & save dialog (null: the ones worked out from the edits).
  const [rerunOverride, setRerunOverride] = useState<{ from: number; to: number } | null>(null);
  // The segments the same-take re-render covers as typed in the Review & save dialog (null: the ones worked out from the edits).
  const [sameTakeOverride, setSameTakeOverride] = useState<number[] | null>(null);
  // A video that just finished with an auto-play tick: its player starts it (in picture in picture for "pip").
  const [autoStartRun, setAutoStartRun] = useState<{ id: string; mode: "play" | "pip" } | null>(null);
  // The Video step's Generate video box: open each time the page opens, except right after the Review & save re-run,
  // which leaves a note (the step change reloads this component) so it opens closed with the new take in view.
  const [studioOpen, setStudioOpen] = useState(false);
  // Video step › Review (watch a take, mark problems by time, report for an AI).
  const [reviewOpen, setReviewOpen] = useState(false);
  // Voice samples: the character a sample is being made for, and whether to remove the music first.
  const [voiceWorking, setVoiceWorking] = useState<string | null>(null);
  const [voiceSeparate, setVoiceSeparate] = useState(true);
  useEffect(() => {
    try {
      setStudioOpen(window.localStorage.getItem(SEGMENT_STUDIO_KEY) === "1");
    } catch {
      // Closed by default.
    }
  }, []);
  function toggleStudio() {
    setStudioOpen((open) => {
      try {
        window.localStorage.setItem(SEGMENT_STUDIO_KEY, open ? "0" : "1");
      } catch {
        // Not remembered.
      }
      return !open;
    });
  }
  const [videoFormOpen, setVideoFormOpen] = useState(() => {
    try {
      return typeof window === "undefined" || window.sessionStorage.getItem(VIDEO_FORM_CLOSED_KEY) !== storyId;
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      window.sessionStorage.removeItem(VIDEO_FORM_CLOSED_KEY);
    } catch {
      // Nothing kept.
    }
  }, []);
  const stepRef = useRef(step);
  stepRef.current = step;
  // A Prompts model picked on a story that has frames: asked whether to branch a new story or change this one.
  const [promptModelChoice, setPromptModelChoice] = useState<string | null>(null);
  const [castCommentOpen, setCastCommentOpen] = useState(false);
  const [castComment, setCastComment] = useState("");
  const [queuePositions, setQueuePositions] = useState<Record<string, number>>({});
  // Takes set to stop after a segment (runId -> segment), from GET /api/video/stop-after.
  const [stopAfter, setStopAfter] = useState<Record<string, number>>({});
  const [stopAfterTick, setStopAfterTick] = useState(0);
  const [clock, setClock] = useState(0);
  const [saveState, setSaveState] = useState("Saved");
  const skipSave = useRef(true);
  const storyRef = useRef<Story | null>(null);
  const [gridUpload, setGridUpload] = useState(() => ({
    on: false,
    ...(typeof window === "undefined" ? { rows: 2, cols: 2 } : lastGridSize()),
  }));
  const [dialogueLanguage, setDialogueLanguage] = useState("Gujarati");
  const [dialogueView, setDialogueView] = useState(false);
  // Switching Dialogue view changes every card's height, so the segment being read would jump out of view. Before the
  // switch, the first segment card showing below the pinned bar is remembered; after it, that segment's card in the
  // other view is scrolled back to the same place (or just under the pinned bar, if its top was hidden behind it).
  // Switching straight back (no scrolling in between) reuses the same segment, so a round trip lands where it started.
  const viewAnchor = useRef<{ id: string; top: number; floor: number } | null>(null);
  const lastAnchor = useRef<{ id: string; top: number; floor: number; scrollY: number } | null>(null);
  const switchDialogueView = useCallback((next: (on: boolean) => boolean) => {
    const last = lastAnchor.current;
    if (last && Math.abs(window.scrollY - last.scrollY) < 2) {
      viewAnchor.current = { id: last.id, top: last.top, floor: last.floor };
      setDialogueView(next);
      return;
    }
    const pinned = document.getElementById("dialogue-view")?.parentElement?.getBoundingClientRect().bottom ?? 0;
    // A card cut off at the top counts only while it still fills at least half of what is visible; otherwise the reader
    // is on the next one.
    const half = (window.innerHeight - pinned) / 2;
    const card = [...document.querySelectorAll<HTMLElement>('li[id^="prompt-"], li[id^="dialogue-"]')].find((element) => {
      const { top, bottom } = element.getBoundingClientRect();
      return top >= pinned || bottom - pinned >= half;
    });
    viewAnchor.current = card
      ? { id: card.id.replace(/^(prompt|dialogue)-/, ""), top: card.getBoundingClientRect().top, floor: pinned + 8 }
      : null;
    setDialogueView(next);
  }, []);
  useLayoutEffect(() => {
    const anchor = viewAnchor.current;
    viewAnchor.current = null;
    if (!anchor) return;
    const card = document.getElementById(`${dialogueView ? "dialogue" : "prompt"}-${anchor.id}`);
    if (card) window.scrollBy(0, card.getBoundingClientRect().top - Math.max(anchor.top, anchor.floor));
    lastAnchor.current = card ? { ...anchor, scrollY: window.scrollY } : null;
  }, [dialogueView]);
  // On the Prompts step, Ctrl+Shift+Q turns Dialogue view on or off. A combination nobody types
  // by accident, so it also works while a prompt box has the focus (not with a dialog open). By key position, so any
  // keyboard layout works.
  useEffect(() => {
    if (step !== "prompts") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== "KeyQ" || !(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey || event.repeat) return;
      if (document.querySelector("dialog[open], [role='dialog']")) return;
      event.preventDefault();
      switchDialogueView((on) => !on);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, switchDialogueView]);
  const [selectedDialogue, setSelectedDialogue] = useState<string[]>([]);
  const [cutOnNextPanel, setCutOnNextPanel] = useState(() => typeof window === "undefined" || readCutOnNextPanel());
  // The frame whose Split choices are open.
  const [splitFor, setSplitFor] = useState<string | null>(null);
  // Split with another AI tool (copy the prompt, paste the reply) instead of the app's own AI.
  const [splitOther, setSplitOther] = useState(false);
  // Split frame: let the AI cut long spoken lines between the new frames too (off each time the chooser opens).
  const [splitDialogue, setSplitDialogue] = useState(false);
  // The prompt segment whose Split choices are open (Prompts step).
  const [segSplitFor, setSegSplitFor] = useState<string | null>(null);
  const [hibernateTick, setHibernateTick] = useState(() => typeof window !== "undefined" && readHibernateTick(storyId));
  const [hibernateRuns, setHibernateRuns] = useState<string[]>(() => (typeof window !== "undefined" ? readHibernateRuns(storyId) : []));
  // A ticked video ended while others were still in progress: hibernate once none is left.
  const hibernatePending = useRef(false);
  const [hibernateAt, setHibernateAt] = useState<number | null>(null);
  const [hibernateLeft, setHibernateLeft] = useState(0);
  const lastActiveRuns = useRef("");
  const [loraOpen, setLoraOpen] = useState(false);
  const [viewer, setViewer] = useState<{ slides: Slide[]; index: number } | null>(null);
  // Compare mode: the picked generations, in pick order (A, B, C, D), and whose audio the comparison keeps.
  const [compareMode, setCompareMode] = useState(false);
  const [comparePick, setComparePick] = useState<string[]>([]);
  const [compareAudio, setCompareAudio] = useState(0);
  const [videoSort, setVideoSort] = useState<"newest" | "rating">("newest");
  // Post-render checks: the model picked on a take, and the takes being checked now (take id -> model).
  const [checkModel, setCheckModel] = useState(DEFAULT_VLM_MODEL);
  const [checking, setChecking] = useState<Record<string, string>>({});
  const [cancellingCheck, setCancellingCheck] = useState<Record<string, boolean>>({});
  const persistTail = useRef(Promise.resolve());
  // The story as the server last sent it to this page; saves send only what differs from it.
  const baseRef = useRef<Story | null>(null);

  useEffect(() => {
    storyRef.current = story;
  }, [story]);

  // Saves send only what this page changed since the story last came from the server (baseRef), so a page left open
  // (another tab, another machine, the phone) cannot put back prompts, takes or settings it never touched. The server
  // also keeps prompt sets, takes and joins added elsewhere since then (baseUpdatedAt).
  function persist(next: Story) {
    storyRef.current = next;
    const task = persistTail.current.then(async () => {
      const payload = storyRef.current;
      if (!payload) throw new Error("Story is not loaded.");
      const base = baseRef.current;
      const changes: Record<string, unknown> = {};
      for (const key of Object.keys(payload) as (keyof Story)[]) {
        if (!base || JSON.stringify(payload[key]) !== JSON.stringify(base[key])) changes[key] = payload[key];
      }
      if (base) {
        // A field this page cleared (now undefined) is sent as null, so the server drops it too.
        for (const key of Object.keys(base) as (keyof Story)[]) {
          if (!(key in payload) || payload[key] === undefined) {
            if (base[key] !== undefined) changes[key] = null;
          }
        }
        changes.baseUpdatedAt = base.updatedAt;
      }
      const response = await request(`/api/stories/${payload.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Save failed.");
      const saved = data.story as Story;
      baseRef.current = saved;
      // The server's copy (with other pages' changes), plus anything changed here while this save was on its way.
      const latest = storyRef.current;
      if (!latest || latest === payload) {
        storyRef.current = saved;
        return saved;
      }
      const rebased: Story = { ...saved };
      for (const key of Object.keys(latest) as (keyof Story)[]) {
        if (JSON.stringify(latest[key]) !== JSON.stringify(payload[key])) {
          (rebased as Record<string, unknown>)[key] = latest[key];
        }
      }
      storyRef.current = rebased;
      return rebased;
    });
    persistTail.current = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const [storyRes, listRes, projectRes] = await Promise.all([
        request(`/api/stories/${storyId}`),
        request("/api/stories"),
        request("/api/projects"),
      ]);
      const storyData = await storyRes.json();
      const listData = await listRes.json();
      const projectData = await projectRes.json().catch(() => ({}));
      fetch("/api/openrouter-models")
        .then((response) => response.json())
        .then((data: { defaultModels?: unknown }) => {
          if (!cancelled && Array.isArray(data.defaultModels)) {
            setDefaultModels(data.defaultModels.filter((id): id is string => typeof id === "string"));
          }
        })
        .catch(() => {});
      if (cancelled) return;
      if (!storyRes.ok) {
        setError(storyData.error || "Story not found.");
        return;
      }
      const loaded = storyData.story as Story;
      baseRef.current = loaded;
      skipSave.current = loaded.step === step;
      setStory({ ...loaded, step });
      setPromptDrafts({});
      setDurationDrafts({});
      setSegmentsDraft(null);
      setDeletedDrafts([]);
      setImportChoice(null);
      // "Import into a copy": the copy opens with the file's changes as unsaved edits, in Review & save. "Import as a new
      // cut" saved its prompts already (review: false): only its note is shown.
      const pendingKey = `h3-pending-import:${loaded.id}`;
      let pending: { prompts: Record<string, string>; durations: Record<string, number>; note: string; review?: boolean } | null = null;
      try {
        pending = JSON.parse(window.sessionStorage.getItem(pendingKey) || "null");
        window.sessionStorage.removeItem(pendingKey);
      } catch {
        pending = null;
      }
      if (pending && step === "prompts" && pending.review === false) {
        setImportNote({ text: pending.note, warn: pending.note.includes("not found") || pending.note.includes("start from the reference") });
      } else if (pending && step === "prompts") {
        const known = new Set(loaded.segments.map((segment) => segment.id));
        const only = <T,>(values: Record<string, T>) => Object.fromEntries(Object.entries(values).filter(([id]) => known.has(id)));
        setPromptDrafts(only(pending.prompts));
        setDurationDrafts(only(pending.durations));
        setImportNote({ text: pending.note, warn: false });
        setRerunAfterSave(true);
        setUpdateFullAfterSave(true);
        setRerunOverride(null);
        setPromptReviewOpen(true);
      }
      // New prompts still waiting for their review open in Dialogue view.
      if (!loaded.promptsReviewed && loaded.segments.length > 0) setDialogueView(true);
      setStories(listData.stories || []);
      setProjects(projectData.projects || []);
    }
    load().catch((err) => {
      if (!cancelled) setError(err instanceof Error ? err.message : "Could not load story.");
    });
    return () => {
      cancelled = true;
    };
  }, [storyId, step, request]);

  // The Sampler list on the Video step: ComfyUI's KSamplerSelect choices, loaded once (left empty when ComfyUI is off).
  useEffect(() => {
    if (step !== "video" || samplerOptions) return;
    let cancelled = false;
    fetch("/api/samplers")
      .then((response) => response.json())
      .then((data: { samplers?: unknown; schedulers?: unknown }) => {
        if (cancelled || !Array.isArray(data.samplers)) return;
        const schedulers = Array.isArray(data.schedulers) ? data.schedulers.map(String) : [];
        setSamplerOptions({ samplers: data.samplers.map(String), schedulers });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [step, samplerOptions]);

  useEffect(() => {
    if (!story) return;
    if (skipSave.current) {
      skipSave.current = false;
      return;
    }
    setSaveState("Saving…");
    const timer = window.setTimeout(async () => {
      try {
        const latest = storyRef.current;
        if (!latest) return;
        const saved = await persist(latest);
        skipSave.current = true;
        setStory(saved);
        setSaveState("Saved");
      } catch (err) {
        setSaveState(err instanceof Error ? err.message : "Save failed.");
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [story]);

  useEffect(() => {
    return () => {
      const latest = storyRef.current;
      if (!latest) return;
      void persist(latest).catch(() => undefined);
    };
  }, [storyId]);

  // A copy of this story up to its frames, with another Prompts model, opened on its Prompts step.
  async function branchWithPromptModel(model: string) {
    setPromptModelChoice(null);
    const current = storyRef.current || story;
    if (!current) return;
    setError("");
    try {
      await persist(current).catch(() => undefined);
      const shown = (model || current.aiModel || defaultModels[0] || "default model").split(",")[0].trim();
      const response = await request(`/api/stories/${current.id}/duplicate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromFrames: true,
          stepModels: { ...current.stepModels, prompts: model || undefined },
          title: `${current.title} · ${shown.split("/").pop()}`,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not create the new story.");
      router.push(storyPath(data.story, "prompts"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the new story.");
    }
  }

  // The archived takes' disk estimate: fetched again whenever the set of archived takes changes.
  const archivedIds = story ? story.videos.filter((run) => run.archived).map((run) => run.id).join(",") : "";
  // It waits a moment first: the change is autosaved after it is made, and the server must have it before it can count.
  useEffect(() => {
    if (!archivedIds) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      fetch(`/api/stories/${storyId}/archived-storage`, { cache: "no-store" })
        .then((response) => response.json())
        .then((data: { takes?: { runId: string; segmentBytes: number; videoBytes: number | null }[] }) => {
          if (!cancelled) setArchivedStorage(Object.fromEntries((data.takes || []).map((take) => [take.runId, take])));
        })
        .catch(() => undefined);
    }, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [storyId, archivedIds]);

  function patchStory(patch: Partial<Story>) {
    setStory((current) => (current ? { ...current, ...patch } : current));
  }

  // Title bar: mark the story complete / archive it (or undo), like the story list's buttons. Only these routes change
  // these fields (an autosave never does), so the page just takes the answer.
  async function storyStatus(kind: "complete" | "archive", on: boolean) {
    setError("");
    const response = await request(`/api/stories/${storyId}/${kind}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(kind === "complete" ? { completed: on } : { archived: on }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      setError(data.error || `Could not ${kind === "complete" ? "mark the story complete" : "archive the story"}.`);
      return;
    }
    setStory((current) =>
      current ? (kind === "complete" ? { ...current, completedAt: data.completedAt || undefined } : { ...current, archived: Boolean(data.archived) }) : current,
    );
  }

  // DEV done / HQ done: two hand-set marks, shown as ✓ and ✓✓ on this story's pill. Only the milestone route changes them.
  async function setMilestoneMark(milestone: "dev" | "hq", on: boolean) {
    setError("");
    const response = await request(`/api/stories/${storyId}/milestone`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(milestone === "dev" ? { dev: on } : { hq: on }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      setError(data.error || "Could not save the DEV / HQ mark.");
      return;
    }
    setStory((current) => (current ? { ...current, devDone: Boolean(data.devDone), hqDone: Boolean(data.hqDone) } : current));
    setPillStories((current) =>
      current.map((item) => (item.id === storyId ? { ...item, devDone: Boolean(data.devDone), hqDone: Boolean(data.hqDone) } : item)),
    );
  }

  async function deleteThisStory() {
    const current = storyRef.current;
    if (!current || !window.confirm(`Delete "${current.title}" (#${current.code}) from this machine? This cannot be undone.`)) return;
    const response = await request(`/api/stories/${storyId}`, { method: "DELETE" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      setError(data.error || "Could not delete the story.");
      return;
    }
    router.push(`/?project=${encodeURIComponent(current.projectId)}`);
  }

  // Opened from a floating test render: scroll to its first segment (below the pinned title and tabs).
  const promptsReady = step === "prompts" && Boolean(story);
  useEffect(() => {
    if (!promptsReady) return;
    let note: string | null = null;
    try {
      note = window.sessionStorage.getItem(SCROLL_SEGMENT_KEY);
      window.sessionStorage.removeItem(SCROLL_SEGMENT_KEY);
    } catch {
      return;
    }
    const [noteStory, number] = (note || "").split(":");
    const segment = noteStory === storyId ? storyRef.current?.segments[Number(number) - 1] : undefined;
    if (!segment) return;
    const timer = window.setTimeout(() => {
      const element =
        document.getElementById(`prompt-${segment.id}`) || document.getElementById(`dialogue-${segment.id}`);
      if (!element) return;
      const style = getComputedStyle(document.documentElement);
      const pinned = (parseFloat(style.getPropertyValue("--nav-h")) || 56) + (parseFloat(style.getPropertyValue("--story-head-h")) || 140);
      window.scrollTo({ top: element.getBoundingClientRect().top + window.scrollY - pinned - 12, behavior: "smooth" });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [promptsReady, storyId]);

  // A segment number (1-based) under a take's player: the Prompts tab opens scrolled to that prompt.
  function jumpToSegment(number: number) {
    try {
      window.sessionStorage.setItem(SCROLL_SEGMENT_KEY, `${storyId}:${number}`);
    } catch {
      // The Prompts step opens at the top.
    }
    void goTo("prompts");
  }

  async function goTo(next: StoryStep) {
    if (story && story.step !== next) {
      patchStory({ step: next });
    }
    router.push(storyPath(storyRef.current || storyId, next));
  }

  async function runAnalyze(): Promise<Story | null> {
    const current = storyRef.current || story;
    if (!current) return null;
    const response = await request("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gist: current.gist, model: current.aiModel }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Story analysis failed.");
    const next: Story = { ...current, analysis: data.analysis as StoryAnalysis, useOriginalGist: false };
    skipSave.current = true;
    const saved = await persist(next);
    setStory(saved);
    return saved;
  }

  // Gist button: analyse the story first, then extract the cast from the (possibly corrected) gist.
  async function runAnalyzeAndCast() {
    if (!story) return;
    setBusy("analyze");
    setError("");
    try {
      const analysed = await runAnalyze();
      if (analysed) await runCast("", analysed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Story analysis failed.");
      setBusy(null);
    }
  }

  async function reanalyze() {
    setBusy("analyze");
    setError("");
    try {
      await runAnalyze();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Story analysis failed.");
    } finally {
      setBusy(null);
    }
  }

  // Shorts check: how many YouTube Shorts the story can give, with cut points and how to get more (saved on the story).
  async function runShortsCheck() {
    const current = storyRef.current || story;
    if (!current) return;
    setBusy("shorts");
    setError("");
    try {
      const input = shortsInput(current);
      const response = await request("/api/shorts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, model: current.aiModel }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Shorts check failed.");
      const latest = storyRef.current || current;
      skipSave.current = true;
      setStory(await persist({ ...latest, shortsCheck: data.shortsCheck }));
      setShortsOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Shorts check failed.");
    } finally {
      setBusy(null);
    }
  }

  async function runCast(comment = "", base?: Story) {
    const source = base || storyRef.current || story;
    if (!source) return;
    setBusy("cast");
    setError("");
    try {
      const response = await request("/api/cast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: storyRef.current?.aiModel ?? "",
          gist: effectiveGist(source),
          comment: comment.trim(),
          previous: { characters: source.characters, location: source.location, moreLocations: source.moreLocations, props: source.props },
          analysis: source.analysis,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Cast extraction failed.");
      const next: Story = {
        ...source,
        title: aiTitle(source, data.title),
        characters: data.characters || [],
        // Pictures added on the Image tab stay with their places.
        ...(() => {
          const kept = keepPictures(source, data.location || source.location, data.moreLocations || []);
          return { location: kept.location, moreLocations: kept.moreLocations.length ? kept.moreLocations : undefined };
        })(),
        props: data.props?.length ? data.props : undefined,
        step: "cast",
      };
      skipSave.current = true;
      setStory(await persist(next));
      setCastCommentOpen(false);
      setCastComment("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cast extraction failed.");
    } finally {
      setBusy(null);
    }
  }

  async function runImagePrompt() {
    if (!story) return;
    setBusy("imagePrompt");
    setError("");
    try {
      const response = await request("/api/image-prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: storyRef.current?.aiModel ?? "",
          gist: effectiveGist(story),
          title: story.title,
          characters: story.characters,
          location: story.location,
          ...placesOf(story),
          analysis: story.analysis,
          noCast: story.storyType === "type-1",
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Image prompt generation failed.");
      const next: Story = {
        ...story,
        imagePrompt: data.prompt || "",
        imageNegative: data.negative || "",
        imageLayout: data.layout || "",
        imageSettings: { ...story.imageSettings, aspectRatio: data.aspectRatio || story.imageSettings.aspectRatio },
        step: "image",
      };
      skipSave.current = true;
      setStory(await persist(next));
      // Show what was written.
      setImageFormOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Image prompt generation failed.");
    } finally {
      setBusy(null);
    }
  }

  async function uploadImage(file: File) {
    if (!story) return;
    if (!file.type.startsWith("image/")) {
      setError("Choose an image file (PNG, JPG, WebP…).");
      return;
    }
    setBusy("upload");
    setError("");
    try {
      const png = await toPng(file);
      const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
      const send = async (blob: Blob, suffix = "") => {
        const form = new FormData();
        form.append("storyId", story.id);
        form.append("image", blob, "upload.png");
        form.append("stamp", stamp);
        if (suffix) form.append("suffix", suffix);
        const response = await request("/api/image/upload", { method: "POST", body: form });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Upload failed.");
        return data.image as { filename: string; subfolder: string; type: string };
      };
      const data = { image: await send(png.blob) };
      let grid: ReferenceImage["grid"];
      if (gridUpload.on) {
        const rows = Math.max(1, Math.min(4, gridUpload.rows));
        const cols = Math.max(1, Math.min(4, gridUpload.cols));
        if (rows * cols < 2) throw new Error("A storyboard grid needs at least 2 panels.");
        const cut = await cutPanels(png.canvas, rows, cols);
        const panels = [];
        for (const [index, panel] of cut.entries()) panels.push(await send(panel.blob, `_p${index + 1}`));
        grid = { rows, cols, panelAspectRatio: nearestAspectRatio(cut[0].width, cut[0].height), panels };
      }
      const current = storyRef.current || story;
      const image: ReferenceImage = {
        id: newId(),
        filename: data.image.filename,
        subfolder: data.image.subfolder,
        type: data.image.type,
        prompt: "",
        seed: 0,
        aspectRatio: nearestAspectRatio(png.width, png.height),
        megapixels: Math.round((png.width * png.height) / 10_000) / 100,
        createdAt: new Date().toISOString(),
        source: "upload",
        originalName: file.name,
        ...(grid ? { grid } : {}),
      };
      const next: Story = {
        ...current,
        referenceImages: [image, ...current.referenceImages],
        selectedImageId: image.id,
      };
      skipSave.current = true;
      setStory(await persist(next));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setBusy(null);
    }
  }

  async function runImage() {
    if (!story) return;
    setBusy("image");
    setError("");
    try {
      const settings = story.imageSettings;
      const response = await request("/api/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storyId: story.id,
          prompt: story.imagePrompt,
          negative: story.imageNegative,
          aspectRatio: settings.aspectRatio,
          megapixels: settings.megapixels,
          seed: settings.seed,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Image generation failed.");
      const current = storyRef.current || story;
      const image: ReferenceImage = {
        id: newId(),
        filename: data.image.filename,
        subfolder: data.image.subfolder,
        type: data.image.type,
        prompt: current.imagePrompt,
        seed: settings.seed,
        aspectRatio: settings.aspectRatio,
        megapixels: settings.megapixels,
        createdAt: new Date().toISOString(),
      };
      const next: Story = {
        ...current,
        referenceImages: [image, ...current.referenceImages],
        selectedImageId: image.id,
      };
      skipSave.current = true;
      setStory(await persist(next));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Image generation failed.");
    } finally {
      setBusy(null);
    }
  }

  // The owner's rating (1-5, 0 = none) and note on a finished video, saved with the story.
  function rateVideo(
    runId: string,
    patch: {
      rating?: number;
      note?: string;
      collapsed?: boolean;
      notifySound?: boolean;
      autoPlay?: boolean;
      autoPlayPip?: boolean;
      archived?: boolean;
      checks?: VideoCheck[];
      reviewed?: boolean;
    },
  ) {
    const current = storyRef.current;
    if (!current) return;
    patchStory({ videos: current.videos.map((item) => (item.id === runId ? { ...item, ...patch } : item)) });
  }

  // Runs the local-model check on a finished take and keeps its report with the take (one report per model).
  async function runVideoCheck(run: VideoRun, model: string) {
    setChecking((items) => ({ ...items, [run.id]: model }));
    try {
      const response = await request("/api/video/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storyId, runId: run.id, model }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        text?: string;
        at?: string;
        seconds?: number;
        error?: string;
        flags?: VideoCheck["flags"];
        flagsError?: string;
        cancelled?: boolean;
      };
      // A cancelled check leaves the take's earlier report as it was.
      if (data.cancelled) return;
      const report: VideoCheck =
        data.text || data.flags
          ? {
              model,
              at: data.at || new Date().toISOString(),
              text: data.text || "",
              seconds: data.seconds,
              error: data.error || undefined,
              flags: data.flags,
              flagsError: data.flagsError || "",
            }
          : { model, at: new Date().toISOString(), text: "", error: data.error || "The check failed." };
      const current = storyRef.current?.videos.find((item) => item.id === run.id) || run;
      rateVideo(run.id, { checks: [...(current.checks || []).filter((item) => item.model !== model), report] });
    } finally {
      setChecking((items) => {
        const next = { ...items };
        delete next[run.id];
        return next;
      });
      setCancellingCheck((items) => {
        const next = { ...items };
        delete next[run.id];
        return next;
      });
    }
  }

  // Removes one check report from a take; the take and its other reports stay. A new check of that model can be run again.
  function deleteVideoCheck(run: VideoRun, model: string) {
    const current = storyRef.current?.videos.find((item) => item.id === run.id) || run;
    rateVideo(run.id, { checks: (current.checks || []).filter((item) => item.model !== model) });
  }

  // Stops the running check of a take: the server takes its job out of ComfyUI and stops the continuity measures,
  // then the check request answers {cancelled} and runVideoCheck clears the busy state.
  async function cancelVideoCheck(run: VideoRun) {
    setCancellingCheck((items) => ({ ...items, [run.id]: true }));
    await request("/api/video/check/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runId: run.id }),
    }).catch(() => undefined);
  }

  // Archives a take (moves it to the Archived takes at the bottom of the list; nothing is deleted) or restores it.
  function archiveVideo(run: VideoRun, on: boolean) {
    rateVideo(run.id, on ? { archived: true, collapsed: true } : { archived: false });
  }

  // Removes a finished (or failed / cancelled) generation from the story. The files stay in ComfyUI's
  // output folder: ComfyUI has no delete call.
  function deleteVideo(run: VideoRun) {
    const current = storyRef.current;
    if (!current) return;
    const where = run.video ? `

The file stays in ComfyUI output: ${run.video.subfolder}\${run.video.filename}` : "";
    const alsoPublished = published[run.id] ? "\n\nIts published version (with intro and outro) is deleted too." : "";
    if (!window.confirm(`Delete this generation from the story?${where}${alsoPublished}`)) return;
    patchStory({ videos: current.videos.filter((item) => item.id !== run.id) });
    if (published[run.id]) {
      void request(`/api/publish?${new URLSearchParams({ storyId: current.id, runId: run.id })}`, { method: "DELETE" });
      setPublished((items) => Object.fromEntries(Object.entries(items).filter(([id]) => id !== run.id)));
    }
  }

  // Deletes every archived take of the story at once, after one confirmation that says what it frees.
  function deleteArchivedVideos() {
    const current = storyRef.current;
    if (!current) return;
    const archivedRuns = current.videos.filter((run) => run.archived);
    if (archivedRuns.length === 0) return;
    const known = archivedRuns.filter((run) => archivedStorage[run.id]);
    const free = known.reduce((sum, run) => sum + archivedStorage[run.id].segmentBytes, 0);
    const freeText = known.length > 0 ? `\n\nAbout ${formatBytes(free)} of kept segments is freed.` : "";
    const publishedCount = archivedRuns.filter((run) => published[run.id]).length;
    const publishedText = publishedCount > 0 ? `\n\n${publishedCount} published version(s) are deleted too.` : "";
    const outputText = "\n\nTheir output videos stay in ComfyUI's output folder.";
    if (!window.confirm(`Delete all ${archivedRuns.length} archived take(s) from the story? This cannot be undone.${freeText}${publishedText}${outputText}`)) return;
    patchStory({ videos: current.videos.filter((run) => !run.archived) });
    for (const run of archivedRuns) {
      if (published[run.id]) void request(`/api/publish?${new URLSearchParams({ storyId: current.id, runId: run.id })}`, { method: "DELETE" });
    }
    const gone = new Set(archivedRuns.map((run) => run.id));
    setPublished((items) => Object.fromEntries(Object.entries(items).filter(([id]) => !gone.has(id))));
  }

  // The finished video with the intro and outro of its orientation around it, as one MP4 in the app's data folder:
  // Settings' ones, or the publish panel's choice for this video only. Making it again replaces it.
  async function publishRun(run: VideoRun, choice?: PublishChoice) {
    const current = storyRef.current;
    if (!current || !run.video || publishing.includes(run.id)) return;
    setPublishing((list) => [...list, run.id]);
    setPublishErrors((errors) => ({ ...errors, [run.id]: "" }));
    try {
      const response = await request("/api/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storyId: current.id, runId: run.id, video: run.video, choice }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not make the published version.");
      setPublished((items) => ({ ...items, [run.id]: data.published as PublishedVideo }));
      setShowPublished((list) => (list.includes(run.id) ? list : [...list, run.id]));
      setPublishPanel((open) => (open === run.id ? null : open));
    } catch (err) {
      setPublishErrors((errors) => ({ ...errors, [run.id]: err instanceof Error ? err.message : "Could not make the published version." }));
    } finally {
      setPublishing((list) => list.filter((id) => id !== run.id));
    }
  }

  // The two release checkboxes of a finished take (Project › Release lists the marked takes).
  function releaseToggles(run: VideoRun) {
    return (
      <>
        {(["dev", "prod"] as const).map((section) => {
          const on = Boolean(run.release?.[section]);
          const pending = releasing === `${run.id}:${section}`;
          return (
            <button
              key={section}
              type="button"
              role="checkbox"
              aria-checked={on}
              disabled={releasing !== null}
              onClick={() => void toggleRelease(run, section)}
              title={
                section === "dev"
                  ? "Chunk for the dev release: shows in the project's Release view, under Dev release"
                  : "Chunk for the prod release: shows in the project's Release view, under Prod release"
              }
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] disabled:opacity-50 ${
                on ? "border-accent/70 text-accent" : "border-line text-muted hover:border-accent hover:text-foreground"
              }`}
            >
              <span className={`inline-block h-2.5 w-2.5 rounded-sm border ${on ? "border-accent bg-accent" : "border-muted"}`} aria-hidden="true" />
              {pending ? "Saving…" : `${section === "dev" ? "Dev" : "Prod"} release`}
            </button>
          );
        })}
      </>
    );
  }

  // Marks a finished take as a dev or prod release chunk (Project › Release lists them); the card's checkbox follows.
  async function toggleRelease(run: VideoRun, section: "dev" | "prod") {
    const on = !run.release?.[section];
    setError("");
    setReleasing(`${run.id}:${section}`);
    try {
      const response = await request(`/api/stories/${storyId}/release`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId: run.id, section, on }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not mark the take.");
      const saved = data.run as VideoRun;
      const latest = storyRef.current;
      if (latest)
        patchStory({
          // Marking a take for a release folds it away; taking it out leaves it as it is.
          videos: latest.videos.map((item) =>
            item.id === run.id ? { ...item, release: saved.release, ...(on ? { collapsed: true } : {}) } : item,
          ),
          devDone: data.devDone === true ? true : undefined,
          hqDone: data.hqDone === true ? true : undefined,
        });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mark the take.");
    } finally {
      setReleasing(null);
    }
  }

  // Copies everything behind a finished generation into its backup folder; the card then shows where.
  async function prepareProduction(run: VideoRun) {
    const current = storyRef.current;
    if (!current || preparingProduction.includes(run.id)) return;
    setPreparingProduction((list) => [...list, run.id]);
    setProductionErrors((errors) => ({ ...errors, [run.id]: "" }));
    try {
      const response = await request(`/api/stories/${current.id}/production-files`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId: run.id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not prepare the production files.");
      const latest = storyRef.current;
      if (latest) {
        patchStory({ videos: latest.videos.map((item) => (item.id === run.id ? { ...item, production: data.production as ProductionFiles } : item)) });
      }
    } catch (err) {
      setProductionErrors((errors) => ({ ...errors, [run.id]: err instanceof Error ? err.message : "Could not prepare the production files." }));
    } finally {
      setPreparingProduction((list) => list.filter((id) => id !== run.id));
    }
  }

  async function openProductionFolder(run: VideoRun) {
    const current = storyRef.current;
    if (!current) return;
    const response = await request(`/api/stories/${current.id}/production-files`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runId: run.id, action: "open" }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      setProductionErrors((errors) => ({ ...errors, [run.id]: data.error || "Could not open the folder." }));
    }
  }

  async function deletePublishedVersion(run: VideoRun) {
    const current = storyRef.current;
    if (!current || !window.confirm("Delete the published version (intro + video + outro)? The generation itself stays.")) return;
    const response = await request(`/api/publish?${new URLSearchParams({ storyId: current.id, runId: run.id })}`, { method: "DELETE" });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      setPublishErrors((errors) => ({ ...errors, [run.id]: data.error || "Could not delete the published version." }));
      return;
    }
    setPublished((items) => Object.fromEntries(Object.entries(items).filter(([id]) => id !== run.id)));
  }

  async function createComparison() {
    const current = storyRef.current;
    if (!current || comparePick.length < 2) return;
    const runs = comparePick
      .map((id) => current.videos.find((run) => run.id === id))
      .filter((run): run is VideoRun => Boolean(run?.video));
    if (runs.length < 2) return;
    const id = newId();
    const items = runs.map((run, index) => ({
      letter: "ABCD"[index],
      runId: run.id,
      lines: runLabelLines(run, current, "ABCD"[index]),
    }));
    setBusy("compare");
    setError("");
    try {
      const response = await request("/api/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storyId: current.id,
          id,
          tiles: runs.map((run, index) => ({ video: run.video, lines: items[index].lines })),
          audioFrom: Math.min(compareAudio, runs.length - 1),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not build the comparison.");
      const comparison: Comparison = {
        id,
        createdAt: new Date().toISOString(),
        items,
        audioFrom: Math.min(compareAudio, runs.length - 1),
        duration: data.duration,
        width: data.width,
        height: data.height,
        note: "",
      };
      const latest = storyRef.current || current;
      skipSave.current = true;
      setStory(await persist({ ...latest, comparisons: [comparison, ...(latest.comparisons || [])] }));
      setCompareMode(false);
      setComparePick([]);
      setCompareAudio(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not build the comparison.");
    } finally {
      setBusy(null);
    }
  }

  async function deleteComparison(comparison: Comparison) {
    const current = storyRef.current;
    if (!current) return;
    if (!window.confirm("Delete this comparison and its video file?")) return;
    const response = await request(
      `/api/compare?${new URLSearchParams({ storyId: current.id, id: comparison.id })}`,
      { method: "DELETE" },
    );
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      setError(data.error || "Could not delete the comparison.");
      return;
    }
    const latest = storyRef.current || current;
    patchStory({ comparisons: (latest.comparisons || []).filter((item) => item.id !== comparison.id) });
  }

  function noteComparison(id: string, note: string) {
    const current = storyRef.current;
    if (!current) return;
    patchStory({ comparisons: (current.comparisons || []).map((item) => (item.id === id ? { ...item, note } : item)) });
  }

  async function cancelVideo(run: VideoRun) {
    if (
      !window.confirm(
        run.status === "queued"
          ? "Remove this video from the ComfyUI queue?"
          : "Stop this video now? Segments already finished stay in its ComfyUI project folder; nothing else on the GPU is stopped.",
      )
    ) {
      return;
    }
    setError("");
    try {
      const response = await request("/api/video/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ promptIds: run.promptIds || [run.promptId] }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not stop the video.");
      if (data.result === "not-found") {
        setError("ComfyUI no longer has this job (it may have just finished); its status updates on the next check.");
        return;
      }
      const latest = storyRef.current;
      if (!latest) return;
      const next: Story = {
        ...latest,
        videos: latest.videos.map((item) =>
          item.id === run.id
            ? {
                ...item,
                status: "cancelled",
                error: "",
                finishedAt: new Date().toISOString(),
              }
            : item,
        ),
      };
      skipSave.current = true;
      setStory(await persist(next));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not stop the video.");
    }
  }

  // Stop the take once the segment rendering now is written (the server watches it), or keep going (undo).
  async function stopAfterSegment(run: VideoRun, keepGoing = false) {
    setError("");
    try {
      const response = keepGoing
        ? await request(`/api/video/stop-after?runId=${encodeURIComponent(run.id)}`, { method: "DELETE" })
        : await request("/api/video/stop-after", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ storyId, runId: run.id }),
          });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not set the stop.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not set the stop.");
    } finally {
      setStopAfterTick((tick) => tick + 1);
    }
  }

  // Continues a stopped or failed take from its first missing segment: the finished ones are reused.
  async function resumeTake(run: VideoRun) {
    const current = storyRef.current || story;
    if (!current) return;
    setError("");
    try {
      const storedResponse = await request(
        `/api/video/stored?storyId=${encodeURIComponent(current.id)}&runId=${encodeURIComponent(run.id)}`,
      );
      const storedData = await storedResponse.json();
      if (!storedResponse.ok) throw new Error(storedData.error || "Could not read the take's segments.");
      const stored = Number(storedData.stored) || 0;
      if (stored < 1) throw new Error("No segment of this take was finished, so there is nothing to resume from: render the video again.");
      const from = Math.min(stored + 1, run.segmentCount);
      const revisionChanged = run.revisionId !== current.activeRevisionId;
      if (
        !window.confirm(
          `Resume this take from segment ${from} of ${run.segmentCount}?\n\nSegments 1–${from - 1} are reused as they are; ${
            from === run.segmentCount ? "segment" : "segments"
          } ${from === run.segmentCount ? from : `${from}–${run.segmentCount}`} render now with the same seed (${run.seed}), quality and workflow, and ComfyUI joins all ${run.segmentCount} into one video.${
            revisionChanged ? "\n\nThe prompts changed since this take: the resumed segments use the current prompt set." : ""
          }`,
        )
      )
        return;
      setBusy("video");
      const { plan, rerendered } = await planResume(current, run, stored, async (ref) => {
        const otherResponse = await request(`/api/stories/${ref.storyId}`);
        const otherData = await otherResponse.json();
        if (!otherResponse.ok || !otherData.story) throw new Error(`Could not load #${ref.code}.`);
        return otherData.story as Story;
      });
      const response = await request("/api/video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(plan.body),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not resume the take.");
      const next: VideoRun = { ...videoRunRecord(plan, current, data), basedOn: { runId: run.id, resumed: true }, rerendered };
      const latest = storyRef.current || current;
      skipSave.current = true;
      setStory(await persist({ ...latest, videos: [next, ...latest.videos], step: "video" }));
      window.dispatchEvent(new Event("h3-video-queued"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not resume the take.");
    } finally {
      setBusy(null);
    }
  }

  // overrides: settings for this one run only (not saved on the story). True when the video was queued.
  // The request and the run record are built in lib/video-run.ts (shared with the MCP tools).
  // options.source: the story as a past video had it (its prompt set and picture), to render that video again;
  // options.aspectRatio: a video shape other than the picture's.
  async function runVideo(
    overrides: Partial<Story["videoSettings"]> = {},
    options: { source?: Story; aspectRatio?: string; extra?: Partial<VideoRun>; stay?: boolean } = {},
  ): Promise<boolean> {
    const current = options.source || storyRef.current || story;
    if (!current) return false;
    if (!current.referenceImages.some((item) => item.id === current.selectedImageId)) {
      setError("Select a reference image on the Image step first.");
      return false;
    }
    setBusy("video");
    setError("");
    try {
      const plan = await planVideo(current, overrides, async (ref) => {
        const otherResponse = await request(`/api/stories/${ref.storyId}`);
        const otherData = await otherResponse.json();
        if (!otherResponse.ok || !otherData.story) throw new Error(`Could not load #${ref.code}.`);
        return otherData.story as Story;
      }, options.aspectRatio);
      const response = await request("/api/video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(plan.body),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not start the video.");
      const run: VideoRun = { ...videoRunRecord(plan, current, data), ...options.extra };
      // The tick under Generate video goes to the new video (its own tick on its card from now on).
      if (readHibernateTick(current.id)) tickRunHibernate(run.id, true);
      const latest = storyRef.current || current;
      const next: Story = { ...latest, videos: [run, ...latest.videos], step: options.stay ? latest.step : "video" };
      skipSave.current = true;
      setStory(await persist(next));
      // The queue ticker in the top bar shows it now instead of on its next refresh.
      window.dispatchEvent(new Event("h3-video-queued"));
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the video.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  // The same video again in the other orientation (landscape <-> portrait): re-rendered, not converted.
  async function renderOtherOrientation(run: VideoRun) {
    const current = storyRef.current || story;
    if (!current) return;
    const plan = otherOrientationRun(current, run);
    if (!plan) return;
    const turned = runOrientation(run) === "portrait" ? "landscape" : "portrait";
    const minutes =
      run.finishedAt && (run.runningSince || run.createdAt)
        ? Math.round((Date.parse(run.finishedAt) - Date.parse(run.runningSince || run.createdAt)) / 60000)
        : 0;
    if (
      !window.confirm(
        `Render this video again as ${turned} (${plan.aspectRatio})?\n\nSame prompts${plan.samePrompts ? "" : " (its prompt set was deleted, so the current prompts)"}, seed, workflow, ${
          takeQuality(run)
        }, sampler, scheduler, LoRAs and segments; only the canvas turns. The pictures stay references, so H3 frames each shot anew.${
          minutes > 0 ? `\n\nThis one took about ${minutes} min.` : ""
        }`,
      )
    )
      return;
    await runVideo(plan.overrides, { source: plan.source, aspectRatio: plan.aspectRatio });
  }

  // Shorts panel · Generate 9:16: sets Generate video to this Short's segments on a portrait 9:16 canvas and opens it,
  // so the owner picks workflow and quality there as for any video. The next video queued with exactly that range and
  // shape is marked as the Short (the panel turns it into the Short file); then the range and shape go back to what
  // they were. "Back to the full story" undoes it without rendering.
  function prepareShortRender(c: ShortsCandidate) {
    const current = storyRef.current || story;
    if (!current) return;
    if (c.from < 1 || c.to < c.from || c.to > current.segments.length) {
      setError(`Segments ${c.from}-${c.to} are not in this story (it has ${current.segments.length}).`);
      return;
    }
    const vs = current.videoSettings;
    setPendingShort((pending) => ({
      title: c.title,
      from: c.from,
      to: c.to,
      prev: pending?.prev ?? { onlyFrom: vs.onlyFrom, onlyFirst: vs.onlyFirst, aspectRatio: vs.aspectRatio },
    }));
    updateVideoSettings({ onlyFrom: c.from, onlyFirst: c.to, aspectRatio: SHORT_ASPECT_RATIO });
    setVideoFormOpen(true);
    if (stepRef.current !== "video") router.push(storyPath(current, "video"));
    window.setTimeout(() => document.getElementById("generate-video")?.scrollIntoView({ behavior: "smooth", block: "start" }), 400);
  }

  function endShortRender(pending: NonNullable<typeof pendingShort>) {
    setStory((cur) => (cur ? { ...cur, videoSettings: { ...cur.videoSettings, ...pending.prev } } : cur));
    setPendingShort(null);
  }

  // Generate video's own button: a plain take, or the Short prepared by prepareShortRender.
  async function generateFromPanel() {
    const current = storyRef.current || story;
    if (!current) return;
    const vs = current.videoSettings;
    const range = renderRange(vs, current.segments.length);
    const short =
      pendingShort && range.from === pendingShort.from && range.to === pendingShort.to && vs.aspectRatio === SHORT_ASPECT_RATIO
        ? pendingShort
        : null;
    const ok = await runVideo({}, short ? { extra: { short: { title: short.title, from: short.from, to: short.to } } } : {});
    if (ok && short) endShortRender(short);
  }

  // Re-renders some segments of a finished take (and the ones continuing from them); the others are reused from it.
  async function rerenderTake(run: VideoRun, numbers: number[], newSeed: boolean, notifySound = false): Promise<boolean> {
    const current = storyRef.current || story;
    if (!current) return false;
    setBusy("video");
    setError("");
    try {
      const seed = newSeed ? Math.floor(Math.random() * 1e15) : run.seed;
      const { plan, rerendered } = await planRerender(current, run, numbers, seed, async (ref) => {
        const otherResponse = await request(`/api/stories/${ref.storyId}`);
        const otherData = await otherResponse.json();
        if (!otherResponse.ok || !otherData.story) throw new Error(`Could not load #${ref.code}.`);
        return otherData.story as Story;
      }, { notifySound });
      const response = await request("/api/video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(plan.body),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not start the re-render.");
      const next: VideoRun = { ...videoRunRecord(plan, current, data), basedOn: { runId: run.id }, rerendered };
      const latest = storyRef.current || current;
      skipSave.current = true;
      setStory(await persist({ ...latest, videos: [next, ...latest.videos], step: "video" }));
      window.dispatchEvent(new Event("h3-video-queued"));
      setRerenderRunId(null);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the re-render.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  function updateVideoSettings(next: Partial<Story["videoSettings"]>) {
    if (!story) return;
    patchStory({ videoSettings: { ...story.videoSettings, ...next } });
  }

  // Bridges rendering in ComfyUI: poll them, and once one is done, make the joined file (first take, the bridge
  // without its pinned ends, second take).
  const activeBridgeKey = (story?.joins || [])
    .filter((joined) => joined.bridge && ["queued", "running"].includes(joined.bridge.status))
    .map((joined) => joined.id)
    .join(",");
  useEffect(() => {
    if (!activeBridgeKey) return;
    let stopped = false;
    async function check(id: string) {
      const joined = storyRef.current?.joins?.find((item) => item.id === id);
      const bridge = joined?.bridge;
      if (!joined || !bridge || stopped) return;
      try {
        const response = await fetch(`/api/bridges/status?${new URLSearchParams({ promptId: bridge.promptId })}`);
        const data = await response.json();
        if (stopped || !response.ok) return;
        if (data.status === "queued" || data.status === "running" || data.status === "unknown") {
          if (data.status !== bridge.status && data.status !== "unknown") {
            patchJoin(id, (item) => ({ ...item, bridge: { ...item.bridge!, status: data.status } }));
          }
          return;
        }
        if (data.status !== "done") {
          patchJoin(id, (item) => ({
            ...item,
            bridge: { ...item.bridge!, status: data.status, error: data.error || "", finishedAt: new Date().toISOString() },
          }));
          return;
        }
        patchJoin(id, (item) => ({ ...item, bridge: { ...item.bridge!, status: "assembling", video: data.video } }));
        const current = storyRef.current;
        if (!current) return;
        const made = await request("/api/bridges/assemble", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            storyId: current.id,
            id,
            from: bridge.from,
            bridge: data.video,
            to: bridge.to,
            pinnedHead: bridge.pinnedHead,
            pinnedTail: bridge.pinnedTail,
          }),
        });
        const result = await made.json();
        patchJoin(id, (item) =>
          made.ok
            ? {
                ...item,
                duration: result.duration,
                width: result.width,
                height: result.height,
                bridge: { ...item.bridge!, status: "done", video: data.video, finishedAt: new Date().toISOString() },
              }
            : { ...item, bridge: { ...item.bridge!, status: "error", video: data.video, error: result.error || "Could not join the bridge." } },
        );
      } catch {
        // ComfyUI or the app was briefly unreachable; the next check tries again.
      }
    }
    const tick = () => {
      for (const id of activeBridgeKey.split(",")) void check(id);
    };
    tick();
    const timer = window.setInterval(tick, 8000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
    // Restarts only when the set of rendering bridges changes; check reads the latest story.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBridgeKey]);

  // Several videos can be queued at once (ComfyUI runs them one after another): poll every active run.
  const activeRuns = (story?.videos || []).filter((run) => run.status === "queued" || run.status === "running");
  const activeRunKey = activeRuns.map((run) => run.id).join(",");
  // The one shown in the tab title: the running one, else the first queued.
  const activeRunId = (activeRuns.find((run) => run.status === "running") || activeRuns[0])?.id;

  useEffect(() => {
    if (!activeRunKey) return;
    let stopped = false;
    async function poll(runId: string) {
      const run = storyRef.current?.videos.find((item) => item.id === runId);
      if (!run) return;
      const query = videoStatusQuery(run);
      try {
        const response = await fetch(`/api/video/status?${query}`);
        const data = await response.json();
        if (stopped || !response.ok) return;
        setQueuePositions((positions) => ({ ...positions, [run.id]: data.queuePosition || 0 }));
        const changes = videoRunChanges(run, data);
        if (!changes) return;
        setStory((current) =>
          current
            ? { ...current, videos: current.videos.map((item) => (item.id === run.id ? { ...item, ...changes } : item)) }
            : current,
        );
      } catch {
        // ComfyUI or the app was briefly unreachable; try again on the next tick.
      }
    }
    const tick = () => {
      for (const runId of activeRunKey.split(",")) void poll(runId);
    };
    tick();
    const timer = window.setInterval(tick, VIDEO_POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [activeRunKey]);

  useEffect(() => {
    if (!activeRunKey) return;
    let stopped = false;
    void fetch(`/api/video/stop-after?storyId=${encodeURIComponent(storyId)}`)
      .then((response) => response.json())
      .then((data: { requests?: { runId: string; after: number }[] }) => {
        if (!stopped) setStopAfter(Object.fromEntries((data.requests || []).map((r) => [r.runId, r.after])));
      })
      .catch(() => undefined);
    return () => {
      stopped = true;
    };
  }, [activeRunKey, storyId, stopAfterTick]);

  function tickHibernate(on: boolean) {
    setHibernateTick(on);
    writeHibernateTick(storyId, on);
  }

  // One video's own hibernate tick.
  function tickRunHibernate(runId: string, on: boolean) {
    const ids = readHibernateRuns(storyId).filter((id) => id !== runId);
    if (on) ids.push(runId);
    writeHibernateRuns(storyId, ids);
    setHibernateRuns(ids);
  }

  // After hibernating, or when the countdown is cancelled: every tick goes (each is used once).
  function clearHibernate() {
    tickHibernate(false);
    writeHibernateRuns(storyId, []);
    setHibernateRuns([]);
    hibernatePending.current = false;
  }

  // The tab title: project name | story code | app name (the video progress prefix goes in front of it).
  const storyCode = story?.code;
  const projectName = projects.find((project) => project.id === story?.projectId)?.name;
  useEffect(() => {
    if (!storyCode) return;
    TabStatus.setBase([projectName, `#${storyCode}`, "H3 Story Prompt Workshop"].filter(Boolean).join(" | "));
    // Leaving the story (the other pages share the app's title, so Next.js would not reset it).
    return () => TabStatus.setBase("H3 Story Prompt Workshop");
  }, [storyCode, projectName]);

  // The story's AI cost, read again whenever an AI step (or anything busy) finishes.
  useEffect(() => {
    if (busy !== null) return;
    let stopped = false;
    fetch(`/api/stories/${storyId}/cost`)
      .then((response) => response.json())
      .then((data: { cost?: StoryCost | null }) => {
        if (!stopped) setAiCost(data.cost ?? null);
      })
      .catch(() => {});
    return () => {
      stopped = true;
    };
  }, [busy, storyId]);

  // Runs that just ended: a sound if one was queued with it; when nothing is left in progress, hibernate if ticked.
  // A run cancelled by hand does neither.
  useEffect(() => {
    const previous = lastActiveRuns.current;
    lastActiveRuns.current = activeRunKey;
    if (!previous) return;
    const active = activeRunKey.split(",");
    const ended = previous
      .split(",")
      .filter((id) => !active.includes(id))
      .map((id) => storyRef.current?.videos.find((run) => run.id === id))
      .filter((run) => run && run.status !== "cancelled");
    if (ended.some((run) => run?.notifySound)) playDoneSound();
    // "DEV + Open-H3 Regenerate": a ticked take that just finished gets its 720p finish queued.
    for (const run of ended) {
      if (!run || run.status !== "done" || !run.video || !run.autoFinish || run.finish) continue;
      const take = run;
      startFinish(storyId, take, take.autoFinish || "720p")
        .then((finish) => {
          const latest = storyRef.current;
          if (latest) patchStory({ videos: latest.videos.map((item) => (item.id === take.id ? { ...item, finish } : item)) });
        })
        .catch((error) => console.error("720p finish did not start", error));
    }
    // Post-render check: a take that just finished gets the story's chosen local-model check, once per model.
    const autoModel = storyRef.current?.videoSettings.autoCheckModel;
    if (autoModel) {
      for (const run of ended) {
        if (run && run.status === "done" && run.video && !(run.checks || []).some((item) => item.model === autoModel)) {
          void runVideoCheck(run, autoModel);
        }
      }
    }
    // Auto-play: the newest finished video with the tick, on the Video step.
    const autoRun = ended.find((run) => run?.status === "done" && run.video && (run.autoPlay || run.autoPlayPip));
    if (autoRun) {
      setAutoStartRun({ id: autoRun.id, mode: autoRun.autoPlayPip ? "pip" : "play" });
      if (stepRef.current !== "video") router.push(storyPath(storyRef.current || storyId, "video"));
    }
    // A video with its hibernate tick ended (not cancelled): hibernate once nothing else is in progress.
    const ticked = readHibernateRuns(storyId);
    const gone = previous.split(",").filter((id) => !active.includes(id));
    if (ended.some((run) => run && ticked.includes(run.id))) hibernatePending.current = true;
    if (gone.some((id) => ticked.includes(id))) {
      const left = ticked.filter((id) => !gone.includes(id));
      writeHibernateRuns(storyId, left);
      window.setTimeout(() => setHibernateRuns(left), 0);
    }
    if (!activeRunKey && hibernatePending.current) {
      hibernatePending.current = false;
      window.setTimeout(() => setHibernateAt(Date.now() + HIBERNATE_COUNTDOWN_MS), 0);
    }
  }, [activeRunKey, storyId, router]);

  // Counts against the clock: timers in a background tab can run as little as once a minute.
  useEffect(() => {
    if (hibernateAt === null) return;
    const timer = window.setInterval(() => {
      const left = hibernateAt - Date.now();
      setHibernateLeft(Math.max(0, Math.ceil(left / 1000)));
      if (left > 0) return;
      window.clearInterval(timer);
      void (async () => {
        const response = await fetch("/api/system/hibernate", { method: "POST" }).catch(() => null);
        if (response?.status === 409) {
          setHibernateAt(Date.now() + HIBERNATE_RETRY_MS);
          return;
        }
        setHibernateAt(null);
        clearHibernate();
        if (!response?.ok) setError("Could not hibernate this machine.");
      })();
    }, 1000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hibernateAt]);

  // Tab title + favicon: progress while something runs, a quiet done/failed marker when it ends.
  // Only a running -> not running transition seen by this page fires the marker, never a finished state on load.
  const activeRun = story?.videos.find((run) => run.id === activeRunId);
  const tabTask = busy
    ? { key: `busy:${busy}`, label: BUSY_LABELS[busy], percent: null }
    : activeRun
      ? {
          key: `video:${activeRun.id}`,
          label: activeRun.status === "queued" ? "Video queued" : "Video",
          percent: activeRun.status === "running" ? (activeRun.segmentsDone / activeRun.segmentCount) * 100 : null,
        }
      : null;
  const lastTabTask = useRef<{ key: string; label: string } | null>(null);
  useEffect(() => {
    if (tabTask) {
      TabStatus.running(tabTask.label, tabTask.percent);
    } else if (lastTabTask.current) {
      const { key, label } = lastTabTask.current;
      const run = key.startsWith("video:") ? story?.videos.find((item) => `video:${item.id}` === key) : undefined;
      const failed = run ? run.status === "error" : Boolean(error);
      if (run?.status === "cancelled") TabStatus.idle();
      else TabStatus.finished(failed ? "failed" : "done", run ? "Video" : label);
    } else {
      TabStatus.idle();
    }
    lastTabTask.current = tabTask ? { key: tabTask.key, label: tabTask.label } : null;
  }, [tabTask?.key, tabTask?.label, tabTask?.percent]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => TabStatus.idle(), []);

  useEffect(() => {
    if (!activeRunId) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeRunId]);

  function updateLocation(next: Partial<StoryLocation>) {
    if (!story) return;
    patchStory({ location: { ...story.location, ...next } });
  }

  // More locations (L2…) and props (P1…). Ids follow the list order, so removing one renumbers the later ones: frames
  // that pointed past the end fall back to L1.
  function updateMoreLocation(index: number, next: Partial<StoryLocation>) {
    if (!story) return;
    patchStory({ moreLocations: (story.moreLocations ?? []).map((item, at) => (at === index ? { ...item, ...next } : item)) });
  }
  function addMoreLocation() {
    if (!story) return;
    const list = story.moreLocations ?? [];
    patchStory({ moreLocations: [...list, { id: `L${list.length + 2}`, name: "", description: "", generated: false }] });
  }
  function removeMoreLocation(index: number) {
    if (!story) return;
    const list = (story.moreLocations ?? []).filter((_, at) => at !== index).map((item, at) => ({ ...item, id: `L${at + 2}` }));
    const removed = `L${index + 2}`;
    // Frames in the removed place go back to the main location; frames in later places move up one id.
    const frames = story.frames.map((frame) => {
      if (!frame.location) return frame;
      const number = Number(frame.location.slice(1));
      if (frame.location === removed) return { ...frame, location: "L1" };
      return number > index + 2 ? { ...frame, location: `L${number - 1}` } : frame;
    });
    patchStory({ moreLocations: list.length ? list : undefined, frames });
  }
  function updateProp(index: number, next: Partial<StoryProp>) {
    if (!story) return;
    patchStory({ props: (story.props ?? []).map((item, at) => (at === index ? { ...item, ...next } : item)) });
  }
  function addProp() {
    if (!story) return;
    const list = story.props ?? [];
    patchStory({ props: [...list, { id: `P${list.length + 1}`, name: "", look: "" }] });
  }
  function removeProp(index: number) {
    if (!story) return;
    const list = (story.props ?? []).filter((_, at) => at !== index).map((item, at) => ({ ...item, id: `P${at + 1}` }));
    patchStory({ props: list.length ? list : undefined });
  }

  function updateImageSettings(next: Partial<Story["imageSettings"]>) {
    if (!story) return;
    patchStory({ imageSettings: { ...story.imageSettings, ...next } });
  }

  // Storyboard grid: one frame per panel, written by a model that looks at the picture.
  async function runGridFrames() {
    if (!story) return;
    const grid = selectedGrid(story);
    if (!grid?.grid) return;
    setBusy("breakdown");
    setError("");
    try {
      const response = await request("/api/grid/frames", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: stepModel(storyRef.current || story, "frames"),
          gist: effectiveGist(story),
          title: story.title,
          characters: story.characters,
          location: story.location,
          ...placesOf(story),
          analysis: story.analysis,
          image: { filename: grid.filename, subfolder: grid.subfolder, type: grid.type },
          rows: grid.grid.rows,
          cols: grid.grid.cols,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Reading the grid failed.");
      const current = storyRef.current || story;
      // The grid decides how the characters look: take the looks the model read from the panels.
      const looks = new Map<string, string>(
        ((data.looks || []) as { id: string; look: string }[]).map((item) => [item.id, item.look]),
      );
      const next: Story = {
        ...current,
        characters: current.characters.map((character) =>
          looks.has(character.id) ? { ...character, look: looks.get(character.id) as string } : character,
        ),
        frames: data.frames || [],
        framesApproved: false,
        segments: [],
        step: "frames",
      };
      skipSave.current = true;
      setStory(await persist(next));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reading the grid failed.");
    } finally {
      setBusy(null);
    }
  }

  async function runBreakdown() {
    if (!story) return;
    setBusy("breakdown");
    setError("");
    try {
      const response = await request("/api/breakdown", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: stepModel(storyRef.current || story, "frames"),
          gist: effectiveGist(story),
          characters: story.characters,
          location: story.location,
          ...placesOf(story),
          layout: story.imageLayout,
          analysis: story.analysis,
          instructions: story.frameInstructions,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Breakdown failed.");
      const next: Story = {
        ...story,
        title: aiTitle(story, data.title),
        characters: data.characters || [],
        frames: data.frames || [],
        framesApproved: false,
        segments: [],
        step: "frames",
      };
      skipSave.current = true;
      setStory(await persist(next));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Breakdown failed.");
    } finally {
      setBusy(null);
    }
  }

  async function runPrompts() {
    if (!story) return;
    if (!story.framesApproved && story.frames.length > 0) {
      if (!window.confirm("The AI wrote the frames and they have not been reviewed. Are you sure no changes are required?")) return;
      patchStory({ framesApproved: true });
    }
    if (!story.selectedImageId && !window.confirm("No reference image is selected, so the prompts will be text-only (T2VA). The video workflows need a reference image and reference-image prompts. Generate and select an image on the Image tab first, or write text-only prompts anyway?")) return;
    setBusy("prompts");
    setError("");
    try {
      // The Frames step is optional: without frames, write one prompt per analysis beat
      // (short beats merged), and keep those frames on the story.
      let frames = story.frames;
      if (frames.length === 0) {
        frames = framesFromAnalysis(story.analysis);
        if (frames.length === 0) throw new Error("No frames and no analysis beats. Run the analysis on Cast or break into frames first.");
        if (storyRef.current) storyRef.current = { ...storyRef.current, frames };
      }
      const response = await request("/api/prompts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: stepModel(storyRef.current || story, "prompts"),
          gist: effectiveGist(story),
          title: story.title,
          characters: story.characters,
          frames,
          reference: Boolean(story.selectedImageId),
          location: story.location,
          ...placesOf(story),
          layout: story.imageLayout,
          analysis: story.analysis,
          promptStyle: story.promptStyle,
          tips: story.h3Tips,
          grid: gridForPrompts(story),
          narrationOutside: Boolean(story.narrationOutside),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Prompt generation failed.");
      const segments = (data.segments || []) as PromptSegment[];
      // A reminder to read the new prompts in Dialogue view, which opens for it. Saved with the prompt set (the save
      // right after a new set is skipped).
      if (storyRef.current) storyRef.current = { ...storyRef.current, promptsReviewed: false };
      await saveRevision(segments, true, story.selectedImageId ? story.promptStyle : undefined);
      setDialogueView(true);
      if (storyRef.current?.narrationOutside) await moveNarratorOut(storyRef.current);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Prompt generation failed.");
    } finally {
      setBusy(null);
    }
  }

  // A copy of the current prompt set with only the spoken lines translated: same shots, camera and panels,
  // so a render with the same seed gives the same film in another language.
  async function runTranslate() {
    const current = storyRef.current || story;
    if (!current || current.segments.length === 0) return;
    const language = dialogueLanguage.trim();
    if (!language) return;
    setBusy("translate");
    setError("");
    try {
      const response = await request("/api/prompts/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: stepModel(current, "prompts"),
          language,
          segments: current.segments,
          context: effectiveGist(current),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Translation failed.");
      if (!data.lines) throw new Error("These prompts have no spoken lines to translate.");
      await saveRevision(data.segments as PromptSegment[], true, activePromptStyle(current), language);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Translation failed.");
    } finally {
      setBusy(null);
    }
  }

  async function saveRevision(
    segments: PromptSegment[],
    activate = true,
    promptStyle?: PromptStyle,
    language?: string,
  ) {
    const current = storyRef.current;
    if (!current) return;
    // A new prompt set replaces the one the hand edits were made on.
    setPromptDrafts({});
    setDurationDrafts({});
    setSegmentsDraft(null);
    setDeletedDrafts([]);
    const prior = current.promptRevisions.length
      ? current.promptRevisions
      : current.segments.length
        ? [
            {
              id: current.activeRevisionId || "1",
              createdAt: current.updatedAt,
              segments: current.segments,
            },
          ]
        : [];
    const revision: PromptRevision = {
      id: newId(),
      createdAt: new Date().toISOString(),
      segments,
      ...(promptStyle ? { promptStyle } : {}),
      ...(language ? { language } : {}),
    };
    const next: Story = {
      ...current,
      segments: activate ? segments : current.segments,
      // Written prompts can be longer than their frames (long dialogue).
      frames: activate
        ? current.frames.map((frame) => ({
            ...frame,
            duration: segments.find((segment) => segment.id === frame.id)?.duration ?? frame.duration,
          }))
        : current.frames,
      promptRevisions: [...prior, revision],
      activeRevisionId: activate ? revision.id : current.activeRevisionId || prior[0]?.id || revision.id,
      step: "prompts",
    };
    skipSave.current = true;
    storyRef.current = next;
    setStory(next);
    const saved = await persist(next);
    skipSave.current = true;
    setStory(saved);
  }

  async function previewUpdate(comment: string, ids: string[], source = story?.segments) {
    if (!story || !source) throw new Error("Story is not loaded.");
    setBusy("update");
    setError("");
    try {
      const targets = source
        .map((segment, index) => {
          const frame = story.frames.find((item) => item.id === segment.id);
          return {
            id: segment.id,
            number: index + 1,
            duration: segment.duration,
            prompt: segment.prompt,
            title: frame?.title || `Prompt ${index + 1}`,
            summary: frame?.summary || "",
            ...(segment.panel ?? frame?.panel ? { panel: segment.panel ?? frame?.panel } : {}),
            ...(segment.join ?? frame?.join ? { join: segment.join ?? frame?.join } : {}),
          };
        })
        .filter((target) => ids.includes(target.id));
      const response = await request("/api/prompts/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: stepModel(storyRef.current || story, "prompts"),
          gist: effectiveGist(story),
          title: story.title,
          comment,
          characters: story.characters,
          frames: story.frames.map((frame) => ({
            ...frame,
            duration: source.find((segment) => segment.id === frame.id)?.duration ?? frame.duration,
          })),
          targets,
          reference: Boolean(story.selectedImageId),
          analysis: story.analysis,
          promptStyle: activePromptStyle(story),
          tips: story.h3Tips,
          grid: gridForPrompts(story),
          narrationOutside: Boolean(story.narrationOutside),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Prompt update failed.");
      if (data.narratorRemoved) {
        setImportNote({
          text: `Narration added outside: the AI added ${data.narratorRemoved} narrator line${data.narratorRemoved === 1 ? "" : "s"}, taken out again before you see the update.`,
          warn: false,
        });
      }
      return (data.segments || []) as PromptSegment[];
    } catch (err) {
      setError(err instanceof Error ? err.message : "Prompt update failed.");
      throw err;
    } finally {
      setBusy(null);
    }
  }

  // New prompt set: segments whose dialogue does not fit get longer and their lines enough time. Story V2 prompts
  // have no times to rewrite, so only the length changes there.
  async function fixDialogueTiming() {
    const current = storyRef.current;
    if (!current) return;
    const fixes = timingFixes(current.segments);
    const resized = current.segments.map((segment) => ({
      ...segment,
      duration: fixes.find((fix) => fix.id === segment.id)?.duration ?? segment.duration,
    }));
    try {
      if (current.selectedImageId && activePromptStyle(current) === "story-v2") {
        await applyUpdate(resized);
        return;
      }
      const ids = fixes.map((fix) => fix.id);
      await applyUpdate(await previewUpdate(timingComment(resized.filter((segment) => ids.includes(segment.id))), ids, resized));
    } catch {
      // previewUpdate shows the error.
    }
  }

  // Typed line lengths: a new prompt set with the timestamps moved, no AI involved.
  // Unsaved prompt edits: leaving or reloading the page asks first.
  const hasPromptDrafts =
    Object.keys(promptDrafts).length + Object.keys(durationDrafts).length + deletedDrafts.length > 0 || segmentsDraft !== null;
  useEffect(() => {
    if (!hasPromptDrafts) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasPromptDrafts]);

  // The current prompt set with the hand edits in, or null when nothing differs.
  function editedSegments(): PromptSegment[] | null {
    const current = storyRef.current || story;
    if (!current) return null;
    const changed = segmentsDraft !== null || deletedDrafts.length > 0 || current.segments.some((segment) => segmentEdited(segment));
    return changed
      ? (segmentsDraft ?? current.segments)
          .filter((segment) => !deletedDrafts.includes(segment.id))
          .map((segment) => ({
          ...segment,
          prompt: promptDrafts[segment.id] ?? segment.prompt,
          duration: durationDrafts[segment.id] ?? segment.duration,
        }))
      : null;
  }

  // Whether a segment's prompt or length was changed by hand and not saved.
  function segmentEdited(segment: PromptSegment) {
    return (
      (promptDrafts[segment.id] !== undefined && promptDrafts[segment.id] !== segment.prompt) ||
      (durationDrafts[segment.id] !== undefined && durationDrafts[segment.id] !== segment.duration)
    );
  }

  // The segments a re-run after saving the hand edits covers: from the one before the first changed segment to the
  // last changed one (5 of 10 changed → 4-5). Null when nothing changed.
  // A duplicated block counts as changed; a deleted one marks the segment that now follows it (or the last one).
  function rerunRange(): { from: number; to: number } | null {
    const changed = changedSegmentNumbers();
    if (changed.length === 0) return null;
    return { from: Math.max(1, changed[0] - 1), to: changed[changed.length - 1] };
  }

  // The 1-based numbers (in the edited order) of the segments the hand edits change.
  function changedSegmentNumbers(): number[] {
    const current = storyRef.current || story;
    if (!current) return [];
    const changed: number[] = [];
    let number = 0;
    let afterDeleted = false;
    const moved = movedSegments();
    // A segment that now follows a different one (blocks moved around it) changes where its take starts from.
    const savedBefore = new Map(current.segments.map((segment, index) => [segment.id, current.segments[index - 1]?.id ?? ""]));
    let previous = "";
    for (const segment of segmentsDraft ?? current.segments) {
      if (deletedDrafts.includes(segment.id)) {
        afterDeleted = true;
        continue;
      }
      number += 1;
      const newNeighbour = segmentsDraft !== null && savedBefore.has(segment.id) && savedBefore.get(segment.id) !== previous;
      if (afterDeleted || isNewSegment(segment) || segmentEdited(segment) || moved.has(segment.id) || newNeighbour) changed.push(number);
      afterDeleted = false;
      previous = segment.id;
    }
    if (afterDeleted && number > 0) changed.push(number);
    return changed;
  }

  // Update the take to update (Latest FULL, else the newest DEV or FULL take) with the hand edits: that take, the changed
  // segments, and why it cannot be done (null when it can). Null when the story has no finished take.
  function sameTakePlan(override: number[] | null = null): { run: VideoRun; numbers: number[]; problem: string | null } | null {
    const current = storyRef.current || story;
    const edited = editedSegments();
    const run = current ? latestWholeTake(current) : null;
    if (!current || !edited || !run) return null;
    const numbers = override ?? changedSegmentNumbers();
    const after = { ...current, segments: edited };
    const rendered = new Set(rerenderRanges(after, numbers).flatMap((range) => Array.from({ length: range.count }, (_, index) => range.start + index)));
    return { run, numbers, problem: rerenderProblem(after, run, false, rendered) };
  }

  // Reviewed up to here: the saved prompts up to and including this one count as reviewed (later ones do not).
  function reviewThrough(segment: PromptSegment | null) {
    const current = storyRef.current;
    if (!current) return;
    const index = segment ? current.segments.findIndex((item) => item.id === segment.id) : -1;
    patchStory({
      reviewedPrompts: Object.fromEntries(current.segments.slice(0, index + 1).map((item) => [item.id, item.prompt])),
    });
  }

  // No reference image for one prompt block (saved right away): its video gets no picture, so a continuing segment
  // starts only from the previous segment's last frames. Choosing a picture for the block turns it off again.
  function setNoReference(segmentId: string, on: boolean) {
    const current = storyRef.current;
    if (!current) return;
    const list = (current.noReference || []).filter((id) => id !== segmentId);
    patchStory({ noReference: on ? [...list, segmentId] : list });
  }
  const withoutNoReference = (story: Story, segmentId: string) => (story.noReference || []).filter((id) => id !== segmentId);

  // A picture of one of the story's places (Image tab), uploaded into the story's ComfyUI folder.
  async function uploadLocationImage(file: File): Promise<LocationImage> {
    const current = storyRef.current;
    if (!current) throw new Error("No story.");
    const png = await toPng(file);
    const form = new FormData();
    form.append("storyId", current.id);
    form.append("image", png.blob, "upload.png");
    form.append("suffix", `_l${Math.random().toString(36).slice(2, 8)}`);
    const response = await request("/api/image/upload", { method: "POST", body: form });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Upload failed.");
    return data.image as LocationImage;
  }

  // A picture for one prompt block: uploaded like a reference image and saved with the story right away; the video
  // starts that segment from it. null goes back to its panel or the reference image.
  async function setSegmentImage(segment: PromptSegment, file: File | null, number: number) {
    const current = storyRef.current;
    if (!current) return;
    const images = { ...(current.segmentImages || {}) };
    if (!file) {
      delete images[segment.id];
      patchStory({ segmentImages: images });
      return;
    }
    if (!file.type.startsWith("image/")) {
      setError("Choose an image file (PNG, JPG, WebP…).");
      return;
    }
    setSegmentImageBusy(segment.id);
    setError("");
    try {
      const png = await toPng(file);
      const form = new FormData();
      form.append("storyId", current.id);
      form.append("image", png.blob, "upload.png");
      form.append("suffix", `_s${number}`);
      const response = await request("/api/image/upload", { method: "POST", body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Upload failed.");
      const uploaded = data.image as { filename: string; subfolder: string; type: string };
      patchStory({
        segmentImages: { ...((storyRef.current || current).segmentImages || {}), [segment.id]: { ...uploaded, originalName: file.name } },
        noReference: withoutNoReference(storyRef.current || current, segment.id),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setSegmentImageBusy("");
    }
  }

  // The last frame of another story's take becomes this prompt block's picture, so the segment starts where that
  // story ended (as with an uploaded picture: saved right away, Remove goes back).
  async function applyLastFrame(segmentId: string, take: PickedTake) {
    const current = storyRef.current;
    if (!current) return;
    setTakeBusy(true);
    setError("");
    try {
      const response = await request("/api/video/last-frame", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storyId: current.id, video: take.run.video }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not take the last frame.");
      const image = data.image as { filename: string; subfolder: string; type: string };
      const latest = storyRef.current || current;
      patchStory({
        segmentImages: {
          ...(latest.segmentImages || {}),
          [segmentId]: { ...image, originalName: `last frame of #${take.story.code} ${take.story.title}` },
        },
        noReference: withoutNoReference(latest, segmentId),
      });
      setTakePicker(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not take the last frame.");
    } finally {
      setTakeBusy(false);
    }
  }

  // One of this story's takes and another story's take played one after the other as one video (kept in this story).
  async function joinTakes(runId: string, take: PickedTake, thisFirst: boolean) {
    const current = storyRef.current;
    const own = current?.videos.find((run) => run.id === runId);
    if (!current || !own?.video) return;
    const label = (run: VideoRun) =>
      `${engineInfo(run.engine).short} · ${run.ultraFast ? "ULTRA FAST" : run.devMode && run.devPlus && run.devTwoPass ? `DEV-PLUS ${upscaleLabel(run.devUpscale)}` : run.devMode && run.devTwoPass ? `DEV ${upscaleLabel(run.devUpscale)}` : run.devPlus ? "DEV+" : run.devMode ? (run.devTwoPass ? "DEV 2nd pass" : "DEV") : run.twoPass ? `FULL 2P ${run.twoPass}` : "FULL"} · ${new Date(run.createdAt).toLocaleString()}`;
    const mine = { storyId: current.id, code: current.code, title: current.title, runId: own.id, label: label(own), video: own.video };
    const theirs = { storyId: take.story.id, code: take.story.code, title: take.story.title, runId: take.run.id, label: label(take.run), video: take.run.video };
    const parts = thisFirst ? [mine, theirs] : [theirs, mine];
    const id = newId();
    setTakeBusy(true);
    setError("");
    if (joinBridge) {
      try {
        // The two stories' frames around the seam: what the first one ends on and the second one starts with.
        const firstStory = thisFirst ? current : take.story;
        const secondStory = thisFirst ? take.story : current;
        // Without its spoken lines ("…", “…” or '…' after a space or colon), so the bridge does not say them again.
        const quiet = (text: string) =>
          text
            .replace(/["“][^"”]*["”]/g, "")
            .replace(/(^|[\s:,(])['‘][^'’]+['’]/g, "$1")
            .replace(/On-screen dialogue:/gi, "")
            .replace(/\s+([,.;!?])/g, "$1")
            .replace(/\s+/g, " ")
            .trim();
        const prompt =
          bridgePrompt.trim() ||
          [
            "One single continuous shot with no cuts and no scene change: same people, same place, same light.",
            quiet(firstStory.frames[firstStory.frames.length - 1]?.summary || ""),
            "The camera keeps rolling and moves slowly and smoothly toward the next framing while everyone shifts naturally into place.",
            `It flows into: ${quiet(secondStory.frames[0]?.summary || "the next moment")}`,
            "No new spoken lines: only natural ambient sound that carries on from before.",
          ]
            .filter(Boolean)
            .join(" ");
        const response = await request("/api/bridges", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id,
            from: parts[0].video,
            to: { video: parts[1].video },
            prompt,
            seconds: bridgeSeconds,
            // The first take's own settings where they carry over: its seed, and its quality (the bridge runs on the
            // first/last-frame model, so steps cannot be copied: ULTRA FAST or DEV → 8 turbo steps, FULL → 14).
            // The size follows the first take on the server.
            steps: (thisFirst ? own : take.run).ultraFast || (thisFirst ? own : take.run).devMode ? 8 : 14,
            seed: (thisFirst ? own : take.run).seed,
          }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not start the bridge.");
        const joined: JoinedVideo = {
          id,
          createdAt: new Date().toISOString(),
          parts: parts.map((part) => ({ storyId: part.storyId, code: part.code, title: part.title, runId: part.runId, label: part.label })),
          bridge: {
            promptId: data.promptId,
            status: "queued",
            prompt,
            seconds: data.seconds,
            steps: data.steps,
            seed: data.seed,
            width: data.width,
            height: data.height,
            pinnedHead: data.pinnedHead,
            pinnedTail: data.pinnedTail,
            from: parts[0].video,
            to: parts[1].video,
            video: null,
            startedAt: new Date().toISOString(),
          },
          duration: 0,
          width: data.width,
          height: data.height,
          note: "",
        };
        const latest = storyRef.current || current;
        skipSave.current = true;
        setStory(await persist({ ...latest, joins: [joined, ...(latest.joins || [])] }));
        setTakePicker(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not start the bridge.");
      } finally {
        setTakeBusy(false);
      }
      return;
    }
    try {
      const response = await request("/api/joins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storyId: current.id, id, videos: parts.map((part) => part.video) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not join the videos.");
      const joined: JoinedVideo = {
        id,
        createdAt: new Date().toISOString(),
        parts: parts.map((part) => ({ storyId: part.storyId, code: part.code, title: part.title, runId: part.runId, label: part.label })),
        duration: data.duration,
        width: data.width,
        height: data.height,
        note: "",
      };
      const latest = storyRef.current || current;
      skipSave.current = true;
      setStory(await persist({ ...latest, joins: [joined, ...(latest.joins || [])] }));
      setTakePicker(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join the videos.");
    } finally {
      setTakeBusy(false);
    }
  }

  function patchJoin(id: string, next: (joined: JoinedVideo) => JoinedVideo) {
    setStory((current) =>
      current ? { ...current, joins: (current.joins || []).map((item) => (item.id === id ? next(item) : item)) } : current,
    );
  }

  async function stopBridge(joined: JoinedVideo) {
    if (!joined.bridge) return;
    await request("/api/video/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ promptId: joined.bridge.promptId }),
    }).catch(() => undefined);
  }

  async function deleteJoin(joined: JoinedVideo) {
    const current = storyRef.current;
    if (!current) return;
    const rendering = joined.bridge && (joined.bridge.status === "queued" || joined.bridge.status === "running");
    if (!window.confirm(`Delete this joined video and its file?${rendering ? " Its bridge render is stopped." : ""} The takes it was made from stay.`)) return;
    if (rendering) await stopBridge(joined);
    const response = await request(`/api/joins?${new URLSearchParams({ storyId: current.id, id: joined.id })}`, { method: "DELETE" });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      setError(data.error || "Could not delete the joined video.");
      return;
    }
    const latest = storyRef.current || current;
    patchStory({ joins: (latest.joins || []).filter((item) => item.id !== joined.id) });
  }

  // Internal note on a prompt block: saved with the story as you type; an empty note is removed.
  function setPromptNote(segmentId: string, text: string) {
    const notes = { ...((storyRef.current || story)?.promptNotes || {}) };
    if (text.trim()) notes[segmentId] = text;
    else delete notes[segmentId];
    patchStory({ promptNotes: notes });
  }

  // Files the current note under past notes (newest first, with the time) and clears it for the next finding.
  function archivePromptNote(segmentId: string) {
    const current = storyRef.current || story;
    const text = current?.promptNotes?.[segmentId]?.trim();
    if (!current || !text) return;
    const notes = { ...(current.promptNotes || {}) };
    delete notes[segmentId];
    const history = { ...(current.promptNoteHistory || {}) };
    history[segmentId] = [{ text, at: new Date().toISOString() }, ...(history[segmentId] || [])];
    patchStory({ promptNotes: notes, promptNoteHistory: history });
  }

  function deletePastNote(segmentId: string, at: string) {
    const current = storyRef.current || story;
    if (!current || !window.confirm("Delete this past note? It cannot be brought back.")) return;
    const history = { ...(current.promptNoteHistory || {}) };
    const list = (history[segmentId] || []).filter((entry) => entry.at !== at);
    if (list.length) history[segmentId] = list;
    else delete history[segmentId];
    patchStory({ promptNoteHistory: history });
  }

  function isReviewed(segment: PromptSegment) {
    const reviewed = (storyRef.current || story)?.reviewedPrompts?.[segment.id];
    return reviewed !== undefined && reviewed === segment.prompt;
  }

  // A block added with Duplicate and not saved yet.
  function isNewSegment(segment: PromptSegment) {
    const current = storyRef.current || story;
    return Boolean(current && !current.segments.some((item) => item.id === segment.id));
  }

  // Duplicate: a copy of the block (with its unsaved edits) right below it, unsaved until Review & save.
  function duplicateSegment(segment: PromptSegment) {
    const current = storyRef.current;
    if (!current) return;
    const list = segmentsDraft ?? current.segments;
    const frame = frameFor(current.frames, segment.id);
    const panel = segment.panel ?? frame?.panel;
    const join = segment.join ?? frame?.join;
    const copy: PromptSegment = {
      ...segment,
      id: duplicateSegmentId(segment.id),
      prompt: promptDrafts[segment.id] ?? segment.prompt,
      duration: durationDrafts[segment.id] ?? segment.duration,
      ...(panel ? { panel } : {}),
      ...(join ? { join } : {}),
    };
    const at = list.findIndex((item) => item.id === segment.id);
    setSegmentsDraft([...list.slice(0, at + 1), copy, ...list.slice(at + 1)]);
    window.setTimeout(
      () =>
        (document.getElementById(`prompt-${copy.id}`) || document.getElementById(`dialogue-${copy.id}`))?.scrollIntoView({
          block: "center",
          behavior: "smooth",
        }),
      50,
    );
  }

  // Saved segments whose place the unsaved order changed (move up / down).
  function movedSegments(): Set<string> {
    const current = storyRef.current || story;
    if (!current || !segmentsDraft) return new Set();
    const keep = (segment: PromptSegment) => !deletedDrafts.includes(segment.id);
    return movedIds(current.segments.filter(keep), segmentsDraft.filter(keep));
  }

  // Move up / down: swaps the block with its neighbour (skipping blocks marked deleted), unsaved until Review & save.
  // Back in the saved order with nothing else changed, the order draft goes away. The block stays where it was on screen.
  function moveSegment(segment: PromptSegment, step: -1 | 1) {
    const current = storyRef.current;
    if (!current) return;
    const list = segmentsDraft ?? current.segments;
    const at = list.findIndex((item) => item.id === segment.id);
    let to = at + step;
    while (to >= 0 && to < list.length && deletedDrafts.includes(list[to].id)) to += step;
    if (at < 0 || to < 0 || to >= list.length) return;
    const next = [...list];
    [next[at], next[to]] = [next[to], next[at]];
    const saved = next.length === current.segments.length && next.every((item, index) => item.id === current.segments[index].id);
    const top = (document.getElementById(`prompt-${segment.id}`) || document.getElementById(`dialogue-${segment.id}`))?.getBoundingClientRect().top;
    moveAnchor.current = top === undefined ? null : { id: segment.id, top };
    setSegmentsDraft(saved ? null : next);
  }

  // Delete: a duplicate not saved yet just goes; a saved block is marked deleted until Review & save (Undo restores it).
  function deleteSegment(segment: PromptSegment) {
    const current = storyRef.current;
    if (!current) return;
    if (!isNewSegment(segment)) {
      setDeletedDrafts((ids) => (ids.includes(segment.id) ? ids : [...ids, segment.id]));
      return;
    }
    const list = (segmentsDraft ?? current.segments).filter((item) => item.id !== segment.id);
    const same = list.length === current.segments.length && list.every((item, index) => item.id === current.segments[index].id);
    setSegmentsDraft(same ? null : list);
    const drop = <T,>(drafts: Record<string, T>) => {
      const next = { ...drafts };
      delete next[segment.id];
      return next;
    };
    setPromptDrafts(drop);
    setDurationDrafts(drop);
  }

  // Confirmed in the diff: the hand edits become a new prompt set, and (when ticked) the changed part is rendered.
  async function saveEditedPrompts() {
    const current = storyRef.current;
    const segments = editedSegments();
    if (!current || !segments) return;
    // Worked out before saving: saving clears the hand edits these come from.
    const fullPlan = rerunAfterSave && updateFullAfterSave ? sameTakePlan(sameTakeOverride) : null;
    const full = fullPlan && !fullPlan.problem ? fullPlan : null;
    const range = !full && rerunAfterSave && current.selectedImageId ? (rerunOverride ?? rerunRange()) : null;
    setPromptSaving(true);
    setError("");
    try {
      await saveRevision(segments, true, activePromptStyle(current));
      setPromptDrafts({});
      setDurationDrafts({});
      setSegmentsDraft(null);
      setDeletedDrafts([]);
      setPromptReviewOpen(false);
      setSameTakeOverride(null);
      if (full) {
        closePictureInPicture();
        // The take's own seed: the prompt edits make the difference, the rest stays as close to the take as it can.
        if (await rerenderTake(full.run, full.numbers, false, true)) router.push(storyPath(storyRef.current || storyId, "video"));
      } else if (range) {
        // A new take: the one floating from before closes (as with Queue another video).
        closePictureInPicture();
        const queued = await runVideo({
          engine: "veda-turbo",
          devMode: true,
          ultraFast: true,
          onlyFrom: range.from,
          onlyFirst: range.to,
          // The picture's shape, like the take it checks.
          aspectRatio: undefined,
          // A quick check only: no auto-play, whatever the story's ticks say.
          autoPlay: false,
          autoPlayPip: false,
        });
        if (queued) {
          try {
            window.sessionStorage.setItem(VIDEO_FORM_CLOSED_KEY, storyId);
          } catch {
            // It opens the usual way (open).
          }
          router.push(storyPath(storyRef.current || storyId, "video"));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the prompts.");
    } finally {
      setPromptSaving(false);
    }
  }

  async function updateLineDurations(edits: LineDuration[], texts: LineText[] = []) {
    const current = storyRef.current;
    if (!current) return;
    setError("");
    try {
      // Words first (they do not move any line), then the timing.
      const segments = applyLineDurations(applyLineTexts(current.segments, texts), edits);
      await saveRevision(segments, true, activePromptStyle(current));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the prompts.");
    }
  }

  async function applyUpdate(updated: PromptSegment[]) {
    const current = storyRef.current;
    if (!current) return;
    setUpdateOpen(false);
    setBusy("update");
    setError("");
    try {
      const byId = new Map(updated.map((segment) => [segment.id, segment]));
      const segments = current.segments.map((segment) => byId.get(segment.id) || segment);
      await saveRevision(segments, true, current.selectedImageId ? activePromptStyle(current) : undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Prompt update failed.");
    } finally {
      setBusy(null);
    }
  }

  // Segment studio: the AI update for one segment (preview only; saved by studioApplyUpdate as a new prompt set).
  async function studioPreviewUpdate(comment: string, segmentId: string): Promise<PromptSegment | null> {
    const updated = await previewUpdate(comment, [segmentId]);
    return updated.find((segment) => segment.id === segmentId) || updated[0] || null;
  }

  async function studioApplyUpdate(segment: PromptSegment) {
    await applyUpdate([segment]);
  }

  // Segment studio: render only this segment again, as the shown take was made (workflow and quality) unless the
  // Ultra fast check is chosen, with a new seed or the take's own. The Video step's settings stay as they are.
  async function studioRerun(
    number: number,
    take: SegmentTake | null,
    options: { newSeed: boolean; quality: "take" | "ultra" },
  ): Promise<boolean> {
    const current = storyRef.current || story;
    if (!current) return false;
    const base = take?.run;
    const overrides: Partial<Story["videoSettings"]> = {
      onlyFrom: number,
      onlyFirst: number,
      continueInto: undefined,
      startFrom: undefined,
      seed: options.newSeed ? Math.floor(Math.random() * 2 ** 48) : (base?.seed ?? current.videoSettings.seed),
      ...(base?.engine ? { engine: base.engine } : {}),
      devMode: options.quality === "ultra" ? true : (base?.devMode ?? current.videoSettings.devMode),
      ultraFast: options.quality === "ultra" ? true : Boolean(base?.ultraFast),
      // The take's own shape (else the picture's), whatever Generate video's shape is set to now.
      aspectRatio: base?.aspectRatio,
    };
    const segmentId = current.segments[number - 1]?.id;
    const ok = await runVideo(overrides);
    // The new take becomes the segment's pick: shown (and assembled) as soon as it is done.
    const queued = storyRef.current?.videos[0];
    if (ok && segmentId && queued) pickSegmentTake(segmentId, queued.id);
    return ok;
  }

  function pickSegmentTake(segmentId: string, runId: string) {
    // Merged into the latest state, so picks made in quick succession all stay.
    setStory((current) => (current ? { ...current, segmentPicks: { ...(current.segmentPicks || {}), [segmentId]: runId } } : current));
  }

  // Voice samples: the first one switches "Use in new videos" on, removing the last one switches it off.
  function setVoiceSample(characterId: string, sample: VoiceSample | null) {
    setStory((current) => {
      if (!current) return current;
      const before = Object.keys(current.voiceSamples || {}).length;
      const samples = { ...(current.voiceSamples || {}) };
      if (sample) samples[characterId] = sample;
      else delete samples[characterId];
      const count = Object.keys(samples).length;
      const useVoiceSamples = count === 0 ? false : before === 0 ? true : current.videoSettings.useVoiceSamples;
      return { ...current, voiceSamples: count ? samples : undefined, videoSettings: { ...current.videoSettings, useVoiceSamples } };
    });
  }

  async function makeVoiceSample(characterId: string, init: RequestInit) {
    setVoiceWorking(characterId);
    setError("");
    try {
      const response = await request("/api/voices", init);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not make the voice sample.");
      setVoiceSample(characterId, data.sample as VoiceSample);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not make the voice sample.");
    } finally {
      setVoiceWorking(null);
    }
  }

  // "Narration added outside": the new prompts' narrator lines go to the narration track (timing and tone) and a new
  // active prompt set without them is made on the server; the page then reloads on it with a note.
  async function moveNarratorOut(current: Story) {
    const response = await request(`/api/stories/${current.id}/narration`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "narrator_out" }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not move the narrator out of the prompts.");
    if (!data.removed) return;
    const note = [
      `Narration added outside: ${data.lines} narrator line${data.lines === 1 ? "" : "s"} moved to Video › Narration (with timing and tone), and this prompt set has no narrator voice (on-screen mouths stay closed while it plays).`,
      data.leftover?.length ? `Check these spots: ${data.leftover.join(" · ")}` : "",
    ].filter(Boolean).join(" ");
    try {
      window.sessionStorage.setItem(`h3-pending-import:${current.id}`, JSON.stringify({ prompts: {}, durations: {}, note, review: false }));
    } catch {
      // The note is only a convenience.
    }
    // The Prompts step shows the note above the new set.
    window.location.assign(storyPath(current, "prompts"));
  }

  // Narration as a separate track: a new active prompt set without the narrator's lines (made on the server), then
  // the Prompts step opens on it for review.
  async function stripNarrator() {
    const current = storyRef.current;
    if (!current) return;
    if (!window.confirm("Move the narrator out of the prompts? Its lines replace the narration lines (with timing and tone), and a new prompt set without them becomes active (the current set is kept).")) return;
    setError("");
    try {
      await persist(current);
      await moveNarratorOut(current);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not take the narrator out.");
    }
  }

  async function voiceFromUpload(characterId: string, file: File) {
    const current = storyRef.current;
    if (!current) return;
    const form = new FormData();
    form.append("storyId", current.id);
    form.append("characterId", characterId);
    form.append("separate", voiceSeparate ? "1" : "0");
    form.append("file", file);
    await makeVoiceSample(characterId, { method: "POST", body: form });
  }

  // A spoken line of a take (its prompt's timing, padded a little) as that character's voice sample.
  async function voiceFromLine(take: SegmentTake, characterId: string, start: number, end: number, text: string) {
    const current = storyRef.current;
    if (!current || !take.run.video) return;
    const name = current.characters.find((character) => character.id === characterId)?.name || characterId;
    if (current.voiceSamples?.[characterId] && !window.confirm(`Replace ${name}'s voice sample with this line?

${text}`)) return;
    await makeVoiceSample(characterId, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        storyId: current.id,
        characterId,
        separate: voiceSeparate,
        source: `take of ${new Date(take.run.createdAt).toLocaleString()} (seed ${take.run.seed}): ${text}`.slice(0, 160),
        clip: { runId: take.run.id, video: take.run.video, durations: take.run.durations, index: take.index },
        ranges: [{ start: Math.max(0, start - 0.15), end: end + 0.35 }],
      }),
    });
  }

  // Segment studio: one video from the picked take of every segment that has one (listed under Joined videos).
  async function assembleSegments() {
    const current = storyRef.current;
    if (!current) return;
    const takes = segmentTakes(current);
    const parts = current.segments.flatMap((segment, position) => {
      const take = chosenTake(current, segment.id, takes.get(segment.id) || []);
      return take ? [{ number: position + 1, take }] : [];
    });
    if (!parts.length) return;
    const missing = current.segments.length - parts.length;
    if (
      missing > 0 &&
      !window.confirm(`${missing} segment${missing === 1 ? " has" : "s have"} no take yet and will be left out. Assemble the other ${parts.length}?`)
    )
      return;
    const id = newId();
    setBusy("assemble");
    setError("");
    try {
      const response = await request("/api/segments/assemble", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storyId: current.id,
          id,
          parts: parts.map(({ take }) => ({ runId: take.run.id, video: take.run.video, durations: take.run.durations, index: take.index })),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not assemble the video.");
      const joined: JoinedVideo = {
        id,
        kind: "assembled",
        createdAt: new Date().toISOString(),
        parts: parts.map(({ number, take }) => ({
          storyId: current.id,
          code: current.code,
          title: current.title,
          runId: take.run.id,
          label: `segment ${number} · ${takeLabel(take)}`,
        })),
        duration: data.duration,
        width: data.width,
        height: data.height,
        note: "",
      };
      const latest = storyRef.current || current;
      skipSave.current = true;
      setStory(await persist({ ...latest, joins: [joined, ...(latest.joins || [])] }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not assemble the video.");
    } finally {
      setBusy(null);
    }
  }

  function updateFrame(id: string, next: Partial<Frame>) {
    if (!story) return;
    patchStory({
      frames: story.frames.map((frame) => (frame.id === id ? { ...frame, ...next } : frame)),
      framesApproved: true,
      segments: [],
    });
  }

  function moveFrame(index: number, direction: -1 | 1) {
    if (!story) return;
    const next = index + direction;
    if (next < 0 || next >= story.frames.length) return;
    const copy = [...story.frames];
    const [item] = copy.splice(index, 1);
    copy.splice(next, 0, item);
    patchStory({ frames: copy, framesApproved: true, segments: [] });
  }

  function addFrame() {
    if (!story) return;
    patchStory({
      frames: [
        ...story.frames,
        { id: newFrameId(story.frames), title: "New frame", summary: "", duration: 8 },
      ],
      framesApproved: true,
      segments: [],
    });
  }

  // "+" on a frame's panel: the next panel (after its own, else after the previous frame's), filled forward into the
  // following frames that have no panel or one "+" filled in, up to the first frame whose panel was chosen by hand.
  // With the option on, the frame becomes a Cut when its panel is later than the previous frame's.
  function nextPanel(index: number) {
    const grid = selectedGrid(story || { referenceImages: [], selectedImageId: "" })?.grid;
    if (!story || !grid) return;
    const frames = story.frames.map((frame) => ({ ...frame }));
    const current = frames[index];
    const previous = index > 0 ? frames[index - 1].panel : undefined;
    const panel = Math.min(grid.rows * grid.cols, (current.panel ?? previous ?? 0) + 1);
    frames[index] = { ...current, panel, panelAuto: undefined };
    if (cutOnNextPanel && index > 0 && panel > (previous ?? 0)) frames[index].join = "cut";
    for (let i = index + 1; i < frames.length; i++) {
      if (frames[i].panel !== undefined && !frames[i].panelAuto) break;
      frames[i] = { ...frames[i], panel, panelAuto: true };
    }
    patchStory({ frames, framesApproved: true, segments: [] });
  }

  // The AI splits one frame into consecutive frames (parts: 2-4, or null to let it choose). The first part keeps the
  // frame's id, panel and join; the others continue it.
  async function splitFrame(id: string, parts: number | null) {
    const current = storyRef.current;
    const frame = current?.frames.find((item) => item.id === id);
    if (!current || !frame) return;
    setSplitFor(null);
    if (current.segments.length > 0 && !window.confirm("Split this frame? This clears the current prompts; earlier prompt sets stay.")) return;
    setBusy("split");
    setError("");
    try {
      const response = await request("/api/frames/split", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: stepModel(current, "frames"),
          frame,
          frames: current.frames,
          characters: current.characters,
          gist: effectiveGist(current),
          analysis: current.analysis,
          parts,
          ...(splitDialogue ? { splitDialogue: true } : {}),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not split the frame.");
      const latest = storyRef.current;
      const index = latest?.frames.findIndex((item) => item.id === id) ?? -1;
      if (!latest || index < 0) throw new Error("The frame is gone.");
      const made: Frame[] = [];
      (data.frames as { title: string; summary: string; duration: number }[]).forEach((part, k) => {
        made.push({
          id: k === 0 ? frame.id : newFrameId([...latest.frames, ...made]),
          title: part.title,
          summary: part.summary,
          duration: part.duration,
          ...(frame.panel ? { panel: frame.panel } : {}),
          ...(frame.cameraShot ? { cameraShot: frame.cameraShot } : {}),
          ...(frame.cameraMove ? { cameraMove: frame.cameraMove } : {}),
          ...(frame.location ? { location: frame.location } : {}),
          ...(k === 0 ? (frame.join ? { join: frame.join } : {}) : frame.join || frame.panel ? { join: "continuous" as const } : {}),
        });
      });
      patchStory({ frames: [...latest.frames.slice(0, index), ...made, ...latest.frames.slice(index + 1)], framesApproved: true, segments: [] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not split the frame.");
    } finally {
      setBusy(null);
    }
  }

  // Split one prompt segment: the AI splits its frame (as on Frames), then writes prompts only for the new
  // frames. Saved as a new prompt set with every other segment unchanged; earlier sets stay.
  async function splitSegment(id: string, parts: number | null) {
    const current = storyRef.current;
    const frame = current?.frames.find((item) => item.id === id);
    setSegSplitFor(null);
    if (!current || !frame) return;
    if (hasPromptDrafts && !window.confirm("You have unsaved prompt edits. Split anyway? They are dropped.")) return;
    setBusy("split");
    setError("");
    try {
      const response = await request("/api/frames/split", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: stepModel(current, "frames"),
          frame,
          frames: current.frames,
          characters: current.characters,
          gist: effectiveGist(current),
          analysis: current.analysis,
          parts,
          ...(splitDialogue ? { splitDialogue: true } : {}),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not split the segment.");
      const latest = storyRef.current;
      const index = latest?.frames.findIndex((item) => item.id === id) ?? -1;
      if (!latest || index < 0) throw new Error("The frame is gone.");
      const made: Frame[] = [];
      (data.frames as { title: string; summary: string; duration: number }[]).forEach((part, k) => {
        made.push({
          id: k === 0 ? frame.id : newFrameId([...latest.frames, ...made]),
          title: part.title,
          summary: part.summary,
          duration: part.duration,
          ...(frame.panel ? { panel: frame.panel } : {}),
          ...(frame.cameraShot ? { cameraShot: frame.cameraShot } : {}),
          ...(frame.cameraMove ? { cameraMove: frame.cameraMove } : {}),
          ...(frame.location ? { location: frame.location } : {}),
          ...(k === 0 ? (frame.join ? { join: frame.join } : {}) : frame.join || frame.panel ? { join: "continuous" as const } : {}),
        });
      });
      const frames = [...latest.frames.slice(0, index), ...made, ...latest.frames.slice(index + 1)];
      storyRef.current = { ...latest, frames, framesApproved: true };
      const promptsResponse = await request("/api/prompts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: stepModel(latest, "prompts"),
          gist: effectiveGist(latest),
          title: latest.title,
          characters: latest.characters,
          frames,
          only: made.map((item) => item.id),
          reference: Boolean(latest.selectedImageId),
          location: latest.location,
          ...placesOf(latest),
          layout: latest.imageLayout,
          analysis: latest.analysis,
          promptStyle: activePromptStyle(latest),
          tips: latest.h3Tips,
          grid: gridForPrompts(latest),
          narrationOutside: Boolean(latest.narrationOutside),
        }),
      });
      const promptsData = await promptsResponse.json();
      if (!promptsResponse.ok) throw new Error(promptsData.error || "Prompt generation failed.");
      const fresh = (promptsData.segments || []) as PromptSegment[];
      if (fresh.length === 0) throw new Error("The AI wrote no prompts for the new segments.");
      const base = storyRef.current || latest;
      const at = base.segments.findIndex((segment) => segment.id === id);
      const segments = at < 0 ? [...base.segments, ...fresh] : [...base.segments.slice(0, at), ...fresh, ...base.segments.slice(at + 1)];
      // The segment's own picture goes to each new part.
      const image = base.segmentImages?.[id];
      if (image) {
        const images = { ...(base.segmentImages || {}) };
        for (const item of fresh) images[item.id] = image;
        storyRef.current = { ...base, segmentImages: images };
      }
      setSegmentsDraft(null);
      await saveRevision(segments, true, activePromptStyle(base));
      if (storyRef.current?.narrationOutside) await moveNarratorOut(storyRef.current);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not split the segment.");
    } finally {
      setBusy(null);
    }
  }

  function removeFrame(id: string) {
    if (!story) return;
    patchStory({
      frames: story.frames.filter((frame) => frame.id !== id),
      framesApproved: true,
      segments: story.segments.filter((segment) => segment.id !== id),
    });
  }

  function updateCharacter(id: string, next: Partial<Character>) {
    if (!story) return;
    patchStory({
      characters: story.characters.map((character) =>
        character.id === id ? { ...character, ...next } : character,
      ),
      segments: [],
    });
  }

  async function copyPrompt(segment: PromptSegment) {
    try {
      await copyText(segment.prompt);
      setCopiedId(segment.id);
      window.setTimeout(() => setCopiedId(""), 1500);
    } catch {
      setError("Clipboard is blocked here. Select the prompt text or use Export.");
    }
  }

  // The full prompt cards (picture, note, review, editable prompt, duration) by segment id: the whole list outside
  // Dialogue view, and single segments switched to Full prompt inside it.
  function promptCards(story: Story): { cards: Map<string, ReactNode>; parts: Map<string, PromptParts> } {
                  const parts = new Map<string, PromptParts>();
                  // Numbered as they will be once saved: deleted blocks get no number.
                  let number = 0;
                  // The picture each segment's video gets: its own storyboard panel ("one panel per segment"), else the
                  // selected reference image (as runVideo and /api/video pick it).
                  const refImage = story.referenceImages.find((item) => item.id === story.selectedImageId);
                  const segmentPicture = (
                    segment: PromptSegment,
                  ): { src: string; slide: number; label: string; own?: boolean; none?: boolean } | null => {
                    if (story.noReference?.includes(segment.id)) return { src: "", slide: 0, label: "No reference image", none: true };
                    const chosen = story.segmentImages?.[segment.id];
                    if (chosen) {
                      return {
                        src: imageSrc(chosen as ReferenceImage),
                        slide: 0,
                        label: `Own picture${chosen.originalName ? ` (${chosen.originalName})` : ""}`,
                        own: true,
                      };
                    }
                    if (!refImage) return null;
                    const panel = segment.panel ?? frameFor(story.frames, segment.id)?.panel ?? 0;
                    const own = refImage.grid && story.gridFeed === "panels" && panel >= 1 ? refImage.grid.panels[panel - 1] : undefined;
                    return own
                      ? { src: imageSrc({ ...refImage, ...own }), slide: panel, label: `Panel ${panel}` }
                      : { src: imageSrc(refImage), slide: 0, label: refImage.grid ? "Whole storyboard" : "Reference image" };
                  };
                  const list = segmentsDraft ?? story.segments;
                  const items = list.map((segment) => {
                  const title = segmentTitle(story.frames, segment.id);
                  if (deletedDrafts.includes(segment.id)) {
                    return (
                      <li
                        key={segment.id}
                        id={`prompt-${segment.id}`}
                        className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-red-400/50 bg-card px-4 py-2 text-sm"
                      >
                        <span className="text-muted line-through">{title}</span>
                        <span className="text-xs text-red-300">Deleted, not saved</span>
                        <button
                          type="button"
                          onClick={() => setDeletedDrafts((ids) => ids.filter((id) => id !== segment.id))}
                          className="text-xs text-muted underline underline-offset-2 hover:text-foreground"
                        >
                          Undo
                        </button>
                      </li>
                    );
                  }
                  number += 1;
                  const index = number - 1;
                  const isNew = isNewSegment(segment);
                  const reviewed = !isNew && isReviewed(segment);
                  const savedIndex = story.segments.findIndex((item) => item.id === segment.id);
                  const note = story.promptNotes?.[segment.id] ?? "";
                  const pastNotes = story.promptNoteHistory?.[segment.id] ?? [];
                  const noteOpen = openNotes.includes(segment.id);
                  // Shared with Dialogue view: the picture with its buttons, the button row and the notes.
                          const pictureNode = (() => {
                            const picture = segmentPicture(segment);
                            const busyHere = segmentImageBusy === segment.id;
                            return (
                              <div className="flex shrink-0 items-center gap-1">
                                {picture?.none && (
                                  <div
                                    title={
                                      index === 0 || (segment.join ?? frameFor(story.frames, segment.id)?.join) === "cut"
                                        ? "No reference image: this segment starts a new shot, so H3 works from the text alone (no picture, nothing to continue from)."
                                        : "No reference image: this segment starts from the previous segment's last frames only, so whatever moved stays where it ended. Faces can drift a little over long runs without the picture. Take <Picture N> mentions out of this prompt (Update with AI can)."
                                    }
                                    className="flex h-20 w-24 flex-col items-center justify-center gap-1 rounded-md border-2 border-dashed border-sky-400/70 px-1 text-center text-[10px] leading-tight text-sky-200"
                                  >
                                    {Icons.noImage}
                                    <span>
                                      {index === 0 || (segment.join ?? frameFor(story.frames, segment.id)?.join) === "cut"
                                        ? "No picture · text only"
                                        : "No picture · continues last frame"}
                                    </span>
                                  </div>
                                )}
                                {picture && !picture.none && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setViewer(
                                        picture.own || !refImage
                                          ? { slides: [{ src: picture.src, title: `${index + 1}. ${title} · ${picture.label}` }], index: 0 }
                                          : { slides: imageSlides(refImage), index: picture.slide },
                                      )
                                    }
                                    title={`${picture.label}: the picture this segment's video starts from (click to enlarge)`}
                                    className={`overflow-hidden rounded-md border-2 ${picture.own ? "border-amber-400/80" : "border-line"} hover:border-accent`}
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img src={picture.src} alt={picture.label} loading="lazy" className="h-20 w-auto max-w-40 object-cover" />
                                  </button>
                                )}
                                <div className="flex flex-col gap-1">
                                  <label
                                    title={
                                      busyHere
                                        ? "Uploading…"
                                        : "Change the picture for this segment only: upload an image; the video starts this segment from it (Veda Turbo, Singularity Veda, Sage SLA or Story V2). Saved right away."
                                    }
                                    className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-line text-muted hover:border-accent hover:text-foreground ${
                                      busyHere ? "animate-pulse" : ""
                                    }`}
                                  >
                                    {Icons.image}
                                    <input
                                      type="file"
                                      accept="image/*"
                                      className="hidden"
                                      disabled={busyHere}
                                      onChange={(event) => {
                                        const file = event.target.files?.[0];
                                        event.target.value = "";
                                        if (file) void setSegmentImage(segment, file, index + 1);
                                      }}
                                    />
                                  </label>
                                  <IconButton
                                    label="Choose from the story's pictures: this segment's place pictures, the storyboard panels, the reference images, other places and other segments' pictures (saved right away)"
                                    onClick={() => setPicturePicker({ segmentId: segment.id, number: index + 1 })}
                                    disabled={busyHere}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-line text-muted hover:border-accent hover:text-foreground disabled:opacity-40"
                                  >
                                    {Icons.pictures}
                                  </IconButton>
                                  <IconButton
                                    label="Pick from grid: the scenes of the storyboard sheet are found automatically; the one you click becomes this segment's picture (saved right away)"
                                    onClick={() => setGridPicker({ segmentId: segment.id, number: index + 1 })}
                                    disabled={busyHere || story.referenceImages.length === 0}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-line text-muted hover:border-accent hover:text-foreground disabled:opacity-40"
                                  >
                                    {Icons.grid}
                                  </IconButton>
                                  <IconButton
                                    label="Start from another story's ending: its last video frame becomes this segment's picture (pick the story and take)"
                                    onClick={() => setTakePicker({ mode: "last-frame", segmentId: segment.id })}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-line text-muted hover:border-accent hover:text-foreground"
                                  >
                                    {Icons.film}
                                  </IconButton>
                                  <IconButton
                                    label={
                                      picture?.none
                                        ? "Use a reference image again for this segment (saved right away)"
                                        : "No reference image for this segment: it starts from the previous segment's last frames only, e.g. a character that walked left to right stays on the right (ref2va workflows; saved right away)"
                                    }
                                    onClick={() => setNoReference(segment.id, !picture?.none)}
                                    className={`inline-flex h-7 w-7 items-center justify-center rounded-full border ${
                                      picture?.none
                                        ? "border-sky-400/70 bg-sky-500/20 text-sky-200 hover:bg-sky-500/10"
                                        : "border-line text-muted hover:border-sky-400/70 hover:text-sky-200"
                                    }`}
                                  >
                                    {Icons.noImage}
                                  </IconButton>
                                  {picture?.own && (
                                    <IconButton
                                      label={`Remove this picture: the segment goes back to ${
                                        refImage?.grid && story.gridFeed === "panels" ? "its storyboard panel" : "the reference image"
                                      }`}
                                      onClick={() => void setSegmentImage(segment, null, index + 1)}
                                      className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-line text-muted hover:border-red-400 hover:text-red-300"
                                    >
                                      {Icons.back}
                                    </IconButton>
                                  )}
                                </div>
                              </div>
                            );
                          })();
                  const actionsNode = (
                    <>
                          {!isNew && (
                            <IconButton
                              label={
                                reviewed
                                  ? "Unmark from here: this prompt and the ones after it are no longer reviewed"
                                  : "Reviewed up to here: marks this prompt and every one above it as reviewed (an edited prompt drops out on its own)"
                              }
                              onClick={() => reviewThrough(reviewed ? story.segments[savedIndex - 1] ?? null : segment)}
                              className={`inline-flex h-9 w-9 items-center justify-center rounded-full border transition-colors ${
                                reviewed
                                  ? "border-emerald-500/60 bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/10"
                                  : "border-line text-muted hover:border-emerald-500/60 hover:text-emerald-300"
                              }`}
                            >
                              {Icons.reviewed}
                            </IconButton>
                          )}
                          <IconButton
                            label={
                              (note.trim() ? `Note: ${note.trim().slice(0, 200)}` : "Add an internal note (only for you; not sent anywhere)") +
                              (pastNotes.length ? `\n${pastNotes.length} past ${pastNotes.length === 1 ? "note" : "notes"}` : "")
                            }
                            onClick={() =>
                              setOpenNotes((ids) => (ids.includes(segment.id) ? ids.filter((id) => id !== segment.id) : [...ids, segment.id]))
                            }
                            className={`inline-flex h-9 w-9 items-center justify-center rounded-full border transition-colors ${
                              note.trim()
                                ? "border-amber-400/70 bg-amber-400/20 text-amber-300 hover:bg-amber-400/10"
                                : pastNotes.length
                                  ? "border-amber-400/40 text-amber-300/70 hover:border-amber-400/70 hover:text-amber-300"
                                  : noteOpen
                                  ? "border-accent text-foreground"
                                  : "border-line text-muted hover:border-amber-400/70 hover:text-amber-300"
                            }`}
                          >
                            {Icons.note}
                          </IconButton>
                          <IconButton
                            label={copiedId === segment.id ? "Copied" : "Copy prompt"}
                            onClick={() => copyPrompt({ ...segment, prompt: promptDrafts[segment.id] ?? segment.prompt })}
                          >
                            {copiedId === segment.id ? Icons.check : Icons.copy}
                          </IconButton>
                          {(() => {
                            const prompt = promptDrafts[segment.id] ?? segment.prompt;
                            const has = parseDialogue(prompt).length > 0;
                            return (
                              <IconButton
                                label={has ? (copiedId === `${segment.id}:dialogue` ? "Copied" : "Copy dialogue only (the spoken lines)") : "No dialogue to copy"}
                                disabled={!has}
                                onClick={() => void copyDialogue({ ...segment, prompt })}
                              >
                                {copiedId === `${segment.id}:dialogue` ? Icons.check : Icons.speech}
                              </IconButton>
                            );
                          })()}
                          {(() => {
                            const list = (segmentsDraft ?? story.segments).filter((item) => !deletedDrafts.includes(item.id));
                            const place = list.findIndex((item) => item.id === segment.id);
                            return (
                              <>
                                <IconButton
                                  label="Move up: swap with the segment above (saved with Review & save)"
                                  disabled={place <= 0}
                                  onClick={() => moveSegment(segment, -1)}
                                >
                                  {Icons.up}
                                </IconButton>
                                <IconButton
                                  label="Move down: swap with the segment below (saved with Review & save)"
                                  disabled={place < 0 || place >= list.length - 1}
                                  onClick={() => moveSegment(segment, 1)}
                                >
                                  {Icons.down}
                                </IconButton>
                              </>
                            );
                          })()}
                          {segSplitFor === segment.id ? (
                            <span className="flex flex-wrap items-center gap-1 text-xs text-muted">
                              Split into
                              {[null, 2, 3, 4].map((parts) => (
                                <button
                                  key={parts ?? "auto"}
                                  type="button"
                                  onClick={() => void (splitOther ? viaOther(() => splitSegment(segment.id, parts)) : splitSegment(segment.id, parts))}
                                  title={parts ? `${parts} segments` : "The AI chooses 2 to 4 segments"}
                                  className="rounded-full border border-line px-2.5 py-1 text-foreground"
                                >
                                  {parts ?? "Auto"}
                                </button>
                              ))}
                              <label className="ml-1 flex items-center gap-1.5" title="Also cut long spoken lines between the new segments at a natural break; the words stay exactly as written.">
                                <input type="checkbox" checked={splitDialogue} onChange={(event) => setSplitDialogue(event.target.checked)} />
                                Split the dialogue too
                              </label>
                              <label className="ml-1 flex items-center gap-1.5" title="Answer with another AI tool: copy the prompt, paste its reply back. No API call.">
                                <input type="checkbox" checked={splitOther} onChange={(event) => setSplitOther(event.target.checked)} />
                                with another AI tool
                              </label>
                              <button type="button" onClick={() => setSegSplitFor(null)} className="px-1.5 py-1">
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setSplitDialogue(false);
                                setSegSplitFor(segment.id);
                              }}
                              disabled={busy !== null || !story.frames.some((item) => item.id === segment.id)}
                              title="Split this segment into 2-4 consecutive segments with the AI (its frame is split, then prompts are written only for the new parts; a new prompt set, the rest unchanged)"
                              className="rounded-full border border-line px-3 py-1 text-xs text-foreground disabled:opacity-50"
                            >
                              {busy === "split" ? "Splitting…" : "Split"}
                            </button>
                          )}
                          <IconButton label="Duplicate: a copy right below, to change (saved with Review & save)" onClick={() => duplicateSegment(segment)}>
                            {Icons.duplicate}
                          </IconButton>
                          <IconButton
                            label={isNew ? "Delete this copy" : "Delete this segment (saved with Review & save; Undo brings it back)"}
                            onClick={() => deleteSegment(segment)}
                          >
                            {Icons.trash}
                          </IconButton>
                    </>
                  );
                      const noteNode = noteOpen ? (
                        <div className="mb-3 rounded-lg border border-amber-400/40 bg-amber-400/5 p-2">
                          <div className="mb-1 flex items-center justify-between gap-2 text-xs text-amber-300">
                            <span>Internal note · only for you, saved as you type, never sent to a model or video</span>
                            <button
                              type="button"
                              onClick={() => setOpenNotes((ids) => ids.filter((id) => id !== segment.id))}
                              className="text-muted underline underline-offset-2 hover:text-foreground"
                            >
                              Close
                            </button>
                          </div>
                          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-amber-300/80">Current note</p>
                          <textarea
                            value={note}
                            onChange={(event) => setPromptNote(segment.id, event.target.value)}
                            rows={2}
                            autoFocus={!note}
                            placeholder="Write a note… (issue found, issue fixed, what to try next)"
                            aria-label={`Note for prompt ${index + 1}`}
                            className="w-full resize-y rounded-md border border-line bg-transparent p-2 text-sm text-foreground outline-none focus:border-amber-400/70"
                          />
                          <div className="mt-1 flex justify-end">
                            <button
                              type="button"
                              disabled={!note.trim()}
                              onClick={() => archivePromptNote(segment.id)}
                              title="File this note under Past notes with the date and time, and clear it for the next one"
                              className="rounded-full border border-amber-400/50 px-3 py-1 text-xs text-amber-200 hover:bg-amber-400/10"
                            >
                              Move to past notes
                            </button>
                          </div>
                          {pastNotes.length > 0 && (
                            <div className="mt-2 border-t border-amber-400/20 pt-2">
                              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-amber-300/80">
                                Past notes ({pastNotes.length})
                              </p>
                              <ol className="space-y-1.5">
                                {pastNotes.map((entry) => (
                                  <li key={entry.at} className="flex items-start gap-2 rounded-md bg-black/20 px-2 py-1.5">
                                    <div className="min-w-0 flex-1">
                                      <p className="text-[11px] text-muted">{new Date(entry.at).toLocaleString()}</p>
                                      <p className="whitespace-pre-wrap break-words text-sm text-amber-100/90">{entry.text}</p>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => deletePastNote(segment.id, entry.at)}
                                      title="Delete this past note"
                                      aria-label="Delete this past note"
                                      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted hover:text-red-300"
                                    >
                                      {Icons.trash}
                                    </button>
                                  </li>
                                ))}
                              </ol>
                            </div>
                          )}
                        </div>
                      ) : (
                        (note.trim() || pastNotes.length > 0) && (
                          <button
                            type="button"
                            onClick={() => setOpenNotes((ids) => [...ids, segment.id])}
                            title={note.trim() ? "Edit note" : "Open the notes"}
                            className="mb-3 block w-full whitespace-pre-wrap rounded-lg border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-left text-amber-200"
                          >
                            {note.trim() && <span className="text-sm">{note.trim()}</span>}
                            {pastNotes.length > 0 && (
                              <span className={`block text-xs text-amber-300/70 ${note.trim() ? "mt-1" : ""}`}>
                                {pastNotes.length} past {pastNotes.length === 1 ? "note" : "notes"}, latest{" "}
                                {new Date(pastNotes[0].at).toLocaleDateString()}: {pastNotes[0].text.split("\n")[0].slice(0, 120)}
                              </span>
                            )}
                          </button>
                        )
                      );
                  parts.set(segment.id, { picture: pictureNode, actions: actionsNode, note: noteNode });
                  return (
                    <li
                      key={segment.id}
                      id={`prompt-${segment.id}`}
                      className={`scroll-mt-24 rounded-2xl border p-4 ${
                        isNew ? "border-accent/60 bg-card" : reviewed ? "border-emerald-500/40 bg-emerald-950/30" : "border-line bg-card"
                      }`}
                    >
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-3">
                          {pictureNode}
                          <p className="text-sm font-medium">
                            {index + 1}. {title}
                            {isNew && <span className="ml-2 text-xs font-normal text-accent">New, not saved</span>}
                            {reviewed && <span className="ml-2 text-xs font-normal text-emerald-400">✓ Reviewed</span>}
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          {dialogueView && (
                            <button
                              type="button"
                              onClick={() => toggleFullPrompt(segment.id)}
                              title="Back to the spoken lines of this segment"
                              className="mr-1 rounded-full border border-accent bg-accent/20 px-3 py-1 text-xs text-foreground"
                            >
                              Dialogue
                            </button>
                          )}
                          {actionsNode}
                        </div>
                      </div>
                      {noteNode}
                      {(() => {
                        const draft = promptDrafts[segment.id];
                        const edited = segmentEdited(segment);
                        const value = draft ?? segment.prompt;
                        return (
                          <>
                            <PromptEditor
                              value={value}
                              onChange={(next) => setPromptDrafts((drafts) => ({ ...drafts, [segment.id]: next }))}
                              edited={edited}
                              label={`Prompt ${index + 1}`}
                            />
                            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                            <label className="flex items-center gap-2 text-xs text-muted">
                              Duration
                              <DurationInput
                                value={durationDrafts[segment.id] ?? segment.duration}
                                min={4}
                                max={15}
                                onCommit={(duration) =>
                                  setDurationDrafts((drafts) => {
                                    const next = { ...drafts };
                                    if (duration === segment.duration) delete next[segment.id];
                                    else next[segment.id] = duration;
                                    return next;
                                  })
                                }
                                className={`py-0.5 text-xs ${
                                  durationDrafts[segment.id] !== undefined && durationDrafts[segment.id] !== segment.duration ? "border-accent" : ""
                                }`}
                              />
                              s
                            </label>
                            {edited && (
                              <p className="flex items-center gap-3 text-xs text-accent">
                                Edited, not saved
                                <button
                                  type="button"
                                  onClick={() =>
                                  {
                                    setPromptDrafts((drafts) => {
                                      const next = { ...drafts };
                                      delete next[segment.id];
                                      return next;
                                    });
                                    setDurationDrafts((drafts) => {
                                      const next = { ...drafts };
                                      delete next[segment.id];
                                      return next;
                                    });
                                  }
                                  }
                                  className="text-muted underline underline-offset-2 hover:text-foreground"
                                >
                                  Undo
                                </button>
                              </p>
                            )}
                            </div>
                          </>
                        );
                      })()}
                    </li>
                  );
                  });
                  return { cards: new Map(list.map((segment, i) => [segment.id, items[i]])), parts };
  }

  // Only the spoken lines ("Name: words"), not the whole prompt. copiedId gets a ":dialogue" suffix to tell the buttons apart.
  async function copyDialogue(segment: PromptSegment) {
    const name = (id: string) => story?.characters.find((character) => character.id === id)?.name || id;
    try {
      await copyText(dialogueText(segment.prompt, name));
      setCopiedId(`${segment.id}:dialogue`);
      window.setTimeout(() => setCopiedId(""), 1500);
    } catch {
      setError("Clipboard is blocked here. Select the lines in Dialogue view instead.");
    }
  }

  // Export prompts: the saved current prompt set as one JSON file, to edit outside the app and bring back with Import.
  // Built by the server, which knows where each segment's picture is on this PC; the note then says what to send along.
  async function exportPromptsFile() {
    const current = storyRef.current;
    if (!current || current.segments.length === 0) return;
    if (hasPromptDrafts && !window.confirm("You have unsaved prompt edits. The file gets the saved prompts only. Export anyway?")) return;
    setError("");
    setImportNote(null);
    try {
      await persist(current);
      const response = await request(`/api/stories/${current.id}/prompts-file`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not export the prompts.");
      const file = data as PromptsFile;
      const name = `${current.code}-${exportSlug().replace(/^-+|-+$/g, "")}-prompts.json`;
      downloadJson(name, file);
      const found = file.images.filter((image) => image.path);
      const folders = [...new Set(found.map((image) => image.path!.replace(/[\\/][^\\/]+$/, "")))];
      const missing = file.images.filter((image) => !image.path).map((image) => image.file);
      const text = [
        `Exported ${name} (${file.segments.length} segments).`,
        file.images.length
          ? `Send these ${file.images.length} ${file.images.length === 1 ? "picture" : "pictures"} along with it (each segment's "image" names its file): ${file.images.map((image) => image.file).join(", ")}.`
          : "No pictures: no reference image is selected.",
        folders.length ? `They are in ${folders.join(" and ")}.` : "",
        missing.length ? `Not found on this PC (set COMFYUI_OUTPUT_DIR, or save them from the Image step): ${missing.join(", ")}.` : "",
      ].filter(Boolean);
      setImportNote({ text: text.join(" "), warn: missing.length > 0 });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export the prompts.");
    }
  }

  // Import prompts: a file of the same shape. Changed prompts and lengths become unsaved edits (matched by segment id),
  // and Review & save opens on them, so nothing is saved before you have seen the changes.
  async function importPromptsFile(file: File) {
    const current = storyRef.current || story;
    if (!current) return;
    setError("");
    setImportNote(null);
    try {
      const result = parsePromptsFile(await file.text(), current);
      if (result.otherStory && !window.confirm(`This file was exported from ${result.otherStory}, not this story. Import it anyway (matched by segment id)?`)) return;
      if (result.changed === 0 && !result.cut) {
        setImportNote({ text: "Nothing to import: the file's prompts are the same as the saved ones.", warn: false });
        return;
      }
      setCutPictures([]);
      setImportChoice({ name: file.name, result });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read the prompts file.");
    }
  }

  function importNotes(name: string, result: PromptsImport, where: string): { text: string; warn: boolean } {
    const notes = [
      `Imported ${name}${where}: ${result.changed} ${result.changed === 1 ? "segment" : "segments"} changed, ${result.unchanged} the same. Not saved yet: check them in Review & save.`,
      result.unknownIds.length ? `${result.unknownIds.length} segment(s) in the file are not in this prompt set and were skipped (${result.unknownIds.join(", ")}).` : "",
      result.missingIds.length ? `${result.missingIds.length} segment(s) of this prompt set are not in the file and stay as they are.` : "",
      ...result.warnings,
    ].filter(Boolean);
    return { text: notes.join(" "), warn: notes.length > 1 };
  }

  // Update this story: the file's changes become unsaved edits here, and Review & save opens.
  function importIntoThisStory() {
    if (!importChoice) return;
    const { name, result } = importChoice;
    if (hasPromptDrafts && !window.confirm("Importing replaces your unsaved edits on the segments the file changes. Go on?")) return;
    setImportChoice(null);
    setPromptDrafts((drafts) => ({ ...drafts, ...result.prompts }));
    setDurationDrafts((drafts) => ({ ...drafts, ...result.durations }));
    setImportNote(importNotes(name, result, ""));
    setRerunAfterSave(true);
    setUpdateFullAfterSave(true);
    setRerunOverride(null);
    setPromptReviewOpen(true);
  }

  // Import into a copy: copies the story up to its prompts (the saved ones, pictures too) and opens the copy's Prompts step
  // with the file's changes as unsaved edits in Review & save. This story stays as it is, unsaved edits included.
  async function importIntoCopy() {
    const current = storyRef.current;
    if (!importChoice || !current) return;
    const { name, result } = importChoice;
    setImportChoice(null);
    setError("");
    try {
      await persist(current).catch(() => undefined);
      const response = await request(`/api/stories/${current.id}/duplicate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ upTo: "prompts", title: `${current.title} · imported` }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not create the copy.");
      const note = importNotes(name, result, ` into this copy of #${current.code}`).text;
      try {
        window.sessionStorage.setItem(
          `h3-pending-import:${data.story.id}`,
          JSON.stringify({ prompts: result.prompts, durations: result.durations, note }),
        );
      } catch {
        throw new Error(`The copy was made (#${data.story.code}), but the browser blocked handing the prompts to it. Import the file there.`);
      }
      router.push(storyPath(data.story, "prompts"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the copy.");
    }
  }

  // The picture picked for a segment of the new cut: the one whose file name is the segment's image.file.
  function cutPicture(segment: CutSegment): File | undefined {
    const name = segment.imageFile.toLowerCase();
    return name ? cutPictures.find((file) => file.name.toLowerCase() === name) : undefined;
  }

  // Import as a new cut: a copy of this story with exactly the file's segments (one frame each, joined by cuts), saved
  // as the copy's first prompt set, with the pictures picked here (or found at the file's paths) as segment pictures.
  async function importAsNewCut() {
    const current = storyRef.current;
    const cut = importChoice?.result.cut;
    if (!importChoice || !current || !cut) return;
    const { name, result } = importChoice;
    setBusy("import");
    setError("");
    try {
      await persist(current).catch(() => undefined);
      const form = new FormData();
      form.append("cut", JSON.stringify(cut));
      form.append("title", `${current.title} · ${cut.length}-segment cut`);
      for (const segment of cut) {
        const picture = cutPicture(segment);
        if (picture) form.append(`picture:${segment.id}`, (await toPng(picture)).blob, `${segment.id}.png`);
      }
      const response = await request(`/api/stories/${current.id}/import-cut`, { method: "POST", body: form });
      const data = (await response.json()) as { story?: Story; attached?: string[]; missing?: string[]; error?: string };
      if (!response.ok || !data.story) throw new Error(data.error || "Could not import the new cut.");
      const seconds = cut.reduce((sum, segment) => sum + segment.duration, 0);
      const without = cut.length - (data.attached?.length ?? 0);
      const note = [
        `Imported ${name} as a new ${cut.length}-segment cut (${seconds} s) of #${current.code}, saved as this copy's prompt set.`,
        `${data.attached?.length ?? 0} of ${cut.length} segments have their picture.`,
        without > 0
          ? `${without} start from the reference image (or storyboard) until you give them one (the picture button on each prompt block)${data.missing?.length ? `; not found: ${data.missing.join(", ")}` : ""}.`
          : "",
        ...result.warnings,
      ].filter(Boolean);
      setImportChoice(null);
      try {
        window.sessionStorage.setItem(`h3-pending-import:${data.story.id}`, JSON.stringify({ prompts: {}, durations: {}, note: note.join(" "), review: false }));
      } catch {
        // Only the note is lost.
      }
      router.push(storyPath(data.story, "prompts"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not import the new cut.");
    } finally {
      setBusy(null);
    }
  }

  function exportSlug() {
    return (story?.title || "story-prompts").toLowerCase().replace(/[^a-z0-9]+/g, "-") || "story-prompts";
  }

  // The video file: saved story first, so the file has the latest edits.
  async function exportVideoFile() {
    const current = storyRef.current;
    if (!current) return;
    setBusy("export");
    setError("");
    try {
      await persist(current);
      const response = await request(`/api/stories/${current.id}/video-package`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not export the video file.");
      downloadJson(`${exportSlug()}.video-package.json`, data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export the video file.");
    } finally {
      setBusy(null);
    }
  }

  function exportJson() {
    if (!story) return;
    downloadJson(`${exportSlug()}.json`, buildExportPayload(story.title || "Untitled story", story.segments));
  }

  function exportMarkdown() {
    if (!story) return;
    downloadMarkdown(
      `${exportSlug()}.md`,
      buildMarkdownExport(story.title || "Untitled story", story.segments, story.frames),
    );
  }

  const totalSeconds = useMemo(
    () => (story?.frames || []).reduce((sum, frame) => sum + frame.duration, 0),
    [story?.frames],
  );

  if (!story) {
    return (
      <main className="mx-auto max-w-3xl px-5 py-16 text-sm text-muted">
        {error || "Loading story…"}
      </main>
    );
  }

  const revisions = storyRevisions(story);
  const activeRevisionId =
    story.activeRevisionId || revisions[revisions.length - 1]?.id || "";
  const latestFull = latestFullTake(story);

  return (
    <div
      className={`min-h-[calc(100vh-var(--nav-h))] md:grid ${
        sidebarOpen
          ? "md:grid-cols-[200px_minmax(0,1fr)] md:[--sidebar-w:200px] xl:grid-cols-[240px_minmax(0,1fr)] xl:[--sidebar-w:240px]"
          : "md:grid-cols-[44px_minmax(0,1fr)] md:[--sidebar-w:44px]"
      }`}
    >
      <aside className="border-b border-line bg-card md:border-b-0 md:border-r">
        {!sidebarOpen ? (
          <div className="sticky top-[var(--nav-h)] flex gap-1.5 p-1.5 md:flex-col md:items-center md:pt-4">
            <IconLink
              href={`/?project=${encodeURIComponent(story.projectId)}`}
              label={`Back to ${projects.find((project) => project.id === story.projectId)?.name || "the project"}'s stories`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-line text-accent hover:border-accent"
            >
              {Icons.back}
            </IconLink>
            <IconButton
              label="Show the sidebar (model, other stories)"
              onClick={toggleSidebar}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-line text-muted hover:text-foreground"
            >
              {Icons.sidebar}
            </IconButton>
          </div>
        ) : (
        <div className="sticky top-[var(--nav-h)] space-y-4 p-4">
          <div className="flex items-center gap-2">
            <Link
              href={`/?project=${encodeURIComponent(story.projectId)}`}
              title="Back to this project's stories"
              className="block min-w-0 flex-1 truncate text-xs uppercase tracking-[0.18em] text-accent"
            >
              ← {projects.find((project) => project.id === story.projectId)?.name || "Stories"}
            </Link>
            <IconButton
              label="Hide the sidebar"
              onClick={toggleSidebar}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted hover:text-foreground"
            >
              {Icons.sidebar}
            </IconButton>
          </div>
          <ModelPicker value={story.aiModel} onChange={(aiModel) => patchStory({ aiModel })} />
          <div>
            <p className="text-xs text-muted">Open another in this project</p>
            <ul className="mt-2 space-y-1">
              {stories
                .filter((item) => item.projectId === story.projectId && (!item.archived || item.id === storyId))
                .map((item) => (
                <li key={item.id} className="flex items-center gap-2">
                  <Link
                    href={storyPath(item, item.step)}
                    // The note written in the story list, shown on hover.
                    title={item.note.trim() ? `${item.title}\n\nNote: ${item.note.trim()}` : undefined}
                    className={`block min-w-0 flex-1 truncate rounded-md px-2 py-1 text-sm ${
                      item.id === storyId ? "bg-background text-foreground" : "text-muted"
                    }`}
                  >
                    {item.title}
                    <span className="ml-1 text-xs text-muted">{stepLabel(item.step)}</span>
                    <span className="block truncate text-[11px] text-muted/80">{storyModelsLabel(item, defaultModels)}</span>
                    {/* The open story's cost is live; the others are as of when this page loaded. */}
                    <span className="block text-[11px] text-muted/80">
                      {item.code && <span className="font-mono">#{item.code} · </span>}
                      AI cost <Money usd={(item.id === storyId ? aiCost?.usd : item.aiCostUsd) ?? 0} />
                    </span>
                  </Link>
                  <IconButton
                    label="Open in new tab"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full text-muted hover:text-foreground"
                    onClick={() => window.open(storyPath(item, item.step), "_blank", "noopener,noreferrer")}
                  >
                    {Icons.external}
                  </IconButton>
                </li>
              ))}
            </ul>
          </div>
        </div>
        )}
      </aside>

      <main className="px-5 pb-8 sm:px-8">
        {/* Title row and step tabs stay pinned under the fixed top bar. */}
        <div
          ref={watchStoryHead}
          data-compact={headCompact ? "true" : undefined}
          className="sticky top-[var(--nav-h)] z-30 -mx-5 mb-6 border-b border-line bg-background px-5 pt-4 shadow-[0_6px_14px_rgba(0,0,0,0.35)] sm:-mx-8 sm:px-8">
          <header className="mb-3 flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <Collapse open={!headCompact}><p className="truncate font-mono text-xs text-muted">
                <span className="text-foreground" title={`Story number (id ${story.id})`}>#{story.code || story.id}</span> · {saveState} ·{" "}
                <span
                  title={
                    aiCost
                      ? costTooltip(aiCost)
                      : "No AI calls counted for this story yet (counting started on 3 Nov 2026)"
                  }
                >
                  AI cost <Money usd={aiCost?.usd ?? 0} />
                </span>
              </p></Collapse>
              <input
                value={story.title}
                onChange={(event) => patchStory({ title: event.target.value, titleEdited: true })}
                className="mt-1 w-full max-w-xl truncate bg-transparent text-2xl font-semibold tracking-tight outline-none"
              />
              <Collapse open={!headCompact}>
                <p className="truncate text-xs text-accent/80" title="The AI model that writes this story's text (set in the sidebar)">
                  {storyModelsLabel(story, defaultModels)}
                </p>
                <div className="mt-1">
                  <ShortsBadge story={story} onClick={() => setShortsOpen((open) => !open)} />
                </div>
              </Collapse>
            </div>
            <Collapse open={!headCompact} horizontal>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void setMilestoneMark("dev", !story.devDone)}
                aria-pressed={Boolean(story.devDone)}
                title={story.devDone ? "DEV done: click to clear the mark" : "Mark this story's DEV take as done (one ✓ on its pill)"}
                className={`self-center rounded-full border px-3 py-1.5 text-sm ${
                  story.devDone ? "border-emerald-600 bg-emerald-900/40 text-emerald-300" : "border-line text-muted hover:text-foreground"
                }`}
              >
                {story.devDone ? "✓ DEV done" : "DEV done"}
              </button>
              <button
                type="button"
                onClick={() => void setMilestoneMark("hq", !story.hqDone)}
                aria-pressed={Boolean(story.hqDone)}
                title={story.hqDone ? "HQ done: click to clear the mark" : "Mark this story's HQ take as done (two ✓✓ on its pill)"}
                className={`self-center rounded-full border px-3 py-1.5 text-sm ${
                  story.hqDone ? "border-emerald-600 bg-emerald-900/40 text-emerald-300" : "border-line text-muted hover:text-foreground"
                }`}
              >
                {story.hqDone ? "✓✓ HQ done" : "HQ done"}
              </button>
              {(story.archived || story.completedAt) && (
                <span className={`self-center text-xs ${story.archived ? "text-amber-300" : "text-emerald-400"}`}>
                  {story.archived
                    ? "archived"
                    : `✓ Completed ${new Date(story.completedAt!).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`}
                </span>
              )}
              <IconButton
                label={story.completedAt ? "Completed: click to mark it not complete (back to the open stories)" : "Mark complete"}
                onClick={() => void storyStatus("complete", !story.completedAt)}
                className={`inline-flex h-10 w-10 items-center justify-center rounded-full border ${
                  story.completedAt ? "border-emerald-600 bg-emerald-900/40 text-emerald-300" : "border-line text-muted hover:text-foreground"
                }`}
              >
                {Icons.check}
              </IconButton>
              <IconButton
                label={story.archived ? "Unarchive (back to the open stories)" : "Archive (hidden from the story lists, kept)"}
                onClick={() => void storyStatus("archive", !story.archived)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-line text-muted hover:text-foreground"
              >
                {story.archived ? Icons.unarchive : Icons.archive}
              </IconButton>
              <IconButton
                label="Delete this story"
                onClick={() => void deleteThisStory()}
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-line text-muted hover:border-red-500 hover:text-red-300"
              >
                {Icons.trash}
              </IconButton>
              <IconButton
                label="Export JSON"
                onClick={exportJson}
                disabled={story.segments.length === 0}
                className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-accent text-accent-ink disabled:opacity-50"
              >
                {Icons.download}
              </IconButton>
              <IconButton
                label="Export Markdown"
                onClick={exportMarkdown}
                disabled={story.segments.length === 0}
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-line text-foreground disabled:opacity-50"
              >
                {Icons.markdown}
              </IconButton>
            </div>
            </Collapse>
          </header>

          <Collapse open={!headCompact}>
            <StoryPills stories={pillStories} currentId={story.id} step={step} />
          </Collapse>
          <nav className="flex flex-wrap gap-2 pb-3">
            {storySteps(story).map((item) => {
              const manual = aiCost?.manualByStep?.[item];
              const manualNote = manual
                ? `Latest AI answer pasted from ${manual.tool} (by hand, not the app's AI) on ${new Date(manual.at).toLocaleString()}`
                : "";
              const reviewNote =
                item === "frames" && !story.framesApproved
                  ? "The AI wrote these frames: review and approve them"
                  : item === "prompts" && !story.promptsReviewed && story.segments.length > 0
                    ? "New prompts: review them in Dialogue view"
                    : "";
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => goTo(item)}
                  title={[reviewNote, manualNote].filter(Boolean).join("\n") || undefined}
                  className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm ${
                    step === item ? "bg-foreground text-background" : "border border-line text-muted"
                  } ${
                    (item === "frames" && !story.framesApproved && story.frames.length > 0) ||
                    (item === "prompts" && !story.promptsReviewed && story.segments.length > 0)
                      ? "needs-review"
                      : ""
                  }`}
                >
                  {stepLabel(item)}
                  {manual && (
                    <span
                      className={`inline-flex h-5 w-5 items-center justify-center rounded-full ${
                        step === item ? "bg-amber-500 text-black" : "bg-amber-400/15 text-amber-300"
                      }`}
                      aria-label={`Answered with ${manual.tool}`}
                    >
                      {Icons.pasted}
                    </span>
                  )}
                </button>
              );
            })}
            {headScrolled && (
              <button
                type="button"
                onClick={() => setHeadOpen((open) => !open)}
                aria-expanded={!headCompact}
                aria-label={headCompact ? "Show the story header" : "Hide the story header"}
                title={headCompact ? "Show the story header (title, model, buttons)" : "Hide the story header"}
                className="ml-auto inline-flex h-8 w-8 items-center justify-center self-center rounded-full border border-line text-muted hover:text-foreground"
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d={headCompact ? "M6 9l6 6 6-6" : "M6 15l6-6 6 6"} />
                </svg>
              </button>
            )}
          </nav>
        </div>
        {/* Keeps the page's content where it was when the header shrinks, so nothing jumps; the freed space shows the content. */}
        <div
          aria-hidden
          style={{ height: headCompact ? "max(0px, calc(var(--story-head-full, 0px) - var(--story-head-h, 0px)))" : 0 }}
        />

        {error && <ErrorText message={error} className="mb-4" />}

        {!shortsOpen && shortsHiddenKey !== shortsKey(story) && (
          <ShortsWarning
            story={story}
            onOpen={() => setShortsOpen(true)}
            onDismiss={() => {
              const key = shortsKey(story);
              setShortsHiddenKey(key);
              try {
                localStorage.setItem(`h3-shorts-hidden-${story.id}`, key);
              } catch {}
            }}
          />
        )}
        {shortsOpen && (
          <ShortsPanel
            story={story}
            busy={busy === "shorts"}
            onRun={() => void runShortsCheck()}
            onUseGist={(gist) => patchStory({ gist })}
            onGenerate={(c) => prepareShortRender(c)}
            onClose={() => setShortsOpen(false)}
          />
        )}

        {hibernateAt !== null && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-2 text-sm text-amber-300">
            <p>
              Videos are done. This machine hibernates {hibernateLeft > 0 ? `in ${hibernateLeft}s` : "now"}, once ComfyUI has no jobs left.
            </p>
            <button
              type="button"
              onClick={() => {
                setHibernateAt(null);
                clearHibernate();
              }}
              className="rounded-full border border-amber-400/60 px-4 py-1 text-foreground"
            >
              Cancel
            </button>
          </div>
        )}

        {step === "gist" && (
          <section className="rounded-2xl border border-line bg-card p-5">
            <h2 className="mb-3 text-sm font-medium uppercase tracking-wider text-muted">
              Story gist
            </h2>
            <textarea
              value={story.gist}
              onChange={(event) => patchStory({ gist: event.target.value })}
              rows={10}
              placeholder="Character A is introduced… then B arrives… they do this… C enters… the story ends when…"
              className="w-full resize-y rounded-xl border border-line bg-background px-4 py-3 text-sm leading-6 outline-none focus:border-accent"
            />
            <label
              className="mt-3 flex items-start gap-2 text-xs text-muted"
              title="For a narrator-driven story whose narration is added later with TTS (Video › Narration)."
            >
              <input
                type="checkbox"
                className="mt-0.5"
                checked={Boolean(story.narrationOutside)}
                onChange={(event) => patchStory({ narrationOutside: event.target.checked })}
              />
              <span>
                <span className="text-foreground">Narration added outside</span> (no narrator voice in the video): written prompts
                get their narrator lines moved to Video › Narration with timing and tone, on-screen mouths stay closed while
                the narration plays, and a render that still has the narrator is refused.
              </span>
            </label>
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => goTo(storySteps(story).includes("cast") ? "cast" : "image")}
                className="rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background"
              >
                {storySteps(story).includes("cast") ? "Progress: cast & location" : "Progress: reference image"}
              </button>
            </div>
          </section>
        )}

        {step === "cast" && (
          <section>
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-sm font-medium uppercase tracking-wider text-muted">Cast & location</h2>
                <p className="mt-1 text-xs text-muted">
                  Edit anything before writing the reference image prompt. These stay locked for frames.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <IconButton
                  label={busy === "cast" ? "Extracting cast" : "Extract again from gist"}
                  onClick={() => setCastCommentOpen((open) => !open)}
                  disabled={busy !== null || !story.gist.trim()}
                >
                  {Icons.refresh}
                </IconButton>
                <button
                  type="button"
                  onClick={runAnalyzeAndCast}
                  disabled={busy !== null || !story.gist.trim()}
                  className="rounded-full border border-line px-4 py-2 text-sm"
                >
                  {busy === "analyze"
                    ? "Analysing the story…"
                    : busy === "cast"
                      ? "Extracting cast and location…"
                      : story.characters.length > 0
                        ? "Analyse & extract again"
                        : "Analyse & extract cast"}
                </button>
                <OtherAiButton
                  onClick={() => void viaOther(runAnalyzeAndCast)}
                  disabled={busy !== null || !story.gist.trim()}
                  label="Analyse & extract with another AI tool"
                />
                <button
                  type="button"
                  onClick={() => goTo("image")}
                  className="rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background"
                >
                  Progress: reference image
                </button>
              </div>
            </div>
            {story.analysis ? (
              <div className="mb-5 rounded-2xl border border-line bg-card p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs uppercase tracking-wider text-muted">Story analysis</span>
                    <span className="rounded-full bg-accent px-3 py-0.5 text-xs font-semibold text-accent-ink">
                      {story.analysis.format.replace(/_/g, " ")}
                    </span>
                    {story.analysis.narrator && (
                      <span className="rounded-full border border-line px-3 py-0.5 text-xs text-muted">narrator</span>
                    )}
                    {(story.analysis.narrator || story.narrationOutside) && (
                      <label
                        className="flex items-center gap-1.5 text-xs text-muted"
                        title="H3 renders no narrator voice: written prompts get their narrator lines moved to the narration track (Video › Narration), on-screen mouths stay closed while it plays, and the narration is added later with TTS."
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(story.narrationOutside)}
                          onChange={(event) => patchStory({ narrationOutside: event.target.checked })}
                        />
                        Narration added outside (no narrator voice in the video)
                      </label>
                    )}
                  </div>
                  <IconButton
                    label={busy === "analyze" ? "Analysing" : "Analyse again"}
                    onClick={reanalyze}
                    disabled={busy !== null || !story.gist.trim()}
                  >
                    {Icons.refresh}
                  </IconButton>
                </div>
                <p className="text-sm leading-6">{story.analysis.formatReason}</p>
                <p className="mt-1 text-xs leading-5 text-muted">
                  <span className="uppercase tracking-wider">Payoff · </span>
                  {story.analysis.payoff}
                </p>
                {story.analysis.sensitivity && (
                  <p className="mt-1 text-xs leading-5 text-amber-300">{story.analysis.sensitivity}</p>
                )}
                {story.analysis.shorts && (
                  <p className={`mt-1 text-xs leading-5 ${story.analysis.shorts.count >= 2 ? "text-muted" : "text-amber-300"}`}>
                    <span className="uppercase tracking-wider">Shorts · </span>
                    {story.analysis.shorts.count === 0 ? "no moment stands alone as a Short" : `${story.analysis.shorts.count} possible: ${story.analysis.shorts.moments.join("; ")}`}
                    {story.analysis.shorts.tip ? ` — Tip: ${story.analysis.shorts.tip}` : ""}{" "}
                    <button type="button" onClick={() => setShortsOpen(true)} className="underline">details</button>
                  </p>
                )}

                {!story.analysis.logicOk && story.analysis.suggestedGist && (
                  <div className="mt-3 rounded-xl border border-amber-700/60 bg-amber-950/30 p-3 text-sm">
                    <p className="text-amber-200">
                      <span className="font-semibold">Logic check: </span>
                      {story.analysis.logicIssue}
                    </p>
                    <p className="mt-2 text-xs uppercase tracking-wider text-muted">Corrected version</p>
                    <p className="mt-1 whitespace-pre-wrap leading-6">{story.analysis.suggestedGist}</p>
                    <label className="mt-3 flex items-center gap-2 text-xs text-muted">
                      <input
                        type="checkbox"
                        checked={!story.useOriginalGist}
                        onChange={(event) => patchStory({ useOriginalGist: !event.target.checked })}
                      />
                      Use the corrected version for everything after this step (untick to keep your original gist)
                    </label>
                  </div>
                )}

                <ol className="mt-3 space-y-1 text-xs leading-5 text-muted">
                  {story.analysis.beats.map((beat, index) => (
                    <li key={beat.id}>
                      <span className="text-foreground">
                        {index + 1}. {beat.purpose}
                      </span>{" "}
                      · {beat.delivery} · ~{beat.seconds}s — {beat.content}
                    </li>
                  ))}
                </ol>
              </div>
            ) : (
              story.characters.length > 0 && (
                <div className="mb-5 flex items-center justify-between gap-3 rounded-2xl border border-line bg-card p-4 text-sm">
                  <p className="text-muted">This story has no format analysis yet.</p>
                  <button
                    type="button"
                    onClick={reanalyze}
                    disabled={busy !== null || !story.gist.trim()}
                    className="rounded-full border border-line px-4 py-1.5 text-sm"
                  >
                    {busy === "analyze" ? "Analysing…" : "Analyse story"}
                  </button>
                  <OtherAiButton
                    onClick={() => void viaOther(reanalyze)}
                    disabled={busy !== null || !story.gist.trim()}
                    label="Analyse with another AI tool"
                  />
                </div>
              )
            )}

            {castCommentOpen && (
              <div className="mb-5 rounded-2xl border border-line bg-card p-4">
                <label className="block text-xs uppercase tracking-wider text-muted">
                  Extract again · comment (optional)
                  <textarea
                    value={castComment}
                    onChange={(event) => setCastComment(event.target.value)}
                    rows={3}
                    autoFocus
                    placeholder="What to change or take care of, e.g. make S2 older with a beard, keep the living room but make it night, add the neighbour as S3…"
                    className="mt-2 w-full resize-y rounded-xl border border-line bg-background px-3 py-2 text-sm normal-case leading-6 tracking-normal text-foreground outline-none focus:border-accent"
                  />
                </label>
                <p className="mt-2 text-xs text-muted">
                  With a comment, the current cast and location are kept and only what you mention changes.
                  Without one, everything is extracted fresh from the gist.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => runCast(castComment)}
                    disabled={busy !== null}
                    className="rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background"
                  >
                    {busy === "cast" ? "Extracting…" : castComment.trim() ? "Apply comment" : "Extract fresh"}
                  </button>
                  <OtherAiButton
                    onClick={() => void viaOther(() => runCast(castComment))}
                    disabled={busy !== null}
                    label={castComment.trim() ? "Apply comment with another AI tool" : "Extract fresh with another AI tool"}
                    className="py-2"
                  />
                  <button
                    type="button"
                    onClick={() => setCastCommentOpen(false)}
                    disabled={busy === "cast"}
                    className="rounded-full border border-line px-4 py-2 text-sm"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {busy && <p className="mb-4 text-xs text-muted">OpenRouter can take one to two minutes.</p>}

            {story.characters.length === 0 ? (
              <p className="text-sm text-muted">No cast yet. Run Analyse & extract cast above.</p>
            ) : (
              <>
                <h3 className="mb-2 text-xs uppercase tracking-wider text-muted">Characters</h3>
                <div className="mb-6 grid gap-3 md:grid-cols-2">
                  {story.characters.map((character) => (
                    <div key={character.id} className="rounded-xl border border-line bg-card p-4">
                      <div className="mb-2 flex items-center gap-2 text-xs uppercase tracking-wider text-muted">
                        <span>{character.id}</span>
                        <input
                          value={character.name}
                          onChange={(event) => updateCharacter(character.id, { name: event.target.value })}
                          className="flex-1 bg-transparent text-sm normal-case tracking-normal text-foreground outline-none"
                        />
                      </div>
                      <textarea
                        value={character.look}
                        onChange={(event) => updateCharacter(character.id, { look: event.target.value })}
                        rows={4}
                        className="w-full resize-y bg-transparent text-sm leading-6 text-muted outline-none"
                      />
                    </div>
                  ))}
                </div>

                <h3 className="mb-2 text-xs uppercase tracking-wider text-muted">
                  Location {story.location.generated ? "· generated (not in gist)" : "· from gist"}
                </h3>
                <div className="rounded-xl border border-line bg-card p-4">
                  <input
                    value={story.location.name}
                    onChange={(event) => updateLocation({ name: event.target.value })}
                    className="mb-2 w-full bg-transparent text-sm font-medium outline-none"
                  />
                  <textarea
                    value={story.location.description}
                    onChange={(event) => updateLocation({ description: event.target.value })}
                    rows={5}
                    className="w-full resize-y bg-transparent text-sm leading-6 text-muted outline-none"
                  />
                  <PlaceThumbs images={story.location.images} onOpen={() => goTo("image")} />
                </div>

                <h3 className="mb-2 mt-6 text-xs uppercase tracking-wider text-muted">
                  More locations <span className="normal-case tracking-normal">· L2, L3… places the story moves to; each frame says where it plays</span>
                </h3>
                <div className="grid gap-3 md:grid-cols-2">
                  {(story.moreLocations ?? []).map((location, index) => (
                    <div key={index} className="rounded-xl border border-line bg-card p-4">
                      <div className="mb-2 flex items-center gap-2">
                        <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted">L{index + 2}</span>
                        <input
                          value={location.name}
                          placeholder="Name, e.g. Village school"
                          onChange={(event) => updateMoreLocation(index, { name: event.target.value })}
                          className="flex-1 bg-transparent text-sm font-medium outline-none"
                        />
                        <button type="button" onClick={() => removeMoreLocation(index)} className="text-xs text-muted hover:text-foreground" title="Remove this location">
                          ✕
                        </button>
                      </div>
                      <textarea
                        value={location.description}
                        placeholder="Layout, furniture, walls and floor, colours, light, time of day"
                        onChange={(event) => updateMoreLocation(index, { description: event.target.value })}
                        rows={4}
                        className="w-full resize-y bg-transparent text-sm leading-6 text-muted outline-none"
                      />
                      <PlaceThumbs images={location.images} onOpen={() => goTo("image")} />
                    </div>
                  ))}
                </div>
                <button type="button" onClick={addMoreLocation} className="mt-2 rounded-full border border-line px-3 py-1 text-xs">
                  + Add location
                </button>

                <h3 className="mb-2 mt-6 text-xs uppercase tracking-wider text-muted">
                  Props <span className="normal-case tracking-normal">· recurring objects that must look the same every time</span>
                </h3>
                <div className="grid gap-3 md:grid-cols-2">
                  {(story.props ?? []).map((prop, index) => (
                    <div key={index} className="rounded-xl border border-line bg-card p-4">
                      <div className="mb-2 flex items-center gap-2">
                        <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted">P{index + 1}</span>
                        <input
                          value={prop.name}
                          placeholder="Name, e.g. Aarav's magic watch"
                          onChange={(event) => updateProp(index, { name: event.target.value })}
                          className="flex-1 bg-transparent text-sm font-medium outline-none"
                        />
                        <button type="button" onClick={() => removeProp(index)} className="text-xs text-muted hover:text-foreground" title="Remove this prop">
                          ✕
                        </button>
                      </div>
                      <textarea
                        value={prop.look}
                        placeholder="Shape, size, material, colours, markings"
                        onChange={(event) => updateProp(index, { look: event.target.value })}
                        rows={3}
                        className="w-full resize-y bg-transparent text-sm leading-6 text-muted outline-none"
                      />
                    </div>
                  ))}
                </div>
                <button type="button" onClick={addProp} className="mt-2 rounded-full border border-line px-3 py-1 text-xs">
                  + Add prop
                </button>
              </>
            )}
          </section>
        )}

        {step === "image" && (
          <section>
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-sm font-medium uppercase tracking-wider text-muted">Reference image</h2>
                <p className="mt-1 text-xs text-muted">
                  Generate one with Z-Image Turbo in ComfyUI or upload your own. The selected image becomes the H3 reference.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={runImagePrompt}
                  disabled={busy !== null || (story.storyType === "type-1" ? !story.gist.trim() : story.characters.length === 0)}
                  className="rounded-full border border-line px-4 py-2 text-sm"
                >
                  {busy === "imagePrompt"
                    ? "Writing image prompt…"
                    : story.imagePrompt.trim()
                      ? "Rewrite image prompt"
                      : "Write image prompt"}
                </button>
                <OtherAiButton
                  onClick={() => void viaOther(runImagePrompt)}
                  label={story.imagePrompt.trim() ? "Rewrite image prompt with another AI tool" : "Write image prompt with another AI tool"}
                  disabled={busy !== null || (story.storyType === "type-1" ? !story.gist.trim() : story.characters.length === 0)}
                />
                <button
                  type="button"
                  onClick={() => {
                    if (
                      story.selectedImageId ||
                      window.confirm(
                        "No reference image is selected. The video workflows need one, and prompts written without it are text-only. Continue to Frames anyway?",
                      )
                    ) {
                      goTo("frames");
                    }
                  }}
                  className="rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background"
                >
                  Progress: frames
                </button>
              </div>
            </div>
            {!story.selectedImageId && (
              <p className="mb-4 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-2 text-xs text-amber-300">
                {story.referenceImages.length > 0
                  ? "No reference image is selected. Select one below: the H3 prompts and the video use it."
                  : story.imagePrompt.trim()
                    ? "No reference image yet. Generate one below and select it: the H3 prompts and the video use it."
                    : "No reference image yet. Write the image prompt, then generate and select an image: the H3 prompts and the video use it."}
              </p>
            )}

            <div className={`grid gap-5 ${imageFormOpen ? "xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" : ""}`}>
              <div className={`rounded-2xl border border-line bg-card ${imageFormOpen ? "space-y-4 p-4" : "px-4 py-2.5"}`}>
                <button
                  type="button"
                  onClick={() => setImageFormOpen((open) => !open)}
                  aria-expanded={imageFormOpen}
                  className="flex w-full items-center gap-2 text-left text-xs uppercase tracking-wider text-muted hover:text-foreground"
                >
                  <span className={`inline-block transition-transform ${imageFormOpen ? "rotate-90" : ""}`}>▸</span>
                  Generate image
                  {!imageFormOpen && (
                    <span className="min-w-0 flex-1 truncate normal-case tracking-normal text-muted/80">
                      {story.imagePrompt.trim()
                        ? `${story.imageSettings.aspectRatio} · ${story.imageSettings.megapixels} MP · seed ${story.imageSettings.seed} · ${story.imagePrompt.trim().slice(0, 140)}`
                        : "no image prompt yet"}
                    </span>
                  )}
                </button>
                {imageFormOpen && (
                <>
                <label className="block text-xs uppercase tracking-wider text-muted">
                  Prompt
                  <textarea
                    value={story.imagePrompt}
                    onChange={(event) => patchStory({ imagePrompt: event.target.value })}
                    rows={9}
                    className="mt-2 w-full resize-y rounded-xl border border-line bg-background px-3 py-2 text-sm normal-case leading-6 tracking-normal text-foreground outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-xs uppercase tracking-wider text-muted">
                  Negative
                  <textarea
                    value={story.imageNegative}
                    onChange={(event) => patchStory({ imageNegative: event.target.value })}
                    rows={2}
                    className="mt-2 w-full resize-y rounded-xl border border-line bg-background px-3 py-2 text-sm normal-case leading-6 tracking-normal text-foreground outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-xs uppercase tracking-wider text-muted">
                  Layout (who stands where in the picture; the H3 prompts use it)
                  <textarea
                    value={story.imageLayout}
                    onChange={(event) => patchStory({ imageLayout: event.target.value })}
                    rows={3}
                    placeholder="e.g. S1 left third facing right, S2 right third facing left, camera at eye level"
                    className="mt-2 w-full resize-y rounded-xl border border-line bg-background px-3 py-2 text-xs normal-case leading-5 tracking-normal text-foreground outline-none focus:border-accent"
                  />
                </label>
                <div className="flex flex-wrap items-end gap-3 text-xs text-muted">
                  <label className="flex flex-col gap-1">
                    Aspect
                    <select
                      value={story.imageSettings.aspectRatio}
                      onChange={(event) => updateImageSettings({ aspectRatio: event.target.value })}
                      className="rounded-md border border-line bg-background px-2 py-1 text-foreground"
                    >
                      {IMAGE_ASPECT_RATIOS.map((ratio) => (
                        <option key={ratio} value={ratio}>
                          {ratio}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    Megapixels
                    <input
                      type="number"
                      min={0.1}
                      max={4}
                      step={0.1}
                      value={story.imageSettings.megapixels}
                      onChange={(event) => {
                        const next = Number(event.target.value);
                        if (Number.isFinite(next)) updateImageSettings({ megapixels: next });
                      }}
                      className="w-20 rounded-md border border-line bg-background px-2 py-1 text-foreground"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    Seed
                    <input
                      type="number"
                      min={0}
                      value={story.imageSettings.seed}
                      onChange={(event) => {
                        const next = Number(event.target.value);
                        if (Number.isFinite(next)) updateImageSettings({ seed: Math.max(0, Math.floor(next)) });
                      }}
                      className="w-36 rounded-md border border-line bg-background px-2 py-1 text-foreground"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => updateImageSettings({ seed: Math.floor(Math.random() * 2 ** 32) })}
                    className="rounded-full border border-line px-3 py-1 text-foreground"
                  >
                    New seed
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={runImage}
                    disabled={busy !== null || !story.imagePrompt.trim()}
                    className="rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background"
                  >
                    {busy === "image" ? "Generating in ComfyUI…" : "Generate image"}
                  </button>
                  {busy === "image" && (
                    <p className="text-xs text-muted">The first run loads the model and can take a minute.</p>
                  )}
                </div>
                </>
                )}
              </div>

              <div
                onDragOver={(event) => {
                  if (event.dataTransfer.types.includes("Files")) event.preventDefault();
                }}
                onDrop={(event) => {
                  const file = event.dataTransfer.files[0];
                  if (!file) return;
                  event.preventDefault();
                  if (busy === null) void uploadImage(file);
                }}
              >
                <div className="mb-3 flex flex-wrap items-center gap-3">
                  <label
                    className={`inline-flex cursor-pointer items-center rounded-full border border-line px-4 py-1.5 text-sm ${
                      busy !== null ? "pointer-events-none opacity-50" : ""
                    }`}
                  >
                    {busy === "upload" ? "Uploading…" : "Upload image"}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      disabled={busy !== null}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void uploadImage(file);
                      }}
                    />
                  </label>
                  <p className="text-xs text-muted">
                    or drop a picture here. Best: everyone visible, calm, in the video&apos;s aspect ratio.
                  </p>
                </div>
                <div className="mb-3 flex flex-wrap items-center gap-3 text-xs text-muted">
                  <label
                    className="flex items-center gap-2"
                    title="The picture is a grid of scenes (a storyboard). Each panel becomes a shot; the panels are also cut out."
                  >
                    <input
                      type="checkbox"
                      checked={gridUpload.on}
                      disabled={busy !== null}
                      onChange={(event) => setGridUpload((grid) => ({ ...grid, on: event.target.checked }))}
                    />
                    Storyboard grid of scenes
                  </label>
                  {gridUpload.on && (
                    <>
                      <label className="flex items-center gap-1">
                        rows
                        <input
                          type="number"
                          min={1}
                          max={4}
                          value={gridUpload.rows}
                          onChange={(event) => {
                            const rows = Number(event.target.value) || 1;
                            setGridUpload((grid) => ({ ...grid, rows }));
                            rememberGridSize(rows, gridUpload.cols);
                          }}
                          className="w-12 rounded-md border border-line bg-background px-1 py-0.5 text-foreground"
                        />
                      </label>
                      <label className="flex items-center gap-1">
                        columns
                        <input
                          type="number"
                          min={1}
                          max={4}
                          value={gridUpload.cols}
                          onChange={(event) => {
                            const cols = Number(event.target.value) || 1;
                            setGridUpload((grid) => ({ ...grid, cols }));
                            rememberGridSize(gridUpload.rows, cols);
                          }}
                          className="w-12 rounded-md border border-line bg-background px-1 py-0.5 text-foreground"
                        />
                      </label>
                      <span>
                        Panels read left to right, top to bottom. Use clean panels without captions or numbers, the same
                        characters in each, and the video&apos;s aspect ratio per panel.
                      </span>
                    </>
                  )}
                </div>
                {story.referenceImages.length === 0 ? (
                  <p className="text-sm text-muted">No images yet. Generate one from the prompt or upload your own.</p>
                ) : (
                  <div className="space-y-3">
                    {(() => {
                      const selected =
                        story.referenceImages.find((image) => image.id === story.selectedImageId) ||
                        story.referenceImages[0];
                      return (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={imageSrc(selected)}
                          alt="Selected reference image"
                          title="View full screen"
                          onClick={() => {
                            const slides = story.referenceImages.flatMap((image) => imageSlides(image));
                            const index = slides.findIndex((slide) => slide.src === imageSrc(selected));
                            setViewer({ slides, index: Math.max(0, index) });
                          }}
                          className="w-full cursor-zoom-in rounded-2xl border border-line"
                        />
                      );
                    })()}
                    <div className="flex flex-wrap gap-2">
                      {story.referenceImages.map((image) => (
                        <button
                          key={image.id}
                          type="button"
                          title={image.source === "upload" ? `Uploaded: ${image.originalName || image.filename}` : `Seed ${image.seed}`}
                          onClick={() => patchStory({ selectedImageId: image.id })}
                          className={`overflow-hidden rounded-lg border-2 ${
                            image.id === story.selectedImageId ? "border-accent" : "border-transparent opacity-70"
                          }`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={imageSrc(image)} alt={`Seed ${image.seed}`} className="h-16 w-auto" />
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-muted">
                      Saved in ComfyUI output:{" "}
                      {(() => {
                        const selected =
                          story.referenceImages.find((image) => image.id === story.selectedImageId) ||
                          story.referenceImages[0];
                        return `${selected.subfolder}/${selected.filename}${
                          selected.source === "upload"
                            ? ` (uploaded${selected.originalName ? ` from ${selected.originalName}` : ""}, ${selected.aspectRatio}). Check that the Layout on the left matches this picture.`
                            : ""
                        }`;
                      })()}
                    </p>
                    {(() => {
                      const grid = selectedGrid(story)?.grid;
                      if (!grid) return null;
                      return (
                        <div className="space-y-2 rounded-xl border border-accent/40 bg-accent/5 p-3 text-xs text-muted">
                          <p className="text-foreground">
                            Storyboard grid {grid.rows}×{grid.cols} · {grid.rows * grid.cols} panels · panels{" "}
                            {grid.panelAspectRatio.split(" ")[0]}, so the video is {grid.panelAspectRatio.split(" ")[0]}.
                            {story.storyType !== "type-1" && "Make the frames with Frames from grid on the Frames tab."}
                          </p>
                          <p>Give H3 on each segment:</p>
                          <label className="flex items-center gap-2">
                            <input
                              type="radio"
                              name="grid-feed"
                              checked={story.gridFeed === "whole"}
                              onChange={() => patchStory({ gridFeed: "whole" })}
                            />
                            the whole grid, naming the segment&apos;s panel ({story.storyType === "type-1" ? "" : "default; "}tested)
                          </label>
                          <label className="flex items-center gap-2">
                            <input
                              type="radio"
                              name="grid-feed"
                              checked={story.gridFeed === "panels"}
                              onChange={() => patchStory({ gridFeed: "panels" })}
                            />
                            only the segment&apos;s own panel (faster; {story.storyType === "type-1" ? "default for type-1; " : ""}tested)
                          </label>
                          <p>Write the H3 prompts after changing this: the prompts name the picture differently.</p>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            </div>
            <LocationPictures
              location={story.location}
              moreLocations={story.moreLocations ?? []}
              upload={uploadLocationImage}
              onChange={(next) => patchStory(next)}
              onView={(src, title) => setViewer({ slides: [{ src, title }], index: 0 })}
            />
          </section>
        )}

        {step === "frames" && (
          <section>
            <label className="mb-4 block rounded-xl border border-line bg-card px-4 py-3">
              <span className="text-sm text-foreground">Extra instructions for Break into frames</span>
              <span className="ml-2 text-xs text-muted">optional: tell the AI what to do or avoid</span>
              <textarea
                value={story.frameInstructions}
                onChange={(event) => patchStory({ frameInstructions: event.target.value })}
                rows={story.frameInstructions ? 3 : 1}
                maxLength={2000}
                placeholder="e.g. Keep every frame under 10 s. Do not add a narrator. Put the reveal in its own frame."
                className="mt-2 block w-full resize-y rounded-lg border border-line bg-background px-3 py-2 text-sm outline-none focus:border-accent"
              />
              <span className="mt-1 block text-xs text-muted">
                Saved with the story and sent with every Break into frames (and again). The AI follows them over its usual frame
                rules; spoken lines still stay word for word.
              </span>
            </label>
            {selectedGrid(story) && story.frames.length > 0 && (
              <label className="mb-3 flex w-fit items-center gap-2 text-sm text-foreground">
                <input
                  type="checkbox"
                  checked={cutOnNextPanel}
                  onChange={(event) => {
                    setCutOnNextPanel(event.target.checked);
                    try {
                      window.localStorage.setItem(CUT_ON_NEXT_PANEL_KEY, event.target.checked ? "1" : "0");
                    } catch {
                      // Storage blocked: the choice lasts until the page reloads.
                    }
                  }}
                />
                + switches the frame to a Cut when it moves to a later panel
              </label>
            )}
            {!story.framesApproved && story.frames.length > 0 && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/50 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
                <p>
                  The AI wrote these frames and nobody has changed them yet. Read them through: are you sure no changes are
                  required? Editing any frame also counts as reviewed.
                </p>
                <button
                  type="button"
                  onClick={() => patchStory({ framesApproved: true })}
                  className="rounded-full bg-amber-300 px-4 py-1.5 text-sm font-semibold text-black"
                >
                  Approve frames
                </button>
              </div>
            )}
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-sm font-medium uppercase tracking-wider text-muted">Frames</h2>
                  <StepModelSelect
                    step="Frames"
                    value={story.stepModels.frames || ""}
                    storyModel={story.aiModel}
                    defaults={defaultModels}
                    onChange={(model) => patchStory({ stepModels: { ...story.stepModels, frames: model || undefined } })}
                  />
                </div>
                <p className="mt-1 text-xs text-muted">
                  {story.frames.length} frames · {totalSeconds}s total · durations must be 4–15s
                </p>
              </div>
              <div className="flex items-center gap-3">
                <PromptStyleSelect
                  value={story.promptStyle}
                  reference={Boolean(story.selectedImageId)}
                  disabled={busy !== null}
                  onChange={(promptStyle) => patchStory({ promptStyle })}
                />
                <H3TipsCheckbox checked={story.h3Tips} disabled={busy !== null} onChange={(h3Tips) => patchStory({ h3Tips })} />
                <IconButton label="Add frame" onClick={addFrame}>
                  {Icons.plus}
                </IconButton>
                {selectedGrid(story) && story.storyType !== "type-1" && (
                  <>
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        story.frames.length === 0 ||
                        window.confirm(
                          "Replace the current frames with one frame per grid panel? This clears the prompts and updates the character looks to match the grid.",
                        )
                      ) {
                        void runGridFrames();
                      }
                    }}
                    disabled={busy !== null}
                    title="One frame per storyboard panel; the AI looks at the grid (needs an image-capable model such as google/gemini-3.7-flash)"
                    className="rounded-full border border-accent px-4 py-2 text-sm text-accent"
                  >
                    {busy === "breakdown" ? "Reading the grid…" : "Frames from grid"}
                  </button>
                  <OtherAiButton
                    onClick={() => {
                      if (
                        story.frames.length === 0 ||
                        window.confirm(
                          "Replace the current frames with one frame per grid panel? This clears the prompts and updates the character looks to match the grid.",
                        )
                      ) {
                        void viaOther(runGridFrames);
                      }
                    }}
                    disabled={busy !== null}
                    label="Frames from grid with another AI tool"
                  />
                  </>
                )}
                {story.analysis?.beats?.length ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        story.frames.length === 0 ||
                        window.confirm("Replace the current frames with the analysis beats? This clears the prompts.")
                      ) {
                        patchStory({ frames: framesFromAnalysis(story.analysis), framesApproved: true, segments: [] });
                      }
                    }}
                    disabled={busy !== null}
                    title="One frame per analysis beat, short beats merged, no AI call"
                    className="rounded-full border border-line px-4 py-2 text-sm"
                  >
                    Use analysis beats
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    if (
                      story.frames.length === 0 ||
                      window.confirm("Break the story into frames again? This replaces the current frames and clears the prompts.")
                    ) {
                      void runBreakdown();
                    }
                  }}
                  disabled={busy !== null || !story.gist.trim()}
                  className="rounded-full border border-line px-4 py-2 text-sm"
                >
                  {busy === "breakdown"
                    ? "Breaking into frames…"
                    : story.frames.length > 0
                      ? "Break into frames again"
                      : "Break into frames"}
                </button>
                <OtherAiButton
                  onClick={() => {
                    if (
                      story.frames.length === 0 ||
                      window.confirm("Break the story into frames again? This replaces the current frames and clears the prompts.")
                    ) {
                      void viaOther(runBreakdown);
                    }
                  }}
                  disabled={busy !== null || !story.gist.trim()}
                  label={story.frames.length > 0 ? "Break into frames again with another AI tool" : "Break into frames with another AI tool"}
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!story.framesApproved) {
                      if (!window.confirm("The AI wrote these frames and they have not been reviewed. Are you sure no changes are required?")) return;
                      patchStory({ framesApproved: true });
                    }
                    goTo("prompts");
                  }}
                  className="rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background"
                >
                  Progress: H3 prompts
                </button>
              </div>
            </div>
            {busy && <p className="mb-4 text-xs text-muted">OpenRouter can take one to two minutes.</p>}

            <div className="mb-2 flex flex-wrap items-center gap-2">
              <CastEditor
                story={story}
                cards={projects.find((item) => item.id === story.projectId)?.characters || []}
                onSave={(rows) => {
                  const current = storyRef.current || story;
                  const patch = applyCast(current, rows);
                  if (
                    "segments" in patch &&
                    current.segments.length > 0 &&
                    !window.confirm("Save the cast? The frames are updated to the new numbers and the current prompts are cleared; earlier prompt sets stay.")
                  ) {
                    return;
                  }
                  // A character picked from the project's cast takes the project's voice (when the story has none yet).
                  const projectNow = projects.find((item) => item.id === current.projectId);
                  const plain = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
                  const fromProject: Record<string, VoiceSample> = {};
                  for (const row of rows) {
                    const sample = projectNow?.voices?.[row.id];
                    const card = projectNow?.characters?.find((item) => item.id === row.id);
                    if (sample && card && plain(card.name) === plain(row.name) && !current.voiceSamples?.[row.id]) {
                      fromProject[row.id] = { ...sample, source: `project cast: ${card.name} · ${sample.source}`.slice(0, 240) };
                    }
                  }
                  if (Object.keys(fromProject).length) {
                    const samples = { ...(current.voiceSamples || {}), ...fromProject };
                    const before = Object.keys(current.voiceSamples || {}).length;
                    Object.assign(patch, {
                      voiceSamples: samples,
                      videoSettings: { ...current.videoSettings, useVoiceSamples: current.videoSettings.useVoiceSamples || before === 0 },
                    });
                  }
                  patchStory(patch);
                }}
              />
            </div>
            {story.characters.length === 0 && <p className="mb-5 text-sm text-muted">No characters in this story yet.</p>}
            {story.characters.length > 0 && (
              <div className="mb-5 grid gap-3 md:grid-cols-2">
                {story.characters.map((character) => (
                  <div key={character.id} className="rounded-xl border border-line bg-card p-4">
                    <div className="mb-2 flex items-center gap-2 text-xs uppercase tracking-wider text-muted">
                      <span>{character.id}</span>
                      <input
                        value={character.name}
                        onChange={(event) =>
                          updateCharacter(character.id, { name: event.target.value })
                        }
                        className="flex-1 bg-transparent text-sm normal-case tracking-normal text-foreground outline-none"
                      />
                    </div>
                    <textarea
                      value={character.look}
                      onChange={(event) =>
                        updateCharacter(character.id, { look: event.target.value })
                      }
                      rows={3}
                      className="w-full resize-y bg-transparent text-sm leading-6 text-muted outline-none"
                    />
                  </div>
                ))}
              </div>
            )}

            {story.frames.length === 0 ? (
              <p className="text-sm text-muted">
                No frames yet. Run Break into frames (AI) or Use analysis beats above, or skip this step: Write H3 prompts on Prompts uses the analysis beats.
              </p>
            ) : (
              <ol className="space-y-4">
                {story.frames.map((frame, index) => (
                  <li key={frame.id} className="rounded-2xl border border-line bg-card p-4">
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted">{index + 1}</span>
                      <input
                        value={frame.title}
                        onChange={(event) => updateFrame(frame.id, { title: event.target.value })}
                        className="min-w-40 flex-1 bg-transparent text-sm font-medium outline-none"
                      />
                      <label className="flex items-center gap-2 text-xs text-muted">
                        Duration
                        <DurationInput
                          value={frame.duration}
                          min={4}
                          max={15}
                          onCommit={(duration) => updateFrame(frame.id, { duration })}
                        />
                      </label>
                      {(() => {
                        const grid = selectedGrid(story)?.grid;
                        if (!grid) return null;
                        const count = grid.rows * grid.cols;
                        return (
                          <>
                            <label className="flex items-center gap-2 text-xs text-muted">
                              Panel
                              <select
                                value={frame.panel ?? ""}
                                onChange={(event) =>
                                  updateFrame(frame.id, {
                                    panel: event.target.value ? Number(event.target.value) : undefined,
                                    panelAuto: undefined,
                                  })
                                }
                                title={frame.panel ? panelPosition(frame.panel, grid.rows, grid.cols) : "No panel"}
                                className="rounded-md border border-line bg-background px-2 py-1 text-foreground"
                              >
                                <option value="">none</option>
                                {Array.from({ length: count }, (_, i) => (
                                  <option key={i + 1} value={i + 1}>
                                    {i + 1} · {panelPosition(i + 1, grid.rows, grid.cols).replace(" panel", "")}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <IconButton
                              label={
                                frame.panel === count
                                  ? "Already the last panel"
                                  : `Next panel (${Math.min(count, (frame.panel ?? (index > 0 ? story.frames[index - 1].panel : undefined) ?? 0) + 1)}), also for the following frames without one`
                              }
                              onClick={() => nextPanel(index)}
                              disabled={frame.panel === count}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-line text-foreground disabled:opacity-40"
                            >
                              {Icons.plus}
                            </IconButton>
                            {index > 0 && (
                              <label className="flex items-center gap-2 text-xs text-muted">
                                Join
                                <select
                                  value={frame.join || "continuous"}
                                  onChange={(event) =>
                                    updateFrame(frame.id, { join: event.target.value === "cut" ? "cut" : "continuous" })
                                  }
                                  title="Cut: a new shot that opens on its panel. Continue: carries on the previous shot."
                                  className="rounded-md border border-line bg-background px-2 py-1 text-foreground"
                                >
                                  <option value="cut">Cut</option>
                                  <option value="continuous">Continue</option>
                                </select>
                              </label>
                            )}
                          </>
                        );
                      })()}
                      {splitFor === frame.id ? (
                        <span className="flex items-center gap-1 text-xs text-muted">
                          Split into
                          {[null, 2, 3, 4].map((parts) => (
                            <button
                              key={parts ?? "auto"}
                              type="button"
                              onClick={() => void (splitOther ? viaOther(() => splitFrame(frame.id, parts)) : splitFrame(frame.id, parts))}
                              title={parts ? `${parts} frames` : "The AI chooses 2 to 4 frames"}
                              className="rounded-full border border-line px-2.5 py-1 text-foreground"
                            >
                              {parts ?? "Auto"}
                            </button>
                          ))}
                          <label
                            className="ml-1 flex items-center gap-1.5"
                            title="Also cut long spoken lines between the new frames, at a natural break (a sentence end, a comma, a breath). The words stay exactly as written, in order; the app checks none is lost or repeated."
                          >
                            <input type="checkbox" checked={splitDialogue} onChange={(event) => setSplitDialogue(event.target.checked)} />
                            Split the dialogue too
                          </label>
                          <label
                            className="ml-1 flex items-center gap-1.5"
                            title="Answer this split with another AI tool: copy the prompt into ChatGPT, Gemini, Claude… and paste its reply back. No API call."
                          >
                            <input type="checkbox" checked={splitOther} onChange={(event) => setSplitOther(event.target.checked)} />
                            with another AI tool
                          </label>
                          <button type="button" onClick={() => setSplitFor(null)} className="px-1.5 py-1">
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setSplitDialogue(false);
                            setSplitFor(frame.id);
                          }}
                          disabled={busy !== null || !frame.summary.trim()}
                          title="Split this frame into consecutive frames with the AI, keeping every spoken line"
                          className="rounded-full border border-line px-3 py-1 text-xs text-foreground disabled:opacity-50"
                        >
                          {busy === "split" ? "Splitting…" : "Split"}
                        </button>
                      )}
                      <IconButton label="Move up" onClick={() => moveFrame(index, -1)}>
                        {Icons.up}
                      </IconButton>
                      <IconButton label="Move down" onClick={() => moveFrame(index, 1)}>
                        {Icons.down}
                      </IconButton>
                      <IconButton label="Remove frame" onClick={() => removeFrame(frame.id)}>
                        {Icons.trash}
                      </IconButton>
                    </div>
                    <textarea
                      value={frame.summary}
                      onChange={(event) => updateFrame(frame.id, { summary: event.target.value })}
                      rows={4}
                      className="w-full resize-y bg-transparent text-sm leading-6 outline-none"
                    />
                    <CameraPicker
                      shot={frame.cameraShot}
                      move={frame.cameraMove}
                      onChange={(next) => updateFrame(frame.id, next)}
                    />
                    {hasManyLocations(story) && (
                      <label className="mt-2 flex items-center gap-2 text-xs text-muted">
                        Location
                        <select
                          value={frameLocationId(story, frame.location)}
                          onChange={(event) => updateFrame(frame.id, { location: event.target.value })}
                          className="rounded-full border border-line bg-background px-2 py-1 text-xs text-foreground"
                        >
                          {allLocations(story).map((location) => (
                            <option key={location.id} value={location.id}>
                              {location.id} · {location.name || "unnamed"}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}

        {step === "prompts" && (
          <section className={story.segments.length > 1 ? "pl-9 md:pl-8" : ""}>
            {/* Numbers at the left edge that jump to each prompt (in Dialogue view too). */}
            <SectionRail
              ids={story.segments.map((segment) => `${dialogueView ? "dialogue" : "prompt"}-${segment.id}`)}
              marked={story.segments.filter((segment) => isReviewed(segment)).map((segment) => `${dialogueView ? "dialogue" : "prompt"}-${segment.id}`)}
            />
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-medium uppercase tracking-wider text-muted">H3 prompts</h2>
                <StepModelSelect
                  step="Prompts"
                  value={story.stepModels.prompts || ""}
                  storyModel={story.aiModel}
                  defaults={defaultModels}
                  onChange={(model) =>
                    story.frames.length > 0
                      ? setPromptModelChoice(model)
                      : patchStory({ stepModels: { ...story.stepModels, prompts: model || undefined } })
                  }
                />
                {promptModelChoice !== null && (
                  <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4"
                    onClick={() => setPromptModelChoice(null)}
                    onKeyDown={(event) => event.key === "Escape" && setPromptModelChoice(null)}
                  >
                    <div
                      role="dialog"
                      aria-modal="true"
                      aria-label="Prompts model change"
                      className="w-full max-w-md space-y-4 rounded-2xl border border-line bg-card p-5 normal-case tracking-normal"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <div>
                        <h3 className="text-base font-medium text-foreground">Prompts model → {promptModelChoice || `Story model (${modelLabel(story.aiModel, defaultModels)})`}</h3>
                        <p className="mt-1 text-sm text-muted">
                          A new story keeps this one&apos;s gist, characters, images and frames, starts with no prompts and no
                          videos, and opens on its Prompts step. This story stays as it is.
                        </p>
                      </div>
                      <div className="flex flex-col gap-2">
                        <button
                          type="button"
                          autoFocus
                          onClick={() => void branchWithPromptModel(promptModelChoice)}
                          className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-background hover:opacity-90"
                        >
                          Create a new story from here
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            patchStory({ stepModels: { ...story.stepModels, prompts: promptModelChoice || undefined } });
                            setPromptModelChoice(null);
                          }}
                          className="rounded-full border border-line px-4 py-2 text-sm text-foreground hover:border-accent"
                        >
                          Update this story only
                        </button>
                        <button
                          type="button"
                          onClick={() => setPromptModelChoice(null)}
                          className="px-4 py-1 text-xs text-muted hover:text-foreground"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  </div>
                )}
                {revisions.length > 0 &&
                  (() => {
                    // One picker instead of a button per set: arrows step through them, the list has them all.
                    const index = revisions.findIndex((revision) => revision.id === activeRevisionId);
                    const open = (target: number) => {
                      const revision = revisions[target];
                      if (!revision || revision.id === activeRevisionId) return;
                      if (hasPromptDrafts && !window.confirm("Drop your unsaved prompt edits and open this prompt set?")) return;
                      setPromptDrafts({});
                      setDurationDrafts({});
                      setSegmentsDraft(null);
                      setDeletedDrafts([]);
                      patchStory({ activeRevisionId: revision.id, segments: revision.segments });
                    };
                    const when = (iso: string) => {
                      const date = new Date(iso);
                      return Number.isNaN(date.getTime())
                        ? ""
                        : date.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
                    };
                    const arrow = "inline-flex h-7 w-7 items-center justify-center rounded-full border border-line text-sm text-muted hover:text-foreground disabled:opacity-30 disabled:hover:text-muted";
                    return (
                      <span className="flex items-center gap-1 normal-case tracking-normal">
                        <button type="button" className={arrow} disabled={index <= 0} onClick={() => open(index - 1)} aria-label="Previous prompt set" title="Previous prompt set">
                          ‹
                        </button>
                        <select
                          value={index}
                          onChange={(event) => open(Number(event.target.value))}
                          aria-label="Prompt set"
                          title="Prompt set"
                          className="h-7 rounded-full border border-line bg-card px-3 text-xs text-foreground"
                        >
                          {revisions
                            .map((revision, number) => (
                              <option key={revision.id} value={number}>
                                {`Set ${number + 1} of ${revisions.length}`}
                                {revision.createdAt ? ` · ${when(revision.createdAt)}` : ""}
                                {revision.language ? ` · ${revision.language}` : ""}
                                {revision.variant ? ` · ${revision.variant}` : ""}
                                {number === revisions.length - 1 ? " · newest" : ""}
                              </option>
                            ))
                            .reverse()}
                        </select>
                        <button
                          type="button"
                          className={arrow}
                          disabled={index >= revisions.length - 1}
                          onClick={() => open(index + 1)}
                          aria-label="Next prompt set"
                          title="Next prompt set"
                        >
                          ›
                        </button>
                      </span>
                    );
                  })()}
                {(() => {
                  const index = revisions.findIndex((revision) => revision.id === activeRevisionId);
                  return index > 0 ? (
                    <span className="text-xs">
                      <PromptDiffLink
                        older={revisions[index - 1].segments}
                        newer={revisions[index].segments}
                        olderLabel={`set ${index}`}
                        newerLabel={`set ${index + 1}`}
                        frames={story.frames}
                      />
                    </span>
                  ) : null;
                })()}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <PromptStyleSelect
                  value={story.promptStyle}
                  reference={Boolean(story.selectedImageId)}
                  disabled={busy !== null}
                  onChange={(promptStyle) => patchStory({ promptStyle })}
                />
                <H3TipsCheckbox checked={story.h3Tips} disabled={busy !== null} onChange={(h3Tips) => patchStory({ h3Tips })} />
                <span className="flex items-center gap-1">
                  <input
                    value={dialogueLanguage}
                    onChange={(event) => setDialogueLanguage(event.target.value)}
                    list="dialogue-languages"
                    aria-label="Dialogue language"
                    className="w-28 rounded-full border border-line bg-background px-3 py-2 text-sm"
                  />
                  <datalist id="dialogue-languages">
                    {["Gujarati", "Hindi", "English", "Marathi", "Tamil", "Telugu", "Bengali", "Punjabi", "Spanish", "French"].map(
                      (language) => (
                        <option key={language} value={language} />
                      ),
                    )}
                  </datalist>
                  <button
                    type="button"
                    onClick={() => void runTranslate()}
                    disabled={busy !== null || story.segments.length === 0 || !dialogueLanguage.trim()}
                    title="New prompt set with only the spoken lines translated; shots, camera and panels stay the same. Render with the same seed to compare."
                    className="rounded-full border border-line px-4 py-2 text-sm"
                  >
                    {busy === "translate" ? "Translating…" : "Language version"}
                  </button>
                  <OtherAiButton
                    onClick={() => void viaOther(runTranslate)}
                    label="Language version with another AI tool"
                    disabled={busy !== null || story.segments.length === 0 || !dialogueLanguage.trim()}
                  />
                </span>
                <button
                  type="button"
                  onClick={() => setUpdateOpen(true)}
                  disabled={busy !== null || story.segments.length === 0}
                  className="rounded-full border border-line px-4 py-2 text-sm"
                >
                  Update with comment
                </button>
                <IconButton
                  label="Export prompts: the current prompt set as one JSON file, to edit in another tool (e.g. an AI chat) and bring back with Import prompts"
                  onClick={() => void exportPromptsFile()}
                  disabled={story.segments.length === 0}
                >
                  {Icons.download}
                </IconButton>
                <label
                  title="Import prompts: a JSON file made with Export prompts (edited elsewhere). Changed prompts and lengths open in Review & save; nothing is saved before that."
                  aria-label="Import prompts"
                  className={`inline-flex h-9 w-9 items-center justify-center rounded-full border border-line text-muted transition-colors ${
                    busy !== null || story.segments.length === 0
                      ? "cursor-not-allowed opacity-50"
                      : "cursor-pointer hover:border-accent hover:text-foreground"
                  }`}
                >
                  <span className="rotate-180">{Icons.download}</span>
                  <input
                    type="file"
                    accept=".json,application/json,text/plain"
                    className="hidden"
                    disabled={busy !== null || story.segments.length === 0}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) void importPromptsFile(file);
                    }}
                  />
                </label>
                {story.segments.length === 0 ? (
                  <button
                    type="button"
                    onClick={runPrompts}
                    disabled={busy !== null || (story.frames.length === 0 && !story.analysis?.beats?.length)}
                    title={
                      story.frames.length === 0
                        ? "No frames yet: one prompt per analysis beat (short beats merged)."
                        : undefined
                    }
                    className="rounded-full border border-line px-4 py-2 text-sm"
                  >
                    {busy === "prompts"
                      ? "Writing H3 prompts…"
                      : story.frames.length === 0
                        ? "Write H3 prompts from beats"
                        : "Write H3 prompts"}
                  </button>
                ) : (
                  <IconButton
                    label={busy === "prompts" ? "Writing H3 prompts" : "Regenerate prompts"}
                    onClick={runPrompts}
                    disabled={busy !== null || story.frames.length === 0}
                  >
                    {Icons.refresh}
                  </IconButton>
                )}
                <OtherAiButton
                  onClick={() => void viaOther(runPrompts)}
                  disabled={
                    busy !== null ||
                    (story.segments.length === 0 ? story.frames.length === 0 && !story.analysis?.beats?.length : story.frames.length === 0)
                  }
                  label={story.segments.length === 0 ? "Write H3 prompts with another AI tool" : "Regenerate prompts with another AI tool"}
                />
                <button
                  type="button"
                  onClick={() => goTo(storySteps(story).includes("export") ? "export" : "review")}
                  disabled={story.segments.length === 0}
                  className="rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background"
                >
                  {storySteps(story).includes("export") ? "Progress: export" : "Progress: review"}
                </button>
              </div>
            </div>
            {importChoice && (
              <div className="mb-4 rounded-xl border border-sky-400/40 bg-sky-400/10 px-4 py-3 text-xs text-sky-100">
                {importChoice.result.cut && (
                  <div className="mb-3 border-b border-sky-400/30 pb-3">
                    <p>
                      {importChoice.name} has {importChoice.result.cut.length} segments (
                      {importChoice.result.cut.reduce((sum, segment) => sum + segment.duration, 0)} s); this prompt set has {story.segments.length}.{" "}
                      {importChoice.result.unknownIds.length} of them ({importChoice.result.unknownIds.join(", ")}) are not in this story, so
                      updating it would skip them. <strong>Import as a new cut</strong> makes a copy of this story with exactly the file&apos;s
                      segments (one frame each, joined by cuts), saved as its prompt set. This story stays as it is.
                    </p>
                    {(() => {
                      const cut = importChoice.result.cut;
                      const named = cut.filter((segment) => segment.imageFile);
                      const matched = named.filter((segment) => cutPicture(segment));
                      return (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <label
                            className="cursor-pointer rounded-full border border-line px-3 py-1 text-foreground hover:border-accent"
                            title="Pick the pictures the file names (its segments' image.file). They are matched by file name; a segment without one starts from the reference image or storyboard, and you can give it a picture later on its prompt block."
                          >
                            {cutPictures.length ? `${cutPictures.length} pictures picked` : "Pick the pictures (optional)"}
                            <input
                              type="file"
                              accept="image/*"
                              multiple
                              className="hidden"
                              onChange={(event) => {
                                setCutPictures(Array.from(event.target.files || []));
                                event.target.value = "";
                              }}
                            />
                          </label>
                          <span className={named.length && matched.length < named.length ? "text-amber-300" : "text-sky-200"}>
                            {named.length
                              ? `${matched.length} of ${named.length} named pictures matched${
                                  matched.length < named.length && cutPictures.length
                                    ? ` (missing: ${named.filter((segment) => !cutPicture(segment)).map((segment) => segment.imageFile).join(", ")})`
                                    : ""
                                }`
                              : "The file names no pictures."}
                          </span>
                          <button
                            type="button"
                            onClick={() => void importAsNewCut()}
                            disabled={busy !== null}
                            className="rounded-full border border-accent bg-accent/20 px-3 py-1 text-foreground hover:bg-accent/30 disabled:opacity-50"
                          >
                            {busy === "import" ? "Importing…" : `Import as a new ${cut.length}-segment cut`}
                          </button>
                        </div>
                      );
                    })()}
                  </div>
                )}
                {importChoice.result.changed > 0 && (
                  <>
                    <p>
                      {importChoice.result.cut ? "Or update only the segments this story has: " : `${importChoice.name}: `}
                      {importChoice.result.changed} {importChoice.result.changed === 1 ? "segment" : "segments"} changed. Where
                      should the changes go? Either way they open in Review & save first.
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={importIntoThisStory}
                        className={`rounded-full px-3 py-1 text-foreground ${
                          importChoice.result.cut ? "border border-line hover:border-accent" : "border border-accent bg-accent/20 hover:bg-accent/30"
                        }`}
                      >
                        Update this story
                      </button>
                      <button
                        type="button"
                        onClick={() => void importIntoCopy()}
                        disabled={busy !== null}
                        title="Makes a copy of this story up to its prompts (pictures included) and opens the changes there. This story stays as it is."
                        className="rounded-full border border-line px-3 py-1 text-foreground hover:border-accent disabled:opacity-50"
                      >
                        Import into a copy
                      </button>
                    </div>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setImportChoice(null)}
                  className="mt-2 px-0 text-muted underline underline-offset-2 hover:text-foreground"
                >
                  Cancel
                </button>
              </div>
            )}
            {importNote && (
              <div
                className={`mb-4 flex items-start justify-between gap-3 rounded-xl border px-4 py-2 text-xs ${
                  importNote.warn ? "border-amber-400/40 bg-amber-400/10 text-amber-200" : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                }`}
              >
                <p>{importNote.text}</p>
                <button type="button" onClick={() => setImportNote(null)} className="shrink-0 text-muted underline underline-offset-2 hover:text-foreground">
                  Close
                </button>
              </div>
            )}
            {story.narrationOutside &&
              (() => {
                // Hand edits (saved or not) that bring the narrator back into the video.
                const shown = (segmentsDraft ?? story.segments).map((segment) => ({ ...segment, prompt: promptDrafts[segment.id] ?? segment.prompt }));
                const numbers = narratorSegments(shown, story.characters);
                if (!numbers.length) return null;
                const unsaved = Object.keys(promptDrafts).length > 0 || segmentsDraft !== null;
                return (
                  <div className="mb-4 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-2 text-xs text-amber-200">
                    Narration added outside, but segment{numbers.length === 1 ? "" : "s"} {numbers.join(", ")}{" "}
                    {numbers.length === 1 ? "has" : "have"} the narrator speaking, so H3 would speak it and move on-screen lips; renders
                    are refused until it is out.{" "}
                    {unsaved ? (
                      "Save your edits, then use Move narrator out (Video › Narration)."
                    ) : (
                      <button type="button" onClick={() => void stripNarrator()} className="underline underline-offset-2 hover:text-foreground">
                        Move narrator out
                      </button>
                    )}
                  </div>
                );
              })()}
            {!story.selectedImageId ? (
              <p className="mb-4 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-2 text-xs text-amber-300">
                No reference image is selected, so prompts are written as text-only T2VA, which the video workflows cannot
                render. Generate and select an image on the Image tab, then write the prompts.
              </p>
            ) : (
              story.segments.length > 0 &&
              // A stray markdown backtick from the model before the first heading does not make it text-only.
              !story.segments.every((segment) => segment.prompt.trimStart().replace(/^`+/, "").startsWith("subject_definitions")) && (
                <p className="mb-4 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-2 text-xs text-amber-300">
                  These prompts were written without a reference image (text-only). Regenerate them to get reference-image
                  prompts for the video.
                </p>
              )
            )}
            {story.selectedImageId &&
              story.segments.length > 0 &&
              activePromptStyle(story) !== story.promptStyle && (
                <p className="mb-4 text-xs text-amber-300">
                  This prompt set is written in the {activePromptStyle(story) === "story-v2" ? "Story V2" : "long-take"} style.
                  Regenerate to write it in the {story.promptStyle === "story-v2" ? "Story V2" : "long-take"} style.
                </p>
              )}
            {story.segments.length === 0 ? (
              <p className="text-sm text-muted">
                No prompts yet. Run Write H3 prompts above. Frames are optional: without them, each analysis beat becomes one segment.
              </p>
            ) : (
              <>
              {!story.promptsReviewed && (
                <div className="needs-review mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/50 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
                  <p>
                    New prompts: make sure to review them in Dialogue view. Check who says each line, that the words are
                    right, and that every line fits its segment.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDialogueView(true);
                        patchStory({ promptsReviewed: true });
                        document.getElementById("dialogue-view")?.scrollIntoView({ behavior: "smooth", block: "start" });
                      }}
                      className="rounded-full bg-amber-300 px-4 py-1.5 text-sm font-semibold text-black"
                    >
                      Review
                    </button>
                    <button
                      type="button"
                      onClick={() => patchStory({ promptsReviewed: true })}
                      className="rounded-full border border-amber-400/60 px-4 py-1.5 text-sm text-amber-200"
                    >
                      Skip
                    </button>
                  </div>
                </div>
              )}
              {/* Stays at the top while scrolling, with the unsaved-edits bar under it. */}
              <div className="sticky top-[calc(var(--nav-h)+var(--story-head-h,8.5rem))] z-20 -mx-2 mb-3 bg-background/95 px-2 py-2 backdrop-blur">
              <label id="dialogue-view" title="Shortcut: Ctrl+Shift+Q" className="flex w-fit items-center gap-2 text-sm text-foreground">
                <input type="checkbox" checked={dialogueView} onChange={(event) => { const on = event.target.checked; switchDialogueView(() => on); }} />
                Dialogue view
                <kbd className="rounded border border-line px-1 text-[10px] text-muted">Ctrl+Shift+Q</kbd>
                <span className="text-xs text-muted">only the spoken lines, to review</span>
              </label>
              {(() => {
                const list = segmentsDraft ?? story.segments;
                const count = list.filter((segment) => segmentEdited(segment) && !deletedDrafts.includes(segment.id) && !isNewSegment(segment)).length;
                const added = list.filter((segment) => isNewSegment(segment)).length;
                const deleted = deletedDrafts.length;
                const moved = movedSegments().size;
                const parts = [
                  count ? `${count} ${count === 1 ? "prompt" : "prompts"} edited` : "",
                  added ? `${added} duplicated` : "",
                  moved ? `${moved} moved` : "",
                  deleted ? `${deleted} deleted` : "",
                ].filter(Boolean);
                return parts.length > 0 ? (
                  <div className="mt-2 shadow-lg flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/60 bg-card px-4 py-2 text-sm">
                    <span>{parts.join(" · ")}, not saved</span>
                    <span className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm("Drop all unsaved prompt edits?")) {
                            setPromptDrafts({});
                            setDurationDrafts({});
                            setSegmentsDraft(null);
                            setDeletedDrafts([]);
                          }
                        }}
                        className="rounded-full border border-line px-3 py-1 text-xs text-muted hover:text-foreground"
                      >
                        Discard
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRerunAfterSave(true);
                          setUpdateFullAfterSave(true);
                          setRerunOverride(null);
                          setPromptReviewOpen(true);
                        }}
                        className="rounded-full bg-accent px-3 py-1 text-xs font-medium text-accent-ink"
                      >
                        Review &amp; save
                      </button>
                    </span>
                  </div>
                ) : null;
              })()}
              </div>
              {promptReviewOpen && editedSegments() && (
                <PromptDiffConfirm
                  older={story.segments}
                  newer={editedSegments() || story.segments}
                  olderLabel="Saved"
                  newerLabel="Your edits"
                  frames={story.frames}
                  busy={promptSaving}
                  onClose={() => {
                    setPromptReviewOpen(false);
                    setSameTakeOverride(null);
                  }}
                  onConfirm={() => void saveEditedPrompts()}
                  extra={(() => {
                    const suggested = rerunRange();
                    if (!suggested) return null;
                    const range = rerunOverride ?? suggested;
                    const count = editedSegments()?.length || story.segments.length;
                    const fullPlan = sameTakePlan(sameTakeOverride);
                    const fullOn = Boolean(rerunAfterSave && fullPlan && !fullPlan.problem && updateFullAfterSave);
                    // Under the re-run: re-render the changed segments in the same take (no new take), when there is one.
                    const fullCheckbox = fullPlan ? (
                      <div className="flex w-full flex-col gap-1 pl-6">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className={`flex items-center gap-2 ${!rerunAfterSave || fullPlan.problem ? "text-muted" : ""}`}>
                            <input
                              type="checkbox"
                              checked={fullOn}
                              disabled={!rerunAfterSave || Boolean(fullPlan.problem)}
                              onChange={(event) => setUpdateFullAfterSave(event.target.checked)}
                            />
                            Re-render segment{fullPlan.numbers.length === 1 ? "" : "s"} in the same take:
                          </label>
                          <SegmentListInput
                            numbers={fullPlan.numbers}
                            count={count}
                            disabled={!rerunAfterSave || !updateFullAfterSave || Boolean(fullPlan.problem)}
                            onCommit={(next) => setSameTakeOverride(next)}
                          />
                          {sameTakeOverride && (
                            <button
                              type="button"
                              onClick={() => setSameTakeOverride(null)}
                              title="Back to the segments worked out from your edits"
                              className="text-xs text-muted underline underline-offset-2 hover:text-foreground"
                            >
                              Reset
                            </button>
                          )}
                        </div>
                        <span className="text-xs text-muted">
                          {fullPlan.problem
                            ? `Not possible for the take finished ${new Date(fullPlan.run.finishedAt || fullPlan.run.createdAt).toLocaleString()}: ${fullPlan.problem}`
                            : `Take finished ${new Date(fullPlan.run.finishedAt || fullPlan.run.createdAt).toLocaleString()} (${engineInfo(fullPlan.run.engine).short} · ${runQualityLabel(fullPlan.run)} · seed ${fullPlan.run.seed}). Its own settings and seed; every other segment is reused. The result is a new take of the same quality; the next fix updates it. Opens the Video step.`}
                        </span>
                      </div>
                    ) : (
                      // No finished take yet: the option stays visible, greyed out, with the reason.
                      <div className="flex w-full flex-col gap-1 pl-6">
                        <label className="flex items-center gap-2 text-muted">
                          <input type="checkbox" checked={false} disabled />
                          Re-render segments in the same take
                        </label>
                        <span className="text-xs text-muted">
                          No finished take of the whole story yet: this needs a finished DEV or FULL take. Make one on the Video step.
                        </span>
                      </div>
                    );
                    return story.selectedImageId ? (
                      <div className="flex flex-wrap items-center gap-2 text-sm text-foreground">
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={rerunAfterSave}
                            onChange={(event) => {
                              setRerunAfterSave(event.target.checked);
                              setUpdateFullAfterSave(event.target.checked);
                            }}
                          />
                          Re-run video for segments
                        </label>
                        <SegmentRangeInput
                          from={range.from}
                          to={range.to}
                          count={count}
                          disabled={!rerunAfterSave || fullOn}
                          onCommit={(next) => setRerunOverride(next.from === suggested.from && next.to === suggested.to ? null : next)}
                        />
                        <span>after saving</span>
                        {rerunOverride && (
                          <button
                            type="button"
                            onClick={() => setRerunOverride(null)}
                            title={`Back to the segments worked out from your edits (${suggested.from === suggested.to ? suggested.from : `${suggested.from}-${suggested.to}`})`}
                            className="text-xs text-muted underline underline-offset-2 hover:text-foreground"
                          >
                            Reset
                          </button>
                        )}
                        {fullCheckbox}
                        {!fullOn && (
                          <span className="w-full text-xs text-muted">
                            Veda Turbo · DEV · Ultra fast. Worked out from your edits (from the segment before the first change);
                            type another range to override, e.g. 3-6, 4 or 5- (to the end). Opens the Video step.
                          </span>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-muted">No reference image selected, so no video re-run after saving.</p>
                    );
                  })()}
                />
              )}
              {(() => {
                const { cards, parts } = promptCards(story);
                return dialogueView ? (
                  <DialogueView
                    segments={segmentsDraft ?? story.segments}
                    deleted={deletedDrafts}
                    frames={story.frames}
                    characters={story.characters}
                    selected={selectedDialogue}
                    onFixTiming={() => void fixDialogueTiming()}
                    onUpdateDurations={(edits, texts) => void updateLineDurations(edits, texts)}
                    fixing={busy === "update"}
                    onToggle={(key) =>
                      setSelectedDialogue((keys) => (keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key]))
                    }
                    fullPrompt={fullPromptIds}
                    onFullPrompt={toggleFullPrompt}
                    renderPrompt={(id) => cards.get(id)}
                    renderParts={(id) => parts.get(id)}
                  />
                ) : (
                  <ol className="space-y-5">{[...cards.values()]}</ol>
                );
              })()}
              </>
            )}
          </section>
        )}

        {step === "export" && (
          <section>
            {(() => {
              const image = story.referenceImages.find((item) => item.id === story.selectedImageId);
              const settings = story.videoSettings;
              const seconds = story.segments.reduce((sum, segment) => sum + segment.duration, 0);
              const loras = settings.loras.filter((lora) => lora.enabled);
              const setIndex = revisions.findIndex((item) => item.id === activeRevisionId);
              const language = [revisions[setIndex]?.language, revisions[setIndex]?.variant].filter(Boolean).join(", ");
              return (
                <div className="space-y-4 rounded-2xl border border-line bg-card p-5">
                  <div>
                    <h2 className="text-sm font-medium uppercase tracking-wider text-muted">Export video file</h2>
                    <p className="mt-1 text-xs text-muted">
                      One file with everything a render needs, the reference image included. Import it to see the details and generate the
                      video, here or on another machine.
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    {image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={imageSrc(image)} alt="Reference image" className="h-20 w-auto rounded-lg border border-line" />
                    ) : (
                      <p className="text-sm text-red-200">No reference image selected. Pick one on the Image step.</p>
                    )}
                    <div className="text-xs leading-5 text-muted">
                      <p>
                        Prompt set {setIndex + 1}
                        {language ? ` (${language})` : ""}: {story.segments.length} segments · {seconds}s
                      </p>
                      <p>
                        {engineInfo(settings.engine).short} · {settings.ultraFast && settings.devMode && isFastEngine(settings.engine) ? "ULTRA FAST" : settings.devMode && settings.devPlus && settings.devTwoPass && isFastEngine(settings.engine) ? `DEV-PLUS ${upscaleLabel(settings.devUpscale)}` : settings.devMode && settings.devTwoPass && isFastEngine(settings.engine) ? `DEV ${upscaleLabel(settings.devUpscale)}` : settings.devMode && settings.devPlus && isFastEngine(settings.engine) ? "DEV+" : settings.devMode ? (settings.devTwoPass && isFastEngine(settings.engine) ? "DEV 2nd pass" : "DEV") : settings.twoPass && isFastEngine(settings.engine) ? `FULL 2P ${settings.twoPass}` : "FULL"} · seed {settings.seed}
                      </p>
                      <p>LoRAs: {loras.length ? loras.map((lora) => `${lora.name} @ ${lora.strength}`).join(", ") : "none"}</p>
                      {image?.grid && <p>Storyboard grid with {image.grid.panels.length} panels, feed: {story.gridFeed}</p>}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={exportVideoFile}
                      disabled={busy !== null || !image || story.segments.length === 0}
                      className="rounded-full bg-accent px-6 py-2.5 text-sm font-semibold text-accent-ink disabled:opacity-50"
                    >
                      {busy === "export" ? "Exporting…" : "Export video file"}
                    </button>
                    <ImportVideoFile onError={setError} projectId={story.projectId} />
                    <button
                      type="button"
                      onClick={() => goTo("review")}
                      className="rounded-full border border-line px-4 py-1.5 text-sm text-muted"
                    >
                      Open Review step
                    </button>
                  </div>
                </div>
              );
            })()}
          </section>
        )}

        {step === "review" && (
          <ReviewView
            story={story}
            onBack={() => goTo(storySteps(story).includes("export") ? "export" : "prompts")}
            onContinue={() => goTo("video")}
          />
        )}

        {step === "video" && (
          <section>
            {(() => {
              const image = story.referenceImages.find((item) => item.id === story.selectedImageId);
              const refPrompts = story.segments.every((segment) =>
                segment.prompt.trimStart().startsWith("subject_definitions"),
              );
              const running = story.videos.some((run) => run.status === "queued" || run.status === "running");
              // Only the segments the test range renders.
              const shownRange = renderRange(story.videoSettings, story.segments.length);
              const totalVideoSeconds = story.segments
                .slice(shownRange.from - 1, shownRange.to)
                .reduce((sum, segment) => sum + segment.duration, 0);
              const settings = story.videoSettings;
              const v2 = settings.engine === "story-v2";
              const fastEngine = isFastEngine(settings.engine) ? settings.engine : null;
              const videoAspect = image?.grid?.panelAspectRatio ?? image?.aspectRatio ?? "16:9";
              const ultra = Boolean(fastEngine) && settings.devMode && settings.ultraFast;
              const devPlus = Boolean(fastEngine) && settings.devMode && Boolean(settings.devPlus) && !ultra;
              const longestSegment = Math.max(0, ...story.segments.map((segment) => segment.duration));
              const fastFit = fastStorySize(videoAspect, settings.devMode, ultra, longestSegment, devPlus);
              const fastCanvas = fastFit.size;
              const twoPass = fastEngine && !settings.devMode && (settings.twoPass === "fast" || settings.twoPass === "sharp") ? settings.twoPass : null;
              const twoPassFit = twoPass ? twoPassSizes(videoAspect, twoPass, longestSegment) : null;
              // DEV 2nd pass: first pass = the DEV canvas, final x1.5 (not with ultra or DEV+).
              const devTwoPass = Boolean(fastEngine) && settings.devMode && Boolean(settings.devTwoPass) && !ultra;
              const devTwoPassFit = devTwoPass ? twoPassSizes(videoAspect, "sharp", longestSegment, fastCanvas, devUpscale(settings.devUpscale)) : null;
              // The time this combination should take (measured per segment), shown on the Generate button.
              const estimate = renderEstimate(
                renderMode({ fastEngine: Boolean(fastEngine), devMode: settings.devMode, ultra, devPlus, devTwoPass, twoPass }),
                shownRange.to - shownRange.from + 1,
                devUpscale(settings.devUpscale),
              );
              const gridLongTake = Boolean(image?.grid) && settings.engine === "long-take";
              // Fast workflows: learn the time from this story's finished runs (same workflow and mode).
              const fastRuns = story.videos.filter(
                (run) =>
                  run.status === "done" &&
                  run.engine === settings.engine &&
                  run.devMode === settings.devMode &&
                  Boolean(run.ultraFast) === ultra &&
                  Boolean(run.devPlus) === devPlus &&
                  (run.twoPass || null) === twoPass &&
                  Boolean(run.devTwoPass) === devTwoPass &&
                  (!devTwoPass || devUpscale(run.devUpscale) === devUpscale(settings.devUpscale)) &&
                  run.finishedAt &&
                  (run.durations?.length || 0) > 0,
              );
              const fastSecondsPerOutput = fastRuns.length
                ? fastRuns.reduce(
                    (sum, run) =>
                      sum +
                      (Date.parse(run.finishedAt) - Date.parse(run.runningSince || run.createdAt)) /
                        1000 /
                        (run.durations || []).reduce((a, b) => a + b, 0),
                    0,
                  ) / fastRuns.length
                : 0;
              const v2Mp = settings.devMode ? settings.v2DevMegapixels : settings.v2Megapixels;
              const v2Steps = settings.devMode ? settings.v2DevSteps : settings.v2Steps;
              const longSegments = story.segments.filter((segment) => segment.duration > STORY_V2_MAX_SEGMENT_SECONDS);
              const timestamped = story.segments
                .filter((segment) => promptTimestamps(segment.prompt).length > 0)
                .map((segment) => segment.id);
              // Measured in the Pipeline: ~44 s of compute per output second at 0.3 MP / 10 steps; scaled by MP x steps.
              const v2Minutes = Math.max(1, Math.round((totalVideoSeconds * 44 * (v2Mp / 0.3) * (v2Steps / 10)) / 60));
              return (
                <>
                  <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-medium uppercase tracking-wider text-muted">Video</h2>
                      <p className="mt-1 text-xs text-muted">
                        Runs the H3 {engineInfo(settings.engine).short} workflow in ComfyUI with the current prompt set ({story.segments.length}{" "}
                        segments · {totalVideoSeconds}s) and the selected reference image.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {story.segments.length > 0 && (
                        <button
                          type="button"
                          onClick={toggleStudio}
                          aria-pressed={studioOpen}
                          title="Each segment's prompt next to its clip: update it with AI, re-run just that segment, pick takes and assemble"
                          className={`rounded-full border px-3 py-1.5 text-xs ${
                            studioOpen ? "border-accent bg-accent/15 text-accent" : "border-line text-muted hover:text-foreground"
                          }`}
                        >
                          {studioOpen ? "Close segment studio" : "Segment studio"}
                        </button>
                      )}
                      {story.videos.some((run) => run.status === "done" && run.video) && (
                        <button
                          type="button"
                          onClick={() => setReviewOpen((open) => !open)}
                          aria-pressed={reviewOpen}
                          title="Watch a take, mark what is wrong at which second, and get a report to give an AI tool"
                          className={`rounded-full border px-3 py-1.5 text-xs ${
                            reviewOpen ? "border-accent bg-accent/15 text-accent" : "border-line text-muted hover:text-foreground"
                          }`}
                        >
                          {reviewOpen ? "Close review" : `Review${(story.reviewNotes || []).some((n) => !n.fixed) ? ` (${(story.reviewNotes || []).filter((n) => !n.fixed).length} open)` : ""}`}
                        </button>
                      )}
                      <ImportVideoFile onError={setError} projectId={story.projectId} />
                    </div>
                  </div>

                  <ImportedDetails story={story} />

                  {reviewOpen && <VideoReview story={story} onChange={(notes) => patchStory({ reviewNotes: notes })} />}

                  {studioOpen && story.segments.length > 0 && (
                    <SegmentStudio
                      story={story}
                      busy={busy}
                      onPreviewUpdate={studioPreviewUpdate}
                      onApplyUpdate={studioApplyUpdate}
                      onRerun={studioRerun}
                      onPick={pickSegmentTake}
                      onAssemble={assembleSegments}
                      onVoiceFromLine={voiceFromLine}
                      voiceWorking={voiceWorking}
                    />
                  )}

                  {(() => {
                    // Cast check: where this story's cast differs from its project's character cards (lib/project-cast.ts).
                    const castProject = projects.find((item) => item.id === story.projectId);
                    const issues = castCheck(story, castProject);
                    if (!castProject || !issues.length) return null;
                    const serious = issues.filter((issue) => issue.kind !== "no-sheet");
                    return (
                      <details className="mb-6" open={serious.length > 0 || undefined}>
                        <summary className="cursor-pointer text-xs uppercase tracking-wider text-muted hover:text-foreground">
                          Cast check · {serious.length ? `${serious.length} to look at` : "ok"}
                          {issues.length > serious.length ? ` · ${issues.length - serious.length} without a sheet` : ""}
                        </summary>
                        <ul className="mt-3 space-y-1 text-xs">
                          {issues.map((issue) => {
                            const card = (castProject.characters || []).find((item) => item.id === issue.characterId);
                            return (
                              <li key={`${issue.characterId}-${issue.kind}`} className="flex flex-wrap items-center gap-2">
                                <span className={issue.kind === "no-sheet" ? "text-muted" : "text-amber-300"}>
                                  <span className="font-mono">{issue.characterId}</span> {issue.name} {issue.text}
                                </span>
                                {issue.fix === "look" && card && (
                                  <button
                                    type="button"
                                    onClick={() => patchStory({ characters: story.characters.map((item) => (item.id === issue.characterId ? { ...item, look: card.look } : item)) })}
                                    title={card.look}
                                    className="rounded-full border border-line px-2.5 py-0.5 text-foreground hover:border-accent"
                                  >
                                    Use the project&apos;s look
                                  </button>
                                )}
                                {issue.fix === "voice" && card && castProject.voices?.[card.id] && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const voice = castProject.voices![card.id];
                                      setVoiceSample(issue.characterId, { ...voice, source: `project cast: ${card.name} · ${voice.source}`.slice(0, 240) });
                                    }}
                                    className="rounded-full border border-line px-2.5 py-0.5 text-foreground hover:border-accent"
                                  >
                                    Use the project&apos;s voice
                                  </button>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                        <p className="mt-2 text-xs text-muted">Sheets, voices and auto voice are on the project&apos;s Characters panel (home page).</p>
                      </details>
                    );
                  })()}

                  {story.characters.length > 0 && (
                    <details className="mb-6" open={Object.keys(story.voiceSamples || {}).length > 0 || undefined}>
                      <summary className="cursor-pointer text-xs uppercase tracking-wider text-muted hover:text-foreground">
                        More · voice samples{Object.keys(story.voiceSamples || {}).length ? ` (${Object.keys(story.voiceSamples || {}).length})` : ""}
                      </summary>
                      <div className="mt-3">
                        <VoiceSamples
                          story={story}
                          separate={voiceSeparate}
                          onSeparate={setVoiceSeparate}
                          onUpload={voiceFromUpload}
                          onRemove={(characterId) => setVoiceSample(characterId, null)}
                          onToggle={(on) => updateVideoSettings({ useVoiceSamples: on })}
                          working={voiceWorking}
                        />
                      </div>
                    </details>
                  )}

                  {!story.imported && story.segments.length > 0 && <NarrationPanel story={story} onStrip={stripNarrator} onOutside={(on) => patchStory({ narrationOutside: on })} />}

                  {/* Side by side only when both halves have room (narrow windows stack them). */}
                  <div className={`mb-6 grid gap-5 ${videoFormOpen ? "xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" : ""}`}>
                    <div id="generate-video" className={`scroll-mt-24 rounded-2xl border border-line bg-card ${videoFormOpen ? "space-y-4 p-4" : "px-4 py-2.5"}`}>
                      <button
                        type="button"
                        onClick={() => setVideoFormOpen((open) => !open)}
                        aria-expanded={videoFormOpen}
                        className="flex w-full items-center gap-2 text-left text-xs uppercase tracking-wider text-muted hover:text-foreground"
                      >
                        <span className={`inline-block transition-transform ${videoFormOpen ? "rotate-90" : ""}`}>▸</span>
                        Generate video
                        {!videoFormOpen && (
                          <span className="min-w-0 flex-1 truncate normal-case tracking-normal text-muted/80">
                            {(() => {
                              const range = renderRange(settings, story.segments.length);
                              const only = range.from > 1 || range.to < story.segments.length;
                              return [
                                engineInfo(settings.engine).short,
                                ultra ? "ULTRA FAST" : devPlus && devTwoPass ? `DEV-PLUS ${upscaleLabel(settings.devUpscale)}` : devTwoPass ? `DEV ${upscaleLabel(settings.devUpscale)}` : devPlus ? "DEV+" : settings.devMode ? (devTwoPass ? "DEV 2nd pass" : "DEV") : twoPass ? `FULL 2P ${twoPass}` : "FULL",
                                only ? `segments ${range.from}-${range.to} of ${story.segments.length}` : `${story.segments.length} segments`,
                                settings.aspectRatio && (fastEngine || v2) ? settings.aspectRatio.split(" ")[0] : "",
                                pendingShort ? `Short: ${pendingShort.title}` : "",
                                `seed ${settings.seed}`,
                                running ? "a video is running" : "",
                              ]
                                .filter(Boolean)
                                .join(" · ");
                            })()}
                          </span>
                        )}
                      </button>
                      {videoFormOpen && (
                      <>
                      {pendingShort && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-400/50 bg-sky-400/10 px-3 py-2 text-sm text-sky-200">
                          <p>
                            Short <b>{pendingShort.title}</b>: segments {pendingShort.from === pendingShort.to ? pendingShort.from : `${pendingShort.from}–${pendingShort.to}`} in
                            portrait 9:16. Pick the workflow and quality below, then Generate video. After it is queued, the range and shape go
                            back to what they were; the Shorts panel lists it with <b>Make Short</b>.
                          </p>
                          <button
                            type="button"
                            onClick={() => endShortRender(pendingShort)}
                            className="rounded-full border border-current px-3 py-1 text-xs"
                          >
                            Back to the full story
                          </button>
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-3">
                        {image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={imageSrc(image)} alt="Reference image" className="h-20 w-auto max-w-full rounded-lg border border-line object-contain" />
                        ) : (
                          <p className="text-sm text-red-200">No reference image selected. Pick one on the Image step.</p>
                        )}
                        <div className="min-w-[12rem] flex-1 text-xs leading-5 text-muted">
                          <p>{story.segments.length} segments: {story.segments.map((segment) => `${segment.duration}s`).join(" · ")}</p>
                          {!refPrompts && story.segments.length > 0 && (
                            <p className="text-amber-300">
                              These prompts are not in the reference-image format. Regenerate them on the Prompts step.
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-end gap-4 text-xs text-muted">
                        <label className="flex flex-col gap-1">
                          Workflow
                          <select
                            value={settings.engine}
                            onChange={(event) => updateVideoSettings({ engine: event.target.value as typeof settings.engine })}
                            className="rounded-md border border-line bg-background px-2 py-1 text-sm text-foreground"
                          >
                            <optgroup label="Recommended">
                              {VIDEO_ENGINES.filter((engine) => MAIN_ENGINES.includes(engine.id)).map((engine) => (
                                <option key={engine.id} value={engine.id}>
                                  {engine.label}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label="Experimental">
                              {VIDEO_ENGINES.filter((engine) => !MAIN_ENGINES.includes(engine.id)).map((engine) => (
                                <option key={engine.id} value={engine.id}>
                                  {engine.label}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                        </label>
                      </div>
                      {fastEngine && fastFit.reduced && (
                        <p className="text-xs text-amber-300">
                          FULL renders at {fastCanvas.width}×{fastCanvas.height} instead of the usual 1.03 MP: the {longestSegment}s segment would
                          not fit in the GPU&apos;s memory and the render would stall. Shorter segments allow a larger picture.
                        </p>
                      )}
                      {gridLongTake && (
                        <p className="text-xs text-amber-300">
                          The reference is a storyboard grid: pick Veda Turbo, Singularity Veda, Sage SLA or Story V2. The long take cannot cut
                          between panels.
                        </p>
                      )}
                      {v2 && timestamped.length > 0 && (
                        <p className="text-xs text-amber-300">
                          These prompts use long-take timestamps ({timestamped.join(", ")}). Story V2 is proven only with
                          timestamp-free prompts: switch the prompt style to Story V2 on the Prompts step and regenerate.
                        </p>
                      )}
                      {settings.engine === "long-take" && refPrompts && story.segments.length > 0 && timestamped.length === 0 && (
                        <p className="text-xs text-amber-300">
                          These prompts are written in the Story V2 style (no timestamps); the long take expects timestamped
                          continuation segments.
                        </p>
                      )}
                      {v2 && longSegments.length > 0 && story.storyType !== "type-1" && (
                        <p className="text-xs text-amber-300">
                          Story V2 is proven with segments of {STORY_V2_MAX_SEGMENT_SECONDS}s or less;{" "}
                          {longSegments.map((segment) => `${segment.id} (${segment.duration}s)`).join(", ")} may drift.
                        </p>
                      )}

                      <div className="flex flex-wrap items-end gap-4 text-xs text-muted">
                        <label className="flex flex-wrap items-center gap-x-2 text-sm text-foreground">
                          <input
                            type="checkbox"
                            checked={story.videoSettings.devMode}
                            onChange={(event) => updateVideoSettings({ devMode: event.target.checked })}
                          />
                          <span className="whitespace-nowrap">DEV MODE</span>
                          <span className="text-xs text-muted">
                            {fastEngine
                              ? devTwoPassFit
                                ? `DEV 2nd pass · ${devTwoPassFit.first.width}×${devTwoPassFit.first.height} -> ${devTwoPassFit.final.width}×${devTwoPassFit.final.height} · ${FAST_ENGINE_STEPS[fastEngine]} steps + x${upscaleLabel(settings.devUpscale)} latent refine${devTwoPassFit.tiles ? ` · ${devTwoPassFit.tiles} tiles` : ""}`
                                : twoPassFit
                                ? `full · ${twoPassFit.first.width}×${twoPassFit.first.height} -> ${twoPassFit.final.width}×${twoPassFit.final.height} · ${FAST_ENGINE_STEPS[fastEngine]} steps + x1.5 latent refine${twoPassFit.tiles ? ` · ${twoPassFit.tiles} tiles` : ""}`
                                : `${ultra ? "preview" : devPlus ? "draft+ (for 1080p fast)" : settings.devMode ? "draft" : "full"} · ${fastCanvas.width}×${fastCanvas.height} · ${ultra ? ULTRA_STEPS[fastEngine] : FAST_ENGINE_STEPS[fastEngine]} steps · single pass`
                              : v2
                              ? `${settings.devMode ? "draft" : "full"} · ${v2Mp} MP · ${v2Steps} steps · x1.25 refine`
                              : settings.devMode
                                ? "fast draft · 0.47 MP · 10 steps"
                                : "final · 0.8 MP · 16 steps · RTX VSR"}
                          </span>
                        </label>
                        {fastEngine && settings.devMode && (
                          <label
                            className="flex items-center gap-2 text-sm text-foreground"
                            title="For trying out a story: a much smaller picture and fewer steps. Rough look and lip-sync. Turn it off for the real render."
                          >
                            <input
                              type="checkbox"
                              checked={settings.ultraFast}
                              onChange={(event) => updateVideoSettings({ ultraFast: event.target.checked, ...(event.target.checked ? { devTwoPass: false } : {}) })}
                            />
                            <span className="whitespace-nowrap">ULTRA FAST</span>
                          </label>
                        )}
                        {fastEngine && settings.devMode && (
                          <label
                            className="flex items-center gap-2 text-sm text-foreground"
                            title="DEV+: a larger draft (about 0.74 MP, 1152x640 at 16:9). Review and fix it, then make the final with 1080p fast: the finish keeps the approved take exactly, so no FULL re-roll (no new duplicates)."
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(settings.devPlus)}
                              onChange={(event) => updateVideoSettings({ devPlus: event.target.checked, ...(event.target.checked ? { ultraFast: false } : {}) })}
                            />
                            <span className="whitespace-nowrap">DEV+</span>
                          </label>
                        )}
                        {fastEngine && settings.devMode && (
                          <label
                            className="flex items-center gap-2 text-sm text-foreground"
                            title="DEV 2nd pass: the render node upscales the DEV canvas (or DEV+ canvas) x1.5 with the H3 latent upscaler and refines it. Sharper, about 3x the DEV time. Not with ultra."
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(settings.devTwoPass)}
                              onChange={(event) => updateVideoSettings({ devTwoPass: event.target.checked, ...(event.target.checked ? { ultraFast: false } : {}) })}
                            />
                            <span className="whitespace-nowrap">2nd pass</span>
                            <select
                              className="rounded border border-border bg-background px-1 py-0.5 text-xs"
                              title="2nd pass upscale factor. From DEV 960x544: 1.5x = 1440x816 (default), 1.7x = 1632x928 (about +24% time), 2x = 1920x1088 (about +64% time). A larger factor gives finer detail but drifts a little more from the DEV take."
                              value={upscaleLabel(settings.devUpscale)}
                              onChange={(event) => updateVideoSettings({ devUpscale: Number(event.target.value) })}
                            >
                              {DEV_UPSCALES.map((scale) => (
                                <option key={scale} value={String(scale)}>
                                  x{scale}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        {fastEngine && !settings.devMode && (
                          <label
                            className="flex items-center gap-2 text-sm text-foreground"
                            title="2-pass: the render node's second pass (H3 latent upscaler x1.5 + a short refine). Fast = the first pass at a smaller canvas, same final size as FULL, quicker. Sharp = the first pass at FULL size, the final x1.5 (about 2016x1152 at 16:9), slower."
                          >
                            <span className="whitespace-nowrap">2-PASS</span>
                            <select
                              className="rounded border border-border bg-background px-1 py-0.5 text-xs"
                              value={settings.twoPass || ""}
                              onChange={(event) => updateVideoSettings({ twoPass: event.target.value as "" | "fast" | "sharp" })}
                            >
                              <option value="">off</option>
                              <option value="fast">fast (same size)</option>
                              <option value="sharp">sharp (x1.5)</option>
                            </select>
                          </label>
                        )}
                        {v2 && (
                          <>
                            <label className="flex flex-col gap-1">
                              {settings.devMode ? "DEV" : "FULL"} megapixels
                              <input
                                type="number"
                                min={0.1}
                                max={2}
                                step={0.1}
                                value={v2Mp}
                                onChange={(event) => {
                                  const next = Math.round(Number(event.target.value) * 10) / 10;
                                  if (!Number.isFinite(next) || next <= 0) return;
                                  updateVideoSettings(settings.devMode ? { v2DevMegapixels: next } : { v2Megapixels: next });
                                }}
                                className="w-20 rounded-md border border-line bg-background px-2 py-1 text-foreground"
                              />
                            </label>
                            <label className="flex flex-col gap-1">
                              {settings.devMode ? "DEV" : "FULL"} steps
                              <input
                                type="number"
                                min={4}
                                max={60}
                                value={v2Steps}
                                onChange={(event) => {
                                  const next = Math.round(Number(event.target.value));
                                  if (!Number.isFinite(next) || next < 1) return;
                                  updateVideoSettings(settings.devMode ? { v2DevSteps: next } : { v2Steps: next });
                                }}
                                className="w-16 rounded-md border border-line bg-background px-2 py-1 text-foreground"
                              />
                            </label>
                          </>
                        )}
                        <label className="flex flex-col gap-1">
                          LoRAs
                          <button
                            type="button"
                            onClick={() => setLoraOpen(true)}
                            title={
                              settings.loras.filter((lora) => lora.enabled).map((lora) => `${lora.name} @ ${lora.strength}`).join("\n") ||
                              "No enhancement LoRAs"
                            }
                            className="rounded-md border border-line bg-background px-2 py-1 text-sm text-foreground"
                          >
                            {settings.loras.filter((lora) => lora.enabled).length
                              ? `${settings.loras.filter((lora) => lora.enabled).length} on`
                              : "none"}{" "}
                            · edit
                          </button>
                        </label>
                        <label
                          className="flex flex-col gap-1"
                          title="Test mode: render only some segments, e.g. 3-6 (off = all)."
                        >
                          <span className="flex items-center gap-1">
                            <input
                              type="checkbox"
                              checked={settings.onlyFirst > 0 || settings.onlyFrom > 1}
                              onChange={(event) =>
                                updateVideoSettings(
                                  event.target.checked
                                    ? { onlyFrom: 1, onlyFirst: Math.min(2, story.segments.length || 2) }
                                    : { onlyFrom: 0, onlyFirst: 0 },
                                )
                              }
                            />
                            Only segments
                          </span>
                          <SegmentRangeInput
                            from={shownRange.from}
                            to={shownRange.to}
                            count={story.segments.length}
                            disabled={settings.onlyFirst === 0 && settings.onlyFrom <= 1}
                            onCommit={(range) => updateVideoSettings({ onlyFrom: range.from, onlyFirst: range.to })}
                          />
                        </label>
                        <label
                          className="flex flex-col gap-1"
                          title="The video's shape. The pictures are references, not first frames, so H3 frames each shot anew for it: Portrait 9:16 for Shorts / Reels. Takes keep their own shape for Sharp and re-renders."
                        >
                          Video shape
                          <select
                            value={fastEngine || v2 ? settings.aspectRatio || "" : ""}
                            disabled={!(fastEngine || v2)}
                            onChange={(event) => updateVideoSettings({ aspectRatio: event.target.value || undefined })}
                            className={`max-w-52 rounded-md border bg-background px-2 py-1 text-foreground disabled:opacity-50 ${
                              settings.aspectRatio && (fastEngine || v2) ? "border-sky-400/60" : "border-line"
                            }`}
                          >
                            <option value="">
                              Picture&apos;s ({(image?.grid?.panelAspectRatio || image?.aspectRatio || "16:9").split(" ")[0]})
                            </option>
                            <option value="16:9 (Widescreen)">Landscape 16:9</option>
                            <option value="9:16 (Portrait Widescreen)">Portrait 9:16 (Shorts)</option>
                          </select>
                        </label>
                        <label className="flex flex-col gap-1">
                          Seed
                          <input
                            type="number"
                            min={0}
                            value={story.videoSettings.seed}
                            onChange={(event) => {
                              const next = Number(event.target.value);
                              if (Number.isFinite(next)) updateVideoSettings({ seed: Math.max(0, Math.floor(next)) });
                            }}
                            className="w-44 rounded-md border border-line bg-background px-2 py-1 text-foreground"
                          />
                        </label>
                        <label
                          className="flex flex-col gap-1"
                          title="First-pass sampler (KSamplerSelect) for new videos, to experiment with. The workflows use euler; the list is what ComfyUI offers. Each video records the sampler it used."
                        >
                          Sampler
                          <select
                            value={settings.sampler || ""}
                            onChange={(event) => updateVideoSettings({ sampler: event.target.value || undefined })}
                            className={`max-w-48 rounded-md border bg-background px-2 py-1 text-foreground ${
                              settings.sampler ? "border-sky-400/60" : "border-line"
                            }`}
                          >
                            <option value="">Workflow&apos;s own (euler)</option>
                            {settings.sampler && !(samplerOptions?.samplers || []).includes(settings.sampler) && (
                              <option value={settings.sampler}>{settings.sampler}</option>
                            )}
                            {(samplerOptions?.samplers || []).map((name) => (
                              <option key={name} value={name}>
                                {name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label
                          className="flex flex-col gap-1"
                          title="First-pass scheduler (BasicScheduler: how the noise levels are spaced over the steps) for new videos, to experiment with. The workflows use beta; the list is what ComfyUI offers. Each video records the scheduler it used."
                        >
                          Scheduler
                          <select
                            value={settings.scheduler || ""}
                            onChange={(event) => updateVideoSettings({ scheduler: event.target.value || undefined })}
                            className={`max-w-48 rounded-md border bg-background px-2 py-1 text-foreground ${
                              settings.scheduler ? "border-sky-400/60" : "border-line"
                            }`}
                          >
                            <option value="">Workflow&apos;s own (beta)</option>
                            {settings.scheduler && !(samplerOptions?.schedulers || []).includes(settings.scheduler) && (
                              <option value={settings.scheduler}>{settings.scheduler}</option>
                            )}
                            {(samplerOptions?.schedulers || []).map((name) => (
                              <option key={name} value={name}>
                                {name}
                              </option>
                            ))}
                          </select>
                        </label>
                        {isFastOrV2(settings.engine) && (
                          <label
                            className="flex flex-col gap-1"
                            title="Start this take with the last segments of another story (usually the previous one): they are rendered first, then this story's segments, in the same take, so the workflow joins them like any two segments (same engine, quality, seed and LoRAs). Each keeps the picture its own story gives it."
                          >
                            Start from
                            <span className="flex items-center gap-1">
                              <select
                                value={settings.startFrom?.storyId || ""}
                                onChange={(event) => {
                                  const picked = (projectStories || []).find((item) => item.id === event.target.value);
                                  updateVideoSettings({
                                    startFrom: picked
                                      ? { storyId: picked.id, code: picked.code, title: picked.title, segments: settings.startFrom?.segments || 1 }
                                      : undefined,
                                  });
                                }}
                                className="max-w-48 rounded-md border border-line bg-background px-2 py-1 text-foreground"
                              >
                                <option value="">no other story</option>
                                {settings.startFrom && !(projectStories || []).some((item) => item.id === settings.startFrom?.storyId) && (
                                  <option value={settings.startFrom.storyId}>
                                    #{settings.startFrom.code} {settings.startFrom.title}
                                  </option>
                                )}
                                {(projectStories || []).map((item) => (
                                  <option key={item.id} value={item.id}>
                                    #{item.code} {item.title}
                                  </option>
                                ))}
                              </select>
                              {settings.startFrom && (
                                <>
                                  <span className="text-muted">last</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={20}
                                    value={settings.startFrom.segments}
                                    onChange={(event) =>
                                      settings.startFrom &&
                                      updateVideoSettings({
                                        startFrom: {
                                          ...settings.startFrom,
                                          segments: Math.min(20, Math.max(1, Math.floor(Number(event.target.value) || 1))),
                                        },
                                      })
                                    }
                                    className="w-14 rounded-md border border-line bg-background px-2 py-1 text-foreground"
                                  />
                                  <span className="text-muted">segments</span>
                                </>
                              )}
                            </span>
                          </label>
                        )}
                        {isFastOrV2(settings.engine) && (
                          <label
                            className="flex flex-col gap-1"
                            title="Render the next story's first segments right after this story's, in the same take: the workflow joins them like any two segments (same engine, quality, seed and LoRAs). Each keeps the picture its own story gives it."
                          >
                            Continue into
                            <span className="flex items-center gap-1">
                              <select
                                value={settings.continueInto?.storyId || ""}
                                onChange={(event) => {
                                  const picked = (projectStories || []).find((item) => item.id === event.target.value);
                                  updateVideoSettings({
                                    continueInto: picked
                                      ? { storyId: picked.id, code: picked.code, title: picked.title, segments: settings.continueInto?.segments || 1 }
                                      : undefined,
                                  });
                                }}
                                className="max-w-48 rounded-md border border-line bg-background px-2 py-1 text-foreground"
                              >
                                <option value="">no other story</option>
                                {settings.continueInto && !(projectStories || []).some((item) => item.id === settings.continueInto?.storyId) && (
                                  <option value={settings.continueInto.storyId}>
                                    #{settings.continueInto.code} {settings.continueInto.title}
                                  </option>
                                )}
                                {(projectStories || []).map((item) => (
                                  <option key={item.id} value={item.id}>
                                    #{item.code} {item.title}
                                  </option>
                                ))}
                              </select>
                              {settings.continueInto && (
                                <>
                                  <span className="text-muted">first</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={20}
                                    value={settings.continueInto.segments}
                                    onChange={(event) =>
                                      settings.continueInto &&
                                      updateVideoSettings({
                                        continueInto: {
                                          ...settings.continueInto,
                                          segments: Math.min(20, Math.max(1, Math.floor(Number(event.target.value) || 1))),
                                        },
                                      })
                                    }
                                    className="w-14 rounded-md border border-line bg-background px-2 py-1 text-foreground"
                                  />
                                  <span className="text-muted">segments</span>
                                </>
                              )}
                            </span>
                          </label>
                        )}
                        <button
                          type="button"
                          onClick={() => updateVideoSettings({ seed: Math.floor(Math.random() * 2 ** 48) })}
                          className="rounded-full border border-line px-3 py-1 text-foreground"
                        >
                          New seed
                        </button>
                        {(() => {
                          // The project's seed, when it has one and this story uses another.
                          const projectSeed = projects.find((item) => item.id === story.projectId)?.videoSeed;
                          return projectSeed !== undefined && projectSeed !== story.videoSettings.seed ? (
                            <button
                              type="button"
                              onClick={() => updateVideoSettings({ seed: projectSeed })}
                              title="The video seed set on this story's project"
                              className="rounded-full border border-line px-3 py-1 text-foreground hover:border-accent"
                            >
                              Use project seed ({projectSeed})
                            </button>
                          ) : null;
                        })()}
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            // A new take: the one floating from before closes.
                            closePictureInPicture();
                            void generateFromPanel();
                          }}
                          disabled={busy !== null || !image || story.segments.length === 0 || gridLongTake}
                          className="rounded-full bg-accent px-6 py-2.5 text-sm font-semibold text-accent-ink disabled:opacity-50"
                        >
                          {busy === "video"
                            ? "Sending to ComfyUI…"
                            : `${running ? "Queue another video" : "Generate video"}${estimate ? ` · ${estimate}` : ""}`}
                        </button>
                        <p className="text-xs text-muted">
                          {fastEngine
                            ? fastSecondsPerOutput > 0
                              ? `About ${Math.max(1, Math.round((totalVideoSeconds * fastSecondsPerOutput) / 60))} min, from ${fastRuns.length} earlier run${fastRuns.length > 1 ? "s" : ""} of this workflow in this story.`
                              : "No timing measured yet for this workflow here; the first run sets the estimate."
                            : v2
                            ? `About ${v2Minutes} min at these settings. A different MP or step count gives a different take.`
                            : story.videoSettings.devMode
                              ? "A draft takes about 11–14 min."
                              : "A final takes about 29 min."}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 text-sm text-foreground">
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={settings.notifySound}
                            onChange={(event) => updateVideoSettings({ notifySound: event.target.checked })}
                          />
                          Play a sound when done
                        </label>
                        <label
                          className="flex items-center gap-2"
                          title="When a take finishes, a local vision model reads four of its frames for visible faults. Its report shows under the take."
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(settings.autoCheckModel)}
                            onChange={(event) => updateVideoSettings({ autoCheckModel: event.target.checked ? DEFAULT_VLM_MODEL : "" })}
                          />
                          Check each finished take
                        </label>
                        {settings.autoCheckModel && (
                          <select
                            className="rounded border border-border bg-background px-2 py-1 text-xs text-foreground"
                            value={settings.autoCheckModel}
                            onChange={(event) => updateVideoSettings({ autoCheckModel: event.target.value })}
                          >
                            {VLM_MODELS.map((model) => (
                              <option key={model.id} value={model.id}>
                                {model.label}
                              </option>
                            ))}
                          </select>
                        )}
                        <label
                          className="flex items-center gap-2"
                          title="Each take (Veda Turbo, Singularity Veda, Sage SLA, Story V2) renders into a folder of its own, so later you can re-render only some of its segments and reuse the rest (Re-render segments on the take). About 50 MB per DEV take, 110 MB per FULL take of ~75 s; deleting the take deletes its folder."
                        >
                          <input
                            type="checkbox"
                            checked={settings.keepTakeSegments !== false}
                            onChange={(event) => updateVideoSettings({ keepTakeSegments: event.target.checked })}
                          />
                          Keep each take&apos;s segments
                        </label>
                        {story.videoSettings.devMode && (
                          <label
                            className="flex items-center gap-2"
                            title="When a new DEV take is done, Open-H3 Regenerate refines it to 720p (1280 wide), segment by segment, and joins it into one video with the take's sound: the same take you approve in DEV (poses, framing, lip sync), with re-drawn faces, eyes and fabric. About half a minute per second of video (5 s segment in 2:15). The result shows under the take as Finish."
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(settings.autoFinish720)}
                              onChange={(event) => updateVideoSettings({ autoFinish720: event.target.checked })}
                            />
                            DEV + Open-H3 Regenerate when done:
                            <select
                              className="rounded border border-zinc-300 bg-white px-1 py-0.5 text-xs dark:border-zinc-600 dark:bg-zinc-900"
                              value={settings.autoFinishSize || "720p"}
                              onChange={(event) =>
                                updateVideoSettings({ autoFinishSize: event.target.value === "1080p-vsr" ? "1080p-vsr" : "720p" })
                              }
                              title="720p: Regenerate only. 1080p fast: the same 720p Regenerate, then RTX Video Super Resolution scales each segment to 1080p (about 5 s more per segment)."
                            >
                              <option value="720p">720p</option>
                              <option value="1080p-vsr">1080p fast (720p + RTX VSR)</option>
                            </select>
                          </label>
                        )}
                        <label className="flex items-center gap-2" title="When a new video is done, the Video step opens and it plays (keep this story open)">
                          <input
                            type="checkbox"
                            checked={settings.autoPlay}
                            onChange={(event) => updateVideoSettings({ autoPlay: event.target.checked })}
                          />
                          Auto-play
                        </label>
                        <label
                          className="flex items-center gap-2"
                          title="When a new video is done, it plays in picture in picture, so you can watch it on the Prompts step. Browsers often want a click first: then the next click or key press anywhere opens it."
                        >
                          <input
                            type="checkbox"
                            checked={settings.autoPlayPip}
                            onChange={(event) => updateVideoSettings({ autoPlayPip: event.target.checked })}
                          />
                          Auto-play in picture in picture
                        </label>
                        <label
                          className="flex items-center gap-2"
                          title="For new videos (like Auto-play): when such a video is done and nothing else here is in progress, a 60 s countdown you can cancel, then this computer hibernates. It waits while ComfyUI has other jobs. Keep this page open. Each video in progress has its own tick on its card."
                        >
                          <input type="checkbox" checked={hibernateTick} onChange={(event) => tickHibernate(event.target.checked)} />
                          Hibernate this machine when done
                        </label>
                      </div>
                      </>
                      )}
                    </div>

                    <div>
                      {story.videos.filter((run) => run.video).length > 1 && (
                        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted">
                          <button
                            type="button"
                            onClick={() => {
                              setCompareMode((on) => !on);
                              setComparePick([]);
                              setCompareAudio(0);
                            }}
                            className={`rounded-full px-3 py-1 ${compareMode ? "bg-accent text-accent-ink" : "border border-line"}`}
                          >
                            {compareMode ? "Cancel compare" : "Compare"}
                          </button>
                          {compareMode && (
                            <>
                              <span>
                                {comparePick.length} of 2–4 picked
                                {comparePick.length ? ` (${comparePick.map((_, index) => "ABCD"[index]).join(", ")})` : ""}
                              </span>
                              {comparePick.length > 1 && (
                                <label className="flex items-center gap-1">
                                  audio from
                                  <select
                                    value={Math.min(compareAudio, comparePick.length - 1)}
                                    onChange={(event) => setCompareAudio(Number(event.target.value))}
                                    className="rounded-md border border-line bg-background px-1 py-0.5 text-foreground"
                                  >
                                    {comparePick.map((_, index) => (
                                      <option key={index} value={index}>
                                        {"ABCD"[index]}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                              <button
                                type="button"
                                onClick={() => void createComparison()}
                                disabled={comparePick.length < 2 || busy !== null}
                                className="rounded-full bg-foreground px-3 py-1 font-medium text-background"
                              >
                                {busy === "compare" ? "Stitching…" : "Create comparison"}
                              </button>
                            </>
                          )}
                        </div>
                      )}
                      {story.videos.length > 1 && (
                        <div className="mb-3 flex items-center justify-end gap-2 text-xs text-muted">
                          Sort
                          {(["newest", "rating"] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => setVideoSort(mode)}
                              className={`rounded-full px-3 py-1 ${
                                videoSort === mode ? "bg-foreground text-background" : "border border-line"
                              }`}
                            >
                              {mode === "newest" ? "Newest" : "Best rated"}
                            </button>
                          ))}
                        </div>
                      )}
                      {story.videos.length === 0 ? (
                        <p className="text-sm text-muted">No videos yet.</p>
                      ) : (
                        <ol className="space-y-4">
                          {(videoSort === "rating"
                            ? [...story.videos].sort(
                                (a, b) => (b.rating || 0) - (a.rating || 0) || b.createdAt.localeCompare(a.createdAt),
                              )
                            : story.videos
                          )
                            // The Latest FULL take is pinned on top, whatever the sort.
                            .sort((a, b) => Number(b.id === latestFull?.id) - Number(a.id === latestFull?.id))
                            // Archived takes last, under their own heading.
                            .sort((a, b) => Number(Boolean(a.archived)) - Number(Boolean(b.archived)))
                            .map((run) => {
                            // The clock starts when the run starts running, not while it waits in ComfyUI's queue (older runs
                            // without runningSince count from when they were queued).
                            const started = run.runningSince ? Date.parse(run.runningSince) : run.status === "queued" ? null : Date.parse(run.createdAt);
                            const ended = run.finishedAt ? Date.parse(run.finishedAt) : clock || started || 0;
                            const active = run.status === "queued" || run.status === "running";
                            const v2Run = run.engine === "story-v2";
                            const fastRun = isFastEngine(run.engine);
                            // Rated videos start collapsed; a manual expand/collapse sticks.
                            const collapsed = run.collapsed ?? ((Boolean(run.rating) || Boolean(run.archived)) && !active);
                            const revisionIndex = revisions.findIndex((revision) => revision.id === run.revisionId);
                            const revision = revisions[revisionIndex];
                            const durations = run.durations || revision?.segments.map((segment) => segment.duration) || [];
                            const style =
                              run.promptStyle ||
                              revision?.promptStyle ||
                              (revision
                                ? revision.segments.some((segment) => promptTimestamps(segment.prompt).length > 0)
                                  ? "long-take"
                                  : "story-v2"
                                : undefined);
                            const runImage = story.referenceImages.find((item) => item.id === run.imageId);
                            const megapixels = run.megapixels ?? (v2Run || fastRun ? undefined : run.devMode ? 0.47 : 0.8);
                            const steps = run.steps ?? (v2Run || fastRun ? undefined : run.devMode ? 10 : 16);
                            const details: [string, ReactNode][] = [
                              [
                                "Workflow",
                                engineInfo(run.engine).detail,
                              ],
                              [
                                "Quality",
                                [
                                  v2Run || fastRun ? takeQuality(run) : isFullTake(run) ? "Final" : "Draft (DEV)",
                                  run.width && run.height ? `${run.width}×${run.height}` : "",
                                  megapixels !== undefined ? `${megapixels} MP` : "",
                                  steps !== undefined ? `${steps} steps` : "",
                                  run.aspectRatio || "",
                                ]
                                  .filter(Boolean)
                                  .join(" · "),
                              ],
                              [
                                "Prompts",
                                <>
                                  {[
                                    revisionIndex >= 0
                                      ? `set ${revisionIndex + 1}${run.revisionId === activeRevisionId ? " (current)" : ""}`
                                      : "set no longer exists",
                                    style ? (style === "story-v2" ? "Story V2 style" : "long-take style") : "",
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                  {" · "}
                                  {durations.length ? (
                                    <>
                                      {durations.length} segments (
                                      {durations.map((value, index) => {
                                        // While a video renders (or after it stopped part way), the lengths of the
                                        // segments already rendered show as green chips. A re-render redoes only some
                                        // segments (the others are reused from the take): those are marked as they are
                                        // rendered, the one being rendered now is yellow.
                                        const unfinished = Boolean(run.durations) && run.status !== "done";
                                        const redone = run.rerendered?.length ? [...run.rerendered].sort((a, b) => a - b) : null;
                                        const redoneIndex = redone ? redone.indexOf(index + 1) : -1;
                                        const redoneDone = redone ? Math.max(0, run.segmentsDone - (durations.length - redone.length)) : 0;
                                        let state: "done" | "rendering" | null = null;
                                        if (unfinished && redone) {
                                          if (redoneIndex < 0) state = "done";
                                          else state = redoneIndex < redoneDone ? "done" : "rendering";
                                        } else if (unfinished && index < run.segmentsDone) state = "done";
                                        const className =
                                          state === "done"
                                            ? "rounded bg-emerald-400 px-1 font-semibold text-black"
                                            : state === "rendering"
                                              ? "rounded bg-yellow-300 px-1 font-semibold text-black"
                                              : undefined;
                                        const title =
                                          state === "rendering"
                                            ? `Segment ${index + 1}: rendering now`
                                            : state === "done"
                                              ? redoneIndex >= 0
                                                ? `Segment ${index + 1}: rendered`
                                                : `Segment ${index + 1}: reused from the take`
                                              : undefined;
                                        return (
                                          <span key={index}>
                                            {index > 0 && " + "}
                                            <span className={className} title={title}>
                                              {value}
                                            </span>
                                          </span>
                                        );
                                      })}{" "}
                                      = {durations.reduce((sum, value) => sum + value, 0)} s)
                                    </>
                                  ) : (
                                    `${run.segmentCount} segments`
                                  )}
                                  {run.short ? ` · Short 9:16: ${run.short.title}` : rangeLabel(run) ? ` · test: ${rangeLabel(run)}` : ""}
                                  {revisionIndex > 0 && (
                                    <>
                                      {" · "}
                                      <PromptDiffLink
                                        older={revisions[revisionIndex - 1].segments}
                                        newer={revisions[revisionIndex].segments}
                                        olderLabel={`set ${revisionIndex}`}
                                        newerLabel={`set ${revisionIndex + 1}`}
                                        frames={story.frames}
                                      />
                                    </>
                                  )}
                                </>,
                              ],
                              [
                                "Reference",
                                runImage ? (
                                  <span className="inline-flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setViewer({ slides: imageSlides(runImage), index: 0 })}
                                      title="View full screen"
                                      className="cursor-zoom-in"
                                    >
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img src={imageSrc(runImage)} alt="" className="h-8 w-auto rounded border border-line" />
                                    </button>
                                    {runImage.filename}
                                    {runImage.id === story.selectedImageId ? " (selected)" : ""}
                                    {runImage.grid
                                      ? ` · storyboard ${runImage.grid.rows}×${runImage.grid.cols}, ${
                                          run.gridFeed === "panels" ? "one panel per segment" : "whole grid per segment"
                                        }`
                                      : ""}
                                  </span>
                                ) : (
                                  run.imageFilename || "not recorded"
                                ),
                              ],
                              ...(run.basedOn
                                ? [
                                    [
                                      run.basedOn.resumed ? "Resumed" : "Re-render",
                                      (() => {
                                        const base = story.videos.find((item) => item.id === run.basedOn?.runId);
                                        if (run.basedOn?.resumed) {
                                          return `segments ${run.rerendered?.[0] ?? "?"}–${run.segmentCount} rendered now; 1–${(run.rerendered?.[0] ?? 1) - 1} reused from the stopped take of ${
                                            base ? new Date(base.createdAt).toLocaleString() : "an earlier take (deleted)"
                                          }`;
                                        }
                                        return `segment${(run.rerendered?.length || 0) > 1 ? "s" : ""} ${(run.rerendered || []).join(", ")} rendered anew; the others reused from the take of ${
                                          base ? new Date(base.createdAt).toLocaleString() : "an earlier take (deleted)"
                                        }`;
                                      })(),
                                    ] as [string, string],
                                  ]
                                : []),
                              ["Seed", String(run.seed)],
                              ["Sampler", run.sampler ? `${run.sampler} (first pass)` : "the workflow's own (euler)"],
                              ["Scheduler", run.scheduler ? `${run.scheduler} (first pass)` : "the workflow's own (beta)"],
                              [
                                "ComfyUI",
                                <span key="comfy" className="break-all font-mono">
                                  {run.project} · {run.promptId.slice(0, 8)}
                                  {run.keptSegments ? " · segments kept (re-renderable)" : ""}
                                </span>,
                              ],
                              [
                                "LoRAs",
                                run.loras?.length
                                  ? run.loras
                                      .map((lora) => `${lora.name.replace(/^minimax-h3[\\/]/i, "").replace(/\.safetensors$/i, "")} @ ${lora.strength}`)
                                      .join(" · ")
                                  : "none",
                              ],
                              [
                                "Voices",
                                run.voices?.length ? `voice samples: ${run.voices.join(", ")}` : "none (H3 picks the voices)",
                              ],
                              [
                                "Started",
                                [
                                  run.runningSince
                                    ? `queued ${new Date(run.createdAt).toLocaleString()} · started ${new Date(run.runningSince).toLocaleTimeString()}`
                                    : run.status === "queued"
                                      ? `queued ${new Date(run.createdAt).toLocaleString()} · waiting for its turn`
                                      : new Date(run.createdAt).toLocaleString(),
                                  run.finishedAt ? `finished ${new Date(run.finishedAt).toLocaleTimeString()}` : "",
                                ]
                                  .filter(Boolean)
                                  .join(" · "),
                              ],
                            ];
                            return (
                              <Fragment key={run.id}>
                              {run.id === (videoSort === "rating" ? [...story.videos].sort((a, b) => (b.rating || 0) - (a.rating || 0) || b.createdAt.localeCompare(a.createdAt)) : story.videos).find((item) => item.archived)?.id && (
                                <li className="pt-2 text-xs font-medium uppercase tracking-wide text-muted">
                                  Archived takes ({story.videos.filter((item) => item.archived).length}) · kept until you delete them
                                  {(() => {
                                    const known = story.videos.filter((item) => item.archived && archivedStorage[item.id]);
                                    if (known.length === 0) return null;
                                    const free = known.reduce((sum, item) => sum + archivedStorage[item.id].segmentBytes, 0);
                                    const kept = known.reduce((sum, item) => sum + (archivedStorage[item.id].videoBytes || 0), 0);
                                    return (
                                      <span className="ml-2 normal-case tracking-normal text-foreground/80">
                                        · deleting them frees about {formatBytes(free)}
                                        {kept > 0 ? `; their output videos (${formatBytes(kept)}) stay in ComfyUI's output folder` : ""}
                                      </span>
                                    );
                                  })()}
                                  <button
                                    type="button"
                                    onClick={() => deleteArchivedVideos()}
                                    title="Delete every archived take of this story for good (one confirmation). Nothing else is touched."
                                    className="ml-3 rounded-full border border-red-400/50 px-2.5 py-0.5 normal-case tracking-normal text-red-300 hover:border-red-400"
                                  >
                                    Delete all archived
                                  </button>
                                </li>
                              )}
                              <li
                                key={run.id}
                                id={`run-${run.id}`}
                                className={`scroll-mt-24 rounded-2xl border border-line bg-card transition-shadow ${collapsed ? "px-4 py-3" : "p-4"} ${flashRunId === run.id ? "ring-2 ring-accent" : ""}`}
                              >
                                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                                  {compareMode && run.video && !active && (
                                    <label className="flex items-center gap-1.5 rounded-full border border-accent/50 px-2 py-0.5 text-accent">
                                      <input
                                        type="checkbox"
                                        checked={comparePick.includes(run.id)}
                                        disabled={!comparePick.includes(run.id) && comparePick.length >= 4}
                                        onChange={(event) => {
                                          if (event.target.checked) {
                                            // The newest pick is the default audio source (B once two are picked).
                                            setCompareAudio(comparePick.length);
                                            setComparePick((picked) => [...picked, run.id]);
                                          } else {
                                            setComparePick((picked) => picked.filter((id) => id !== run.id));
                                          }
                                        }}
                                      />
                                      {comparePick.includes(run.id) ? "ABCD"[comparePick.indexOf(run.id)] : "pick"}
                                    </label>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => rateVideo(run.id, { collapsed: !collapsed })}
                                    aria-expanded={!collapsed}
                                    title={collapsed ? "Expand" : "Collapse"}
                                    className="flex items-center gap-1.5 font-medium text-foreground"
                                  >
                                    <span className="inline-block w-3 text-muted">{collapsed ? "▸" : "▾"}</span>
                                    {engineInfo(run.engine).short} · {!isFullTake(run) ? "DEV" : v2Run || fastRun ? takeQuality(run) : "Final"}
                                  </button>
                                  <span className="inline-flex items-center gap-1.5 font-mono text-xs text-muted">
                                    <span title={`Video id ${run.id}`}>{videoCardId(story, run)}</span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const url = `${window.location.origin}${storyPath(story, "video")}#run-${run.id}`;
                                        void copyText(url).then(() => {
                                          setCopiedRunId(run.id);
                                          window.setTimeout(() => setCopiedRunId((current) => (current === run.id ? null : current)), 1500);
                                        }).catch(() => setError("Could not copy the link."));
                                      }}
                                      title="Copy a link to this video (opens the story at this card)"
                                      aria-label={`Copy link to video ${videoCardId(story, run)}`}
                                      className="inline-flex items-center gap-1 rounded-full border border-line px-1.5 py-0.5 text-foreground hover:border-accent"
                                    >
                                      {copiedRunId === run.id ? (
                                        <span className="text-[10px]">Copied</span>
                                      ) : (
                                        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                                          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                                        </svg>
                                      )}
                                    </button>
                                  </span>
                                  {run.status === "done" && !run.archived && releaseToggles(run)}
                                  {run.id === latestFull?.id ? (
                                    <span
                                      title="The FULL take segment updates go into (Prompts › Review & save). The newest whole FULL take, or the one you made Latest FULL; pinned on top."
                                      className="rounded-full border border-emerald-400/60 bg-emerald-400/10 px-2.5 py-0.5 font-medium text-emerald-200"
                                    >
                                      Latest FULL
                                    </span>
                                  ) : (
                                    isWholeFullTake(run) && (
                                      <button
                                        type="button"
                                        onClick={() => patchStory({ fullTakeMark: { runId: run.id, at: new Date().toISOString() } })}
                                        title="Make this take the Latest FULL (pinned on top; Prompts › Review & save updates its segments). A FULL take that finishes later takes over again."
                                        className="rounded-full border border-line px-2.5 py-0.5 text-muted hover:text-foreground"
                                      >
                                        Make Latest FULL
                                      </button>
                                    )
                                  )}
                                  <span
                                    className={
                                      run.status === "done"
                                        ? "text-emerald-300"
                                        : run.status === "error"
                                          ? "text-red-300"
                                          : run.status === "cancelled"
                                            ? "text-muted"
                                            : "text-amber-300"
                                    }
                                  >
                                    {run.status === "queued" &&
                                      `Queued${queuePositions[run.id] ? ` · position ${queuePositions[run.id]}` : ""}`}
                                    {run.status === "running" &&
                                      `Running · ${run.segmentsDone}/${run.segmentCount} segments done`}
                                    {run.status === "done" && "Done"}
                                    {run.status === "error" && "Failed"}
                                    {run.status === "cancelled" && "Cancelled"}
                                    {started !== null && ` · ${formatDuration(Math.max(0, ended - started))}`}
                                    {active && (
                                      <button
                                        type="button"
                                        onClick={() => void cancelVideo(run)}
                                        className="ml-2 rounded-full border border-red-400/50 px-2.5 py-0.5 text-red-300 hover:bg-red-400/10"
                                      >
                                        {run.status === "queued" ? "Remove" : "Stop"}
                                      </button>
                                    )}
                                    {run.status === "running" && isFastOrV2(run.engine) && run.segmentCount > 1 &&
                                      (stopAfter[run.id] ? (
                                        <span className="ml-2 rounded-full border border-amber-400/50 px-2.5 py-0.5 text-amber-200">
                                          Stops after segment {stopAfter[run.id]}
                                          <button
                                            type="button"
                                            onClick={() => void stopAfterSegment(run, true)}
                                            title="Cancel the stop: render the whole take"
                                            className="ml-2 underline hover:text-foreground"
                                          >
                                            keep going
                                          </button>
                                        </span>
                                      ) : (
                                        run.segmentsDone + 1 < run.segmentCount && (
                                          <button
                                            type="button"
                                            onClick={() => void stopAfterSegment(run)}
                                            title={`Let segment ${run.segmentsDone + 1} finish, then stop and free ComfyUI. Resume the take later from segment ${run.segmentsDone + 2}: nothing finished is lost.`}
                                            className="ml-2 rounded-full border border-amber-400/50 px-2.5 py-0.5 text-amber-200 hover:bg-amber-400/10"
                                          >
                                            Stop after segment {run.segmentsDone + 1}
                                          </button>
                                        )
                                      ))}
                                    {(run.status === "cancelled" || run.status === "error") &&
                                      isFastOrV2(run.engine) &&
                                      !run.continuedInto &&
                                      !run.startedFrom &&
                                      !(run.firstSegment && run.firstSegment > 1) &&
                                      run.segmentCount > 1 && (
                                        <button
                                          type="button"
                                          disabled={busy === "video"}
                                          onClick={() => void resumeTake(run)}
                                          title="Render only the segments this take did not finish (same seed and settings) and reuse the finished ones"
                                          className="ml-2 rounded-full border border-accent/60 px-2.5 py-0.5 text-accent hover:bg-accent/10 disabled:opacity-50"
                                        >
                                          Resume…
                                        </button>
                                      )}
                                    {(() => {
                                      const orientation = runOrientation(run);
                                      if (!orientation) return null;
                                      const turned = otherOrientationRun(story, run);
                                      return (
                                        <>
                                          <span
                                            className="ml-2 rounded-full border border-line px-2 py-0.5 text-foreground"
                                            title={`${run.aspectRatio || ""}${run.width && run.height ? ` · ${run.width}×${run.height}` : ""}`}
                                          >
                                            {orientation === "landscape" ? "▭ Landscape" : orientation === "portrait" ? "▯ Portrait" : "□ Square"}
                                          </span>
                                          {turned && run.status === "done" && (
                                            <button
                                              type="button"
                                              disabled={busy === "video"}
                                              onClick={() => void renderOtherOrientation(run)}
                                              title={`Render this video again as ${orientation === "portrait" ? "landscape" : "portrait"} (${turned.aspectRatio}): same prompts, seed and settings, a new render (not a crop)`}
                                              className="ml-2 rounded-full border border-accent/60 px-2.5 py-0.5 text-accent hover:bg-accent/10 disabled:opacity-50"
                                            >
                                              {orientation === "portrait" ? "Make landscape version" : "Make portrait version"}
                                            </button>
                                          )}
                                        </>
                                      );
                                    })()}
                                    {run.status === "done" &&
                                      run.video &&
                                      isFastOrV2(run.engine) &&
                                      !run.continuedInto &&
                                      !run.startedFrom &&
                                      !(run.firstSegment && run.firstSegment > 1) && (
                                        <button
                                          type="button"
                                          disabled={busy === "video"}
                                          onClick={() => setRerenderRunId(run.id)}
                                          title="Render only some segments of this take again (changed prompts, a bad shot) and reuse the others as they are: much faster than the whole video"
                                          className="ml-2 rounded-full border border-accent/60 px-2.5 py-0.5 text-accent hover:bg-accent/10 disabled:opacity-50"
                                        >
                                          Re-render segments…
                                        </button>
                                      )}
                                    {run.status === "done" && run.video && (
                                      <IconButton
                                        label="Join with another story's take: one video of the two played one after the other"
                                        onClick={() => {
                                          setJoinThisFirst(true);
                                          setTakePicker({ mode: "join", runId: run.id });
                                        }}
                                        className="ml-2 inline-flex h-6 w-6 items-center justify-center rounded-full text-muted hover:text-foreground"
                                      >
                                        {Icons.join}
                                      </IconButton>
                                    )}
                                    {!active && !run.archived && (
                                      <button
                                        type="button"
                                        onClick={() => archiveVideo(run, true)}
                                        title="Archive this take: it moves to the Archived takes at the bottom of the list. Nothing is deleted; restore it any time."
                                        className="ml-2 rounded-full border border-line px-2.5 py-0.5 text-foreground hover:border-accent"
                                      >
                                        Archive
                                      </button>
                                    )}
                                    {!active && run.archived && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => archiveVideo(run, false)}
                                          title="Put this take back in the list"
                                          className="ml-2 rounded-full border border-line px-2.5 py-0.5 text-foreground hover:border-accent"
                                        >
                                          Restore
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => deleteVideo(run)}
                                          title="Delete this take from the story for good (the file stays in ComfyUI's output folder)"
                                          className="ml-2 rounded-full border border-red-400/50 px-2.5 py-0.5 text-red-300 hover:border-red-400"
                                        >
                                          Delete
                                        </button>
                                        {archivedStorage[run.id] && (
                                          <span className="ml-2 text-xs text-muted">
                                            Delete frees about {formatBytes(archivedStorage[run.id].segmentBytes)}
                                            {archivedStorage[run.id].videoBytes
                                              ? ` · its output video (${formatBytes(archivedStorage[run.id].videoBytes || 0)}) stays in ComfyUI's output folder`
                                              : ""}
                                          </span>
                                        )}
                                      </>
                                    )}
                                  </span>
                                </div>
                                {active && (
                                  <div className="h-1.5 overflow-hidden rounded-full bg-background">
                                    <div
                                      className="h-full bg-accent transition-all"
                                      style={{
                                        width: run.status === "queued" ? "0%" : `${Math.max(4, (run.segmentsDone / run.segmentCount) * 100)}%`,
                                      }}
                                    />
                                  </div>
                                )}
                                {/* Changeable while it runs: what happens when it ends uses the ticks as they are then. */}
                                {!collapsed && run.status === "done" && run.video && (
                                  <div className="mt-2 rounded border border-line p-2 text-xs text-foreground">
                                    <div className="flex flex-wrap items-center gap-3">
                                      <select
                                        value={checkModel}
                                        onChange={(event) => setCheckModel(event.target.value)}
                                        className="rounded border border-line bg-background px-2 py-1 text-foreground"
                                      >
                                        {VLM_MODELS.map((model) => (
                                          <option key={model.id} value={model.id}>
                                            {model.label}
                                          </option>
                                        ))}
                                      </select>
                                      <button
                                        type="button"
                                        className="rounded border border-line px-2 py-1 hover:text-accent disabled:opacity-50"
                                        disabled={Boolean(checking[run.id])}
                                        onClick={() => void runVideoCheck(run, checkModel)}
                                      >
                                        {checking[run.id] ? `Checking with ${vlmLabel(checking[run.id])}…` : "Check now"}
                                      </button>
                                      {checking[run.id] && (
                                        <button
                                          type="button"
                                          className="rounded border border-line px-2 py-1 hover:text-red-400 disabled:opacity-50"
                                          disabled={Boolean(cancellingCheck[run.id])}
                                          title="Stop this check: its ComfyUI job is taken off the queue or interrupted (a render is not touched); no report is saved"
                                          onClick={() => void cancelVideoCheck(run)}
                                        >
                                          {cancellingCheck[run.id] ? "Cancelling…" : "Cancel"}
                                        </button>
                                      )}
                                      <label className="flex items-center gap-2" title="Ticked by hand once you have looked at this take and its checks">
                                        <input
                                          type="checkbox"
                                          checked={Boolean(run.reviewed)}
                                          onChange={(event) => rateVideo(run.id, { reviewed: event.target.checked })}
                                        />
                                        Reviewed
                                      </label>
                                    </div>
                                    {(run.checks || []).map((check) => (
                                      <div key={check.model} className="mt-2">
                                        <div className="flex items-start justify-between gap-2">
                                          <p className="text-muted">
                                            {vlmLabel(check.model)} · {new Date(check.at).toLocaleString()} ·{" "}
                                            <span title="Runs on this PC (ComfyUI and ffmpeg); no OpenRouter call">local · ₹0</span>
                                            {check.seconds !== undefined &&
                                              ` · took ${check.seconds >= 60 ? `${Math.floor(check.seconds / 60)} m ${check.seconds % 60} s` : `${check.seconds} s`}`}
                                          </p>
                                          <button
                                            type="button"
                                            onClick={() => deleteVideoCheck(run, check.model)}
                                            disabled={Boolean(checking[run.id])}
                                            title="Delete this check report (the take and its other checks stay)"
                                            className="shrink-0 rounded border border-line px-2 py-0.5 text-muted hover:text-red-400 disabled:opacity-50"
                                          >
                                            Delete
                                          </button>
                                        </div>
                                        {check.error ? (
                                          <p className="text-red-400">{check.error}</p>
                                        ) : (
                                          check.text && <pre className="mt-1 whitespace-pre-wrap font-sans text-foreground">{check.text}</pre>
                                        )}
                                        {check.flagsError ? (
                                          <p className="mt-1 text-red-400">Continuity: {check.flagsError}</p>
                                        ) : check.flags && (
                                          <div className="mt-2">
                                            <p className="text-muted">Continuity: {check.flags.length ? `${check.flags.length} to look at` : "nothing flagged"}</p>
                                            <ul className="mt-1 space-y-1">
                                              {check.flags.map((flag, index) => (
                                                <li key={index}>
                                                  <span className="font-medium">
                                                    {flag.kind === "jump" ? "Sudden change" : flag.kind === "cut" ? "Cut" : flag.kind === "static" ? "Still" : flag.kind === "repeat" ? "Repeated shot" : "Drift"}
                                                  </span>{" "}
                                                  at {flag.at.toFixed(1)} s{flag.end ? `–${flag.end.toFixed(1)} s` : ""}: {flag.detail}
                                                  {flag.picture && (
                                                    <figure className="mt-1">
                                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                                      <img
                                                        src={`/api/image/view?${new URLSearchParams({ filename: flag.picture.filename, subfolder: flag.picture.subfolder, type: flag.picture.type })}`}
                                                        alt={`Before ${flag.picture.before.toFixed(1)} s and after ${flag.picture.after.toFixed(1)} s`}
                                                        className="max-h-60 rounded border border-border/60"
                                                        loading="lazy"
                                                      />
                                                      <figcaption className="text-muted">
                                                        Left {flag.picture.before.toFixed(1)} s · right {flag.picture.after.toFixed(1)} s
                                                      </figcaption>
                                                    </figure>
                                                  )}
                                                </li>
                                              ))}
                                            </ul>
                                          </div>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {active && (
                                  <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-foreground">
                                    <label className="flex items-center gap-2" title="For this video only; read when it ends">
                                      <input
                                        type="checkbox"
                                        checked={Boolean(run.notifySound)}
                                        onChange={(event) => rateVideo(run.id, { notifySound: event.target.checked })}
                                      />
                                      Play a sound when done
                                    </label>
                                    <label className="flex items-center gap-2" title="For this video only: when it is done, the Video step opens and it plays">
                                      <input
                                        type="checkbox"
                                        checked={Boolean(run.autoPlay)}
                                        onChange={(event) => rateVideo(run.id, { autoPlay: event.target.checked })}
                                      />
                                      Auto-play
                                    </label>
                                    <label
                                      className="flex items-center gap-2"
                                      title="For this video only: when it is done, it plays in picture in picture (if the browser asks for a click first, the next click or key press anywhere opens it)"
                                    >
                                      <input
                                        type="checkbox"
                                        checked={Boolean(run.autoPlayPip)}
                                        onChange={(event) => rateVideo(run.id, { autoPlayPip: event.target.checked })}
                                      />
                                      Auto-play in picture in picture
                                    </label>
                                    <label
                                      className="flex items-center gap-2"
                                      title="For this video only: when it is done and nothing else here is in progress, a 60 s countdown you can cancel, then this computer hibernates. It waits while ComfyUI has other jobs. Keep this page open."
                                    >
                                      <input
                                        type="checkbox"
                                        checked={hibernateRuns.includes(run.id)}
                                        onChange={(event) => tickRunHibernate(run.id, event.target.checked)}
                                      />
                                      Hibernate this machine when done
                                    </label>
                                  </div>
                                )}
                                {collapsed ? (
                                  <p className="truncate text-xs text-muted">
                                    {[
                                      revisionIndex >= 0 ? `set ${revisionIndex + 1}` : "",
                                      durations.length ? `${durations.length} seg · ${durations.reduce((a, b) => a + b, 0)} s` : "",
                                      run.loras?.length ? `${run.loras.length} LoRA${run.loras.length > 1 ? "s" : ""}` : "",
                                      run.voices?.length ? `${run.voices.length} voice${run.voices.length > 1 ? "s" : ""}` : "",
                                      `seed ${run.seed}`,
                                      run.sampler ? `sampler ${run.sampler}` : "",
                                      run.scheduler ? `scheduler ${run.scheduler}` : "",
                                      new Date(run.createdAt).toLocaleString(),
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </p>
                                ) : (
                                <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
                                  {details.map(([label, value]) => (
                                    <Fragment key={label}>
                                      <dt className="text-muted">{label}</dt>
                                      <dd className="min-w-0 text-foreground/90">{value}</dd>
                                    </Fragment>
                                  ))}
                                </dl>
                                )}
                                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                                  <span>Rating</span>
                                  {[1, 2, 3, 4, 5].map((stars) => (
                                    <button
                                      key={stars}
                                      type="button"
                                      aria-label={`${stars} star${stars > 1 ? "s" : ""}`}
                                      onClick={() =>
                                        rateVideo(run.id, { rating: run.rating === stars ? 0 : stars, collapsed: undefined })
                                      }
                                      className={`text-base leading-none ${
                                        (run.rating || 0) >= stars ? "text-accent" : "text-muted/50 hover:text-muted"
                                      }`}
                                    >
                                      ★
                                    </button>
                                  ))}
                                  <input
                                    defaultValue={run.note || ""}
                                    onBlur={(event) => {
                                      if (event.target.value !== (run.note || "")) rateVideo(run.id, { note: event.target.value });
                                    }}
                                    placeholder="note (what worked, what didn't)"
                                    className="min-w-40 flex-1 rounded-md border border-line bg-background px-2 py-1 text-foreground"
                                  />
                                </div>
                                {!collapsed && run.error && <p className="mt-2 text-xs text-red-200">{run.error}</p>}
                                {!collapsed && run.video && (
                                  <>
                                    <VideoPlayer
                                      src={imageSrc({ ...run.video, id: run.id } as ReferenceImage)}
                                      // Beside the open Generate video form on wide windows; else the page's full width.
                                      layout={videoFormOpen && wideWindow ? "split" : "single"}
                                      className="mt-2 w-full rounded-xl border border-line"
                                      readout={(time, length) => (
                                        <TakeClock storyId={story.id} run={run} time={time} length={length} onSegment={jumpToSegment} />
                                      )}
                                      // Watch it floating while reading the prompts (from its first segment, for a test render).
                                      onFloat={() => {
                                        if (rangeLabel(run)) {
                                          try {
                                            window.sessionStorage.setItem(SCROLL_SEGMENT_KEY, `${storyId}:${run.firstSegment || 1}`);
                                          } catch {
                                            // The Prompts step opens at the top.
                                          }
                                        }
                                        void goTo("prompts");
                                      }}
                                      autoStart={autoStartRun?.id === run.id ? autoStartRun.mode : undefined}
                                      onAutoStarted={() => setAutoStartRun(null)}
                                    />
                                    <p className="mt-2 break-all text-xs text-muted">
                                      ComfyUI output: {run.video.subfolder}\{run.video.filename}
                                    </p>
                                    {run.status === "done" && (
                                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                                        <button
                                          type="button"
                                          disabled={preparingProduction.includes(run.id)}
                                          onClick={() => void prepareProduction(run)}
                                          title="Copy everything behind this generation into one backup folder: the video and its published version, the story and the exact prompt set, the reference image, the workflow ComfyUI ran, its segment files, the models it used and its log"
                                          className="rounded-full border border-accent/60 px-2.5 py-0.5 text-accent hover:bg-accent/10 disabled:opacity-50"
                                        >
                                          {preparingProduction.includes(run.id)
                                            ? "Preparing…"
                                            : run.production
                                              ? "Update production files"
                                              : "Prepare production files"}
                                        </button>
                                        {run.production && (
                                          <>
                                            <span className="break-all font-mono text-foreground/90">{run.production.folder}</span>
                                            <span>
                                              {run.production.files} files · {(run.production.bytes / 1e6).toFixed(1)} MB · prepared{" "}
                                              {new Date(run.production.preparedAt).toLocaleString()}
                                            </span>
                                            <button
                                              type="button"
                                              onClick={() => void openProductionFolder(run)}
                                              className="rounded-full border border-line px-2.5 py-0.5 text-foreground hover:border-accent"
                                            >
                                              Open folder
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => void navigator.clipboard.writeText(run.production?.folder || "")}
                                              className="rounded-full border border-line px-2.5 py-0.5 text-foreground hover:border-accent"
                                            >
                                              Copy path
                                            </button>
                                          </>
                                        )}
                                        {productionErrors[run.id] && <span className="text-red-300">{productionErrors[run.id]}</span>}
                                      </div>
                                    )}
                                    {run.status === "done" && run.production && run.production.warnings.length > 0 && (
                                      <ul className="mt-1 list-disc pl-5 text-xs text-amber-300">
                                        {run.production.warnings.map((warning) => (
                                          <li key={warning}>{warning}</li>
                                        ))}
                                      </ul>
                                    )}
                                    {run.status === "done" && run.devMode && !run.devPlus && !run.devTwoPass && (!run.ultraFast || Boolean(run.rerendered?.length)) && isFastEngine(run.engine) && (
                                      <span
                                        className="inline-flex items-center gap-1 text-xs text-muted"
                                        title="Sharp upscale factor for the Sharp buttons (saved with the story). From DEV 960x544: 1.5x = 1440x816, about 55 s per video second; 1.7x = 1632x928, about +24% time; 2x = 1920x1088, about +64% time. A larger factor gives finer detail but drifts a little more from the DEV take."
                                      >
                                        Sharp
                                        {DEV_UPSCALES.map((scale) => (
                                          <button
                                            key={scale}
                                            type="button"
                                            disabled={busy !== null}
                                            onClick={() => updateVideoSettings({ devUpscale: scale })}
                                            className={`rounded-full border px-2 py-0.5 disabled:opacity-50 ${devUpscale(story.videoSettings.devUpscale) === scale ? "border-accent bg-accent/20 text-foreground" : "border-line text-muted hover:border-accent"}`}
                                          >
                                            {scale}x
                                          </button>
                                        ))}
                                      </span>
                                    )}
                                    {run.status === "done" && run.devMode && !run.devPlus && !run.devTwoPass && (!run.ultraFast || Boolean(run.rerendered?.length)) && isFastEngine(run.engine) && (
                                      <button
                                        type="button"
                                        disabled={busy !== null}
                                        title="Queue a new take of this DEV take as Sharp (the factor picked before: 1.5x = 1440×816, 1.7x = 1632×928, 2x = 1920×1088): the whole story on this take's own canvas (960×544) with the 2nd pass, every segment with its own seed from this take, so the first pass repeats the approved take (no re-roll, no new duplicates). Same engine; the story's current prompts (changed prompts give a changed segment). A saved Only-segments range is ignored."
                                        onClick={() => void runVideo(sharpOverrides(run, devUpscale(story.videoSettings.devUpscale)))}
                                        className="rounded-full border border-line px-2.5 py-0.5 text-foreground hover:border-accent disabled:opacity-50"
                                      >
                                        Sharp {upscaleLabel(story.videoSettings.devUpscale)}x from this take
                                      </button>
                                    )}
                                    {run.status === "done" && run.devMode && !run.devPlus && !run.devTwoPass && run.keptSegments && (!run.ultraFast || Boolean(run.rerendered?.length)) && isFastEngine(run.engine) && (
                                      <button
                                        type="button"
                                        disabled={busy !== null}
                                        title="Queue Sharp (the factor picked before) that runs ONLY the 2nd pass on this take's own clips (each clip is encoded back and refined: 1.5x = 1440×816, 1.7x = 1632×928, 2x = 1920×1088): the first pass is skipped and the result follows the approved clip, even if prompts changed. A segment whose clip does not fit renders its first pass with its own seed, as the button before does."
                                        onClick={() => void runVideo(sharpReuseOverrides(run, devUpscale(story.videoSettings.devUpscale)))}
                                        className="rounded-full border border-line px-2.5 py-0.5 text-foreground hover:border-accent disabled:opacity-50"
                                      >
                                        Sharp {upscaleLabel(story.videoSettings.devUpscale)}x · 2nd pass only
                                      </button>
                                    )}
                                    {run.status === "done" && (
                                      <Finish2k
                                        storyId={storyId}
                                        run={run}
                                        seconds={(run.durations || []).reduce((sum, value) => sum + value, 0)}
                                        onChange={(finish) => {
                                          const latest = storyRef.current;
                                          if (latest) {
                                            patchStory({
                                              videos: latest.videos.map((item) => (item.id === run.id ? { ...item, finish } : item)),
                                            });
                                          }
                                        }}
                                      />
                                    )}
                                    {run.status === "done" &&
                                      (() => {
                                        const shape = runOrientation(run);
                                        const kind = shape === "landscape" || shape === "portrait" ? shape : null;
                                        const made = published[run.id];
                                        const making = publishing.includes(run.id);
                                        const publishError = publishErrors[run.id];
                                        const panelOpen = publishPanel === run.id;
                                        // Unknown shape (an older run): the server reads it from the file.
                                        const inSettings = kind
                                          ? Boolean(branding?.[`intro-${kind}`] || branding?.[`outro-${kind}`])
                                          : Object.keys(branding || {}).length > 0;
                                        // Made from Settings as they were: marked when Settings changed since (not when made with
                                        // choices of its own).
                                        const o = made?.orientation;
                                        const staleClips =
                                          made &&
                                          o &&
                                          !made.custom &&
                                          branding &&
                                          ((made.intro?.uploadedAt || "") !== (branding[`intro-${o}`]?.uploadedAt || "") ||
                                            (made.outro?.uploadedAt || "") !== (branding[`outro-${o}`]?.uploadedAt || ""));
                                        const fadeNow = (fade: PublishOptions["fadeIn"]) => (fade.on ? fade.seconds : 0);
                                        const staleOptions =
                                          made &&
                                          o &&
                                          !made.custom &&
                                          publishOptions &&
                                          (made.choice
                                            ? made.choice.fadeIn !== fadeNow(publishOptions.fadeIn) ||
                                              made.choice.fadeOut !== fadeNow(publishOptions.fadeOut) ||
                                              (made.outro?.kind !== "image" && made.outro !== null && made.choice.outroLoops !== publishOptions.outroLoops[o]) ||
                                              (made.intro?.kind === "image" && made.choice.introSeconds !== publishOptions.imageSeconds[`intro-${o}`]) ||
                                              (made.outro?.kind === "image" && made.choice.outroSeconds !== publishOptions.imageSeconds[`outro-${o}`]) ||
                                              (made.choice.mascot ?? false) !== publishOptions.mascot.on ||
                                              (made.choice.logo ?? false) !== (publishOptions.logo.on && Boolean(publishOptions.logo.file)) ||
                                              (made.choice.speed ?? 1) !== publishOptions.speed ||
                                              (made.choice.disclaimer?.on ?? false) !== publishOptions.disclaimer.on ||
                                              (made.choice.disclaimer?.on &&
                                                (made.choice.disclaimer.text !== publishOptions.disclaimer.text.trim() ||
                                                  made.choice.disclaimer.seconds !== publishOptions.disclaimer.seconds))
                                            : made.used &&
                                              (made.used.fadeIn !== fadeNow(publishOptions.fadeIn) ||
                                                made.used.fadeOut !== fadeNow(publishOptions.fadeOut) ||
                                                (made.outro !== null && made.used.outroLoops !== publishOptions.outroLoops[o])));
                                        const partText = (part: PublishedVideo["intro"], label: string) =>
                                          part
                                            ? `${label}${part.kind === "image" ? ` (image, ${part.seconds} s)` : ""}${(part.loops || 1) > 1 ? ` ×${part.loops}` : ""}${
                                                part.source === "file" ? " [own file]" : ""
                                              }`
                                            : "";
                                        const fades = made?.used
                                          ? [
                                              made.used.fadeIn > 0 ? `fade in ${made.used.fadeIn} s` : "",
                                              made.used.fadeOut > 0 ? `fade out ${made.used.fadeOut} s` : "",
                                              made.choice?.mascot ? "mascot" : "",
                                              made.choice?.logo ? "logo" : "",
                                              (made.choice?.speed ?? 1) !== 1 ? `${made.choice?.speed}× speed` : "",
                                              made.choice?.disclaimer?.on ? `disclaimer ${made.choice.disclaimer.seconds} s` : "",
                                            ].filter(Boolean)
                                          : [];
                                        const src = made
                                          ? `/api/publish/file?${new URLSearchParams({ storyId: story.id, runId: run.id, v: made.createdAt })}`
                                          : "";
                                        const parts = made
                                          ? [partText(made.intro, "intro"), made.main ? `edited video (${made.main.name})` : "video", partText(made.outro, "outro")]
                                              .filter(Boolean)
                                              .join(" + ")
                                          : "";
                                        return (
                                          <div className="mt-3 rounded-xl border border-line bg-background/40 p-3 text-xs">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                              <span className="text-muted">
                                                <span className="font-medium text-foreground">Published version</span>
                                                {made
                                                  ? ` · ${parts}${fades.length > 0 ? ` · ${fades.join(", ")}` : ""}${made.custom ? " · own choices" : ""} · ${Math.round(
                                                      made.duration,
                                                    )} s · ${made.width}×${made.height} · made ${new Date(made.createdAt).toLocaleString()}`
                                                  : shape === "square"
                                                    ? " · square videos have no intro or outro"
                                                    : ` · intro + this video + outro${kind ? ` (${kind})` : ""}`}
                                              </span>
                                              <span className="flex flex-wrap items-center gap-2">
                                                {made && (
                                                  <>
                                                    <button
                                                      type="button"
                                                      onClick={() =>
                                                        setShowPublished((list) =>
                                                          list.includes(run.id) ? list.filter((id) => id !== run.id) : [...list, run.id],
                                                        )
                                                      }
                                                      className="rounded-full border border-line px-2.5 py-0.5 text-foreground hover:border-accent"
                                                    >
                                                      {showPublished.includes(run.id) ? "Hide" : "▶ Play"}
                                                    </button>
                                                    <a
                                                      href={src}
                                                      download={`${story.code}-${made.orientation}-published.mp4`}
                                                      title="Download the published version"
                                                      className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted hover:text-foreground"
                                                    >
                                                      {Icons.download}
                                                    </a>
                                                    <IconButton
                                                      label="Delete the published version"
                                                      onClick={() => void deletePublishedVersion(run)}
                                                      className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted hover:text-red-300"
                                                    >
                                                      {Icons.trash}
                                                    </IconButton>
                                                  </>
                                                )}
                                                {shape !== "square" && (
                                                  <button
                                                    type="button"
                                                    disabled={making}
                                                    onClick={() => setPublishPanel(panelOpen ? null : run.id)}
                                                    title="Choose the intro, outro, fades and outro plays for this video (Settings' ones to start with), or a version of it edited outside the app, then make it as one MP4"
                                                    className={`rounded-full border border-accent/60 px-2.5 py-0.5 hover:bg-accent/10 disabled:opacity-50 ${
                                                      panelOpen ? "bg-accent/15 text-foreground" : "text-accent"
                                                    }`}
                                                  >
                                                    {making ? "Making…" : made ? "Remake…" : "Make published version…"}
                                                  </button>
                                                )}
                                              </span>
                                            </div>
                                            {branding && !inSettings && !made && !panelOpen && shape !== "square" && (
                                              <p className="mt-1 text-muted">
                                                No {kind || ""} intro or outro in{" "}
                                                <Link href="/settings" className="text-accent hover:underline">
                                                  Settings
                                                </Link>{" "}
                                                yet; you can still pick a file for this video only.
                                              </p>
                                            )}
                                            {(staleClips || staleOptions) && (
                                              <p className="mt-1 text-amber-300">
                                                The {made.orientation} {staleClips ? "intro or outro" : "fades, outro plays or image seconds"} changed in
                                                Settings since this was made: Remake to use {staleClips ? "the new one" : "them"}.
                                              </p>
                                            )}
                                            {panelOpen && (
                                              <PublishPanel
                                                storyId={story.id}
                                                runId={run.id}
                                                orientation={(made?.main ? made.orientation : kind) || made?.orientation || "landscape"}
                                                branding={branding}
                                                options={publishOptions}
                                                previous={
                                                  made ? { choice: made.custom ? made.choice : undefined, intro: made.intro, outro: made.outro, main: made.main } : null
                                                }
                                                busy={making}
                                                onMake={(choice) => void publishRun(run, choice)}
                                                onCancel={() => setPublishPanel(null)}
                                              />
                                            )}
                                            {publishError && <p className="mt-1 text-red-300">{publishError}</p>}
                                            {made && showPublished.includes(run.id) && (
                                              <VideoPlayer key={made.createdAt} src={src} layout="single" preload="metadata" className="mt-2 w-full rounded-xl border border-line bg-black" />
                                            )}
                                          </div>
                                        );
                                      })()}
                                  </>
                                )}
                              </li>
                              </Fragment>
                            );
                          })}
                        </ol>
                      )}
                    </div>
                  </div>
                  {(story.joins || []).length > 0 && (
                    <div className="mb-6">
                      <h2 className="mb-3 text-sm font-medium uppercase tracking-wider text-muted">Joined videos</h2>
                      <ol className="space-y-4">
                        {(story.joins || []).map((joined) => (
                          <li key={joined.id} className="rounded-2xl border border-line bg-card p-4">
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                              <span className="font-medium text-foreground">
                                {joined.kind === "assembled"
                                  ? `Assembled · #${story.code} · ${joined.parts.length} segment${joined.parts.length === 1 ? "" : "s"}`
                                  : joined.parts.map((part) => `#${part.code}`).join(joined.bridge ? " → bridge → " : " → ")}
                                {joined.bridge && (
                                  <span
                                    className={`ml-2 font-normal ${
                                      joined.bridge.status === "done"
                                        ? "text-emerald-300"
                                        : joined.bridge.status === "error"
                                          ? "text-red-300"
                                          : joined.bridge.status === "cancelled"
                                            ? "text-muted"
                                            : "text-amber-300"
                                    }`}
                                  >
                                    {joined.bridge.status === "queued" && "Bridge queued in ComfyUI"}
                                    {joined.bridge.status === "running" && "Rendering the bridge…"}
                                    {joined.bridge.status === "assembling" && "Joining…"}
                                    {joined.bridge.status === "done" && "Smooth bridge"}
                                    {joined.bridge.status === "error" && `Failed: ${joined.bridge.error || "unknown error"}`}
                                    {joined.bridge.status === "cancelled" && "Stopped"}
                                    {(joined.bridge.status === "queued" || joined.bridge.status === "running") && (
                                      <button
                                        type="button"
                                        onClick={() => void stopBridge(joined)}
                                        className="ml-2 rounded-full border border-red-400/50 px-2.5 py-0.5 text-red-300 hover:bg-red-400/10"
                                      >
                                        Stop
                                      </button>
                                    )}
                                  </span>
                                )}
                              </span>
                              <span>
                                {new Date(joined.createdAt).toLocaleString()} · {Math.round(joined.duration)} s · {joined.width}×{joined.height}
                                <a
                                  href={`/api/joins/file?${new URLSearchParams({ storyId: story.id, id: joined.id })}`}
                                  download={
                                    joined.kind === "assembled"
                                      ? `${story.code}-assembled.mp4`
                                      : `${joined.parts.map((part) => part.code).join("-")}-joined.mp4`
                                  }
                                  title="Download the joined video"
                                  className="ml-2 inline-flex h-6 w-6 items-center justify-center rounded-full text-muted hover:text-foreground"
                                >
                                  {Icons.download}
                                </a>
                                <IconButton
                                  label="Delete joined video"
                                  onClick={() => void deleteJoin(joined)}
                                  className="ml-1 inline-flex h-6 w-6 items-center justify-center rounded-full text-muted hover:text-red-300"
                                >
                                  {Icons.trash}
                                </IconButton>
                              </span>
                            </div>
                            {(!joined.bridge || joined.bridge.status === "done") && (
                              <VideoPlayer
                                src={`/api/joins/file?${new URLSearchParams({ storyId: story.id, id: joined.id })}`}
                                layout="single"
                                preload="metadata"
                                className="w-full rounded-xl border border-line bg-black"
                              />
                            )}
                            {joined.bridge && (
                              <p className="mt-2 text-xs text-muted">
                                Bridge: {joined.bridge.seconds} s new, {joined.bridge.steps} steps, seed {joined.bridge.seed},{" "}
                                {joined.bridge.width}×{joined.bridge.height} · {joined.bridge.prompt}
                              </p>
                            )}
                            <ol className="mt-3 space-y-1 text-xs">
                              {joined.parts.map((part, index) => (
                                <li key={`${part.runId}-${index}`} className="text-foreground/90">
                                  <span className="font-medium text-accent">{index + 1}.</span>{" "}
                                  {joined.kind === "assembled" ? (
                                    <span className="text-muted">{part.label}</span>
                                  ) : (
                                    <>
                                      #{part.code} {part.title} <span className="text-muted">· {part.label}</span>
                                    </>
                                  )}
                                </li>
                              ))}
                            </ol>
                            <input
                              defaultValue={joined.note}
                              onBlur={(event) => {
                                const current = storyRef.current;
                                if (!current || event.target.value === joined.note) return;
                                patchStory({
                                  joins: (current.joins || []).map((item) => (item.id === joined.id ? { ...item, note: event.target.value } : item)),
                                });
                              }}
                              placeholder="note"
                              className="mt-3 w-full rounded-md border border-line bg-background px-2 py-1 text-xs text-foreground"
                            />
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                  {(story.comparisons || []).length > 0 && (
                    <details className="mb-6">
                      <summary className="mb-3 cursor-pointer text-sm font-medium uppercase tracking-wider text-muted hover:text-foreground">
                        More · comparisons ({(story.comparisons || []).length})
                      </summary>
                      <ol className="space-y-4">
                        {(story.comparisons || []).map((comparison) => (
                          <li key={comparison.id} className="rounded-2xl border border-line bg-card p-4">
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                              <span className="font-medium text-foreground">
                                {comparison.items.map((item) => item.letter).join(" vs ")}
                              </span>
                              <span>
                                {new Date(comparison.createdAt).toLocaleString()} · {Math.round(comparison.duration)} s · audio from{" "}
                                {comparison.items[comparison.audioFrom]?.letter || "A"}
                                <IconButton
                                  label="Delete comparison"
                                  onClick={() => void deleteComparison(comparison)}
                                  className="ml-2 inline-flex h-6 w-6 items-center justify-center rounded-full text-muted hover:text-red-300"
                                >
                                  {Icons.trash}
                                </IconButton>
                              </span>
                            </div>
                            <VideoPlayer
                              src={`/api/compare/file?${new URLSearchParams({ storyId: story.id, id: comparison.id })}`}
                              layout="single"
                              preload="metadata"
                              onFloat={() => goTo("prompts")}
                              className="w-full rounded-xl border border-line bg-black"
                            />
                            <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">
                              {comparison.items.map((item) => {
                                const run = story.videos.find((candidate) => candidate.id === item.runId);
                                return (
                                  <Fragment key={item.letter}>
                                    <dt className="font-medium text-accent">{item.letter}</dt>
                                    <dd className="min-w-0 text-foreground/90">
                                      {item.lines.map((line) => line.replace(/^[A-D] · /, "")).join(" · ")}
                                      <span className="ml-2 text-muted">
                                        {run
                                          ? run.rating
                                            ? `${"★".repeat(run.rating)} ${run.note || ""}`
                                            : run.note || ""
                                          : "(generation deleted)"}
                                      </span>
                                    </dd>
                                  </Fragment>
                                );
                              })}
                            </dl>
                            <input
                              defaultValue={comparison.note}
                              onBlur={(event) => {
                                if (event.target.value !== comparison.note) noteComparison(comparison.id, event.target.value);
                              }}
                              placeholder="note: which one wins and why"
                              className="mt-3 w-full rounded-md border border-line bg-background px-2 py-1 text-xs text-foreground"
                            />
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}
                </>
              );
            })()}
          </section>
        )}
      </main>
      {picturePicker && story && (
        <SegmentPicturePicker
          title={`Picture for segment ${picturePicker.number}`}
          groups={pictureGroups(story, picturePicker.segmentId)}
          current={story.segmentImages?.[picturePicker.segmentId]}
          onPick={(picture) => {
            const latest = storyRef.current || story;
            patchStory({
              segmentImages: {
                ...(latest.segmentImages || {}),
                [picturePicker.segmentId]: { filename: picture.filename, subfolder: picture.subfolder, type: picture.type, originalName: picture.label },
              },
              noReference: withoutNoReference(latest, picturePicker.segmentId),
            });
            setPicturePicker(null);
          }}
          onClose={() => setPicturePicker(null)}
        />
      )}
      {gridPicker && story && (
        <GridScenePicker
          sources={story.referenceImages.map((image) => ({
            id: image.id,
            label: `${image.originalName || image.filename}${image.id === story.selectedImageId ? " (selected)" : ""}`,
            name: image.originalName || image.filename,
            src: imageSrc(image),
          }))}
          initialId={story.selectedImageId || ""}
          title={`Pick from grid · segment ${gridPicker.number}. ${segmentTitle(story.frames, gridPicker.segmentId)}`}
          busy={segmentImageBusy === gridPicker.segmentId}
          targetAspect={(() => {
            // The video keeps the selected reference image's shape (a grid's panel shape).
            const image = story.referenceImages.find((item) => item.id === story.selectedImageId);
            return aspectNumber(image?.grid?.panelAspectRatio || image?.aspectRatio);
          })()}
          onPick={(file) => {
            const segment = (storyRef.current || story).segments.find((item) => item.id === gridPicker.segmentId);
            if (!segment) return;
            void setSegmentImage(segment, file, gridPicker.number).then(() => setGridPicker(null));
          }}
          onClose={() => setGridPicker(null)}
        />
      )}
      {rerenderRunId && story && (() => {
        const run = story.videos.find((item) => item.id === rerenderRunId);
        return run ? (
          <RerenderDialog
            story={story}
            run={run}
            busy={busy === "video"}
            onClose={() => setRerenderRunId(null)}
            onStart={(numbers, newSeed) => void rerenderTake(run, numbers, newSeed)}
          />
        ) : null;
      })()}
      {takePicker && story && (
        <TakePicker
          currentStoryId={story.id}
          projectId={story.projectId}
          prefer={Number(story.code) + (takePicker.mode === "join" ? 1 : -1)}
          title={takePicker.mode === "join" ? "Join with another story's take" : "Start from another story's ending"}
          hint={
            takePicker.mode === "join"
              ? "Makes one video: this take and the picked one, one after the other (the second is fitted to the first one's size). It is kept under Joined videos here; nothing is rendered again."
              : "The picked take's very last frame becomes this segment's picture, so the segment starts where that story ended. Saved right away; ↩ under the picture goes back."
          }
          confirmLabel={takePicker.mode === "join" ? (joinBridge ? "Render bridge and join" : "Join") : "Use its last frame"}
          busy={takeBusy}
          includeCurrent={takePicker.mode === "join"}
          extra={
            takePicker.mode === "join" ? (
              <div className="mb-1 space-y-2 text-xs text-foreground">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={joinThisFirst} onChange={(event) => setJoinThisFirst(event.target.checked)} />
                  This story&apos;s take plays first (untick to put the picked one first)
                </label>
                <label className="flex items-start gap-2">
                  <input type="checkbox" checked={joinBridge} onChange={(event) => setJoinBridge(event.target.checked)} className="mt-0.5" />
                  <span>
                    Smooth bridge, generated in ComfyUI: H3 (first/last-frame model) renders a short clip that starts on the
                    first take&apos;s last second and ends on the second take&apos;s first second, picture and sound, so both
                    seams flow. Smoothest when the second story&apos;s segment 1 was started from the first take&apos;s last
                    frame (film button on its Prompts step); otherwise H3 tends to cut into the second take. Untick to just
                    play the two back to back.
                  </span>
                </label>
                {joinBridge && (
                  <div className="space-y-2 rounded-lg border border-line p-2">
                    <textarea
                      value={bridgePrompt}
                      onChange={(event) => setBridgePrompt(event.target.value)}
                      rows={3}
                      placeholder="What happens in the bridge. Leave empty: written from the first story's last frame and the second story's first frame, without spoken lines."
                      className="w-full rounded-md border border-line bg-background p-2 text-xs text-foreground"
                    />
                    <div className="flex flex-wrap items-center gap-4">
                      <label className="flex items-center gap-2">
                        New seconds
                        <input
                          type="number"
                          min={1}
                          max={8}
                          value={bridgeSeconds}
                          onChange={(event) => setBridgeSeconds(Math.min(8, Math.max(1, Number(event.target.value) || 3)))}
                          className="w-16 rounded-md border border-line bg-background px-2 py-1"
                        />
                      </label>
                      <span className="text-muted">
                        Size, seed and quality follow the first take (ULTRA FAST / DEV: 8 turbo steps, FULL: 14).
                      </span>
                    </div>
                  </div>
                )}
              </div>
            ) : null
          }
          onPick={(take) =>
            void (takePicker.mode === "join"
              ? joinTakes(takePicker.runId, take, joinThisFirst)
              : applyLastFrame(takePicker.segmentId, take))
          }
          onClose={() => !takeBusy && setTakePicker(null)}
        />
      )}
      {viewer && (
        <Lightbox
          slides={viewer.slides}
          index={viewer.index}
          onIndex={(index) => setViewer((current) => (current ? { ...current, index } : current))}
          onClose={() => setViewer(null)}
        />
      )}
      <LoraDialog
        open={loraOpen}
        value={story.videoSettings.loras || []}
        onClose={() => setLoraOpen(false)}
        onSave={(loras) => {
          updateVideoSettings({ loras });
          setLoraOpen(false);
        }}
      />
      <UpdateCommentDialog
        open={updateOpen}
        segments={story.segments}
        options={story.segments.map((segment, index) => ({
          id: segment.id,
          number: index + 1,
          title: segmentTitle(story.frames, segment.id, `Prompt ${index + 1}`),
        }))}
        busy={busy === "update"}
        onClose={() => {
          if (busy !== "update") setUpdateOpen(false);
        }}
        onPreview={previewUpdate}
        onPreviewOther={async (comment: string, ids: string[]) => {
          let result: PromptSegment[] = [];
          await viaOther(async () => {
            result = await previewUpdate(comment, ids);
          });
          return result;
        }}
        onApply={applyUpdate}
      />
      {otherAi.panel}
    </div>
  );
}

// Ref2VA prompts come in two styles: timestamped beats for the long take, or the
// timestamp-free style the Story V2 workflow was proven with.
function PromptStyleSelect({
  value,
  reference,
  disabled,
  onChange,
}: {
  value: PromptStyle;
  reference: boolean;
  disabled: boolean;
  onChange: (value: PromptStyle) => void;
}) {
  return (
    <label
      className="flex items-center gap-2 text-xs text-muted"
      title={
        reference
          ? "Style used the next time prompts are written. Story V2: no timestamps, continuous segments open already in progress, absent characters left out."
          : "Prompt styles apply to reference-image prompts only. Select a reference image on the Image step."
      }
    >
      Prompt style
      <select
        value={reference ? value : "long-take"}
        disabled={disabled || !reference}
        onChange={(event) => onChange(event.target.value as PromptStyle)}
        className="rounded-md border border-line bg-background px-2 py-1 text-sm text-foreground"
      >
        <option value="long-take">Long take (timestamped)</option>
        <option value="story-v2">Story V2 (no timestamps)</option>
      </select>
    </label>
  );
}

// The optional H3 prompting tips (comedy timing, chaining, continuity, emotion, things H3
// does badly). The format, dialogue and no-on-screen-text rules always apply.
function H3TipsCheckbox({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      className="flex items-center gap-2 text-xs text-muted"
      title="Include the H3 prompting tips (comedy timing, segment chaining, continuity, emotion, things H3 does badly) when writing or updating prompts. The prompt format, dialogue and no-on-screen-text rules always apply."
    >
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      H3 tips
    </label>
  );
}
