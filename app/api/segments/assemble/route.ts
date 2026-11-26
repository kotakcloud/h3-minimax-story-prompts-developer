import { NextResponse } from "next/server";
import { assembleClips, type AssemblePart } from "@/lib/segment-clips";

export const maxDuration = 600;

// POST { storyId, id, parts: [{ runId, video, durations, index }] } — one video from the picked take of every segment,
// in order; the file is a joined video (GET /api/joins/file?storyId=&id=).
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { storyId?: string; id?: string; parts?: unknown[] };
    const storyId = /^[a-zA-Z0-9_-]+$/.test(body.storyId || "") ? String(body.storyId) : "";
    const id = /^[a-zA-Z0-9_-]+$/.test(body.id || "") ? String(body.id) : "";
    if (!storyId || !id) return NextResponse.json({ error: "Missing story or video id." }, { status: 400 });
    const parts: AssemblePart[] = [];
    for (const item of Array.isArray(body.parts) ? body.parts : []) {
      const raw = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const video = (raw.video && typeof raw.video === "object" ? raw.video : {}) as Record<string, unknown>;
      const filename = String(video.filename || "");
      const subfolder = String(video.subfolder || "");
      const durations = Array.isArray(raw.durations) ? raw.durations.map(Number) : [];
      const index = Number(raw.index);
      if (
        !/^[a-zA-Z0-9_-]+$/.test(String(raw.runId || "")) ||
        !filename ||
        /[\\/]/.test(filename) ||
        subfolder.includes("..") ||
        !durations.length ||
        durations.some((value) => !Number.isFinite(value) || value <= 0) ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= durations.length
      ) {
        return NextResponse.json({ error: "Every segment needs a finished take." }, { status: 400 });
      }
      parts.push({ runId: String(raw.runId), video: { filename, subfolder, type: "output" }, durations, index });
    }
    if (!parts.length) return NextResponse.json({ error: "Pick a take for at least one segment." }, { status: 400 });
    return NextResponse.json(await assembleClips(storyId, id, parts));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not assemble the video.";
    return NextResponse.json({ error: message.slice(0, 600) }, { status: 500 });
  }
}
