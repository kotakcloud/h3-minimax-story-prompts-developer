export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fence ? fence[1].trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1) {
    throw new Error("The model did not return a JSON object.");
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

// Segment lengths are 4–12 s (MAX_CLIP_SECONDS in lib/dialogue.ts, the owner's rule).
export function clampDuration(value: unknown, fallback = 8, max = 12): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return Math.min(max, fallback);
  return Math.min(max, Math.max(4, Math.round(n)));
}

// A model sometimes wraps one prompt in markdown (a code fence or a stray backtick). The prompt is the text inside.
export function unwrapPrompt(text: string): string {
  return text
    .trim()
    .replace(/^```[a-z]*\s*\n?/i, "")
    .replace(/\n?\s*```$/, "")
    .replace(/^`+/, "")
    .replace(/`+$/, "")
    .trim();
}
