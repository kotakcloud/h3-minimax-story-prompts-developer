import { NextResponse } from "next/server";
import { listMusic } from "@/lib/bgm";
import {
  bgmProduction,
  chapterRows,
  joinProduction,
  productionOf,
  productionText,
  projectStories,
  publishProduction,
  queueProductionFinish,
  refreshFinishes,
  type ChapterRow,
} from "@/lib/production";
import { readProject, setProjectProduction } from "@/lib/project-store";
import { readStory } from "@/lib/story-store";
import type { Production } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 900;

type RouteContext = { params: Promise<{ id: string }> };

const SIZES = ["720p", "1080p-vsr", "1080p", "1440p"] as const;

const slim = (row: ChapterRow) => {
  const { run, ...rest } = row;
  return { ...rest, runId: run?.id, video: run?.video, finishVideo: run?.finish?.status === "done" ? run.finish.video : undefined };
};

async function state(id: string) {
  const project = await readProject(id);
  if (!project) return null;
  const production = await productionOf(project);
  let stories = await projectStories(id);
  // Other projects' stories can be chapters too.
  const missing = production.chapters.filter((chapter) => !stories.some((story) => story.id === chapter.storyId));
  if (missing.length) {
    for (const chapter of missing) {
      const story = await readStory(chapter.storyId);
      if (story) stories = [...stories, story];
    }
  }
  let rows = chapterRows(production, stories);
  if (await refreshFinishes(rows).catch(() => false)) {
    stories = (await Promise.all(stories.map((story) => readStory(story.id)))).filter((story) => !!story);
    rows = chapterRows(production, stories);
  }
  return { project: { ...project, production }, production, stories, rows };
}

// GET — the production of a project (its stories as chapters in title order until set), one row per chapter, and
// a compact text of it (?format=text for the text only). Running chapter finishes are refreshed from ComfyUI.
export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params;
  const current = await state(id);
  if (!current) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  const text = productionText(current.project, current.rows);
  if (new URL(request.url).searchParams.get("music") === "1") return NextResponse.json({ music: await listMusic() });
  if (new URL(request.url).searchParams.get("format") === "text") return new NextResponse(text, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return NextResponse.json({ production: current.production, rows: current.rows.map(slim), text });
}

// PATCH { title?, folder?, finishSize? ("" = none), chapters?: [{storyId, title?, runId?}] } — changes the production.
export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params;
  const project = await readProject(id);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const next: Production = { ...(await productionOf(project)) };
    if (typeof body.title === "string") next.title = body.title.trim().slice(0, 120);
    if (typeof body.folder === "string") next.folder = body.folder.trim() || undefined;
    if (body.finishSize !== undefined) {
      if (body.finishSize === "" || body.finishSize === null) delete next.finishSize;
      else if (SIZES.includes(body.finishSize as (typeof SIZES)[number])) next.finishSize = body.finishSize as Production["finishSize"];
      else throw new Error(`finishSize is one of ${SIZES.join(", ")} or "".`);
    }
    if (body.bgm !== undefined) {
      const raw = (body.bgm || {}) as { sections?: unknown[]; lufs?: unknown };
      const sections = (Array.isArray(raw.sections) ? raw.sections : []).map((item) => {
        const s = (item || {}) as Record<string, unknown>;
        if (!(Number(s.chapter) >= 1) || typeof s.track !== "string" || !s.track) throw new Error("Every music section needs chapter (1-based) and track.");
        return { chapter: Math.round(Number(s.chapter)), track: s.track, ...(Number(s.tempo) > 0 ? { tempo: Number(s.tempo) } : {}) };
      });
      if (sections.length) next.bgm = { sections, ...(Number(raw.lufs) < 0 ? { lufs: Number(raw.lufs) } : {}) };
      else delete next.bgm;
    }
    if (Array.isArray(body.chapters)) {
      next.chapters = body.chapters.map((raw) => {
        const item = (raw || {}) as Record<string, unknown>;
        if (typeof item.storyId !== "string" || !/^[a-zA-Z0-9_-]+$/.test(item.storyId)) throw new Error("Every chapter needs a storyId.");
        return {
          storyId: item.storyId,
          ...(typeof item.title === "string" && item.title.trim() ? { title: item.title.trim().slice(0, 100) } : {}),
          ...(typeof item.runId === "string" && item.runId ? { runId: item.runId } : {}),
        };
      });
    }
    await setProjectProduction(id, next);
    const current = await state(id);
    return NextResponse.json({ production: current!.production, rows: current!.rows.map(slim), text: productionText(current!.project, current!.rows) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save the production." }, { status: 400 });
  }
}

// POST { action: "finish" } queues the finish size for every chapter final that lacks it;
// { action: "join", id?, allowUnready? } joins the finals into one video (+ YouTube chapter list);
// { action: "bgm", joinId? } mixes production.bgm's music under a join (ducked under the dialogue);
// { action: "publish", joinId?, choice? } adds the channel intro and outro to a join (newest by default).
export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;
  try {
    const body = (await request.json()) as { action?: string; id?: string; allowUnready?: boolean; joinId?: string; choice?: unknown };
    const current = await state(id);
    if (!current) return NextResponse.json({ error: "Project not found." }, { status: 404 });
    // The defaults (chapters in title order) become the saved production the first time it is used.
    if (!current.project.production?.chapters?.length || !(await readProject(id))?.production) await setProjectProduction(id, current.production);
    if (body.action === "finish") return NextResponse.json({ queued: await queueProductionFinish(current.production, current.stories) });
    if (body.action === "join") {
      return NextResponse.json({ join: await joinProduction(current.project, current.production, current.stories, { id: body.id, allowUnready: body.allowUnready === true }) });
    }
    if (body.action === "bgm") return NextResponse.json({ bgm: await bgmProduction(current.project, current.production, body.joinId) });
    if (body.action === "publish") {
      const fresh = await readProject(id);
      return NextResponse.json(await publishProduction(current.project, fresh?.production || current.production, body.joinId, body.choice));
    }
    return NextResponse.json({ error: "action is finish, join, bgm or publish." }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Production step failed.";
    return NextResponse.json({ error: message.slice(0, 800) }, { status: 500 });
  }
}
