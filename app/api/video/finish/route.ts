import { NextResponse } from "next/server";
import { queueFinish, type FinishSize } from "@/lib/finish2k";

export const maxDuration = 300;

type Ref = { filename?: unknown; subfolder?: unknown; type?: unknown };

// POST { storyId, runId, video: {filename, subfolder, type}, size: "1080p" | "1440p", seed? } — queues the 2K finish
// (Open-H3 Regenerate 2K, lib/finish2k.ts) of a finished take in ComfyUI. Returns its prompt id and output size.
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { storyId?: unknown; runId?: unknown; video?: Ref; size?: unknown; seed?: unknown };
    const storyId = /^[a-zA-Z0-9_-]+$/.test(String(body.storyId || "")) ? String(body.storyId) : "";
    const runId = /^[a-zA-Z0-9_-]+$/.test(String(body.runId || "")) ? String(body.runId) : "";
    const filename = String(body.video?.filename || "");
    const subfolder = String(body.video?.subfolder || "");
    if (!storyId || !runId) return NextResponse.json({ error: "Missing story or take." }, { status: 400 });
    if (!filename || /[\\/]/.test(filename) || subfolder.includes("..")) {
      return NextResponse.json({ error: "Pick a finished take to finish." }, { status: 400 });
    }
    const size: FinishSize = body.size === "1440p" ? "1440p" : "1080p";
    const seed = Number.isFinite(Number(body.seed)) ? Number(body.seed) : undefined;
    const plan = await queueFinish({
      storyId,
      runId,
      video: { filename, subfolder, type: body.video?.type === "input" ? "input" : "output" },
      size,
      seed,
    });
    return NextResponse.json({ ...plan, size });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not start the 2K finish.";
    return NextResponse.json({ error: message.slice(0, 600) }, { status: 500 });
  }
}
