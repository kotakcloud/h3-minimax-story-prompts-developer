import type { SceneRect } from "./grid-detect";

// Pick from grid › several scenes: where each picked scene goes in one joined picture, with a thin white gutter
// between them (like a storyboard sheet).
export type JoinLayout = "auto" | "row" | "column" | "grid";
export type JoinBox = { x: number; y: number; w: number; h: number };
export type JoinPlan = { layout: Exclude<JoinLayout, "auto">; width: number; height: number; gap: number; boxes: JoinBox[] };

export const JOIN_LAYOUTS: { id: JoinLayout; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "row", label: "Side by side" },
  { id: "column", label: "Stacked" },
  { id: "grid", label: "Grid" },
];

// Longest side of the joined picture (bigger ones are scaled down).
const MAX_SIDE = 4096;

function plan(scenes: SceneRect[], layout: Exclude<JoinLayout, "auto">): JoinPlan {
  const gap = Math.max(4, Math.round(0.012 * Math.max(...scenes.map((s) => Math.max(s.w, s.h)))));
  const boxes: JoinBox[] = [];
  let width = 0;
  let height = 0;
  if (layout === "row") {
    // Same height for all, the tallest one's.
    height = Math.max(...scenes.map((s) => s.h));
    for (const s of scenes) {
      const w = Math.round((s.w * height) / s.h);
      boxes.push({ x: width ? width + gap : 0, y: 0, w, h: height });
      width = (width ? width + gap : 0) + w;
    }
  } else if (layout === "column") {
    width = Math.max(...scenes.map((s) => s.w));
    for (const s of scenes) {
      const h = Math.round((s.h * width) / s.w);
      boxes.push({ x: 0, y: height ? height + gap : 0, w: width, h });
      height = (height ? height + gap : 0) + h;
    }
  } else {
    // Grid: cells as big as the largest scene, each scene fitted and centred in its cell.
    const cols = Math.ceil(Math.sqrt(scenes.length));
    const rows = Math.ceil(scenes.length / cols);
    const cw = Math.max(...scenes.map((s) => s.w));
    const ch = Math.max(...scenes.map((s) => s.h));
    width = cols * cw + (cols - 1) * gap;
    height = rows * ch + (rows - 1) * gap;
    scenes.forEach((s, i) => {
      const scale = Math.min(cw / s.w, ch / s.h);
      const w = Math.round(s.w * scale);
      const h = Math.round(s.h * scale);
      const cx = (i % cols) * (cw + gap);
      const cy = Math.floor(i / cols) * (ch + gap);
      boxes.push({ x: cx + Math.round((cw - w) / 2), y: cy + Math.round((ch - h) / 2), w, h });
    });
  }
  const shrink = Math.min(1, MAX_SIDE / Math.max(width, height));
  if (shrink < 1) {
    const r = (n: number) => Math.round(n * shrink);
    return {
      layout,
      width: r(width),
      height: r(height),
      gap: r(gap),
      boxes: boxes.map((b) => ({ x: r(b.x), y: r(b.y), w: r(b.w), h: r(b.h) })),
    };
  }
  return { layout, width, height, gap, boxes };
}

// targetAspect: the video's width / height; Auto picks the layout whose shape is closest to it (grid without one).
export function joinPlan(scenes: SceneRect[], layout: JoinLayout, targetAspect?: number): JoinPlan | null {
  if (!scenes.length) return null;
  if (layout !== "auto") return plan(scenes, layout);
  if (!targetAspect || !Number.isFinite(targetAspect)) return plan(scenes, scenes.length === 2 ? "row" : "grid");
  const options = (["row", "column", "grid"] as const).map((id) => plan(scenes, id));
  const off = (p: JoinPlan) => Math.abs(Math.log(p.width / p.height / targetAspect));
  return options.reduce((best, p) => (off(p) < off(best) - 1e-6 ? p : best));
}

// Draws the picked scenes of `sheet` into one picture (white background and gutters).
export function drawJoined(sheet: CanvasImageSource, scenes: SceneRect[], joined: JoinPlan, scale = 1): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(joined.width * scale));
  canvas.height = Math.max(1, Math.round(joined.height * scale));
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  scenes.forEach((s, i) => {
    const b = joined.boxes[i];
    context.drawImage(sheet, s.x, s.y, s.w, s.h, b.x * scale, b.y * scale, b.w * scale, b.h * scale);
  });
  return canvas;
}

// "16:9 (Widescreen)" -> 1.777…
export function aspectNumber(aspectRatio: string | undefined): number | undefined {
  const [w, h] = (aspectRatio || "").split(" ")[0].split(":").map(Number);
  return w > 0 && h > 0 ? w / h : undefined;
}
