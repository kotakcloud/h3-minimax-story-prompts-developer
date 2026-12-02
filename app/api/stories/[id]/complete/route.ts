import { NextResponse } from "next/server";
import { setCompleted } from "@/lib/story-store";

type RouteContext = { params: Promise<{ id: string }> };

// POST { completed: boolean } — marks a story complete (listed under Completed) or open again.
export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;
  try {
    const body = (await request.json()) as { completed?: unknown };
    if (typeof body.completed !== "boolean") {
      return NextResponse.json({ error: "Send completed: true or false." }, { status: 400 });
    }
    const story = await setCompleted(id, body.completed);
    if (!story) {
      return NextResponse.json({ error: "Story not found." }, { status: 404 });
    }
    return NextResponse.json({ completedAt: story.completedAt || null });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not mark the story complete.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
