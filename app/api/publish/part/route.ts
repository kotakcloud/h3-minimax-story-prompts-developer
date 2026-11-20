import { NextResponse } from "next/server";
import { publishPartFile, rememberPartName, savePublishPart } from "@/lib/publish";
import { serveFile } from "@/lib/serve-file";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

const ID = /^[a-zA-Z0-9_-]+$/;

// PUT ?storyId=&runId=&name=<file name>, the video or image as the body — an intro or outro for one publish only
// (Settings stay as they are). Returns the clip; the publish then names it as {source: "file", file}.
export async function PUT(request: Request) {
  const params = new URL(request.url).searchParams;
  const storyId = params.get("storyId") || "";
  const runId = params.get("runId") || "";
  if (!ID.test(storyId) || !ID.test(runId)) return NextResponse.json({ error: "Missing story or generation id." }, { status: 400 });
  if (!request.body) return NextResponse.json({ error: "Choose a video or image to upload." }, { status: 400 });
  try {
    const name = params.get("name") || "clip.mp4";
    const clip = await savePublishPart(storyId, runId, name, request.body);
    await rememberPartName(storyId, runId, clip.file, clip.name);
    return NextResponse.json({ clip });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the file.";
    return NextResponse.json({ error: message.slice(0, 600) }, { status: 400 });
  }
}

// GET ?storyId=&runId=&file= — that file (for its preview).
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  let file: string;
  try {
    file = publishPartFile(params.get("storyId") || "", params.get("runId") || "", params.get("file") || "");
  } catch {
    return Response.json({ error: "Invalid file reference." }, { status: 400 });
  }
  const response = await serveFile(request, file, "private, max-age=3600");
  return response || Response.json({ error: "File not found." }, { status: 404 });
}
