import { cancelCheckJob } from "@/lib/check-jobs";

// Stops the post-render check that is running on one take: its ComfyUI job is removed from the queue (or
// interrupted if it is running) and the continuity measures are stopped. The check request then answers {cancelled}.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { runId?: string } | null;
  const runId = body?.runId || "";
  if (!/^[a-zA-Z0-9-]{8,}$/.test(runId)) return Response.json({ error: "Invalid take reference." }, { status: 400 });
  return Response.json({ cancelled: cancelCheckJob(runId) });
}
