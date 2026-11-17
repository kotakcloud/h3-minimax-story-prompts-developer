// Starting a video render and following it, shared by the story page (components/workshop.tsx: runVideo and the
// status poll) and the MCP tools (lib/mcp-tools.ts), so a render started from Claude Code is the same request and
// the same VideoRun record as one started with the Generate video button.

import { newId } from "@/lib/browser-safe";
import { isFastEngine } from "@/lib/engines";
import { frameFor } from "@/lib/segment-ids";
import { activePromptStyle, type PromptSegment, type ReferenceImage, type Story, type VideoEngine, type VideoRun } from "@/lib/types";

type Picture = { filename: string; subfolder: string; type: string };
type StoryRef = { storyId: string; code: string };

// Workflows that take a picture per segment (and so can continue into another story's segments).
export function isFastOrV2(engine: VideoEngine | undefined) {
  return isFastEngine(engine) || engine === "story-v2";
}

// The 1-based segments a video renders: the test range when set, else all of them.
export function renderRange(settings: Story["videoSettings"], count: number) {
  const to = settings.onlyFirst > 0 ? Math.min(settings.onlyFirst, count) : count;
  const from = Math.min(Math.max(1, settings.onlyFrom || 1), Math.max(1, to));
  return { from, to };
}

type OtherSegment = { duration: number; prompt: string; join?: "cut" | "continuous"; image: Picture };
type OtherPart = { story: Story; entries: OtherSegment[]; firstIndex: number };

export type VideoPlan = {
  // The JSON body for POST /api/video.
  body: Record<string, unknown>;
  settings: Story["videoSettings"];
  ultra: boolean;
  range: { from: number; to: number };
  image: ReferenceImage;
  loras: { name: string; strength: number }[];
  renderSegments: PromptSegment[];
  beforeSegments: OtherSegment[];
  intoSegments: OtherSegment[];
  beforePart: OtherPart | null;
  intoPart: OtherPart | null;
};

// What to render: the story's selected reference image and its (test range of) segments, with another story's
// segments before (Start from) or after (Continue into) them. overrides: settings for this one run only.
// loadStory reads another story (throwing when it cannot).
export async function planVideo(
  current: Story,
  overrides: Partial<Story["videoSettings"]>,
  loadStory: (ref: StoryRef) => Promise<Story>,
): Promise<VideoPlan> {
  const image = current.referenceImages.find((item) => item.id === current.selectedImageId);
  if (!image) throw new Error("Select a reference image on the Image step first.");
  const settings = { ...current.videoSettings, ...overrides };
  const ultra = settings.ultraFast && settings.devMode && isFastEngine(settings.engine);
  // Test mode: only a range of segments; enhancement LoRAs from the LoRA popup.
  const range = renderRange(settings, current.segments.length);
  const renderSegments = current.segments.slice(range.from - 1, range.to);
  // Another story's segments in the same take: its first ones after this story's (Continue into) or its last
  // ones before them (Start from). Each gets the picture its own story gives it (its own picture, else its
  // storyboard panel, else that story's reference image), and the segment after the seam continues the one
  // before it, so the workflow joins the two stories like any two segments.
  async function otherSegments(
    ref: StoryRef,
    pick: (segments: PromptSegment[]) => PromptSegment[],
    firstJoin: "continuous" | "own",
  ): Promise<OtherPart> {
    const other = await loadStory(ref);
    const otherImage = other.referenceImages.find((item) => item.id === other.selectedImageId);
    if (!otherImage) throw new Error(`#${other.code} has no reference image selected, so its segments have no picture.`);
    const picked = pick(other.segments);
    const entries = picked.map((segment, index) => {
      const frame = frameFor(other.frames, segment.id);
      const panel = segment.panel ?? frame?.panel ?? 0;
      const own = other.segmentImages?.[segment.id];
      const panelImage = otherImage.grid && other.gridFeed === "panels" && panel >= 1 ? otherImage.grid.panels[panel - 1] : undefined;
      const picture = own || panelImage || otherImage;
      const join = index === 0 && firstJoin === "continuous" ? "continuous" : (segment.join ?? frame?.join);
      return {
        duration: segment.duration,
        prompt: segment.prompt,
        ...(join ? { join } : {}),
        image: { filename: picture.filename, subfolder: picture.subfolder, type: picture.type },
      };
    });
    const firstIndex = picked.length ? other.segments.indexOf(picked[0]) + 1 : 1;
    return { story: other, entries, firstIndex };
  }
  const into = settings.continueInto && isFastOrV2(settings.engine) ? settings.continueInto : null;
  const before = settings.startFrom && isFastOrV2(settings.engine) ? settings.startFrom : null;
  const intoPart = into ? await otherSegments(into, (list) => list.slice(0, Math.max(1, into.segments)), "continuous") : null;
  const beforePart = before ? await otherSegments(before, (list) => list.slice(-Math.max(1, before.segments)), "own") : null;
  const intoSegments = intoPart?.entries || [];
  const beforeSegments = beforePart?.entries || [];
  const loras = (settings.loras || []).filter((lora) => lora.enabled).map((lora) => ({ name: lora.name, strength: lora.strength }));
  const body = {
    storyId: current.id,
    segments: [
      ...beforeSegments,
      ...renderSegments.map((segment, index) => {
        const frame = frameFor(current.frames, segment.id);
        return {
          duration: segment.duration,
          prompt: segment.prompt,
          // After another story's last segments, this story's first one continues the take.
          join: index === 0 && beforeSegments.length ? "continuous" : (segment.join ?? frame?.join),
          panel: segment.panel ?? frame?.panel,
          ...(current.segmentImages?.[segment.id] ? { image: current.segmentImages[segment.id] } : {}),
        };
      }),
      ...intoSegments,
    ],
    image: { filename: image.filename, subfolder: image.subfolder, type: image.type },
    // Storyboard grid: the video takes the panel's aspect ratio, not the grid's.
    grid: image.grid ? { feed: current.gridFeed, panels: image.grid.panels } : undefined,
    loras,
    sampler: settings.sampler || undefined,
    scheduler: settings.scheduler || undefined,
    devMode: settings.devMode,
    ultra,
    seed: settings.seed,
    engine: settings.engine,
    aspectRatio: image.grid?.panelAspectRatio ?? image.aspectRatio,
    megapixels: settings.v2Megapixels,
    steps: settings.v2Steps,
    devMegapixels: settings.v2DevMegapixels,
    devSteps: settings.v2DevSteps,
  };
  return { body, settings, ultra, range, image, loras, renderSegments, beforeSegments, intoSegments, beforePart, intoPart };
}

// The VideoRun kept on the story (newest first in story.videos) for a render /api/video accepted.
export function videoRunRecord(
  plan: VideoPlan,
  current: Story,
  data: { promptId: string; project: string; size?: { width?: unknown; height?: unknown }; steps?: unknown },
): VideoRun {
  const { settings, ultra, range, image, loras, renderSegments, beforeSegments, intoSegments, beforePart, intoPart } = plan;
  const v2 = settings.engine === "story-v2";
  // Long take: the workflow's fixed DEV / FINAL resolution and steps.
  const longTake = settings.devMode ? { megapixels: 0.47, steps: 10 } : { megapixels: 0.8, steps: 16 };
  // Veda Turbo / Sage SLA: the canvas the server picked and the workflow's steps.
  const fast =
    data.size && typeof data.size.width === "number" && typeof data.size.height === "number"
      ? {
          megapixels: Math.round((data.size.width * data.size.height) / 10_000) / 100,
          steps: Number(data.steps) || 0,
          width: data.size.width,
          height: data.size.height,
        }
      : null;
  const intoStory = intoPart?.story || null;
  return {
    id: newId(),
    promptId: data.promptId,
    project: data.project,
    devMode: settings.devMode,
    ...(ultra ? { ultraFast: true } : {}),
    ...(settings.notifySound ? { notifySound: true } : {}),
    ...(settings.autoPlay ? { autoPlay: true } : {}),
    ...(settings.autoPlayPip ? { autoPlayPip: true } : {}),
    seed: settings.seed,
    engine: settings.engine,
    ...(settings.sampler ? { sampler: settings.sampler } : {}),
    ...(settings.scheduler ? { scheduler: settings.scheduler } : {}),
    ...(v2
      ? {
          megapixels: settings.devMode ? settings.v2DevMegapixels : settings.v2Megapixels,
          steps: settings.devMode ? settings.v2DevSteps : settings.v2Steps,
        }
      : fast || longTake),
    segmentCount: beforeSegments.length + renderSegments.length + intoSegments.length,
    ...(beforePart
      ? {
          startedFrom: {
            storyId: beforePart.story.id,
            code: beforePart.story.code,
            title: beforePart.story.title,
            segments: beforeSegments.length,
            firstSegment: beforePart.firstIndex,
          },
        }
      : {}),
    totalSegments: current.segments.length,
    ...(settings.continueInto && intoStory
      ? { continuedInto: { storyId: intoStory.id, code: intoStory.code, title: intoStory.title, segments: intoSegments.length } }
      : {}),
    ...(range.from > 1 ? { firstSegment: range.from } : {}),
    ...(loras.length ? { loras } : {}),
    revisionId: current.activeRevisionId,
    promptStyle: activePromptStyle(current),
    durations: [
      ...beforeSegments.map((segment) => segment.duration),
      ...renderSegments.map((segment) => segment.duration),
      ...intoSegments.map((segment) => segment.duration),
    ],
    aspectRatio: image.grid?.panelAspectRatio ?? image.aspectRatio,
    imageId: image.id,
    ...(image.grid ? { gridFeed: current.gridFeed } : {}),
    imageFilename: image.filename,
    status: "queued",
    segmentsDone: 0,
    error: "",
    video: null,
    createdAt: new Date().toISOString(),
    finishedAt: "",
  };
}

// The query for GET /api/video/status of a run.
export function videoStatusQuery(run: VideoRun): string {
  return new URLSearchParams({
    promptId: run.promptId,
    project: run.project,
    segments: String(run.segmentCount),
    // Segment files count from when this run started running: a run queued behind another in the same
    // project folder must not count the earlier run's clips as its own.
    startedAt: run.runningSince || run.createdAt,
  }).toString();
}

export type VideoStatus = {
  status: VideoRun["status"];
  segmentsDone: number;
  video?: VideoRun["video"];
  error?: string;
  queuePosition?: number;
};

// What a status reading changes on the run, or null when nothing changed.
export function videoRunChanges(run: VideoRun, data: VideoStatus): Partial<VideoRun> | null {
  if (data.status === run.status && data.segmentsDone === run.segmentsDone && (data.error || "") === run.error) return null;
  const finished = data.status === "done" || data.status === "error" || data.status === "cancelled";
  const startsRunning = data.status === "running" && !run.runningSince;
  return {
    status: data.status,
    // The first reading that sees it running counts nothing yet (its clock starts now).
    segmentsDone: startsRunning ? 0 : data.segmentsDone,
    video: data.video || null,
    error: data.error || "",
    finishedAt: finished ? new Date().toISOString() : "",
    ...(startsRunning ? { runningSince: new Date().toISOString() } : {}),
  };
}
