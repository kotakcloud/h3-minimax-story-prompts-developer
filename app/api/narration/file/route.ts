import { NextResponse } from "next/server";
import { lineFile, listVoices, mixFile, voiceFile } from "@/lib/narration";
import { serveFile } from "@/lib/serve-file";
import { readStoryByRef } from "@/lib/story-store";

// GET ?voice=<id> | ?story=<id or number>&line=<file> | ?story=…&mix=<file> (…mp4, …narration.wav, …srt)
// Add &download=1 to save it instead of playing it.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  try {
    let file = "";
    const voiceId = params.get("voice");
    if (voiceId) {
      const voice = (await listVoices()).find((item) => item.id === voiceId);
      if (!voice) return NextResponse.json({ error: "No such voice." }, { status: 404 });
      file = voiceFile(voice);
    } else {
      const story = await readStoryByRef(params.get("story") || "");
      if (!story) return NextResponse.json({ error: "Story not found." }, { status: 404 });
      const line = params.get("line");
      const mix = params.get("mix");
      file = line ? lineFile(story.id, line) : mix ? mixFile(story.id, mix) : "";
      if (!file) return NextResponse.json({ error: "Name a line or a mix." }, { status: 400 });
      if (params.get("download") === "1") {
        const response = await serveFile(request, file, "no-store");
        if (!response) return NextResponse.json({ error: "File not found." }, { status: 404 });
        const name = `${story.code || story.id}-${(mix || line || "").replace(/^[^.]+/, (base) => (mix ? `take-${base.slice(0, 8)}` : base))}`;
        response.headers.set("Content-Disposition", `attachment; filename="${name}"`);
        return response;
      }
    }
    const response = await serveFile(request, file, "no-store");
    return response || NextResponse.json({ error: "File not found." }, { status: 404 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Bad request." }, { status: 400 });
  }
}
