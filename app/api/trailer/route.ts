import { buildSeriesTrailer, readStatus, trailerPlan } from "@/lib/series-trailer";

// GET ?projectId=&ultraOnly=1 — the trailer plan (one clip per chapter) and the build status.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId") || "";
  const ultraOnly = url.searchParams.get("ultraOnly") === "1";
  try {
    const plan = await trailerPlan(projectId, ultraOnly);
    const status = await readStatus(projectId);
    return Response.json({ status, ...plan });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Invalid project." }, { status: 400 });
  }
}

// POST { projectId, ultraOnly? } — start building the trailer in the background (one build at a time).
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { projectId?: string; ultraOnly?: boolean };
  const projectId = body.projectId || "";
  try {
    const status = await readStatus(projectId);
    if (status.state === "building") return Response.json({ error: "A trailer is already being built." }, { status: 409 });
    void buildSeriesTrailer(projectId, body.ultraOnly === true);
    return Response.json({ started: true }, { status: 202 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Invalid project." }, { status: 400 });
  }
}
