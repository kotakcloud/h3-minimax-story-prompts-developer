import { existsSync } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { buildPromptsFile, type StoryImage } from "@/lib/prompt-exchange";
import { readStory } from "@/lib/story-store";

type RouteContext = { params: Promise<{ id: string }> };

// Where a picture is on this PC: ComfyUI's output folder (COMFYUI_OUTPUT_DIR) for generated ones, the input folder next
// to it for uploads. Null when the folder is not configured or the file is not there.
function localPath(image: StoryImage): string | null {
  const output = process.env.COMFYUI_OUTPUT_DIR?.trim();
  if (!output || /[\\/]/.test(image.filename) || image.subfolder.includes("..")) return null;
  const root = image.type === "output" ? output : image.type === "input" ? path.join(path.dirname(path.resolve(output)), "input") : null;
  if (!root) return null;
  const file = path.join(root, ...image.subfolder.split(/[\\/]+/).filter(Boolean), image.filename);
  return existsSync(file) ? file : null;
}

// GET — Export prompts: the saved current prompt set as one JSON file, with the picture each segment starts from.
export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  const story = await readStory(id);
  if (!story) return NextResponse.json({ error: "Story not found." }, { status: 404 });
  return NextResponse.json(buildPromptsFile(story, localPath), { headers: { "Cache-Control": "no-store" } });
}
