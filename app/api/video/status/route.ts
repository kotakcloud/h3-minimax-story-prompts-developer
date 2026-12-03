import { longTakeStatus } from "@/lib/comfyui";
import { ensureStopWatchers } from "@/lib/stop-after";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const promptId = params.get("promptId") || "";
  const project = params.get("project") || "";
  const segmentCount = Number(params.get("segments") || 0);
  const startedAt = Date.parse(params.get("startedAt") || "") || 0;
  // Re-renders: the jobs before promptId, comma separated.
  const earlier = (params.get("earlier") || "").split(",").filter((id) => /^[a-f0-9-]{8,}$/i.test(id));
  // Re-renders: the 1-based segments rendered again (the rest are reused from the base take).
  const redo = (params.get("redo") || "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0);

  if (!/^[a-f0-9-]{8,}$/i.test(promptId) || !/^[a-zA-Z0-9_-]+$/.test(project)) {
    return Response.json({ error: "Invalid run reference." }, { status: 400 });
  }

  try {
    // "Stop after this segment" requests saved before a restart of this app start watching again.
    await ensureStopWatchers();
    return Response.json(await longTakeStatus(promptId, project, segmentCount, startedAt, earlier, redo));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read the run status.";
    return Response.json({ error: message }, { status: 502 });
  }
}
