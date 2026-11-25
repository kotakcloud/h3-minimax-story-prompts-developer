import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { NextResponse } from "next/server";
import { prepareProductionFiles, productionFolder } from "@/lib/production-files";
import { readStory } from "@/lib/story-store";

type RouteContext = { params: Promise<{ id: string }> };

// Only this app's own pages: the server listens on the network, and "open" starts Explorer on this machine.
function sameOrigin(request: Request): boolean {
  try {
    return new URL(request.headers.get("origin") || "").host === request.headers.get("host");
  } catch {
    return false;
  }
}

// POST {runId} — copies everything behind that generation into its production folder and returns where.
// POST {runId, action: "open"} — opens that folder in Explorer.
export async function POST(request: Request, context: RouteContext) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const { id } = await context.params;
  const body = (await request.json().catch(() => ({}))) as { runId?: unknown; action?: unknown };
  try {
    const story = await readStory(id);
    if (!story) return NextResponse.json({ error: "Story not found." }, { status: 404 });
    const videoRun = story.videos.find((item) => item.id === body.runId);
    if (!videoRun) return NextResponse.json({ error: "Generation not found." }, { status: 404 });

    if (body.action === "open") {
      const folder = productionFolder(story, videoRun);
      if (!(await access(folder).then(() => true, () => false))) {
        return NextResponse.json({ error: "Prepare the production files first." }, { status: 404 });
      }
      if (process.platform !== "win32") return NextResponse.json({ error: "Opening folders is only set up for Windows." }, { status: 400 });
      // Explorer exits with 1 even when it opened the folder.
      execFile("explorer", [folder], () => {});
      return NextResponse.json({ ok: true });
    }

    const production = await prepareProductionFiles(story, videoRun);
    return NextResponse.json({ production });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not prepare the production files.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
