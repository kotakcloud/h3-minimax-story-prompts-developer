import type { Frame, PromptSegment, Story } from "./types";
import { frameFor, segmentTitle } from "./segment-ids";

// A story's prompts as one JSON file, to edit outside the app (e.g. in an AI tool) and bring back with Import.
// Only `prompt` and `duration` are read back; segments are matched by `id`.
export const PROMPTS_FILE_FORMAT = "h3-workshop-prompts";
export const MIN_SEGMENT_SECONDS = 4;
// The owner's 12 s rule (MAX_CLIP_SECONDS in lib/dialogue.ts): a longer beat is split, not stretched.
export const MAX_SEGMENT_SECONDS = 12;

const INSTRUCTIONS = [
  "This file holds the video prompts of one story, one entry per segment, for MiniMax H3.",
  "Edit only the `prompt` and `duration` fields of the entries in `segments`.",
  "Keep every `id` exactly as it is, keep the entries in the same order, and do not add or remove entries.",
  `duration is whole seconds, from ${MIN_SEGMENT_SECONDS} to ${MAX_SEGMENT_SECONDS}.`,
  "Keep the prompt's structure: its section headings, <Subject N> and <Picture N> tags, (S1)-style speaker ids,",
  "spoken lines inside <d>[Language] ...</d>, and timestamps written as 00:01.500.",
  "Each segment's `image` is the picture its video starts from (the files are sent along with this file, by name);",
  "use it to keep the prompt true to what is in the picture. Do not change the `image` fields.",
  "Return the whole file as valid JSON, with the same top-level fields.",
].join(" ");

// A picture in ComfyUI's folders, as the story stores it.
export type StoryImage = { filename: string; subfolder: string; type: string; originalName?: string };

// What the file says about a picture: its file name (the name to send along), what it is, and where it is on this PC.
export type PromptsFileImage = { file: string; kind: string; path: string | null };

// The picture a segment's video starts from, as /api/video picks it: the segment's own picture, else its storyboard
// panel ("one panel per segment"), else the selected reference image. null for a segment set to no reference image.
export function segmentPicture(story: Story, segment: PromptSegment): { image: StoryImage; kind: string } | null {
  if (story.noReference?.includes(segment.id)) return null;
  const chosen = story.segmentImages?.[segment.id];
  if (chosen) return { image: chosen, kind: `own picture${chosen.originalName ? ` (uploaded as ${chosen.originalName})` : ""}` };
  const reference = story.referenceImages.find((item) => item.id === story.selectedImageId);
  if (!reference) return null;
  const panel = segment.panel ?? frameFor(story.frames, segment.id)?.panel ?? 0;
  const own = reference.grid && story.gridFeed === "panels" && panel >= 1 ? reference.grid.panels[panel - 1] : undefined;
  if (own) return { image: own, kind: `storyboard panel ${panel}` };
  return { image: reference, kind: reference.grid ? "whole storyboard" : "reference image" };
}

export type PromptsFile = {
  format: typeof PROMPTS_FILE_FORMAT;
  version: 1;
  instructions: string;
  story: { id: string; code: string; title: string };
  promptSet: { id: string; createdAt: string | null };
  exportedAt: string;
  // Every picture the segments start from, once each, with the segments that use it.
  images: (PromptsFileImage & { segments: number[] })[];
  segments: {
    id: string;
    number: number;
    title: string;
    duration: number;
    image: PromptsFileImage | null;
    prompt: string;
  }[];
};

// `localPath` finds a picture on this PC (server side); without it the paths are left out.
export function buildPromptsFile(
  story: Story,
  localPath: (image: StoryImage) => string | null = () => null,
  frames: Frame[] = story.frames,
): PromptsFile {
  const set = story.promptRevisions.find((revision) => revision.id === story.activeRevisionId);
  const images = new Map<string, PromptsFileImage & { segments: number[] }>();
  const segments = story.segments.map((segment, index) => {
    const picture = segmentPicture(story, segment);
    let image: PromptsFileImage | null = null;
    if (picture) {
      image = { file: picture.image.filename, kind: picture.kind, path: localPath(picture.image) };
      const key = `${picture.image.type}/${picture.image.subfolder}/${picture.image.filename}`;
      const entry = images.get(key) ?? { ...image, segments: [] };
      entry.segments.push(index + 1);
      images.set(key, entry);
    }
    return {
      id: segment.id,
      number: index + 1,
      title: segmentTitle(frames, segment.id, `Segment ${index + 1}`),
      duration: segment.duration,
      image,
      prompt: segment.prompt,
    };
  });
  return {
    format: PROMPTS_FILE_FORMAT,
    version: 1,
    instructions: INSTRUCTIONS,
    story: { id: story.id, code: story.code, title: story.title },
    promptSet: { id: story.activeRevisionId, createdAt: set?.createdAt ?? null },
    exportedAt: new Date().toISOString(),
    images: [...images.values()],
    segments,
  };
}

export type PromptsImport = {
  // Changed values only, by segment id (what the Prompts step keeps as unsaved edits).
  prompts: Record<string, string>;
  durations: Record<string, number>;
  changed: number;
  unchanged: number;
  // In the file but not in this story's current prompt set (ignored), and the other way round (kept as they are).
  unknownIds: string[];
  missingIds: string[];
  warnings: string[];
  // Set when the file was exported from another story.
  otherStory: string | null;
  // The whole file as its own cut, when it has segments this prompt set does not (a re-cut with more or other
  // segments): Import as a new cut makes a copy of the story with exactly these segments.
  cut: CutSegment[] | null;
};

// One segment of a file imported as a new cut: its prompt and length, the frame title and summary it gets, and the
// picture the file names for it (file name, and a path on this PC when the file has one).
export type CutSegment = {
  id: string;
  title: string;
  summary: string;
  duration: number;
  prompt: string;
  imageFile: string;
  imagePath: string;
};

// AI tools often wrap the JSON in a ```json fence or add a line before it.
function jsonText(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (fenced ? fenced[1] : text).trim();
  const start = body.search(/[{[]/);
  return start > 0 ? body.slice(start) : body;
}

// Reads a prompts file against the story's current prompt set. Throws with a plain message when it cannot be used.
export function parsePromptsFile(text: string, story: Story): PromptsImport {
  let data: unknown;
  try {
    data = JSON.parse(jsonText(text));
  } catch {
    throw new Error("The file is not valid JSON. Check that the AI tool returned the whole file, unchanged in shape.");
  }
  const root = (Array.isArray(data) ? { segments: data } : data) as Partial<PromptsFile> | null;
  if (!root || typeof root !== "object" || !Array.isArray(root.segments)) {
    throw new Error("No `segments` list in the file. Import a file made with Export prompts (or the same shape).");
  }
  if (root.format !== undefined && root.format !== PROMPTS_FILE_FORMAT) {
    throw new Error(`This is not a prompts file (format "${String(root.format)}").`);
  }

  const byId = new Map<string, PromptSegment>(story.segments.map((segment) => [segment.id, segment]));
  const result: PromptsImport = {
    prompts: {},
    durations: {},
    changed: 0,
    unchanged: 0,
    unknownIds: [],
    missingIds: [],
    warnings: [],
    otherStory: null,
    cut: null,
  };
  if (root.story && typeof root.story === "object" && root.story.id && root.story.id !== story.id) {
    result.otherStory = `#${root.story.code ?? "?"} ${root.story.title ?? ""}`.trim();
  }

  const seen = new Set<string>();
  root.segments.forEach((entry, index) => {
    const item = entry as Partial<PromptsFile["segments"][number]> | null;
    const label = `entry ${index + 1}`;
    if (!item || typeof item !== "object" || typeof item.id !== "string") {
      result.warnings.push(`${label} has no id; skipped.`);
      return;
    }
    const segment = byId.get(item.id);
    if (!segment) {
      result.unknownIds.push(item.id);
      return;
    }
    if (seen.has(item.id)) {
      result.warnings.push(`Segment ${item.id} appears twice; the first one is used.`);
      return;
    }
    seen.add(item.id);
    let changed = false;
    if (item.prompt !== undefined) {
      if (typeof item.prompt !== "string" || !item.prompt.trim()) {
        result.warnings.push(`Segment ${item.number ?? item.id}: empty or invalid prompt; kept the current one.`);
      } else if (item.prompt !== segment.prompt) {
        result.prompts[item.id] = item.prompt;
        changed = true;
      }
    }
    if (item.duration !== undefined) {
      const seconds = Number(item.duration);
      if (!Number.isFinite(seconds)) {
        result.warnings.push(`Segment ${item.number ?? item.id}: duration "${String(item.duration)}" is not a number; kept ${segment.duration}s.`);
      } else {
        const clamped = Math.min(MAX_SEGMENT_SECONDS, Math.max(MIN_SEGMENT_SECONDS, Math.round(seconds)));
        if (clamped !== seconds) {
          result.warnings.push(`Segment ${item.number ?? item.id}: duration ${seconds}s became ${clamped}s (whole seconds, ${MIN_SEGMENT_SECONDS}-${MAX_SEGMENT_SECONDS}).`);
        }
        if (clamped !== segment.duration) {
          result.durations[item.id] = clamped;
          changed = true;
        }
      }
    }
    if (changed) result.changed += 1;
    else result.unchanged += 1;
  });
  result.missingIds = story.segments.filter((segment) => !seen.has(segment.id)).map((segment) => segment.id);
  if (result.unknownIds.length > 0) result.cut = cutSegments(root.segments);
  return result;
}

// Every usable entry of the file, in its order, for Import as a new cut. Entries without an id or prompt, and repeated
// ids, are left out (the warnings above already name them).
function cutSegments(entries: unknown[]): CutSegment[] {
  const seen = new Set<string>();
  const cut: CutSegment[] = [];
  entries.forEach((entry, index) => {
    const item = entry as Partial<PromptsFile["segments"][number]> | null;
    if (!item || typeof item !== "object" || typeof item.id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(item.id)) return;
    if (seen.has(item.id) || typeof item.prompt !== "string" || !item.prompt.trim()) return;
    seen.add(item.id);
    const seconds = Number(item.duration);
    const duration = Number.isFinite(seconds)
      ? Math.min(MAX_SEGMENT_SECONDS, Math.max(MIN_SEGMENT_SECONDS, Math.round(seconds)))
      : MIN_SEGMENT_SECONDS;
    const title = typeof item.title === "string" && item.title.trim() ? item.title.trim() : `Segment ${index + 1}`;
    // The prompt's own "summary:" line, else the title.
    const summary = item.prompt.match(/^summary:\s*(.+)$/m)?.[1]?.trim() || title;
    const image = item.image && typeof item.image === "object" ? item.image : null;
    cut.push({
      id: item.id,
      title: title.slice(0, 200),
      summary: summary.slice(0, 1000),
      duration,
      prompt: item.prompt,
      imageFile: typeof image?.file === "string" ? image.file : "",
      imagePath: typeof image?.path === "string" ? image.path : "",
    });
  });
  return cut;
}
