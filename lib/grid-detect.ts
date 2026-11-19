// Finds the scenes of a storyboard sheet from its gutters (the plain white or black lines between panels), also on
// uneven layouts: a wide panel under two narrow ones, a tall one beside two rows. Cuts the picture along gutter lines
// that run all the way across the current piece, then cuts each piece again (an XY cut), so the scenes come out in
// reading order: top to bottom, left to right. Client-safe (works on canvas ImageData).

export type SceneRect = { x: number; y: number; w: number; h: number };
export type Pixels = { data: Uint8ClampedArray | Uint8Array; width: number; height: number };

// A gutter line: almost every pixel near white or near black (all of one kind).
const GUTTER_SHARE = 0.98;
// Pieces thinner than this (share of the piece being cut, or pixels) are gutter leftovers, not scenes.
const MIN_SHARE = 0.06;
const MIN_PIXELS = 48;

function kind(data: Pixels["data"], index: number): 1 | 2 | 0 {
  const r = data[index];
  const g = data[index + 1];
  const b = data[index + 2];
  if (r >= 230 && g >= 230 && b >= 230) return 1;
  if (r <= 6 && g <= 6 && b <= 6) return 2;
  return 0;
}

// Whether the row y (or column x) is a gutter across the given span.
function isGutter(pixels: Pixels, horizontal: boolean, at: number, from: number, to: number): boolean {
  const { data, width } = pixels;
  const span = to - from;
  const step = Math.max(1, Math.floor(span / 400));
  let white = 0;
  let black = 0;
  let total = 0;
  for (let p = from; p < to; p += step) {
    const index = horizontal ? (at * width + p) * 4 : (p * width + at) * 4;
    const k = kind(data, index);
    if (k === 1) white += 1;
    else if (k === 2) black += 1;
    total += 1;
  }
  return Math.max(white, black) >= total * GUTTER_SHARE;
}

// Shrinks a piece past the gutter lines along its edges.
function trim(pixels: Pixels, rect: SceneRect): SceneRect {
  let { x, y, w, h } = rect;
  while (h > 0 && isGutter(pixels, true, y, x, x + w)) {
    y += 1;
    h -= 1;
  }
  while (h > 0 && isGutter(pixels, true, y + h - 1, x, x + w)) h -= 1;
  while (w > 0 && isGutter(pixels, false, x, y, y + h)) {
    x += 1;
    w -= 1;
  }
  while (w > 0 && isGutter(pixels, false, x + w - 1, y, y + h)) w -= 1;
  return { x, y, w, h };
}

// The pieces a piece falls into along gutter lines running all the way across it (one piece when there are none).
function split(pixels: Pixels, rect: SceneRect, horizontal: boolean): SceneRect[] {
  const length = horizontal ? rect.h : rect.w;
  const start = horizontal ? rect.y : rect.x;
  const pieces: SceneRect[] = [];
  let runStart = -1;
  const minimum = Math.max(MIN_PIXELS, length * MIN_SHARE);
  const push = (from: number, to: number) => {
    if (to - from < minimum) return;
    pieces.push(horizontal ? { x: rect.x, y: from, w: rect.w, h: to - from } : { x: from, y: rect.y, w: to - from, h: rect.h });
  };
  let pieceStart = start;
  for (let at = start; at <= start + length; at++) {
    const gutter =
      at < start + length &&
      (horizontal ? isGutter(pixels, true, at, rect.x, rect.x + rect.w) : isGutter(pixels, false, at, rect.y, rect.y + rect.h));
    if (gutter && runStart < 0) runStart = at;
    if (!gutter && runStart >= 0) {
      push(pieceStart, runStart);
      pieceStart = at;
      runStart = -1;
    }
  }
  push(pieceStart, runStart >= 0 ? runStart : start + length);
  return pieces;
}

function cut(pixels: Pixels, rect: SceneRect, depth: number): SceneRect[] {
  const piece = trim(pixels, rect);
  if (piece.w < MIN_PIXELS || piece.h < MIN_PIXELS) return [];
  if (depth >= 8) return [piece];
  for (const horizontal of [true, false]) {
    const pieces = split(pixels, piece, horizontal);
    if (pieces.length > 1) return pieces.flatMap((part) => cut(pixels, part, depth + 1));
  }
  return [piece];
}

// The scenes of a sheet in reading order; one rectangle (the whole picture) when it has no gutters.
export function detectScenes(pixels: Pixels): SceneRect[] {
  const scenes = cut(pixels, { x: 0, y: 0, w: pixels.width, h: pixels.height }, 0);
  return scenes.length ? scenes : [{ x: 0, y: 0, w: pixels.width, h: pixels.height }];
}

// Even rows x cols, for sheets without gutters.
export function evenScenes(width: number, height: number, rows: number, cols: number): SceneRect[] {
  const scenes: SceneRect[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = Math.round((col * width) / cols);
      const y = Math.round((row * height) / rows);
      scenes.push({ x, y, w: Math.round(((col + 1) * width) / cols) - x, h: Math.round(((row + 1) * height) / rows) - y });
    }
  }
  return scenes;
}
