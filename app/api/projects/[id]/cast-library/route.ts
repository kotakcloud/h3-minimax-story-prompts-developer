import { NextResponse } from "next/server";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { libraryPath, readCastLibrary } from "@/lib/cast-library";
import { parseCharacterCards } from "@/lib/character-cards";
import { uploadReferenceImage } from "@/lib/comfyui";
import { plainName } from "@/lib/project-cast";
import { readProject, setProjectCharacters, setProjectSheet } from "@/lib/project-store";
import { relayProjectLooks, relayProjectVoice } from "@/lib/project-voices";
import { makeVoiceSample } from "@/lib/voice-samples";

export const maxDuration = 300;

type RouteContext = { params: Promise<{ id: string }> };

const exists = (file: string | null) => (file ? access(file).then(() => true, () => false) : Promise.resolve(false));

// GET: the channel cast library (FableYatra HQ cast.json), each with whether it has a sheet and a voice file and which
// card of this project has its name. POST { ids }: adds those characters as cards (next free S numbers; a name the
// project has already updates that card's sheet and voice only), with their sheet and voice.
export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  const project = await readProject(id);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  try {
    const { root, characters } = await readCastLibrary();
    const cards = project.characters || [];
    const list = await Promise.all(
      characters.map(async (item) => ({
        id: item.id,
        name: item.name,
        look: item.look,
        hasSheet: await exists(libraryPath(root, item.sheet)),
        hasVoice: await exists(libraryPath(root, item.voiceRef)),
        card: cards.find((card) => plainName(card.name) === plainName(item.name))?.id || null,
      })),
    );
    return NextResponse.json({ characters: list });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not read the cast library." }, { status: 500 });
  }
}

export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;
  const project = await readProject(id);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  const body = (await request.json().catch(() => ({}))) as { ids?: unknown };
  const ids = (Array.isArray(body.ids) ? body.ids : []).map(String);
  try {
    const { root, characters } = await readCastLibrary();
    const picked = characters.filter((item) => ids.includes(item.id));
    if (!picked.length) return NextResponse.json({ error: "Choose the characters." }, { status: 400 });
    // 1. Cards: new names are added to the character text with the next free numbers.
    const text = project.characterText || "";
    const cards = parseCharacterCards(text);
    const numbers = new Set(cards.map((card) => Number(card.id.slice(1))));
    const added: string[] = [];
    for (const item of picked) {
      if (cards.some((card) => plainName(card.name) === plainName(item.name))) continue;
      let n = 1;
      while (numbers.has(n)) n += 1;
      numbers.add(n);
      added.push(`### ${n}. ${item.name}\n${item.look}`);
    }
    let current = project;
    if (added.length) {
      const saved = await setProjectCharacters(id, [text.trim(), ...added].filter(Boolean).join("\n\n"));
      if (saved) {
        current = saved.project;
        await relayProjectLooks(id, saved.before, saved.project.characters || []);
      }
    }
    // 2. Sheet and voice of each picked character, on its card.
    const notes: string[] = [];
    let storiesUpdated = 0;
    for (const item of picked) {
      const card = (current.characters || []).find((entry) => plainName(entry.name) === plainName(item.name));
      if (!card) continue;
      const sheet = libraryPath(root, item.sheet);
      if (await exists(sheet)) {
        const ext = path.extname(sheet!).toLowerCase() === ".png" ? "png" : "jpg";
        const image = await uploadReferenceImage(new Blob([new Uint8Array(await readFile(sheet!))], { type: `image/${ext === "png" ? "png" : "jpeg"}` }), `h3-cast/${id}`, `${card.id}-sheet-${item.id}.${ext}`);
        current = (await setProjectSheet(id, card.id, { ...image, source: `cast library: ${item.id}`, createdAt: new Date().toISOString() })) || current;
      } else notes.push(`${item.name}: no sheet file`);
      const voice = libraryPath(root, item.voiceRef);
      if (await exists(voice)) {
        const sample = await makeVoiceSample({ storyId: `project-${id}`, characterId: card.id, input: voice!, ranges: [], separate: false, source: `cast library: ${item.id}` });
        const relay = await relayProjectVoice(id, card.id, sample);
        if (relay.project) current = relay.project;
        storiesUpdated += relay.updated;
      } else notes.push(`${item.name}: no voice file (auto voice can make one)`);
    }
    return NextResponse.json({ project: current, added: added.length, storiesUpdated, notes });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message.slice(0, 400) : "Could not import." }, { status: 500 });
  }
}
