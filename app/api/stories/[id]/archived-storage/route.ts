import { NextResponse } from "next/server";
import { readStory } from "@/lib/story-store";
import { archivedStorage } from "@/lib/take-storage";

type RouteContext = { params: Promise<{ id: string }> };

// GET: for each archived take of the story, the disk space Delete would free and the output video it leaves behind.
export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  const story = await readStory(id);
  if (!story) return NextResponse.json({ error: "Story not found." }, { status: 404 });
  const takes = await archivedStorage(id, story.videos.filter((run) => run.archived));
  return NextResponse.json({ takes });
}
