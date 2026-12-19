import { NextResponse } from "next/server";
import { renameProject, setProjectArchived, setProjectCharacters, setProjectCompleted, setProjectSeed } from "@/lib/project-store";
import { relayProjectLooks, relayProjectVoice } from "@/lib/project-voices";
import type { VoiceSample } from "@/lib/types";

type RouteContext = { params: Promise<{ id: string }> };

// PATCH { name } renames the project; { characterText } saves its character designs and the cards read from them;
// { videoSeed } sets the video seed new stories start with (null = none); { archived } archives or brings it back;
// { completed } marks it complete or open again.
export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params;
  try {
    const body = (await request.json().catch(() => ({}))) as {
      name?: unknown;
      characterText?: unknown;
      videoSeed?: unknown;
      archived?: unknown;
      completed?: unknown;
      voice?: unknown;
    };
    if (body.voice !== undefined) {
      const voice = (body.voice || {}) as { characterId?: unknown; sample?: unknown };
      const cardId = String(voice.characterId || "");
      if (!/^S\d+$/i.test(cardId)) return NextResponse.json({ error: "Missing character." }, { status: 400 });
      const raw = voice.sample && typeof voice.sample === "object" ? (voice.sample as Record<string, unknown>) : null;
      const sample =
        raw && typeof raw.filename === "string" && typeof raw.subfolder === "string" && typeof raw.type === "string"
          ? (raw as unknown as VoiceSample)
          : null;
      if (raw && !sample) return NextResponse.json({ error: "Invalid voice sample." }, { status: 400 });
      const relay = await relayProjectVoice(id, cardId, sample);
      if (!relay.project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
      return NextResponse.json({ project: relay.project, updated: relay.updated, skipped: relay.skipped });
    }
    if (body.characterText !== undefined) {
      const saved = await setProjectCharacters(id, body.characterText);
      if (!saved) return NextResponse.json({ error: "Project not found." }, { status: 404 });
      // Story characters that never changed their card's look follow the new one.
      const looksUpdated = await relayProjectLooks(id, saved.before, saved.project.characters || []);
      return NextResponse.json({ project: saved.project, looksUpdated });
    }
    const project =
      body.completed !== undefined
        ? await setProjectCompleted(id, body.completed)
        : body.archived !== undefined
        ? await setProjectArchived(id, body.archived)
        : body.videoSeed !== undefined
        ? await setProjectSeed(id, body.videoSeed)
        : await renameProject(id, body.name);
    if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
    return NextResponse.json({ project });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not rename the project.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
