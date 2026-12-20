// Starting a video render and following it, shared by the story page (components/workshop.tsx: runVideo and the
// status poll) and the MCP tools (lib/mcp-tools.ts), so a render started from Claude Code is the same request and
// the same VideoRun record as one started with the Generate video button.

import { newId } from "@/lib/browser-safe";
import { isFastEngine } from "@/lib/engines";
import { frameFor } from "@/lib/segment-ids";
import { activePromptStyle, type PromptSegment, type ReferenceImage, type Story, type VideoEngine, type VideoRun } from "@/lib/types";

import { devUpscale, isFullTake } from "@/lib/types";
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

type OtherSegment = { duration: number; prompt: string; join?: "cut" | "continuous"; image?: Picture; noImage?: true };

export type StoryVoice = { subject: number; name: string; file: Picture };

// The story's voice samples as the video request wants them: one per character that has one, by S-number.
export function storyVoices(story: Story): StoryVoice[] {
  return story.characters
    .flatMap((character) => {
      const sample = story.voiceSamples?.[character.id];
      const subject = Number(/^S(\d+)$/i.exec(character.id)?.[1] || 0);
      return sample && subject >= 1
        ? [{ subject, name: character.name, file: { filename: sample.filename, subfolder: sample.subfolder, type: sample.type } }]
        : [];
    })
    .sort((a, b) => a.subject - b.subject);
}
type OtherPart = { story: Story; entries: OtherSegment[]; firstIndex: number };

export type VideoPlan = {
  // The JSON body for POST /api/video.
  body: Record<string, unknown>;
  settings: Story["videoSettings"];
  ultra: boolean;
  devPlus: boolean;
  // DEV 2nd pass on the DEV canvas or DEV+ (x1.5 latent refine): not with ultra.
  devTwoPass: boolean;
  range: { from: number; to: number };
  image: ReferenceImage;
  loras: { name: string; strength: number }[];
  // The voice samples sent (one per character that has one), in <Audio k> order.
  voices: StoryVoice[];
  renderSegments: PromptSegment[];
  beforeSegments: OtherSegment[];
  intoSegments: OtherSegment[];
  beforePart: OtherPart | null;
  intoPart: OtherPart | null;
  // The video's aspect ratio (the picture's, or the one asked for).
  aspectRatio: string;
};

// What to render: the story's selected reference image and its (test range of) segments, with another story's
// segments before (Start from) or after (Continue into) them. overrides: settings for this one run only.
// loadStory reads another story (throwing when it cannot). aspectRatio: a video shape other than the picture's (the
// pictures are references, not first frames, so the video need not have their shape).
export async function planVideo(
  current: Story,
  overrides: Partial<Story["videoSettings"]>,
  loadStory: (ref: StoryRef) => Promise<Story>,
  aspectRatio?: string,
): Promise<VideoPlan> {
  const image = current.referenceImages.find((item) => item.id === current.selectedImageId);
  if (!image) throw new Error("Select a reference image on the Image step first.");
  const settings = { ...current.videoSettings, ...overrides };
  const ultra = settings.ultraFast && settings.devMode && isFastEngine(settings.engine);
  const devPlus = Boolean(settings.devPlus) && settings.devMode && isFastEngine(settings.engine) && !ultra;
  const twoPass = !settings.devMode && isFastEngine(settings.engine) && (settings.twoPass === "fast" || settings.twoPass === "sharp") ? settings.twoPass : undefined;
  const devTwoPass = settings.devMode && isFastEngine(settings.engine) && Boolean(settings.devTwoPass) && !ultra;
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
        ...(other.noReference?.includes(segment.id)
          ? { noImage: true as const }
          : { image: { filename: picture.filename, subfolder: picture.subfolder, type: picture.type } }),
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
  const voices = settings.useVoiceSamples && isFastOrV2(settings.engine) ? storyVoices(current) : [];
  // Storyboard grid: the video takes the panel's aspect ratio, not the grid's.
  const videoAspect = aspectRatio || image.grid?.panelAspectRatio || image.aspectRatio;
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
          // No reference image: the segment continues from the previous one's last frames only.
          ...(current.noReference?.includes(segment.id)
            ? { noImage: true }
            : current.segmentImages?.[segment.id]
              ? { image: current.segmentImages[segment.id] }
              : {}),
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
    devPlus,
    ...(twoPass ? { twoPass } : {}),
    ...(devTwoPass ? { devTwoPass: true } : {}),
    ...(devTwoPass && devUpscale(settings.devUpscale) !== 1.5 ? { devUpscale: devUpscale(settings.devUpscale) } : {}),
    seed: settings.seed,
    ...(settings.seedsFromTake && isFastEngine(settings.engine) ? { seedsFrom: settings.seedsFromTake } : {}),
    ...(settings.firstPassFromTake && devTwoPass ? { firstPassFrom: settings.firstPassFromTake } : {}),
    engine: settings.engine,
    aspectRatio: videoAspect,
    megapixels: settings.v2Megapixels,
    steps: settings.v2Steps,
    devMegapixels: settings.v2DevMegapixels,
    devSteps: settings.v2DevSteps,
    ...(voices.length ? { voices } : {}),
    // Each take in a folder of its own (ref2va workflows), so its segments can be re-rendered later.
    ...(settings.keepTakeSegments !== false && isFastOrV2(settings.engine) ? { keepSegments: true } : {}),
  };
  return { body, settings, ultra, devPlus, devTwoPass, range, image, loras, voices, renderSegments, beforeSegments, intoSegments, beforePart, intoPart, aspectRatio: videoAspect };
}

// A finished FULL take of the whole story (no test range, not continued into or started from another story).
export function isWholeFullTake(run: VideoRun): boolean {
  if (run.status !== "done" || !run.video || !isFullTake(run) || run.ultraFast) return false;
  if (run.continuedInto || run.startedFrom || (run.firstSegment && run.firstSegment > 1)) return false;
  return !(run.totalSegments && run.segmentCount < run.totalSegments);
}

// The "Latest FULL" take: the newest whole FULL take, or the one the owner marked if none finished after the mark.
// A re-render of it finishes later, so it becomes the Latest FULL in turn.
export function latestFullTake(story: Story): VideoRun | null {
  let latest: VideoRun | null = null;
  for (const run of story.videos) {
    if (isWholeFullTake(run) && (!latest || (run.finishedAt || run.createdAt) > (latest.finishedAt || latest.createdAt))) latest = run;
  }
  const mark = story.fullTakeMark;
  const marked = mark && story.videos.find((run) => run.id === mark.runId && isWholeFullTake(run));
  if (marked && latest && mark.at >= (latest.finishedAt || latest.createdAt)) return marked;
  return latest;
}

// The take a same-take re-render updates: the Latest FULL take when there is one, else the newest finished take of the
// whole story that can be re-rendered segment by segment (DEV or Ultra fast too).
export function latestWholeTake(story: Story): VideoRun | null {
  const full = latestFullTake(story);
  if (full) return full;
  let latest: VideoRun | null = null;
  for (const run of story.videos) {
    if (run.status !== "done" || !run.video || !isFastOrV2(run.engine)) continue;
    if (run.continuedInto || run.startedFrom || (run.firstSegment && run.firstSegment > 1)) continue;
    if (run.totalSegments && run.segmentCount < run.totalSegments) continue;
    if (!latest || (run.finishedAt || run.createdAt) > (latest.finishedAt || latest.createdAt)) latest = run;
  }
  return latest;
}

// The ranges a re-render of some segments needs (1-based, sorted): each chosen segment and every segment after it that
// continues from it (join "continuous" starts from the previous segment's ending, so it must follow a new ending too).
// Ranges that touch are one range (one ComfyUI job).
export function rerenderRanges(story: Story, numbers: number[]): { start: number; count: number }[] {
  const count = story.segments.length;
  const joins = story.segments.map((segment) => segment.join ?? frameFor(story.frames, segment.id)?.join);
  const marked = new Set<number>();
  for (const number of numbers) {
    if (!(number >= 1 && number <= count)) continue;
    let next = number;
    marked.add(next);
    while (next < count && joins[next] === "continuous") {
      next += 1;
      marked.add(next);
    }
  }
  const ranges: { start: number; count: number }[] = [];
  for (const number of [...marked].sort((a, b) => a - b)) {
    const last = ranges[ranges.length - 1];
    if (last && last.start + last.count === number) last.count += 1;
    else ranges.push({ start: number, count: 1 });
  }
  return ranges;
}

// Why a take cannot be re-rendered segment by segment, or null when it can (the server also checks its folder).
// resume: a stopped or failed take continued from its first missing segment (Resume) instead of a finished one.
// rendered: the 1-based segments this re-render renders again; they may have a new length, every other segment is
// reused from the take and must keep its length.
export function rerenderProblem(story: Story, run: VideoRun, resume = false, rendered?: Set<number>): string | null {
  if (resume) {
    if (run.status !== "cancelled" && run.status !== "error") return "Only a stopped or failed take can be resumed.";
  } else if (run.status !== "done" || !run.video) return "Only a finished take can be re-rendered.";
  if (!isFastOrV2(run.engine)) return "Only ref2va takes (Veda Turbo, Singularity Veda, Sage SLA, Story V2) can be re-rendered segment by segment.";
  if (run.continuedInto || run.startedFrom || (run.firstSegment && run.firstSegment > 1)) return "Only a take of the whole story (no test range, no other story) can be re-rendered segment by segment.";
  if (run.segmentCount !== story.segments.length) return "The story has a different number of segments than this take.";
  const changed = story.segments.findIndex(
    (segment, index) => run.durations && run.durations[index] !== segment.duration && !rendered?.has(index + 1),
  );
  if (changed >= 0) return `Segment ${changed + 1} is now ${story.segments[changed].duration} s long, not ${run.durations?.[changed]} s as in this take.`;
  return null;
}

// A re-render of some segments of a finished take: the story's current prompts and pictures for those segments (and
// the ones that continue from them), the take's workflow, quality, canvas, sampler and scheduler, and seed; every other
// segment is reused from the take (the server copies its project folder and renders only the ranges).
export async function planRerender(
  current: Story,
  base: VideoRun,
  numbers: number[],
  seed: number,
  loadStory: (ref: StoryRef) => Promise<Story>,
  options: { resume?: boolean; notifySound?: boolean } = {},
): Promise<{ plan: VideoPlan; ranges: { start: number; count: number }[]; rerendered: number[] }> {
  const ranges = rerenderRanges(current, numbers);
  const rendered = new Set(ranges.flatMap((range) => Array.from({ length: range.count }, (_, index) => range.start + index)));
  const problem = rerenderProblem(current, base, options.resume, rendered);
  if (problem) throw new Error(problem);
  if (!ranges.length) throw new Error("Choose the segments to re-render.");
  const v2 = base.engine === "story-v2";
  const overrides: Partial<Story["videoSettings"]> = {
    engine: base.engine,
    devMode: base.devMode,
    ultraFast: Boolean(base.ultraFast),
    devPlus: Boolean(base.devPlus),
    devTwoPass: Boolean(base.devTwoPass),
    devUpscale: devUpscale(base.devUpscale),
    twoPass: base.twoPass || "",
    seed,
    onlyFrom: 0,
    onlyFirst: 0,
    continueInto: undefined,
    startFrom: undefined,
    sampler: base.sampler || "",
    scheduler: base.scheduler || "",
    ...(options.notifySound ? { notifySound: true } : {}),
    ...(v2 && base.megapixels && base.steps
      ? { v2Megapixels: base.megapixels, v2DevMegapixels: base.megapixels, v2Steps: base.steps, v2DevSteps: base.steps }
      : {}),
  };
  const plan = await planVideo(current, overrides, loadStory, base.aspectRatio);
  delete (plan.body as { keepSegments?: boolean }).keepSegments;
  plan.body.rerender = {
    project: base.project,
    segmentCount: base.segmentCount,
    createdAt: base.createdAt,
    runningSince: base.runningSince,
    finishedAt: base.finishedAt,
    ranges,
    ...(options.resume ? { resume: true } : {}),
  };
  const rerendered = ranges.flatMap((range) => Array.from({ length: range.count }, (_, index) => range.start + index));
  return { plan, ranges, rerendered };
}

// Resume of a stopped or failed take: renders segments stored+1..N with the take's seed and settings into a copy of its
// folder and reuses the first `stored` (from GET /api/video/stored). The story's current prompts are used for the rest.
export async function planResume(
  current: Story,
  base: VideoRun,
  stored: number,
  loadStory: (ref: StoryRef) => Promise<Story>,
): Promise<{ plan: VideoPlan; ranges: { start: number; count: number }[]; rerendered: number[]; from: number }> {
  if (stored < 1) throw new Error("No segment of this take was finished, so there is nothing to resume from: render the video again.");
  // All stored (stopped while joining): render the last segment again so the take gets its joined video.
  const from = Math.min(stored + 1, base.segmentCount);
  const numbers = Array.from({ length: base.segmentCount - from + 1 }, (_, index) => from + index);
  const planned = await planRerender(current, base, numbers, base.seed, loadStory, { resume: true });
  return { ...planned, from };
}

// The VideoRun kept on the story (newest first in story.videos) for a render /api/video accepted.
export function videoRunRecord(
  plan: VideoPlan,
  current: Story,
  data: {
    promptId: string;
    project: string;
    size?: { width?: unknown; height?: unknown };
    steps?: unknown;
    promptIds?: unknown;
    kept?: unknown;
  },
): VideoRun {
  const { settings, ultra, devPlus, devTwoPass, range, image, loras, voices, renderSegments, beforeSegments, intoSegments, beforePart, intoPart } = plan;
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
    ...(Array.isArray(data.promptIds) && data.promptIds.length > 1 ? { promptIds: data.promptIds.map(String) } : {}),
    project: data.project,
    ...(data.kept === true ? { keptSegments: true } : {}),
    devMode: settings.devMode,
    ...(ultra ? { ultraFast: true } : {}),
    ...(devPlus ? { devPlus: true } : {}),
    ...(devTwoPass ? { devTwoPass: true } : {}),
    ...(devTwoPass && devUpscale(settings.devUpscale) !== 1.5 ? { devUpscale: devUpscale(settings.devUpscale) } : {}),
    ...(settings.seedsFromTake && isFastEngine(settings.engine) ? { seedsFrom: settings.seedsFromTake } : {}),
    ...(settings.firstPassFromTake && devTwoPass ? { firstPassFrom: settings.firstPassFromTake } : {}),
    ...(!settings.devMode && isFastEngine(settings.engine) && (settings.twoPass === "fast" || settings.twoPass === "sharp") ? { twoPass: settings.twoPass } : {}),
    ...(settings.notifySound ? { notifySound: true } : {}),
    ...(settings.autoPlay ? { autoPlay: true } : {}),
    ...(settings.autoPlayPip ? { autoPlayPip: true } : {}),
    ...(settings.autoFinish720 && settings.devMode ? { autoFinish: settings.autoFinishSize === "1080p-vsr" ? ("1080p-vsr" as const) : ("720p" as const) } : {}),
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
    ...(voices.length ? { voices: voices.map((voice) => voice.name) } : {}),
    revisionId: current.activeRevisionId,
    promptStyle: activePromptStyle(current),
    durations: [
      ...beforeSegments.map((segment) => segment.duration),
      ...renderSegments.map((segment) => segment.duration),
      ...intoSegments.map((segment) => segment.duration),
    ],
    aspectRatio: plan.aspectRatio,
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

// Sharp 1.5x from a finished DEV take (Sharp 1.5x from this take): the WHOLE story again with the 2nd pass, on the
// take's OWN canvas (DEV 960x544 -> 1440x816; a DEV+ take 1152x640 -> 1728x960) and with every segment's OWN seed from
// the take's folder (re-rolled segments have other seeds), same engine and continuations. Same canvas + seed + prompt =
// the first pass repeats the approved take; only the 2nd pass adds detail. (Until 2026-12-18 it used the DEV+ canvas and
// the take's main seed for every segment: a new roll of each segment, which brought back duplicate characters.)
// The story's saved test range (Only segments: onlyFrom / onlyFirst) is cleared, or the render would come back with
// just that range; a same-take re-render clears it too.
// `scale`: the 2nd pass factor (1.5, 1.7 or 2), from the take card's Sharp factor buttons.
export function sharpOverrides(run: VideoRun, scale = 1.5): Partial<Story["videoSettings"]> {
  return {
    devMode: true,
    devPlus: Boolean(run.devPlus),
    devTwoPass: true,
    devUpscale: devUpscale(scale),
    ...(run.keptSegments && run.project ? { seedsFromTake: run.project } : {}),
    ultraFast: false,
    twoPass: "",
    engine: run.engine,
    seed: run.seed,
    onlyFrom: 0,
    onlyFirst: 0,
    continueInto: run.continuedInto,
    startFrom: run.startedFrom
      ? { storyId: run.startedFrom.storyId, code: run.startedFrom.code, title: run.startedFrom.title, segments: run.startedFrom.segments }
      : undefined,
  };
}

// Sharp 1.5x · 2nd pass only: like sharpOverrides, but the 2nd pass runs on the take's own clips (encoded back into the
// first-pass latent), so the first pass is skipped and the result follows the approved clip even if the prompts changed.
// A segment whose clip is missing or does not fit (other canvas, length, continuation) renders its first pass with its
// own seed, as sharpOverrides does. Needs the Easy-Media first_pass_source input (2026-12-18).
export function sharpReuseOverrides(run: VideoRun, scale = 1.5): Partial<Story["videoSettings"]> {
  return { ...sharpOverrides(run, scale), ...(run.keptSegments && run.project ? { firstPassFromTake: run.project } : {}) };
}

// Landscape, portrait or square, from a video's canvas or its aspect ratio ("3:2 (Photo)").
export type Orientation = "landscape" | "portrait" | "square";

export function runOrientation(run: VideoRun): Orientation | null {
  const [width, height] =
    run.width && run.height ? [run.width, run.height] : (run.aspectRatio || "").split(" ")[0].split(":").map(Number);
  if (!width || !height) return null;
  return width > height ? "landscape" : width < height ? "portrait" : "square";
}

// The same shape turned the other way (3:2 <-> 2:3, 16:9 <-> 9:16, 4:3 <-> 3:4), as listed in IMAGE_ASPECT_RATIOS;
// null for square and 21:9 (no portrait twin).
const TURNED: Record<string, string> = {
  "16:9 (Widescreen)": "9:16 (Portrait Widescreen)",
  "9:16 (Portrait Widescreen)": "16:9 (Widescreen)",
  "4:3 (Standard)": "3:4 (Portrait Standard)",
  "3:4 (Portrait Standard)": "4:3 (Standard)",
  "3:2 (Photo)": "2:3 (Portrait Photo)",
  "2:3 (Portrait Photo)": "3:2 (Photo)",
};

export function turnedAspectRatio(aspectRatio: string | undefined): string | null {
  return TURNED[aspectRatio || ""] ?? null;
}

// Everything needed to render a finished video again in the other orientation: the story as it was for that video
// (its prompt set, reference picture and grid feed), the settings it was rendered with (workflow, DEV/FULL, seed,
// sampler, scheduler, LoRAs, segment range, the other story's segments) and the turned aspect ratio. Null when the
// workflow has no picture-shaped canvas (the long take) or the shape has no twin. samePrompts is false when the
// video's prompt set was deleted (the story's current prompts are used then).
export function otherOrientationRun(
  current: Story,
  run: VideoRun,
): { source: Story; overrides: Partial<Story["videoSettings"]>; aspectRatio: string; samePrompts: boolean } | null {
  const aspectRatio = turnedAspectRatio(run.aspectRatio);
  if (!aspectRatio || !isFastOrV2(run.engine)) return null;
  const revision = current.promptRevisions.find((item) => item.id === run.revisionId);
  const imageId = current.referenceImages.some((item) => item.id === run.imageId) ? run.imageId! : current.selectedImageId;
  const source: Story = {
    ...current,
    ...(revision ? { segments: revision.segments, activeRevisionId: revision.id } : {}),
    selectedImageId: imageId,
    ...(run.gridFeed ? { gridFeed: run.gridFeed } : {}),
  };
  const from = run.firstSegment || 1;
  const own = run.segmentCount - (run.continuedInto?.segments || 0) - (run.startedFrom?.segments || 0);
  const to = from + Math.max(1, own) - 1;
  const v2 = run.engine === "story-v2";
  const overrides: Partial<Story["videoSettings"]> = {
    engine: run.engine,
    devMode: run.devMode,
    ultraFast: Boolean(run.ultraFast),
    devPlus: Boolean(run.devPlus),
    devTwoPass: Boolean(run.devTwoPass),
    devUpscale: devUpscale(run.devUpscale),
    twoPass: run.twoPass || "",
    seed: run.seed,
    sampler: run.sampler,
    scheduler: run.scheduler,
    loras: (run.loras || []).map((lora) => ({ ...lora, enabled: true })),
    onlyFrom: from > 1 ? from : 0,
    onlyFirst: from === 1 && to >= source.segments.length ? 0 : to,
    continueInto: run.continuedInto,
    startFrom: run.startedFrom
      ? { storyId: run.startedFrom.storyId, code: run.startedFrom.code, title: run.startedFrom.title, segments: run.startedFrom.segments }
      : undefined,
    ...(v2 && run.megapixels && run.steps
      ? { v2Megapixels: run.megapixels, v2DevMegapixels: run.megapixels, v2Steps: run.steps, v2DevSteps: run.steps }
      : {}),
  };
  return { source, overrides, aspectRatio, samePrompts: Boolean(revision) };
}

export const SHORT_ASPECT_RATIO = "9:16 (Portrait Widescreen)";

// A Short (segments from..to, 1-based) rendered anew on a portrait 9:16 canvas (Shorts panel · Generate 9:16): the
// story's current prompts and picture (the Shorts check numbered those segments), with the settings of `take`
// (workflow, DEV/FULL, Sharp 2nd pass, seed, sampler, scheduler, LoRAs) or, without a take, the story's own video
// settings. Only that range renders; nothing from another story; no per-segment seeds or first-pass reuse (a new canvas
// is a new roll). The pictures stay references, so H3 frames each shot anew for portrait.
export function portraitShortOverrides(current: Story, take: VideoRun | undefined, from: number, to: number): Partial<Story["videoSettings"]> {
  const engine = take?.engine ?? current.videoSettings.engine;
  if (!isFastOrV2(engine)) throw new Error("Generate 9:16 needs a ref2va workflow (Veda Turbo, Sage SLA or Story V2), not the long take.");
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > current.segments.length) {
    throw new Error(`Segments ${from}-${to} are not in this story (it has ${current.segments.length}).`);
  }
  const v2 = engine === "story-v2";
  const fromTake: Partial<Story["videoSettings"]> = take
    ? {
        engine: take.engine,
        devMode: take.devMode,
        ultraFast: Boolean(take.ultraFast),
        devPlus: Boolean(take.devPlus),
        devTwoPass: Boolean(take.devTwoPass),
        devUpscale: devUpscale(take.devUpscale),
        twoPass: take.twoPass || "",
        seed: take.seed,
        sampler: take.sampler,
        scheduler: take.scheduler,
        loras: (take.loras || []).map((lora) => ({ ...lora, enabled: true })),
        ...(v2 && take.megapixels && take.steps
          ? { v2Megapixels: take.megapixels, v2DevMegapixels: take.megapixels, v2Steps: take.steps, v2DevSteps: take.steps }
          : {}),
      }
    : {};
  return {
    ...fromTake,
    onlyFrom: from > 1 ? from : 0,
    onlyFirst: to,
    continueInto: undefined,
    startFrom: undefined,
    seedsFromTake: undefined,
    firstPassFromTake: undefined,
  };
}

// The time from which a run's segment files count as its own. A kept take has a folder of its own, so its clips count
// from when the run was made: runningSince is only set by the first reading that sees the run running, which is late
// when the story page was closed at the start, and the clips written before it would be missed. Other runs count from
// when they started running: a run queued behind another in the same shared folder must not count the earlier run's clips.
export function videoCountStart(run: Pick<VideoRun, "createdAt" | "runningSince" | "keptSegments">): number {
  const start = run.keptSegments ? run.createdAt : run.runningSince || run.createdAt;
  return Date.parse(start) || 0;
}

// A short id for a video card, unique across the app: the story's code (10149) and the first 8 characters of the run's
// id, e.g. "10149-4b585799". The full run id is in the card's tooltip.
export function videoCardId(story: Pick<Story, "code">, run: Pick<VideoRun, "id">): string {
  return `${story.code}-${run.id.slice(0, 8)}`;
}

// The query for GET /api/video/status of a run.
export function videoStatusQuery(run: VideoRun): string {
  return new URLSearchParams({
    promptId: run.promptId,
    project: run.project,
    segments: String(run.segmentCount),
    startedAt: new Date(videoCountStart(run)).toISOString(),
    ...(run.promptIds && run.promptIds.length > 1 ? { earlier: run.promptIds.slice(0, -1).join(",") } : {}),
    // Re-renders: the segments rendered again; the others are reused from the base take and count as done.
    ...(run.rerendered?.length ? { redo: run.rerendered.join(",") } : {}),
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
