import { NextResponse } from "next/server";
import { promptState } from "@/lib/comfyui";
import { finishedVideo } from "@/lib/finish2k";

// GET ?promptId= — where a 2K finish stands; when done, the finished video (with sound).
export async function GET(request: Request) {
  const promptId = new URL(request.url).searchParams.get("promptId") || "";
  if (!/^[a-f0-9-]{8,}$/i.test(promptId)) return NextResponse.json({ error: "Invalid finish reference." }, { status: 400 });
  try {
    const state = await promptState(promptId);
    const video = finishedVideo(state.files);
    if (state.status === "done" && !video) {
      return NextResponse.json({ status: "error", queuePosition: 0, video: null, error: "The 2K finish ended without a video file." });
    }
    return NextResponse.json({
      status: state.status,
      queuePosition: state.queuePosition,
      video: video ? { filename: video.filename, subfolder: video.subfolder, type: video.type } : null,
      error: state.error,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read the 2K finish status.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
