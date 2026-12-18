import { NextResponse } from "next/server";
import { readProject } from "@/lib/project-store";
import { isReleaseSection, joinRelease } from "@/lib/release";

export const maxDuration = 900;

type RouteContext = { params: Promise<{ id: string }> };

// POST { section: "dev" | "prod" } joins the section's clips, in their order, into one video.
export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;
  try {
    const body = (await request.json().catch(() => ({}))) as { section?: unknown };
    if (!isReleaseSection(body.section)) return NextResponse.json({ error: "Section must be dev or prod." }, { status: 400 });
    if (!(await readProject(id))) return NextResponse.json({ error: "Project not found." }, { status: 404 });
    const join = await joinRelease(id, body.section);
    return NextResponse.json({ join });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not join the release.";
    return NextResponse.json({ error: message.slice(0, 600) }, { status: 500 });
  }
}
