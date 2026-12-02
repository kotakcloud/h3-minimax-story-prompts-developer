import { parseDialogue } from "./dialogue";
import { narratorIds } from "./narration-text";
import { chatJson } from "./openrouter";
import { parseModelChain } from "./models";
import { effectiveGist, type Story } from "./types";

// Narration lines written by AI for a story whose prompts have none (the narrator was planned in the story but left
// out of the video): one short line per segment where it helps, in the gaps between the characters' own lines.

const WORDS_PER_SECOND: Record<string, number> = { english: 2.5 };
const DEFAULT_WPS = 2.2;

const SYSTEM = `You write the narrator's voice-over for a short animated story video. The video is already made, cut
into segments; the narration is recorded separately and laid over it.

Return ONLY one JSON object: {"lines": [{"segment": 1, "at": 0.4, "text": "...", "tone": "..."}, ...]}. No markdown fences.

Rules:
- At most one line per segment, and only where narration helps (opening, time jumps, the moral at the end). Skip
  segments that carry themselves through dialogue.
- "at" is seconds after the segment starts. The line must fit in a gap where no character speaks: keep it within the
  free seconds given for that segment, at the given pace. Shorter is better.
- Tell what the pictures cannot: setting, feelings, consequences, the lesson. Never describe what is plainly visible,
  and never repeat a character's line.
- Warm storyteller tone for families and children, simple words, natural spoken rhythm. Write in the requested
  language and its own script (Devanagari for Hindi, Gujarati script for Gujarati).
- "tone": a few words on how to say the line (e.g. "warm, gentle, inviting", "hushed suspense", "quick, alarmed",
  "soft, wise, closing the story"), matching the moment. Stage directions go only there, never in "text".
- No double quotes, no angle brackets, no stage directions in the text.`;

export async function writeNarrationLines(story: Story, options: { language: string; instructions?: string }) {
  const segments = story.segments;
  if (!segments.length) throw new Error("This story has no prompts yet: write the prompts first.");
  const narrators = narratorIds(story.characters);
  const name = (id: string) => story.characters.find((character) => character.id === id)?.name || id;
  const wps = WORDS_PER_SECOND[options.language.trim().toLowerCase()] || DEFAULT_WPS;
  const plan = segments.map((segment, index) => {
    const spoken = parseDialogue(segment.prompt).filter((line) => !line.speakers.every((id) => narrators.includes(id)));
    const busy = spoken.map((line) => ({
      from: line.start ?? 0,
      to: line.end ?? (line.start ?? 0) + line.estimate,
      who: line.speakers.map(name).join(" & ") || "someone",
      text: line.text.replace(/\s+/g, " ").trim(),
    }));
    // Free stretches of at least 1.5 s.
    const free: { from: number; to: number; words: number }[] = [];
    let at = 0.3;
    for (const range of [...busy].sort((a, b) => a.from - b.from)) {
      if (range.from - at >= 1.5) free.push({ from: at, to: range.from - 0.2, words: 0 });
      at = Math.max(at, range.to + 0.3);
    }
    if (segment.duration - at >= 1.5) free.push({ from: at, to: segment.duration - 0.3, words: 0 });
    for (const gap of free) gap.words = Math.max(2, Math.floor((gap.to - gap.from) * wps));
    const frame = story.frames.find((item) => item.id === segment.id);
    return {
      segment: index + 1,
      seconds: segment.duration,
      shows: frame ? `${frame.title}: ${frame.summary}` : "",
      dialogue: busy.map((line) => `${line.from.toFixed(1)}-${line.to.toFixed(1)} s ${line.who}: ${line.text}`),
      freeGaps: free.map((gap) => `${gap.from.toFixed(1)}-${gap.to.toFixed(1)} s (at most ${gap.words} words)`),
    };
  });
  const user = [
    `LANGUAGE of the narration: ${options.language}`,
    `STORY:\n${effectiveGist(story).slice(0, 4000)}`,
    ...(options.instructions?.trim() ? [`OWNER'S INSTRUCTIONS:\n${options.instructions.trim().slice(0, 1500)}`] : []),
    `SEGMENTS (what each shows, its dialogue, and the free gaps for narration):\n${JSON.stringify(plan, null, 2)}`,
  ].join("\n\n");
  const chain = parseModelChain(story.aiModel);
  const data = (await chatJson(SYSTEM, user, { maxTokens: 3000, models: chain.models, label: "Narration lines" })) as {
    lines?: { segment?: unknown; at?: unknown; text?: unknown; tone?: unknown }[];
  };
  const lines = (Array.isArray(data?.lines) ? data.lines : [])
    .map((line) => ({
      segment: Math.round(Number(line.segment)),
      at: Math.max(0, Number(line.at) || 0.3),
      text: String(line.text ?? "").replace(/["<>]/g, "").replace(/\s+/g, " ").trim(),
      language: options.language,
      tone: String(line.tone ?? "").replace(/["<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 120),
    }))
    .filter((line) => line.text && line.segment >= 1 && line.segment <= segments.length);
  if (!lines.length) throw new Error("The AI wrote no narration lines. Try again or add a note.");
  return lines.map((line) => ({ ...line, at: Math.min(line.at, Math.max(0, segments[line.segment - 1].duration - 1)) }));
}

const TRANSLATE_SYSTEM = `You translate the narration of a short animated story video into another language. The
narrator's lines are spoken over the finished video by a voice-over, one after another; together they tell one story.

Return ONLY one JSON object: {"lines": ["line 1", "line 2", ...]} with exactly one line per input line, in the same
order. No markdown fences. No commentary.

Rules:
- Translate the narration as ONE text: keep the story's flow, the connections between lines (and so, then, but),
  names, and the build-up to the ending and the moral. Read all lines before writing any.
- Natural spoken language as a native storyteller would tell it to families and children, not word for word. Keep the
  meaning, the emotion and each line's tone.
- Each line must fit its time: stay within its "maxWords" (shorter is fine). Never move content from one line to
  another: each line plays over its own shot.
- Write in the language's own script (Devanagari for Hindi, Gujarati script for Gujarati, Latin for English).
- Keep names as they are said (Chotu, Seth ji, Bandar Raja), but write them in the target language's script too
  (छोटू in Hindi, Chotu in English): a text-to-speech voice reads them. Every word in that one script.
- Never use double quotes or angle brackets.`;

const WPS: Record<string, number> = { english: 2.5 };

// Every narration line translated in one call, with the story and each line's shot, tone and time budget, so the
// lines read as one narration instead of separate translations.
export async function translateNarrationLines(
  story: Story,
  lines: { text: string; tone?: string; segment: number; maxSeconds: number; shot: string }[],
  options: { language: string; instructions?: string },
): Promise<string[]> {
  const wps = WPS[options.language.trim().toLowerCase()] || DEFAULT_WPS;
  const input = lines.map((line, index) => ({
    n: index + 1,
    shot: line.shot || `segment ${line.segment}`,
    tone: line.tone || "",
    maxWords: Math.max(3, Math.floor(line.maxSeconds * wps)),
    text: line.text,
  }));
  const user = [
    `TRANSLATE THE NARRATION INTO: ${options.language}`,
    `STORY (context):\n${effectiveGist(story).slice(0, 4000)}`,
    ...(options.instructions?.trim() ? [`OWNER'S INSTRUCTIONS:\n${options.instructions.trim().slice(0, 1500)}`] : []),
    `NARRATION LINES (${input.length}, in order):\n${JSON.stringify(input, null, 2)}`,
  ].join("\n\n");
  const chain = parseModelChain(story.aiModel);
  const data = (await chatJson(TRANSLATE_SYSTEM, user, { maxTokens: 4000, models: chain.models, label: "Narration translation" })) as {
    lines?: unknown[];
  };
  const out = (Array.isArray(data?.lines) ? data.lines : []).map((line) => String(line ?? "").replace(/["<>]/g, "").replace(/\s+/g, " ").trim());
  if (out.length !== lines.length || out.some((line) => !line)) {
    throw new Error(`The translation came back with ${out.length} of ${lines.length} lines. Try again.`);
  }
  return out;
}
