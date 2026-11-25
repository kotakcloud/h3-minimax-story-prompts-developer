import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { uploadReferenceImage } from "@/lib/comfyui";
import { MAX_SEGMENT_SECONDS, MIN_SEGMENT_SECONDS, type CutSegment } from "@/lib/prompt-exchange";
import { copyCostUpTo } from "@/lib/story-cost";
import { duplicateStory, writeStory } from "@/lib/story-store";
import type { Frame, PromptRevision, PromptSegment, Story } from "@/lib/types";

type RouteContext = { params: Promise<{ id: string }> };

const MAX_PICTURE_BYTES = 25 * 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PICTURE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };

// The picture a segment's `image.path` names, when it is an absolute path to an image file on this PC.
async function pictureFromPath(file: string): Promise<Blob | null> {
  const type = PICTURE_TYPES[path.extname(file).toLowerCase()];
  if (!type || !path.isAbsolute(file)) return null;
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size === 0 || info.size > MAX_PICTURE_BYTES) return null;
    return new Blob([new Uint8Array(await readFile(file))], { type });
  } catch {
    return null;
  }
}

function readCut(value: unknown): CutSegment[] {
  if (!Array.isArray(value)) return [];
  const text = (item: unknown, max: number) => (typeof item === "string" ? item.slice(0, max) : "");
  const seen = new Set<string>();
  return value.flatMap((entry): CutSegment[] => {
    const item = entry as Partial<CutSegment> | null;
    if (!item || typeof item.id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(item.id) || seen.has(item.id)) return [];
    if (typeof item.prompt !== "string" || !item.prompt.trim()) return [];
    seen.add(item.id);
    const seconds = Math.round(Number(item.duration));
    return [
      {
        id: item.id,
        title: text(item.title, 200) || item.id,
        summary: text(item.summary, 1000),
        duration: Number.isFinite(seconds) ? Math.min(MAX_SEGMENT_SECONDS, Math.max(MIN_SEGMENT_SECONDS, seconds)) : MIN_SEGMENT_SECONDS,
        prompt: item.prompt,
        imageFile: text(item.imageFile, 300),
        imagePath: text(item.imagePath, 1000),
      },
    ];
  });
}

// POST — Import as a new cut: copies the story up to its prompts and gives the copy exactly the file's segments (one
// frame each, joined by cuts), saved as a new prompt set. multipart: `cut` (JSON list of CutSegment), `title`, and
// `picture:<segment id>` PNGs chosen in the browser. A segment without one gets the picture at its `imagePath` when that
// is a file on this PC; else it starts from the story's reference image (or storyboard), as any segment without its own.
export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;
  try {
    const form = await request.formData();
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(form.get("cut") || "[]"));
    } catch {
      parsed = [];
    }
    const cut = readCut(parsed);
    if (cut.length === 0) return NextResponse.json({ error: "The file has no usable segments." }, { status: 400 });
    const title = String(form.get("title") || "").trim();

    const copy = await duplicateStory(id, { upTo: "prompts", title: title || undefined });
    if (!copy) return NextResponse.json({ error: "Story not found." }, { status: 404 });
    await copyCostUpTo(id, copy.id, "frames");

    const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
    const segmentImages: NonNullable<Story["segmentImages"]> = {};
    const attached: string[] = [];
    const missing: string[] = [];
    for (const [index, segment] of cut.entries()) {
      const chosen = form.get(`picture:${segment.id}`);
      let picture: Blob | null = null;
      if (chosen instanceof Blob && chosen.size > 0 && chosen.size <= MAX_PICTURE_BYTES) {
        const head = new Uint8Array(await chosen.slice(0, 8).arrayBuffer());
        if (PNG_SIGNATURE.every((byte, at) => head[at] === byte)) picture = chosen;
      }
      if (!picture && segment.imagePath) picture = await pictureFromPath(segment.imagePath);
      if (!picture) {
        if (segment.imageFile) missing.push(segment.imageFile);
        continue;
      }
      const extension = picture.type === "image/jpeg" ? "jpg" : picture.type === "image/webp" ? "webp" : "png";
      const image = await uploadReferenceImage(picture, `h3-story/${copy.id}`, `upload_${stamp}_s${index + 1}.${extension}`);
      segmentImages[segment.id] = { ...image, ...(segment.imageFile ? { originalName: segment.imageFile } : {}) };
      attached.push(segment.id);
    }

    const segments: PromptSegment[] = cut.map((segment) => ({ id: segment.id, duration: segment.duration, prompt: segment.prompt }));
    const frames: Frame[] = cut.map((segment, index) => ({
      id: segment.id,
      title: segment.title,
      summary: segment.summary || segment.title,
      duration: segment.duration,
      ...(index > 0 ? { join: "cut" as const } : {}),
    }));
    const revision: PromptRevision = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      segments,
      ...(copy.promptRevisions.find((item) => item.id === copy.activeRevisionId)?.promptStyle
        ? { promptStyle: copy.promptRevisions.find((item) => item.id === copy.activeRevisionId)!.promptStyle }
        : {}),
    };
    const story = await writeStory({
      ...copy,
      frames,
      framesApproved: true,
      segments,
      // The copied story's prompt sets belong to its old segments; the cut starts its own history.
      promptRevisions: [revision],
      activeRevisionId: revision.id,
      promptsReviewed: false,
      reviewedPrompts: undefined,
      promptNotes: undefined,
      promptNoteHistory: undefined,
      segmentImages: Object.keys(segmentImages).length ? segmentImages : undefined,
      step: "prompts",
    });
    return NextResponse.json({ story, attached, missing });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not import the new cut.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
