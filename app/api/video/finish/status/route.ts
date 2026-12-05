import { NextResponse } from "next/server";
import { promptState } from "@/lib/comfyui";
import { finishedVideo, finishSize, segmentFinishState } from "@/lib/finish2k";

export const maxDuration = 300;

// GET ?promptId= — where a 2K finish stands; when done, the finished video (with sound).
// GET ?storyId=&runId=&size=720p&promptIds=a,b,c — a segment-by-segment finish: how many segments are refined; once
// all are, the joined video (joined again whenever the segment files changed). "-" = a reused segment.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const ids = (params.get("promptIds") || "").split(",").filter(Boolean);
  if (ids.length) {
    const storyId = params.get("storyId") || "";
    const runId = params.get("runId") || "";
    if (!/^[a-zA-Z0-9_-]+$/.test(storyId) || !/^[a-zA-Z0-9_-]+$/.test(runId) || ids.some((id) => id !== "-" && !/^[a-f0-9-]{8,}$/i.test(id))) {
      return NextResponse.json({ error: "Invalid finish reference." }, { status: 400 });
    }
    try {
      const state = await segmentFinishState({ storyId, runId, size: finishSize(params.get("size")), promptIds: ids });
      return NextResponse.json(state);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not read the finish status.";
      return NextResponse.json({ error: message }, { status: 502 });
    }
  }

  const promptId = params.get("promptId") || "";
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
