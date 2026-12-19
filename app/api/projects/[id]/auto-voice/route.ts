import { NextResponse } from "next/server";
import { selfOrigin } from "@/lib/mcp";
import { apiCaller, h3Tools } from "@/lib/mcp-tools";
import { findVoiceLine } from "@/lib/project-cast";
import { readProject, setProjectVoiceJob } from "@/lib/project-store";
import { readAllStories } from "@/lib/story-store";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

// Auto voice (lib/mcp-tools.ts projectVoice, MCP h3_project_cast auto_voice) for the project's cards.
// GET: per card, the line it would use. POST { cardIds }: queues them one after the other in the background; the page
// follows project.voiceJobs.
export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  const project = await readProject(id);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  const stories = (await readAllStories()).filter((story) => story.projectId === id);
  const lines = Object.fromEntries((project.characters || []).map((card) => [card.id, findVoiceLine(stories, card)]));
  return NextResponse.json({ lines });
}

const running = new Map<string, Promise<void>>();

export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;
  const project = await readProject(id);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  const body = (await request.json().catch(() => ({}))) as { cardIds?: unknown };
  const wanted = (Array.isArray(body.cardIds) ? body.cardIds : []).map(String).filter((cardId) => /^S\d+$/.test(cardId));
  const cards = (project.characters || []).filter((card) => wanted.includes(card.id));
  if (!cards.length) return NextResponse.json({ error: "Choose the characters." }, { status: 400 });
  const busy = new Set(Object.entries(project.voiceJobs || {}).filter(([, job]) => ["queued", "rendering", "extracting"].includes(job.status)).map(([cardId]) => cardId));
  const fresh = cards.filter((card) => !busy.has(card.id));
  for (const card of fresh) await setProjectVoiceJob(id, card.id, { status: "queued", error: undefined, runId: undefined, startedAt: new Date().toISOString() });
  const tool = h3Tools(apiCaller(selfOrigin(request))).find((item) => item.name === "h3_project_cast");
  // One card at a time (each waits for its ultra take), after any chain already running for this project.
  const before = running.get(id) || Promise.resolve();
  const chain = before.then(async () => {
    for (const card of fresh) {
      try {
        await tool?.run({ action: "auto_voice", projectId: id, cardId: card.id });
      } catch {
        // The job on the project says what went wrong.
      }
    }
  });
  running.set(id, chain);
  void chain.finally(() => {
    if (running.get(id) === chain) running.delete(id);
  });
  return NextResponse.json({ queued: fresh.map((card) => card.id), skipped: cards.filter((card) => busy.has(card.id)).map((card) => card.id) });
}

// DELETE ?cardId=: forgets a finished or failed job (the line under the card); a running one stays.
export async function DELETE(request: Request, context: RouteContext) {
  const { id } = await context.params;
  const cardId = new URL(request.url).searchParams.get("cardId") || "";
  const project = await readProject(id);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  const job = project.voiceJobs?.[cardId];
  if (job && ["queued", "rendering", "extracting"].includes(job.status)) return NextResponse.json({ error: "That auto voice is still running." }, { status: 409 });
  return NextResponse.json({ project: await setProjectVoiceJob(id, cardId, null) });
}
