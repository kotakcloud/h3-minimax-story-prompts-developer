import { NextResponse } from "next/server";
import { deletePublished, listPublished, publishVideo } from "@/lib/publish";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

const ID = /^[a-zA-Z0-9_-]+$/;

// GET ?storyId= — the story's published versions (intro + video + outro), one per generation.
export async function GET(request: Request) {
  const storyId = new URL(request.url).searchParams.get("storyId") || "";
  if (!ID.test(storyId)) return NextResponse.json({ error: "Missing story id." }, { status: 400 });
  return NextResponse.json({ published: await listPublished(storyId) });
}

// POST { storyId, runId, video, choice? } — makes (or remakes) the published version of a finished generation: the intro
// and outro of its orientation around it. choice (lib/publish PublishChoice) changes them for this publish only.
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      storyId?: string;
      runId?: string;
      video?: { filename?: unknown; subfolder?: unknown; type?: unknown };
      choice?: unknown;
    };
    const storyId = ID.test(body.storyId || "") ? String(body.storyId) : "";
    const runId = ID.test(body.runId || "") ? String(body.runId) : "";
    const filename = String(body.video?.filename || "");
    const subfolder = String(body.video?.subfolder || "");
    if (!storyId || !runId) return NextResponse.json({ error: "Missing story or generation id." }, { status: 400 });
    if (!filename || /[\\/]/.test(filename) || subfolder.includes("..")) {
      return NextResponse.json({ error: "Missing the finished video." }, { status: 400 });
    }
    const type = body.video?.type === "input" || body.video?.type === "temp" ? String(body.video.type) : "output";
    return NextResponse.json({ published: await publishVideo(storyId, runId, { filename, subfolder, type }, body.choice) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not make the published version.";
    return NextResponse.json({ error: message.slice(0, 600) }, { status: 500 });
  }
}

// DELETE ?storyId=&runId= — removes a published version.
export async function DELETE(request: Request) {
  const params = new URL(request.url).searchParams;
  try {
    await deletePublished(params.get("storyId") || "", params.get("runId") || "");
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete the published version.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
