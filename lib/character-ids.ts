import type { Character, Story } from "./types";

// The story's cast (S1, S2…) edited without the AI: every "S<n>" in the frames and the analysis is swapped in one pass,
// so S1 <-> S2 swaps do not collide. S<n> is <Subject n> in the prompts, so when a number, name or look changes the
// current prompts are cleared (earlier prompt sets stay).

export const CHARACTER_ID = /^S([1-9]\d?)$/;

// One row of the cast form. from = the id the character had (null = added in the form).
export type CastRow = { from: string | null; id: string; name: string; look: string };

// Problems with the cast as edited, or [] when it can be saved.
export function castProblems(rows: CastRow[]): string[] {
  const out = characterIdProblems(rows.map((row) => row.id.trim().toUpperCase()));
  if (rows.some((row) => !row.name.trim())) out.push("Every character needs a name.");
  return out;
}

// Problems with the new ids, or [] when they can be used.
export function characterIdProblems(ids: string[]): string[] {
  const out: string[] = [];
  const bad = ids.filter((id) => !CHARACTER_ID.test(id));
  if (bad.length) out.push(`Use S followed by a number (S1 to S99), not ${bad.map((id) => `"${id || "(blank)"}"`).join(", ")}.`);
  const seen = new Set<string>();
  const twice = [...new Set(ids.filter((id) => (seen.has(id) ? true : (seen.add(id), false))))];
  if (twice.length) out.push(`Each character needs its own number: ${twice.join(", ")} is used twice.`);
  return out;
}

// The lowest S number nobody in the rows uses yet (for a blank new character).
export function nextFreeCastId(rows: CastRow[]): string {
  const used = new Set(rows.map((row) => row.id.trim().toUpperCase()));
  let n = 1;
  while (used.has(`S${n}`)) n += 1;
  return `S${n}`;
}

function swap(text: string, map: Map<string, string>): string {
  return text.replace(/\bS([1-9]\d?)\b/g, (match) => map.get(match) ?? match);
}

function swapDeep<T>(value: T, map: Map<string, string>): T {
  if (typeof value === "string") return swap(value, map) as T;
  if (Array.isArray(value)) return value.map((item) => swapDeep(item, map)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, swapDeep(item, map)])) as T;
  }
  return value;
}

// The story fields for the cast as the rows say it should be. Removed characters keep their number in the frame text
// (the form says so); the prompts are cleared only when an id, a name or a look changed or a character was removed.
export function applyCast(story: Story, rows: CastRow[]): Partial<Story> {
  const cast = rows.map((row) => ({
    from: row.from,
    id: row.id.trim().toUpperCase(),
    name: row.name.trim(),
    look: row.look.trim(),
  }));
  const map = new Map<string, string>();
  for (const row of cast) if (row.from && row.from !== row.id) map.set(row.from, row.id);
  const kept = new Set(cast.flatMap((row) => (row.from ? [row.from] : [])));
  const removed = story.characters.filter((character) => !kept.has(character.id));
  const edited = cast.some((row) => {
    const old = story.characters.find((character) => character.id === row.from);
    return Boolean(old) && (old!.name !== row.name || old!.look !== row.look);
  });
  const number = (id: string) => Number(CHARACTER_ID.exec(id)?.[1] ?? 999);
  const characters: Character[] = cast
    .map((row) => {
      const old = story.characters.find((character) => character.id === row.from);
      return { ...(old ?? {}), id: row.id, name: row.name, look: row.look } as Character;
    })
    .sort((a, b) => number(a.id) - number(b.id));
  const patch: Partial<Story> = {
    characters,
    frames: story.frames.map((frame) => ({ ...frame, title: swap(frame.title, map), summary: swap(frame.summary, map) })),
    analysis: story.analysis ? swapDeep(story.analysis, map) : story.analysis,
    frameInstructions: swap(story.frameInstructions, map),
  };
  if (map.size > 0 || removed.length > 0 || edited) patch.segments = [];
  return patch;
}
