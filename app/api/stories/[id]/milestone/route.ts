import { NextResponse } from "next/server";
import { setMilestone } from "@/lib/story-store";

type RouteContext = { params: Promise<{ id: string }> };

// POST { dev?: boolean, hq?: boolean } — marks a story DEV done and/or HQ done (or clears the mark).
export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;
  try {
    const body = (await request.json()) as { dev?: unknown; hq?: unknown };
    if (body.dev === undefined && body.hq === undefined) {
      return NextResponse.json({ error: "Send dev: true/false and/or hq: true/false." }, { status: 400 });
    }
    if ((body.dev !== undefined && typeof body.dev !== "boolean") || (body.hq !== undefined && typeof body.hq !== "boolean")) {
      return NextResponse.json({ error: "dev and hq must be true or false." }, { status: 400 });
    }
    let story = null;
    if (typeof body.dev === "boolean") story = await setMilestone(id, "dev", body.dev);
    if (typeof body.hq === "boolean") story = await setMilestone(id, "hq", body.hq);
    if (!story) {
      return NextResponse.json({ error: "Story not found." }, { status: 404 });
    }
    return NextResponse.json({ devDone: story.devDone === true, hqDone: story.hqDone === true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the milestone.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
