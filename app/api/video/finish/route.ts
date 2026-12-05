import { NextResponse } from "next/server";
import { finishBySegments, finishSize, queueFinish, queueSegmentFinish } from "@/lib/finish2k";
import { readStory } from "@/lib/story-store";

export const maxDuration = 300;

type Ref = { filename?: unknown; subfolder?: unknown; type?: unknown };

// POST { storyId, runId, video: {filename, subfolder, type}, size: "720p" | "1080p" | "1440p", seed? } — queues the
// finish (Open-H3 Regenerate, lib/finish2k.ts) of a finished take in ComfyUI. 720p (the DEV finish) queues one job
// per segment and returns all their prompt ids (promptIds); the 2K sizes queue one job. Returns the output size.
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { storyId?: unknown; runId?: unknown; video?: Ref; size?: unknown; seed?: unknown };
    const storyId = /^[a-zA-Z0-9_-]+$/.test(String(body.storyId || "")) ? String(body.storyId) : "";
    const runId = /^[a-zA-Z0-9_-]+$/.test(String(body.runId || "")) ? String(body.runId) : "";
    if (!storyId || !runId) return NextResponse.json({ error: "Missing story or take." }, { status: 400 });
    const size = finishSize(body.size);
    const seed = Number.isFinite(Number(body.seed)) ? Number(body.seed) : undefined;

    if (finishBySegments(size)) {
      const story = await readStory(storyId);
      const run = story?.videos.find((item) => item.id === runId);
      if (!run) return NextResponse.json({ error: "No such take on this story." }, { status: 404 });
      const plan = await queueSegmentFinish({ storyId, run, size, seed });
      return NextResponse.json({ ...plan, promptId: plan.promptIds[plan.promptIds.length - 1], size });
    }

    const filename = String(body.video?.filename || "");
    const subfolder = String(body.video?.subfolder || "");
    if (!filename || /[\\/]/.test(filename) || subfolder.includes("..")) {
      return NextResponse.json({ error: "Pick a finished take to finish." }, { status: 400 });
    }
    const plan = await queueFinish({
      storyId,
      runId,
      video: { filename, subfolder, type: body.video?.type === "input" ? "input" : "output" },
      size,
      seed,
    });
    return NextResponse.json({ ...plan, size });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not start the finish.";
    return NextResponse.json({ error: message.slice(0, 600) }, { status: 500 });
  }
}
