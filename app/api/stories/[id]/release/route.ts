import { NextResponse } from "next/server";
import { isReleaseSection, setRunRelease } from "@/lib/release";

type RouteContext = { params: Promise<{ id: string }> };

// POST { runId, section: "dev" | "prod", on } marks a finished take as a release chunk, or unmarks it; answers with the
// take and the story's DEV done / HQ done marks, which the chunks set.
export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;
  try {
    const body = (await request.json().catch(() => ({}))) as { runId?: unknown; section?: unknown; on?: unknown };
    const runId = typeof body.runId === "string" ? body.runId : "";
    if (!/^[a-zA-Z0-9_-]+$/.test(runId)) return NextResponse.json({ error: "Missing take." }, { status: 400 });
    if (!isReleaseSection(body.section)) return NextResponse.json({ error: "Section must be dev or prod." }, { status: 400 });
    if (typeof body.on !== "boolean") return NextResponse.json({ error: "Missing on/off." }, { status: 400 });
    const result = await setRunRelease(id, runId, body.section, body.on);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not mark the take.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
