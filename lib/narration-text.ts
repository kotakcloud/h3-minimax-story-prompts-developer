// Narration as a separate voice-over track (no AI involved, safe for the browser): which characters narrate, the
// narration lines a prompt set has, and a copy of the prompts with the narrator taken out so H3 does not speak it.

import { parseDialogue } from "./dialogue";
import type { Character, PromptSegment } from "./types";

export type NarrationSourceLine = {
  // 1-based segment of the prompt set.
  segment: number;
  // Seconds after the segment starts (the prompt's "At 00:01.200"; 0.5 when it gives none).
  at: number;
  text: string;
  language: string;
  // The prompt's own end time for the line, when it has one.
  end?: number;
  // How it is said, from the prompt's description of the narrator's delivery ("deep, warm baritone, measured pace").
  tone?: string;
};

const NARRATOR_NAME = /narrat|sutradhar|सूत्रधार|voice-?over/i;

// The narrator's character ids: voice-only characters named like a narrator, else every voice-only character.
export function narratorIds(characters: Character[]): string[] {
  const voiceOnly = characters.filter((character) => character.voiceOnly);
  const named = voiceOnly.filter((character) => NARRATOR_NAME.test(`${character.name} ${character.look}`));
  return (named.length ? named : voiceOnly).map((character) => character.id);
}

const isNarratorLine = (speakers: string[], ids: string[]) => speakers.length > 0 && speakers.every((id) => ids.includes(id));

// Stories with "Narration added outside": what the AI is told when it writes prompts (the narrator's lines are still
// written, to time the voice-over, and moved out afterwards) and when it updates them (never add a narrator).
export const NARRATION_OUTSIDE_WRITE = [
  "NARRATION IS RECORDED OUTSIDE THE VIDEO: the app moves the narrator's lines out of these prompts afterwards and a",
  "voice-over is laid over the finished video. Still write each narrator line in its <d> tag with its timing (it times",
  "the voice-over), but while the narrator speaks every on-screen character's mouth stays completely closed and no",
  "character speaks at the same time.",
].join(" ");

export const NARRATION_OUTSIDE_UPDATE = [
  "NARRATION IS RECORDED OUTSIDE THE VIDEO: this story's narrator is added later as a voice-over, so H3 must not speak",
  "it. Never add a narrator, voiceover or off-screen storyteller line, no narrator <d> tag and no narrator subject.",
  "Keep the quiet windows where every on-screen mouth stays closed (the narration plays there); put no character speech",
  "into them unless the update comment asks for it.",
].join(" ");

// 1-based numbers of the segments whose prompt still has the narrator speaking.
export function narratorSegments(segments: PromptSegment[], characters: Character[]): number[] {
  const ids = narratorIds(characters);
  if (!ids.length) return [];
  return segments.flatMap((segment, index) =>
    parseDialogue(segment.prompt).some((line) => isNarratorLine(line.speakers, ids)) ? [index + 1] : [],
  );
}

export function narrationLines(segments: PromptSegment[], ids: string[]): NarrationSourceLine[] {
  return segments.flatMap((segment, index) =>
    parseDialogue(segment.prompt)
      .filter((line) => isNarratorLine(line.speakers, ids))
      .map((line) => {
        const tone = deliveryOf(segment.prompt, line.text) || subjectDelivery(segment.prompt, ids);
        return {
          segment: index + 1,
          at: line.start ?? 0.5,
          text: line.text.replace(/\s+/g, " ").trim(),
          language: line.language,
          ...(line.end !== undefined ? { end: line.end } : {}),
          ...(tone ? { tone } : {}),
        };
      }),
  );
}

// The delivery a prompt gives a spoken line, from the words before its <d>: "An off-screen male narrator with a deep,
// warm baritone voice, measured pace (S3) says in a resonant, contemplative off-screen voiceover:" gives "resonant,
// contemplative; deep, warm baritone voice, measured pace".
export function deliveryOf(prompt: string, text: string): string {
  const at = prompt.indexOf(text);
  const open = at < 0 ? -1 : prompt.lastIndexOf("<d>", at);
  if (open < 0) return "";
  const from = Math.max(prompt.lastIndexOf("\n", open) + 1, prompt.lastIndexOf("</d>", open) + 4);
  // Only the sentence that introduces the line.
  const lead = (prompt.slice(from, open).replace(new RegExp(`^\\s*(?:At ${TIME}|${TIME}\\s*-\\s*${TIME}):\\s*`), "").split(/(?<=[.!?])\s+/).pop() || "");
  const voice = lead.match(/\bwith (?:a |an )?([^()]*?\bvoice\b[^()]*?)\s*(?:\(S\d|$)/i)?.[1] || "";
  const manner = lead.match(/\bsays,? (?:in|with) (?:a |an )?([^:]*?)\s*(?:(?:off-?screen )?voice-?over)?\s*:?\s*$/i)?.[1] || "";
  const clean = (part: string) =>
    part.replace(/\b(?:off-?screen|voice-?over)\b/gi, "").replace(/\s+/g, " ").replace(/^[\s,]+|[\s,]+$/g, "");
  return [clean(manner), clean(voice)].filter(Boolean).join("; ").slice(0, 200);
}

// The narrator's voice as its subject definition gives it: "<Subject 7> is Narrator, strictly off-screen voiceover in a
// warm, clear, expressive Indian storyteller baritone, never seen on screen." gives "warm, clear, expressive Indian
// storyteller baritone".
export function subjectDelivery(prompt: string, ids: string[]): string {
  for (const id of ids) {
    const line = prompt.split("\n").find((entry) => entry.trim().startsWith(`<Subject ${id.slice(1)}>`));
    const voice = line?.match(/\b(?:voice-?over|voice) (?:in|with) (?:a |an )?([^.]*?)(?:,\s*(?:never|always|not)\b|\.|$)/i)?.[1];
    if (voice) return voice.trim().slice(0, 200);
  }
  return "";
}

const TIME = String.raw`\d{2}:\d{2}(?:\.\d{1,3})?`;
const SPOKEN = /<d>[\s\S]*?<\/d>/g;
// Sentences that only frame the narration ("During the voiceover, …" keeps its action, the frame goes).
const LEAD_INS = [
  /^(?:as|while|during|throughout|over) (?:the|this|his|her) (?:whole |entire )?(?:narration|narrator|voice-?over)(?:'s)?(?: lines?)?(?: (?:speaks|continues|plays|runs))?,\s*/i,
];
const NARRATION_PHRASE = /,?\s*\b(?:as|while|when) (?:the )?(?:off-?screen )?(?:narrator|narration|voice-?over)\b[^,.;:]*/gi;
const MENTIONS = /narrat|voice-?over/i;

// Phrases that tie the action to the narrator by its id: "While S7 speaks, Mistri saws…", "…, as <Subject 7> narrates".
function idPhrases(ids: string[]): RegExp[] {
  if (!ids.length) return [];
  const who = ids.flatMap((id) => [id, `<Subject ${id.slice(1)}>`]).join("|");
  const verb = String.raw`(?:speaks|narrates|talks|is speaking|is narrating|says it)`;
  return [
    new RegExp(String.raw`^(?:while|as|when) (?:the narrator )?\(?(?:${who})\)? ${verb}\b[^,]*,\s*`, "i"),
    new RegExp(String.raw`,?\s*\b(?:while|as|when) (?:the narrator )?\(?(?:${who})\)? ${verb}\b[^,.;:]*`, "gi"),
  ];
}

function withoutNarratorPhrases(text: string, ids: string[]): string {
  let rest = text;
  for (const lead of LEAD_INS) rest = rest.replace(lead, "");
  for (const pattern of idPhrases(ids)) rest = rest.replace(pattern, "");
  return rest.replace(NARRATION_PHRASE, "");
}

function sentences(text: string): string[] {
  // Spoken lines may hold their own full stops: keep them whole while splitting.
  const kept: string[] = [];
  const masked = text.replace(SPOKEN, (match) => `\u0000${kept.push(match) - 1}\u0000`);
  return masked
    .split(/(?<=[.!?\u0000])\s+(?=[A-Z<(\u0000])/)
    .map((part) => part.replace(/\u0000(\d+)\u0000/g, (_, index) => kept[Number(index)]))
    .filter((part) => part.trim());
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// One timeline line of a prompt without the narrator's speech: "At 00:01.200: <narrator says …> He finishes … by
// 00:04.600. During the voiceover, Elias …" becomes "00:01.200-00:04.600: Elias …".
function stripTimelineLine(line: string, ids: string[]): string | null {
  const speakers = (sentence: string) => [...sentence.matchAll(/\((S\d+(?:\s*,\s*S\d+)*)\)/g)].flatMap((m) => m[1].split(/\s*,\s*/));
  const prefix = line.match(new RegExp(`^\\s*(?:At (${TIME})|(${TIME})\\s*-\\s*(${TIME})):\\s*`));
  const body = prefix ? line.slice(prefix[0].length) : line;
  let finishedBy = "";
  const keep: string[] = [];
  for (const sentence of sentences(body)) {
    const spoken = sentence.match(/<d>/);
    if (spoken && isNarratorLine(speakers(sentence.slice(0, sentence.indexOf("<d>"))), ids)) continue;
    const finish = sentence.match(new RegExp(`^(?:He|She|They|The narrator)\\b[^.]*\\bfinish\\w*\\b[^.]*\\bby (${TIME})`, "i"));
    if (finish) {
      finishedBy = finish[1];
      continue;
    }
    const rest = withoutNarratorPhrases(sentence, ids);
    if (rest.trim()) keep.push(capitalise(rest.trim()));
  }
  const start = prefix ? prefix[1] || prefix[2] : "";
  const end = prefix ? prefix[3] || finishedBy : "";
  // H3 moves the lips of whoever is on screen when it hears speech in the prompt: while the narration (added later)
  // plays, every mouth on screen must stay closed.
  if (!keep.some((sentence) => /\b(?:lips|mouths?)\b[^.]*\bclosed\b|\bno one speaks\b|\bsilent\b/i.test(sentence))) {
    keep.push("Everyone on screen keeps their mouth closed; no one speaks.");
  }
  const text = keep.join(" ");
  if (!prefix) return text;
  return `${end ? `${start}-${end}` : `At ${start}`}: ${text}`;
}

// Any other line: phrases that tie the action to the narration ("As the narration speaks, Elias …") go.
function stripMentions(line: string, ids: string[]): string {
  const prefix = line.match(new RegExp(`^\\s*(?:At ${TIME}|${TIME}\\s*-\\s*${TIME}):\\s*`))?.[0] || "";
  // Sentences about the narrator itself ("Off-screen Narrator introduces the scene.") go whole.
  const own = /^(?:the |an? )?(?:off-?screen )?(?:narrator|voice-?over)\b/i;
  const body = sentences(line.slice(prefix.length)).filter((sentence) => !own.test(sentence.trim())).join(" ");
  const rest = withoutNarratorPhrases(body, ids);
  return prefix + (prefix ? capitalise(rest) : rest);
}

// The soundscape without the narrator: its narration sentences go; if no speech is left, it says so.
function stripSoundscape(text: string, speechLeft: boolean): string {
  const keep = sentences(text).filter((sentence) => !MENTIONS.test(sentence));
  if (!speechLeft && !keep.some((sentence) => /no (?:spoken words|speech|dialogue)/i.test(sentence))) {
    keep.push("There is no speech at all in this segment.");
  }
  return keep.join(" ");
}

export type StrippedPrompt = { prompt: string; removed: number; leftover: string[] };

// A prompt without the narrator's lines (the visuals, camera, music and other speakers stay word for word).
// leftover: narration words still in it, for a person to check.
export function stripNarrator(prompt: string, ids: string[]): StrippedPrompt {
  const before = parseDialogue(prompt).filter((line) => isNarratorLine(line.speakers, ids)).length;
  if (before === 0) return { prompt, removed: 0, leftover: [] };
  const lines = prompt.split("\n");
  let section = "";
  const out = lines.map((line) => {
    const heading = line.match(/^([a-z_]+):\s*$/i) || line.match(/^([a-z_]+):/i);
    if (heading && /^(subject_definitions|summary|retention_analysis|detailed_description|overall_soundscape|non_diegetic_music)$/i.test(heading[1])) {
      section = heading[1].toLowerCase();
    }
    // The narrator's own subject definition and retention line go: a voice defined in the prompt invites H3 to speak.
    if (ids.some((id) => line.trim().startsWith(`<Subject ${id.slice(1)}>`))) return null;
    if (/<d>/.test(line) && parseDialogue(line).some((spoken) => isNarratorLine(spoken.speakers, ids))) {
      return stripTimelineLine(line, ids);
    }
    return section === "summary" || section === "detailed_description" ? stripMentions(line, ids) : line;
  });
  let result = out.filter((line): line is string => line !== null).join("\n");
  const speechLeft = parseDialogue(result).length > 0;
  result = result.replace(/(overall_soundscape:\s*\n?)([\s\S]*?)(\n\s*\n|\n(?=[a-z_]+:)|$)/i, (_, head, body, tail) =>
    `${head}${stripSoundscape(body, speechLeft)}${tail}`,
  );
  const leftover = result
    .split("\n")
    .filter((line) => MENTIONS.test(line))
    .map((line) => line.trim().slice(0, 160));
  return { prompt: result, removed: before, leftover };
}

export function stripNarratorSegments(segments: PromptSegment[], ids: string[]) {
  const results = segments.map((segment) => stripNarrator(segment.prompt, ids));
  return {
    segments: segments.map((segment, index) => ({ ...segment, prompt: results[index].prompt })),
    removed: results.reduce((sum, result) => sum + result.removed, 0),
    leftover: results.flatMap((result, index) => result.leftover.map((line) => `segment ${index + 1}: ${line}`)),
  };
}
