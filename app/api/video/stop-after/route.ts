import { clearStopAfter, requestStopAfter, stopRequests } from "@/lib/stop-after";

// GET ?storyId= — the takes of a story set to stop after a segment ({runId, after}).
export async function GET(request: Request) {
  const storyId = new URL(request.url).searchParams.get("storyId") || "";
  return Response.json({ requests: await stopRequests(storyId || undefined) });
}

// POST {storyId, runId, after?} — stop the take once segment `after` is done (default: the one rendering now).
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { storyId?: unknown; runId?: unknown; after?: unknown };
    const after = typeof body.after === "number" ? body.after : undefined;
    return Response.json(await requestStopAfter(String(body.storyId || ""), String(body.runId || ""), after));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not set the stop." }, { status: 400 });
  }
}

// DELETE ?runId= — keep rendering after all.
export async function DELETE(request: Request) {
  const runId = new URL(request.url).searchParams.get("runId") || "";
  if (!runId) return Response.json({ error: "runId is needed." }, { status: 400 });
  await clearStopAfter(runId);
  return Response.json({ ok: true });
}
