import { NextResponse } from "next/server";
import { cancelPrompt } from "@/lib/comfyui";

// POST { promptId } — stops this video only (interrupt if running, remove if queued). { promptIds }: every job of a
// re-render (one per range of segments), the later ones first so ComfyUI does not start them meanwhile.
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { promptId?: unknown; promptIds?: unknown };
    const ids = (Array.isArray(body.promptIds) ? body.promptIds : [body.promptId]).filter(
      (id): id is string => typeof id === "string" && /^[a-f0-9-]{8,}$/i.test(id),
    );
    if (!ids.length) {
      return NextResponse.json({ error: "Invalid run reference." }, { status: 400 });
    }
    const results = [];
    for (const id of ids.slice().reverse()) results.push(await cancelPrompt(id));
    return NextResponse.json({ result: results.find((result) => result !== "not-found") ?? "not-found" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not stop the video.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
