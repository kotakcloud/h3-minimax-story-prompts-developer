import { parseDialogue } from "./dialogue";
import type { Character, Project, Story, VoiceSample } from "./types";

// The project cast (a project's character cards) as the one source for its stories: a story's character with the
// same S number and name is the card. Its look follows the card while the story has not changed it (relayLooks),
// its voice comes from the card (lib/project-voices.ts), and castCheck says where a story differs.

export const plainName = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const plainLook = (value: string) => value.replace(/\s+/g, " ").trim();

// One character's names: a card may give several ("GURUJI / SAINT"), and a story may write a shorter one ("Guruji"
// for "ADHIYO BRAHMAN" is not enough, but "Adhiyo" is: a whole word of 4+ letters the other name starts or ends with).
export function sameName(a: string, b: string): boolean {
  const parts = (value: string) => value.split(/\s*[/|]\s*|\s+[—–-]\s+/).map(plainName).filter(Boolean);
  const left = parts(a);
  const right = parts(b);
  return left.some((x) => right.some((y) => x === y || (Math.min(x.length, y.length) >= 4 && (` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `)))));
}

// The card a story's character is: same S number and the same name.
export function cardOf(character: Pick<Character, "id" | "name">, cards: Character[]): Character | undefined {
  const card = cards.find((item) => item.id === character.id);
  return card && sameName(card.name, character.name) ? card : undefined;
}

// After the project's cards change: the story characters that still have the card's old look (never changed in the
// story) get the new one. A look the story changed is its own and stays (castCheck shows it).
export function relayedCharacters(characters: Character[], before: Character[], after: Character[]): Character[] | null {
  let changed = false;
  const next = characters.map((character) => {
    const card = cardOf(character, after);
    const old = cardOf(character, before);
    if (!card || !old || plainLook(card.look) === plainLook(old.look)) return character;
    if (plainLook(character.look) !== plainLook(old.look)) return character;
    changed = true;
    return { ...character, look: card.look };
  });
  return changed ? next : null;
}

export type CastIssue = {
  characterId: string;
  name: string;
  kind: "not-in-project" | "name" | "look" | "voice-missing" | "no-voice" | "no-sheet";
  text: string;
  // What one click fixes: "look" = take the card's look, "voice" = take the card's voice.
  fix?: "look" | "voice";
};

// Where a story's cast differs from its project's cards. Nothing when the project has no cards.
export function castCheck(
  story: Pick<Story, "characters" | "voiceSamples" | "segments">,
  project: Pick<Project, "characters" | "voices" | "sheets"> | null | undefined,
): CastIssue[] {
  const cards = project?.characters || [];
  if (!cards.length) return [];
  const speakers = new Set(story.segments.flatMap((segment) => parseDialogue(segment.prompt).flatMap((line) => line.speakers)));
  const issues: CastIssue[] = [];
  for (const character of story.characters || []) {
    const card = cards.find((item) => item.id === character.id);
    const byName = cards.find((item) => sameName(item.name, character.name));
    const base = { characterId: character.id, name: character.name };
    if (!card) {
      issues.push({ ...base, kind: "not-in-project", text: byName ? `is ${byName.id} in the project (${byName.name})` : "has no card in the project" });
      continue;
    }
    if (!sameName(card.name, character.name)) {
      issues.push({ ...base, kind: "name", text: `is ${card.name} in the project${byName ? `; ${character.name} is ${byName.id} there` : ""}` });
      continue;
    }
    if (plainLook(card.look) !== plainLook(character.look)) {
      issues.push({ ...base, kind: "look", text: "has a look of its own here (not the project's)", fix: "look" });
    }
    const voice = project?.voices?.[card.id];
    const own: VoiceSample | undefined = story.voiceSamples?.[character.id];
    if (voice && !own) issues.push({ ...base, kind: "voice-missing", text: "does not use the project's voice", fix: "voice" });
    if (!voice && !own && speakers.has(character.id)) issues.push({ ...base, kind: "no-voice", text: "speaks but has no voice yet (project card)" });
    if (!project?.sheets?.[card.id]) issues.push({ ...base, kind: "no-sheet", text: "has no reference sheet in the project" });
  }
  return issues;
}

export type VoiceLine = { storyId: string; code: string; title: string; segment: number; text: string; seconds: number; speakerId: string };

// The line to make a card's voice from: in the project's stories (oldest number first), a segment where only this
// character speaks, on screen, for 3 s or more (the first one found), else the longest such segment of any length
// over 1.5 s. Segments with other speakers are skipped: the whole clip's voice is used, so it must be this character's.
export function findVoiceLine(stories: Story[], card: Pick<Character, "id" | "name">): VoiceLine | null {
  const ordered = [...stories]
    .filter((story) => !story.archived && story.segments.length > 0)
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  let best: VoiceLine | null = null;
  for (const story of ordered) {
    // The story's own S number for this character (old stories numbered their cast themselves).
    const character =
      story.characters.find((item) => item.id === card.id && sameName(item.name, card.name)) ||
      story.characters.find((item) => sameName(item.name, card.name));
    if (!character) continue;
    for (const [index, segment] of story.segments.entries()) {
      const lines = parseDialogue(segment.prompt);
      if (!lines.length || lines.some((line) => line.speakers.length !== 1 || line.speakers[0] !== character.id || line.offScreen)) continue;
      const seconds = Math.round(lines.reduce((sum, line) => sum + line.estimate, 0) * 10) / 10;
      const found = { storyId: story.id, code: story.code, title: story.title, segment: index + 1, text: lines.map((line) => line.text).join(" "), seconds, speakerId: character.id };
      if (seconds >= 3) return found;
      if (seconds > 1.5 && (!best || seconds > best.seconds)) best = found;
    }
  }
  return best;
}
