import { mkdir, readdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { JoinedVideo, PromptRevision, StepModels, Story, StoryStep, StorySummary, StoryType, VideoRun } from "./types";
import { cleanMoreLocations, cleanProps } from "./locations";
import { RECOMMENDED_MODEL } from "./models";
import { removeKeptProjects } from "./take-projects";
import {
  DEFAULT_IMAGE_SETTINGS,
  DEFAULT_PROJECT_ID,
  DEFAULT_VIDEO_SETTINGS,
  STORY_STEPS,
  isPromptStyle,
  isStoryStep,
  isStoryType,
  storySteps,
} from "./types";

const storiesDir = path.join(process.cwd(), "data", "stories");

// Story numbers: 5 digits from 10001 up, each given once. One assignment at a time, so two new stories never get the
// same number.
const FIRST_CODE = 10001;
let codeQueue: Promise<unknown> = Promise.resolve();

function withCodeLock<T>(task: () => Promise<T>): Promise<T> {
  const run = codeQueue.then(task);
  codeQueue = run.catch(() => undefined);
  return run;
}

export async function readAllStories(): Promise<Story[]> {
  await ensureDir();
  const names = (await readdir(storiesDir)).filter((name) => name.endsWith(".json"));
  const stories = await Promise.all(names.map((name) => readStory(name.replace(/\.json$/, ""))));
  return stories.filter((story): story is Story => story !== null);
}

function nextCode(taken: Iterable<string>): string {
  let max = FIRST_CODE - 1;
  for (const code of taken) {
    const value = Number(code);
    if (Number.isInteger(value) && value > max) max = value;
  }
  return String(max + 1);
}

// Gives stories without a number (or sharing one) their own, oldest first. Returns true when it changed any.
async function assignMissingCodes(stories: Story[]): Promise<boolean> {
  const byAge = [...stories].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const seen = new Set<string>();
  const missing: Story[] = [];
  for (const story of byAge) {
    if (/^\d{5,}$/.test(story.code) && !seen.has(story.code)) seen.add(story.code);
    else missing.push(story);
  }
  const last = await lastCode();
  for (const story of missing) {
    const code = nextCode([...seen, last]);
    seen.add(code);
    await writeStory({ ...story, code }, { touch: false });
    await saveLastCode(code);
  }
  return missing.length > 0;
}

// The highest number ever given (data/story-codes.json), so a deleted story's number is not given again.
const codesFile = path.join(process.cwd(), "data", "story-codes.json");

async function lastCode(): Promise<string> {
  try {
    const value = (JSON.parse(await readFile(codesFile, "utf8")) as { last?: unknown }).last;
    return typeof value === "string" ? value : "";
  } catch {
    return "";
  }
}

async function saveLastCode(code: string) {
  const temp = `${codesFile}.${randomUUID().slice(0, 8)}.tmp`;
  await writeFile(temp, JSON.stringify({ last: code }, null, 2), "utf8");
  await replaceFile(temp, codesFile);
}

// A new story's number: one more than the highest ever given.
function takeCode(story: Story): Promise<Story> {
  return withCodeLock(async () => {
    const all = await readAllStories();
    await assignMissingCodes(all.filter((item) => item.id !== story.id));
    const taken = (await readAllStories()).filter((item) => item.id !== story.id).map((item) => item.code);
    const code = nextCode([...taken, await lastCode()]);
    await saveLastCode(code);
    return writeStory({ ...story, code });
  });
}

function emptyStory(id: string, now: string): Story {
  return {
    id,
    code: "",
    projectId: DEFAULT_PROJECT_ID,
    framesApproved: true,
    promptsReviewed: true,
    stepModels: {},
    note: "",
    frameInstructions: "",
    title: "Untitled story",
    titleEdited: false,
    storyType: "regular",
    step: "gist",
    gist: "",
    analysis: null,
    useOriginalGist: false,
    characters: [],
    location: { name: "", description: "", generated: false },
    imagePrompt: "",
    imageNegative: "",
    imageLayout: "",
    imageSettings: { ...DEFAULT_IMAGE_SETTINGS },
    referenceImages: [],
    selectedImageId: "",
    videoSettings: { ...DEFAULT_VIDEO_SETTINGS },
    videos: [],
    comparisons: [],
    promptStyle: "long-take",
    h3Tips: true,
    // New stories start on the recommended model; older ones without the field keep the .env default.
    aiModel: RECOMMENDED_MODEL,
    archived: false,
    imported: null,
    gridFeed: "whole",
    frames: [],
    segments: [],
    promptRevisions: [],
    activeRevisionId: "",
    createdAt: now,
    updatedAt: now,
  };
}

async function ensureDir() {
  await mkdir(storiesDir, { recursive: true });
}

function storyFile(id: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    throw new Error("Invalid story id.");
  }
  return path.join(storiesDir, `${id}.json`);
}

function asStory(value: unknown, fallbackId: string): Story {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const now = new Date().toISOString();
  const base = emptyStory(fallbackId, now);
  return {
    ...base,
    ...raw,
    id: typeof raw.id === "string" ? raw.id : fallbackId,
    projectId: typeof raw.projectId === "string" && raw.projectId ? raw.projectId : DEFAULT_PROJECT_ID,
    // Stories from before the approval step count as approved.
    framesApproved: raw.framesApproved !== false,
    promptsReviewed: raw.promptsReviewed !== false,
    reviewedPrompts:
      raw.reviewedPrompts && typeof raw.reviewedPrompts === "object"
        ? Object.fromEntries(
            Object.entries(raw.reviewedPrompts as Record<string, unknown>).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string",
            ),
          )
        : undefined,
    promptNotes:
      raw.promptNotes && typeof raw.promptNotes === "object"
        ? Object.fromEntries(
            Object.entries(raw.promptNotes as Record<string, unknown>).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].trim() !== "",
            ),
          )
        : undefined,
    promptNoteHistory:
      raw.promptNoteHistory && typeof raw.promptNoteHistory === "object"
        ? Object.fromEntries(
            Object.entries(raw.promptNoteHistory as Record<string, unknown>)
              .map(([id, list]): [string, { text: string; at: string }[]] => [
                id,
                Array.isArray(list)
                  ? list.filter(
                      (entry): entry is { text: string; at: string } =>
                        !!entry && typeof entry.text === "string" && entry.text.trim() !== "" && typeof entry.at === "string",
                    ).map(({ text, at }) => ({ text, at }))
                  : [],
              ])
              .filter(([, list]) => list.length > 0),
          )
        : undefined,
    segmentImages:
      raw.segmentImages && typeof raw.segmentImages === "object"
        ? Object.fromEntries(
            Object.entries(raw.segmentImages as Record<string, unknown>).flatMap(([id, value]) => {
              const item = value as { filename?: unknown; subfolder?: unknown; type?: unknown; originalName?: unknown } | null;
              return item && typeof item.filename === "string" && typeof item.subfolder === "string"
                ? [
                    [
                      id,
                      {
                        filename: item.filename,
                        subfolder: item.subfolder,
                        type: typeof item.type === "string" ? item.type : "output",
                        ...(typeof item.originalName === "string" ? { originalName: item.originalName } : {}),
                      },
                    ] as const,
                  ]
                : [];
            }),
          )
        : undefined,
    noReference: Array.isArray(raw.noReference)
      ? [...new Set((raw.noReference as unknown[]).filter((id): id is string => typeof id === "string" && id !== ""))]
      : undefined,
    voiceSamples:
      raw.voiceSamples && typeof raw.voiceSamples === "object"
        ? Object.fromEntries(
            Object.entries(raw.voiceSamples as Record<string, unknown>).flatMap(([id, value]) => {
              const item = value as Record<string, unknown> | null;
              return item && typeof item.filename === "string" && typeof item.subfolder === "string"
                ? [
                    [
                      id,
                      {
                        filename: item.filename,
                        subfolder: item.subfolder,
                        type: typeof item.type === "string" ? item.type : "input",
                        seconds: Number(item.seconds) || 0,
                        createdAt: typeof item.createdAt === "string" ? item.createdAt : "",
                        source: typeof item.source === "string" ? item.source : "",
                      },
                    ] as const,
                  ]
                : [];
            }),
          )
        : undefined,
    segmentPicks:
      raw.segmentPicks && typeof raw.segmentPicks === "object"
        ? Object.fromEntries(
            Object.entries(raw.segmentPicks as Record<string, unknown>).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== "",
            ),
          )
        : undefined,
    note: typeof raw.note === "string" ? raw.note : "",
    code: typeof raw.code === "string" ? raw.code : "",
    stepModels: (() => {
      const value = raw.stepModels && typeof raw.stepModels === "object" ? (raw.stepModels as Record<string, unknown>) : {};
      const text = (item: unknown) => (typeof item === "string" && item.trim() ? item.trim() : undefined);
      return { frames: text(value.frames), prompts: text(value.prompts) };
    })(),
    frameInstructions: typeof raw.frameInstructions === "string" ? raw.frameInstructions : "",
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title : base.title,
    titleEdited: raw.titleEdited === true,
    storyType: isStoryType(raw.storyType) ? raw.storyType : "regular",
    step: typeof raw.step === "string" && isStoryStep(raw.step) ? raw.step : "gist",
    gist: typeof raw.gist === "string" ? raw.gist : "",
    analysis: raw.analysis && typeof raw.analysis === "object" ? (raw.analysis as Story["analysis"]) : null,
    ...(raw.shortsCheck && typeof raw.shortsCheck === "object" ? { shortsCheck: raw.shortsCheck as Story["shortsCheck"] } : {}),
    ...(Array.isArray(raw.reviewNotes) ? { reviewNotes: raw.reviewNotes as Story["reviewNotes"] } : {}),
    useOriginalGist: raw.useOriginalGist === true,
    characters: Array.isArray(raw.characters) ? (raw.characters as Story["characters"]) : [],
    location:
      raw.location && typeof raw.location === "object"
        ? { ...base.location, ...(raw.location as Story["location"]) }
        : base.location,
    ...(cleanMoreLocations(raw.moreLocations, true).length ? { moreLocations: cleanMoreLocations(raw.moreLocations, true) } : {}),
    ...(cleanProps(raw.props).length ? { props: cleanProps(raw.props) } : {}),
    imagePrompt: typeof raw.imagePrompt === "string" ? raw.imagePrompt : "",
    imageNegative: typeof raw.imageNegative === "string" ? raw.imageNegative : "",
    imageLayout: typeof raw.imageLayout === "string" ? raw.imageLayout : "",
    imageSettings:
      raw.imageSettings && typeof raw.imageSettings === "object"
        ? { ...base.imageSettings, ...(raw.imageSettings as Story["imageSettings"]) }
        : base.imageSettings,
    referenceImages: Array.isArray(raw.referenceImages)
      ? (raw.referenceImages as Story["referenceImages"])
      : [],
    selectedImageId: typeof raw.selectedImageId === "string" ? raw.selectedImageId : "",
    videoSettings:
      raw.videoSettings && typeof raw.videoSettings === "object"
        ? { ...base.videoSettings, ...(raw.videoSettings as Story["videoSettings"]) }
        : base.videoSettings,
    videos: Array.isArray(raw.videos) ? (raw.videos as Story["videos"]) : [],
    comparisons: Array.isArray(raw.comparisons) ? (raw.comparisons as Story["comparisons"]) : [],
    joins: Array.isArray(raw.joins) ? (raw.joins as Story["joins"]) : undefined,
    promptStyle: isPromptStyle(raw.promptStyle) ? raw.promptStyle : base.promptStyle,
    h3Tips: raw.h3Tips !== false,
    aiModel: typeof raw.aiModel === "string" ? raw.aiModel : "",
    narrationOutside: raw.narrationOutside === true ? true : undefined,
    archived: raw.archived === true,
    completedAt: typeof raw.completedAt === "string" && raw.completedAt ? raw.completedAt : undefined,
    devDone: raw.devDone === true ? true : undefined,
    hqDone: raw.hqDone === true ? true : undefined,
    imported: raw.imported && typeof raw.imported === "object" ? (raw.imported as Story["imported"]) : null,
    gridFeed: raw.gridFeed === "panels" ? "panels" : "whole",
    frames: Array.isArray(raw.frames) ? (raw.frames as Story["frames"]) : [],
    segments: Array.isArray(raw.segments) ? (raw.segments as Story["segments"]) : [],
    promptRevisions: Array.isArray(raw.promptRevisions)
      ? (raw.promptRevisions as Story["promptRevisions"])
      : [],
    activeRevisionId: typeof raw.activeRevisionId === "string" ? raw.activeRevisionId : "",
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now,
  };
}

function toSummary(story: Story): StorySummary {
  return {
    id: story.id,
    code: story.code,
    title: story.title,
    step: story.step,
    createdAt: story.createdAt,
    updatedAt: story.updatedAt,
    frameCount: story.frames.length,
    segmentCount: story.segments.length,
    archived: story.archived,
    ...(story.completedAt ? { completedAt: story.completedAt } : {}),
    ...(story.devDone ? { devDone: true } : {}),
    ...(story.hqDone ? { hqDone: true } : {}),
    imported: story.imported !== null,
    storyType: story.storyType,
    projectId: story.projectId,
    aiModel: story.aiModel,
    stepModels: story.stepModels,
    note: story.note,
    characterCount: story.characters.length,
    picture: (() => {
      const image = story.referenceImages.find((item) => item.id === story.selectedImageId) || story.referenceImages[0];
      return image ? { filename: image.filename, subfolder: image.subfolder, type: image.type } : null;
    })(),
    latestVideo: (() => {
      const run = story.videos
        .filter((item) => item.status === "done" && item.video)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      return run?.video
        ? { ...run.video, createdAt: run.createdAt, devMode: run.devMode, devPlus: Boolean(run.devPlus), devTwoPass: Boolean(run.devTwoPass), ultraFast: Boolean(run.ultraFast), rating: run.rating || 0 }
        : null;
    })(),
  };
}

export async function listStories(): Promise<StorySummary[]> {
  let stories = await readAllStories();
  if (stories.some((story) => !story.code)) {
    // Stories from before numbers (or written without one) get theirs here, once.
    stories = await withCodeLock(async () => {
      const fresh = await readAllStories();
      return (await assignMissingCodes(fresh)) ? readAllStories() : fresh;
    });
  }
  return stories.map(toSummary).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

// A story by its number (from an address like /stories/10078/video) or by its id.
export async function readStoryByRef(ref: string): Promise<Story | null> {
  if (/^\d{1,9}$/.test(ref)) return (await readAllStories()).find((story) => story.code === ref) || null;
  return readStory(ref);
}

export async function readStory(id: string): Promise<Story | null> {
  await ensureDir();
  try {
    const text = await readFile(storyFile(id), "utf8");
    return asStory(JSON.parse(text), id);
  } catch {
    return null;
  }
}

export async function createStory(
  storyType: StoryType = "regular",
  projectId: string = DEFAULT_PROJECT_ID,
  stepModels: StepModels = {},
  videoSeed?: number,
): Promise<Story> {
  await ensureDir();
  const now = new Date().toISOString();
  // type-1 stories give H3 only each segment's own panel of a storyboard grid unless changed.
  const story: Story = {
    ...emptyStory(randomUUID(), now),
    storyType,
    projectId,
    stepModels,
    gridFeed: storyType === "type-1" ? "panels" : "whole",
  };
  // The project's video seed, when it has one.
  if (videoSeed !== undefined) story.videoSettings = { ...story.videoSettings, seed: videoSeed };
  return takeCode(story);
}

// A story made from given fields (an imported video file).
export async function addStory(id: string, fields: Partial<Story>): Promise<Story> {
  await ensureDir();
  return takeCode({ ...emptyStory(id, new Date().toISOString()), ...fields, id, code: "" });
}

// A copy of a story under a new id: everything but its generated videos and comparisons (their files belong to
// the original). Reference images are shared (same ComfyUI files), prompt sets and settings are copied.
// With fromFrames, the copy stops at the Frames step: no prompt sets and no note, and it opens on Prompts (to try
// another model on the same frames).
// upTo: the last step whose work the copy keeps (gist, cast, image, frames, prompts, or video to keep the generated videos
// too; default prompts). Later steps start empty; settings (models, image and video settings) are always kept. Copied
// videos share the original's files (removing a video from a story never deletes its file); comparisons are never
// copied, since deleting one deletes its file.
export async function duplicateStory(
  id: string,
  options: { fromFrames?: boolean; upTo?: StoryStep; stepModels?: StepModels; title?: string } = {},
): Promise<Story | null> {
  const source = await readStory(id);
  if (!source) return null;
  const now = new Date().toISOString();
  const upTo: StoryStep = options.fromFrames ? "frames" : options.upTo === "export" ? "prompts" : options.upTo || "prompts";
  const keeps = (step: StoryStep) => STORY_STEPS.indexOf(step) <= STORY_STEPS.indexOf(upTo);
  const blank = emptyStory("", now);
  const copy: Story = {
    ...source,
    id: randomUUID(),
    title: options.title?.trim().slice(0, 200) || `${source.title} (copy)`,
    titleEdited: options.title?.trim() ? true : source.titleEdited,
    videos: keeps("video") ? source.videos : [],
    segmentPicks: keeps("video") ? source.segmentPicks : undefined,
    comparisons: [],
    joins: undefined,
    archived: false,
    completedAt: undefined,
    devDone: undefined,
    hqDone: undefined,
    createdAt: now,
    updatedAt: now,
  };
  if (!keeps("cast")) Object.assign(copy, { characters: blank.characters, location: blank.location, moreLocations: undefined, props: undefined });
  if (!keeps("image")) {
    Object.assign(copy, {
      imagePrompt: blank.imagePrompt,
      imageNegative: blank.imageNegative,
      imageLayout: blank.imageLayout,
      referenceImages: blank.referenceImages,
      selectedImageId: blank.selectedImageId,
    });
  }
  if (!keeps("frames")) Object.assign(copy, { frames: blank.frames, framesApproved: true });
  if (!keeps("prompts")) {
    Object.assign(copy, { segments: blank.segments, promptRevisions: [], activeRevisionId: "", promptsReviewed: true, reviewedPrompts: undefined, promptNotes: undefined, promptNoteHistory: undefined, segmentImages: undefined, noReference: undefined });
  }
  if (options.stepModels) copy.stepModels = options.stepModels;
  // The copy opens on the step after the last one it kept (where the work continues).
  const steps = storySteps(copy);
  const kept = steps.filter((step) => keeps(step));
  copy.step = upTo === "video" ? "video" : steps[steps.indexOf(kept[kept.length - 1] ?? "gist") + 1] ?? upTo;
  if (options.fromFrames) {
    copy.note = "";
    copy.step = "prompts";
  }
  return takeCode({ ...copy, code: "" });
}

// Windows refuses to replace a file while a reader has it open (a story list or load, for milliseconds).
export async function replaceFile(temp: string, file: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(temp, file);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 10 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 20));
    }
  }
}

export async function writeStory(story: Story, options: { touch?: boolean } = {}): Promise<Story> {
  await ensureDir();
  const next = options.touch === false ? story : { ...story, updatedAt: new Date().toISOString() };
  const file = storyFile(next.id);
  // A unique temp name per write: overlapping saves of one story must not share a file.
  const temp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(next, null, 2), "utf8");
    await replaceFile(temp, file);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
  return next;
}

export async function updateStory(id: string, patch: Partial<Story>): Promise<Story | null> {
  const current = await readStory(id);
  if (!current) return null;
  const rest = { ...patch };
  delete rest.id;
  delete rest.createdAt;
  // The story's number is given by the server only.
  delete rest.code;
  // Only setArchived / setCompleted change these, so an open editor's autosave cannot undo them.
  delete rest.archived;
  delete rest.completedAt;
  // Only setMilestone changes the DEV / HQ marks, so an open editor's autosave cannot undo them.
  delete rest.devDone;
  delete rest.hqDone;
  // Only setProject moves a story, so a page left open on it cannot move it back.
  delete rest.projectId;
  // Only setNote writes the note, so a page left open on the story cannot overwrite it.
  delete rest.note;
  // A page sends only the fields it changed, and the updatedAt of the copy it changed them on. Prompt sets, takes and
  // joins added after that copy (by another tab or machine) are kept, so a page left open cannot drop them.
  const base = (rest as { baseUpdatedAt?: unknown }).baseUpdatedAt;
  delete (rest as { baseUpdatedAt?: unknown }).baseUpdatedAt;
  const merged = rest as Record<string, unknown>;
  for (const [key, value] of Object.entries(merged)) {
    // A field the page cleared; analysis and imported use null as a value of their own.
    if (value === null && key !== "analysis" && key !== "imported") {
      merged[key] = undefined;
    }
  }
  if (typeof base === "string") {
    const newer = <T extends { id: string; createdAt: string }>(incoming: unknown, existing: T[] | undefined) => {
      if (!Array.isArray(incoming) || !existing) return [] as T[];
      const ids = new Set((incoming as T[]).map((item) => item?.id));
      return existing.filter((item) => !ids.has(item.id) && item.createdAt > base);
    };
    if ("promptRevisions" in merged) {
      merged.promptRevisions = [...((merged.promptRevisions as PromptRevision[]) || []), ...newer(merged.promptRevisions, current.promptRevisions)];
    }
    // Takes and joins are listed newest first.
    if ("videos" in merged) {
      merged.videos = [...newer(merged.videos, current.videos), ...((merged.videos as VideoRun[]) || [])];
    }
    if ("joins" in merged) {
      const extra = newer(merged.joins, current.joins);
      if (extra.length) merged.joins = [...extra, ...((merged.joins as JoinedVideo[]) || [])];
    }
  }
  const next = { ...current, ...merged } as Story;
  for (const key of Object.keys(next) as (keyof Story)[]) {
    if (next[key] === undefined) delete next[key];
  }
  const written = await writeStory({
    ...next,
    id: current.id,
    createdAt: current.createdAt,
  });
  // Deleted takes that had a project folder of their own: the folder goes too.
  const kept = new Set((next.videos || []).map((run) => run.id));
  await removeUnusedKeptProjects(current.videos.filter((run) => run.keptSegments && !kept.has(run.id)).map((run) => run.project));
  return written;
}

// Removes kept-take project folders no take of any story uses any more (a duplicated story shares its takes).
async function removeUnusedKeptProjects(projects: string[]): Promise<void> {
  if (!projects.length) return;
  const used = new Set((await readAllStories()).flatMap((story) => story.videos.map((run) => run.project)));
  await removeKeptProjects(projects.filter((project) => !used.has(project))).catch(() => undefined);
}

// Archiving keeps updatedAt, so an unarchived story returns to its old place in the list.
export async function setArchived(id: string, archived: boolean): Promise<Story | null> {
  const current = await readStory(id);
  if (!current) return null;
  return writeStory({ ...current, archived }, { touch: false });
}

// Marks a story complete (now) or open again; like archiving it keeps updatedAt and its place in the list.
export async function setCompleted(id: string, completed: boolean): Promise<Story | null> {
  const current = await readStory(id);
  if (!current) return null;
  return writeStory({ ...current, completedAt: completed ? current.completedAt || new Date().toISOString() : undefined }, { touch: false });
}

// Marks a story DEV done or HQ done (or clears the mark); like completing it, it keeps updatedAt and its place in the list.
export async function setMilestone(id: string, milestone: "dev" | "hq", on: boolean): Promise<Story | null> {
  const current = await readStory(id);
  if (!current) return null;
  const key = milestone === "dev" ? "devDone" : "hqDone";
  return writeStory({ ...current, [key]: on ? true : undefined }, { touch: false });
}

// The story list's note; it does not count as an edit, so the story keeps its place in the list.
// Gives every story of a project this video seed (the stories' other settings stay; their place in the list too).
export async function setProjectStoriesSeed(projectId: string, seed: number): Promise<number> {
  const stories = (await readAllStories()).filter((story) => story.projectId === projectId);
  for (const story of stories) {
    if (story.videoSettings.seed !== seed) await writeStory({ ...story, videoSettings: { ...story.videoSettings, seed } }, { touch: false });
  }
  return stories.length;
}

export async function setNote(id: string, note: string): Promise<Story | null> {
  const current = await readStory(id);
  if (!current) return null;
  return writeStory({ ...current, note }, { touch: false });
}

export async function setProject(id: string, projectId: string): Promise<Story | null> {
  const current = await readStory(id);
  if (!current) return null;
  return writeStory({ ...current, projectId }, { touch: false });
}

export async function deleteStory(id: string): Promise<boolean> {
  try {
    const before = await readStory(id);
    await unlink(storyFile(id));
    // Its takes' own project folders (kept takes), unless a duplicate of the story still uses them.
    await removeUnusedKeptProjects((before?.videos || []).filter((run) => run.keptSegments).map((run) => run.project));
    // Its comparison videos (data/comparisons/<id>) belong to it alone; ComfyUI's files are left alone.
    await rm(path.join(process.cwd(), "data", "comparisons", id), { recursive: true, force: true });
    // So are its joined videos (data/joins/<id>).
    await rm(path.join(process.cwd(), "data", "joins", id), { recursive: true, force: true });
    // And its Segment studio clips (data/segment-clips/<id>).
    await rm(path.join(process.cwd(), "data", "segment-clips", id), { recursive: true, force: true });
    // And its published versions (data/published/<id>).
    await rm(path.join(process.cwd(), "data", "published", id), { recursive: true, force: true });
    await rm(path.join(process.cwd(), "data", "story-costs", `${id}.json`), { force: true });
    return true;
  } catch {
    return false;
  }
}

export function withStep(story: Story, step: StoryStep): Story {
  return { ...story, step };
}
