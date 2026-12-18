import { NextResponse } from "next/server";
import { readProject, setProjectReleaseOrder } from "@/lib/project-store";
import { isReleaseSection, releaseClips } from "@/lib/release";
import type { ReleaseRef } from "@/lib/types";

type RouteContext = { params: Promise<{ id: string }> };

// GET: each section's marked takes in order, and the last full join of each section.
export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  const project = await readProject(id);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  return NextResponse.json({ sections: await releaseClips(id), joins: project.releaseJoins || {} });
}

// PATCH { section, order: [{ storyId, runId }] } saves a section's clip order.
export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params;
  try {
    const body = (await request.json().catch(() => ({}))) as { section?: unknown; order?: unknown };
    if (!isReleaseSection(body.section)) return NextResponse.json({ error: "Section must be dev or prod." }, { status: 400 });
    if (!Array.isArray(body.order)) return NextResponse.json({ error: "Missing order." }, { status: 400 });
    const order: ReleaseRef[] = [];
    for (const item of body.order as unknown[]) {
      const ref = (item && typeof item === "object" ? item : {}) as { storyId?: unknown; runId?: unknown };
      if (typeof ref.storyId !== "string" || typeof ref.runId !== "string") {
        return NextResponse.json({ error: "Each clip needs a story and a take." }, { status: 400 });
      }
      order.push({ storyId: ref.storyId, runId: ref.runId });
    }
    const project = await setProjectReleaseOrder(id, body.section, order);
    if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
    return NextResponse.json({ sections: await releaseClips(id) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the order.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
