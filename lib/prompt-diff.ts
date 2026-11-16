import type { PromptSegment } from "./types";

// Line diff between two prompt sets, no AI involved. Segments are matched by id; blank lines are ignored.

export type DiffRow = { kind: "same" | "added" | "removed" | "updated"; left?: string; right?: string };
export type DiffCounts = { added: number; removed: number; updated: number };
// movedFrom: set when the segment changed place, its 1-based position in the older set.
export type SegmentDiff = DiffCounts & { id: string; leftDuration?: number; rightDuration?: number; movedFrom?: number; rows: DiffRow[] };
export type SetDiff = DiffCounts & { segments: SegmentDiff[] };
export type WordPart = { text: string; changed: boolean };

// Keeps the table small enough for the browser; longer lines are simply marked as changed whole.
const MAX_WORD_CELLS = 4_000_000;

// Segments that changed place between two sets: the fewest that, taken out, leave the rest in the same order (so moving
// one segment far up marks only that one). Added and removed segments do not count.
export function movedIds(older: { id: string }[], newer: { id: string }[]): Set<string> {
  const kept = new Set(newer.map((segment) => segment.id));
  const before = older.map((segment) => segment.id).filter((id) => kept.has(id));
  const position = new Map(before.map((id, index) => [id, index]));
  const after = newer.map((segment) => segment.id).filter((id) => position.has(id));
  // Longest increasing run of old positions in the new order (n is small: a story has tens of segments).
  const order = after.map((id) => position.get(id)!);
  const length = order.map(() => 1);
  const previous = order.map(() => -1);
  let best = -1;
  for (let i = 0; i < order.length; i++) {
    for (let j = 0; j < i; j++) {
      if (order[j] < order[i] && length[j] + 1 > length[i]) {
        length[i] = length[j] + 1;
        previous[i] = j;
      }
    }
    if (best < 0 || length[i] > length[best]) best = i;
  }
  const stay = new Set<string>();
  for (let i = best; i >= 0; i = previous[i]) stay.add(after[i]);
  return new Set(after.filter((id) => !stay.has(id)));
}

// Longest common subsequence, as index pairs in order.
function matches<T>(a: T[], b: T[]): [number, number][] {
  const table = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (table[i + 1][j] >= table[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

function promptLines(prompt: string | undefined): string[] {
  return (prompt || "").split(/\r?\n/).filter((line) => line.trim());
}

function diffLines(left: string[], right: string[]): DiffRow[] {
  const rows: DiffRow[] = [];
  // Between two matches, lines on both sides are one line edited; what is left over was added or removed.
  const gap = (fromLeft: number, toLeft: number, fromRight: number, toRight: number) => {
    const paired = Math.min(toLeft - fromLeft, toRight - fromRight);
    for (let k = 0; k < paired; k++) rows.push({ kind: "updated", left: left[fromLeft + k], right: right[fromRight + k] });
    for (let k = fromLeft + paired; k < toLeft; k++) rows.push({ kind: "removed", left: left[k] });
    for (let k = fromRight + paired; k < toRight; k++) rows.push({ kind: "added", right: right[k] });
  };
  let i = 0;
  let j = 0;
  for (const [a, b] of matches(left, right)) {
    gap(i, a, j, b);
    rows.push({ kind: "same", left: left[a], right: right[b] });
    i = a + 1;
    j = b + 1;
  }
  gap(i, left.length, j, right.length);
  return rows;
}

export function diffPromptSets(older: PromptSegment[], newer: PromptSegment[]): SetDiff {
  // The newer order, with each removed segment back after the one it followed.
  const ids = newer.map((segment) => segment.id);
  older.forEach((segment, index) => {
    if (ids.includes(segment.id)) return;
    const before = index > 0 ? ids.indexOf(older[index - 1].id) : -1;
    ids.splice(before + 1, 0, segment.id);
  });
  const moved = movedIds(older, newer);
  const segments = ids.map((id) => {
    const left = older.find((segment) => segment.id === id);
    const right = newer.find((segment) => segment.id === id);
    const rows = diffLines(promptLines(left?.prompt), promptLines(right?.prompt));
    const count = (kind: DiffRow["kind"]) => rows.filter((row) => row.kind === kind).length;
    return {
      id,
      leftDuration: left?.duration,
      rightDuration: right?.duration,
      ...(moved.has(id) ? { movedFrom: older.findIndex((segment) => segment.id === id) + 1 } : {}),
      rows,
      added: count("added"),
      removed: count("removed"),
      updated: count("updated"),
    };
  });
  const total = (key: keyof DiffCounts) => segments.reduce((sum, segment) => sum + segment[key], 0);
  return { segments, added: total("added"), removed: total("removed"), updated: total("updated") };
}

// Two free texts, line by line (blank lines ignored), as on the Compare text page.
export function diffTexts(left: string, right: string): DiffCounts & { rows: DiffRow[] } {
  const rows = diffLines(promptLines(left), promptLines(right));
  const count = (kind: DiffRow["kind"]) => rows.filter((row) => row.kind === kind).length;
  return { rows, added: count("added"), removed: count("removed"), updated: count("updated") };
}

// The words that differ inside an updated line, for highlighting.
export function diffWords(left: string, right: string): { left: WordPart[]; right: WordPart[] } {
  const a = left.split(/(\s+)/);
  const b = right.split(/(\s+)/);
  if (a.length * b.length > MAX_WORD_CELLS) {
    return { left: [{ text: left, changed: true }], right: [{ text: right, changed: true }] };
  }
  const pairs = matches(a, b);
  const parts = (words: string[], kept: Set<number>) => {
    const out: WordPart[] = [];
    words.forEach((text, index) => {
      const changed = !kept.has(index) && text.trim() !== "";
      const last = out[out.length - 1];
      if (last && last.changed === changed) last.text += text;
      else out.push({ text, changed });
    });
    return out;
  };
  return { left: parts(a, new Set(pairs.map((pair) => pair[0]))), right: parts(b, new Set(pairs.map((pair) => pair[1]))) };
}
