import { MAX_CLIP_SECONDS, clipSecondsForWords, isTight, leadQuotedLines, parseDialogue, quotedWords, speakerProblems } from "./dialogue";
import type { Story } from "./types";

// Script-line check (no AI, no GPU): the approved frames are the script. Every line quoted in a frame's summary must be
// spoken exactly once, in its own segment, by a visible speaker, with time to finish; nothing may be invented or repeated.
// Narrator lines are skipped when the narration is added outside the video.

export type ScriptIssue = {
  segment: number;
  kind: "missing" | "invented" | "changed" | "repeated" | "too-short" | "too-long" | "speaker" | "narrator-in-prompt";
  hard: boolean;
  text: string;
};

const squeeze = (text: string) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\s‌‍]+/g, " ")
    .replace(/[.,!?;:…।"'‘’“”—-]/g, "")
    .trim();

// Same line, allowing small spelling or punctuation differences (word overlap).
function sameLine(a: string, b: string): boolean {
  const x = squeeze(a);
  const y = squeeze(b);
  if (!x || !y) return false;
  if (x === y) return true;
  // One line inside the other counts only for lines of 3+ words ("माँ…" is not every line that says माँ).
  const shorter = x.length < y.length ? x : y;
  if (shorter.split(" ").length >= 3 && (x.includes(y) || y.includes(x))) return true;
  const wa = new Set(x.split(" "));
  const wb = y.split(" ");
  const common = wb.filter((w) => wa.has(w)).length;
  return common / Math.max(wa.size, wb.length) >= 0.75;
}

export function scriptCheck(story: Story): { issues: ScriptIssue[]; lines: number; spoken: number } {
  const segments = story.segments || [];
  const frames = story.frames || [];
  const voiceChars = (story.characters || []).filter((c) => c.voiceOnly);
  const voiceOnly = voiceChars.map((c) => c.id);
  // Who leads into a quoted line: the last speaker named before it (an id, a name, or "Narrator"/"VO").
  const tokens = [
    ...(story.characters || []).flatMap((c) => [
      { re: new RegExp(`\\b${c.id}\\b`, "g"), narrator: !!c.voiceOnly },
      ...(c.name ? [{ re: new RegExp(c.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), narrator: !!c.voiceOnly }] : []),
    ]),
    { re: /narrat|voice[- ]?over|\bV\.?O\b|sutradhar|सूत्रधार/gi, narrator: true },
  ];
  const isNarratorLead = (lead: string) => {
    let best = -1;
    let narrator = false;
    for (const t of tokens)
      for (const m of lead.matchAll(t.re))
        if ((m.index ?? 0) >= best) {
          best = m.index ?? 0;
          narrator = t.narrator;
        }
    return narrator;
  };
  // Old stories whose frames quote no lines at all: nothing to compare against.
  const framesQuote = frames.some((f) => leadQuotedLines(f.summary || "").length > 0);
  const issues: ScriptIssue[] = [];
  const spokenAll: { segment: number; text: string }[] = [];
  let lines = 0;
  segments.forEach((segment, i) => {
    const n = i + 1;
    const frame = frames[i];
    const quoted = frame && framesQuote ? leadQuotedLines(frame.summary || "") : [];
    const expected = (story.narrationOutside ? quoted.filter((q) => !isNarratorLead(q.lead)) : quoted).map((q) => q.text);
    lines += expected.length;
    const said = parseDialogue(segment.prompt);
    const narrator = said.filter((l) => l.speakers.some((id) => voiceOnly.includes(id)));
    if (story.narrationOutside && narrator.length)
      issues.push({ segment: n, kind: "narrator-in-prompt", hard: true, text: `narrator line in a story whose narration is added outside: "${narrator[0].text}"` });
    const spoken = story.narrationOutside ? said.filter((l) => !narrator.includes(l)) : said;
    spoken.forEach((l) => spokenAll.push({ segment: n, text: l.text }));
    const missing: string[] = [];
    for (const line of expected) {
      const hits = spoken.filter((l) => sameLine(l.text, line)).length;
      if (!hits) missing.push(line);
      if (hits > 1) issues.push({ segment: n, kind: "repeated", hard: true, text: `spoken ${hits} times: "${line}"` });
    }
    const invented = frame && framesQuote ? spoken.filter((l) => !expected.some((line) => sameLine(l.text, line))).map((l) => l.text) : [];
    // A frame line and a prompt line that replace each other: a rewrite (maybe on purpose), not a lost beat.
    const pairs = Math.min(missing.length, invented.length);
    for (let k = 0; k < pairs; k++)
      issues.push({ segment: n, kind: "changed", hard: false, text: `frame says "${missing[k]}" but the prompt says "${invented[k]}"` });
    for (const line of missing.slice(pairs)) issues.push({ segment: n, kind: "missing", hard: true, text: `script line not spoken: "${line}"` });
    for (const line of invented.slice(pairs)) issues.push({ segment: n, kind: "invented", hard: true, text: `line not in the frame's script: "${line}"` });
    if (isTight(segment)) issues.push({ segment: n, kind: "too-short", hard: false, text: `${segment.duration} s is too short for its lines (cut-off risk)` });
    // The owner's 12 s rule: a longer segment, or a frame whose lines (narration included: it plays over the clip) need
    // more than 12 s, is split into two segments (/api/frames/split, then prompts with only = the new frame ids).
    const needed = frame ? clipSecondsForWords(quotedWords(frame.summary || "")) : 0;
    if (segment.duration > MAX_CLIP_SECONDS)
      issues.push({ segment: n, kind: "too-long", hard: true, text: `${segment.duration} s is over the ${MAX_CLIP_SECONDS} s limit: split this frame into two segments` });
    else if (needed > MAX_CLIP_SECONDS)
      issues.push({ segment: n, kind: "too-long", hard: true, text: `its lines need about ${needed} s, over the ${MAX_CLIP_SECONDS} s limit: split this frame into two segments` });
    for (const p of speakerProblems(segment.prompt, voiceOnly)) issues.push({ segment: n, kind: "speaker", hard: false, text: p });
  });
  // The same line in two different segments (a duplicated beat).
  spokenAll.forEach((a, i) => {
    const later = spokenAll.slice(i + 1).find((b) => b.segment !== a.segment && sameLine(a.text, b.text));
    if (later) issues.push({ segment: later.segment, kind: "repeated", hard: true, text: `also spoken in segment ${a.segment}: "${a.text}"` });
  });
  return { issues, lines, spoken: spokenAll.length };
}

export function scriptCheckText(story: Story): string {
  if (!(story.segments || []).length) return "No prompts yet: nothing to check.";
  const { issues, lines, spoken } = scriptCheck(story);
  const head = `Script check #${story.code}: ${lines} script lines in the frames, ${spoken} spoken lines in ${story.segments.length} segments.`;
  if (!issues.length) return `${head}\nPASS: every line spoken once, in its segment, nothing invented.`;
  const hard = issues.filter((x) => x.hard).length;
  return [
    head,
    hard ? `FAIL: ${hard} hard issue(s), fix before rendering:` : "WARN (no hard issues):",
    ...issues.map((x) => `- seg ${x.segment} ${x.hard ? "HARD " : ""}${x.kind}: ${x.text}`),
  ].join("\n");
}
