"use client";

import { useState } from "react";

// "3-6" → segments 3 to 6; "4" → only 4; "3-" → 3 to the end; "-4" → 1 to 4. Null when it cannot be read.
export function parseSegmentRange(text: string, count: number): { from: number; to: number } | null {
  const value = text.trim().replace(/\s*(–|—|to)\s*/gi, "-");
  const match = value.match(/^(\d*)\s*(-?)\s*(\d*)$/);
  if (!match || (!match[1] && !match[3])) return null;
  const from = match[1] ? Number(match[1]) : 1;
  const to = match[3] ? Number(match[3]) : match[2] ? count : from;
  const clamp = (n: number) => Math.min(Math.max(1, n), Math.max(1, count));
  const a = clamp(from);
  const b = clamp(to);
  return { from: Math.min(a, b), to: Math.max(a, b) };
}

// "2, 5-6" → segments 2, 5 and 6 (sorted, no repeats). Null when it cannot be read or a number is out of range.
export function parseSegmentList(text: string, count: number): number[] | null {
  const parts = text
    .trim()
    .replace(/\s*(–|—|to)\s*/gi, "-")
    .split(/[\s,]+/)
    .filter(Boolean);
  if (!parts.length) return null;
  const found = new Set<number>();
  for (const part of parts) {
    const match = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!match) return null;
    const from = Number(match[1]);
    const to = match[2] ? Number(match[2]) : from;
    if (from < 1 || to > count || from > to) return null;
    for (let number = from; number <= to; number++) found.add(number);
  }
  return [...found].sort((a, b) => a - b);
}

// A text box for a list of segments ("2, 5-6"), read when you leave it or press Enter (Escape goes back).
export function SegmentListInput({
  numbers,
  count,
  disabled,
  onCommit,
}: {
  numbers: number[];
  count: number;
  disabled?: boolean;
  onCommit: (numbers: number[]) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = numbers.join(", ");
  const commit = () => {
    if (draft === null) return;
    const next = parseSegmentList(draft, count);
    setDraft(null);
    if (next && next.join(",") !== numbers.join(",")) onCommit(next);
  };
  return (
    <input
      type="text"
      inputMode="numeric"
      disabled={disabled}
      value={disabled ? "" : (draft ?? shown)}
      placeholder="none"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          setDraft(null);
          event.currentTarget.blur();
        }
      }}
      title={`Segments to re-render in this take, e.g. 2, 5-6 (of ${count}). Applied when you leave the box or press Enter.`}
      className="w-28 rounded-md border border-line bg-background px-2 py-1 text-foreground disabled:opacity-50"
    />
  );
}

// A text box for a segment range, read when you leave it or press Enter (Escape goes back).
export function SegmentRangeInput({
  from,
  to,
  count,
  disabled,
  onCommit,
}: {
  from: number;
  to: number;
  count: number;
  disabled?: boolean;
  onCommit: (range: { from: number; to: number }) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = from === to ? String(from) : `${from}-${to}`;
  const commit = () => {
    if (draft === null) return;
    const range = parseSegmentRange(draft, count);
    setDraft(null);
    if (range && (range.from !== from || range.to !== to)) onCommit(range);
  };
  return (
    <input
      type="text"
      inputMode="numeric"
      disabled={disabled}
      value={disabled ? "" : (draft ?? shown)}
      placeholder="all"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          setDraft(null);
          event.currentTarget.blur();
        }
      }}
      title={`Segments to render, e.g. 3-6 (of ${count}); 4 = only segment 4. Applied when you leave the box or press Enter.`}
      className="w-20 rounded-md border border-line bg-background px-2 py-1 text-foreground disabled:opacity-50"
    />
  );
}
