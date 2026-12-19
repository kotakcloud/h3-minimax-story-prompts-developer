// Rough render time for the Video step's settings, shown on the Generate button. Seconds per segment are measured on
// the RTX 5060 Ti (ComfyUI history, 13 Dec 2026): ultra fast ~10 min per 12-segment chapter, DEV ~26 min per 12 segments,
// Sharp 1.5x (DEV+ with the 2nd pass x1.5) 531 s per segment, FULL 220 s per segment. Other combinations have no
// measured time yet, so they get no estimate.
export type RenderMode = "ultra" | "dev" | "devSecondPass" | "devPlusSharp" | "full";

const SECONDS_PER_SEGMENT: Record<RenderMode, number> = {
  ultra: 50,
  dev: 130,
  // Not measured yet: a guess from the earlier untested DEV-PLUS 1.5 estimate (300-380 s per segment).
  devSecondPass: 340,
  devPlusSharp: 531,
  full: 220,
};

export function renderMode(flags: {
  fastEngine: boolean;
  devMode: boolean;
  ultra: boolean;
  devPlus: boolean;
  devTwoPass: boolean;
  twoPass: string | null;
}): RenderMode | null {
  if (!flags.fastEngine) return null;
  if (flags.devMode) {
    if (flags.ultra) return "ultra";
    if (flags.devTwoPass) return flags.devPlus ? "devPlusSharp" : "devSecondPass";
    return flags.devPlus ? null : "dev";
  }
  return flags.twoPass ? null : "full";
}

// DEV 2nd pass factor vs 1.5x, measured 2026-12-19 on one 5 s segment (2nd pass only): 1.7x +24%, 2x +64%.
const UPSCALE_TIME: Record<string, number> = { "1.5": 1, "1.7": 1.24, "2": 1.64 };

// "about 1 h 50 min" or "about 9 min" for the given number of segments; null when there is no measured time.
// scale: the DEV 2nd pass factor (only used by the 2nd pass modes).
export function renderEstimate(mode: RenderMode | null, segments: number, scale = 1.5): string | null {
  if (!mode || segments < 1) return null;
  const factor = mode === "devSecondPass" || mode === "devPlusSharp" ? UPSCALE_TIME[String(scale)] || 1 : 1;
  const total = Math.round(SECONDS_PER_SEGMENT[mode] * segments * factor);
  const hours = Math.floor(total / 3600);
  const minutes = Math.round((total % 3600) / 60);
  if (hours === 0) return `about ${Math.max(1, Math.round(total / 60))} min`;
  return minutes === 0 ? `about ${hours} h` : `about ${hours} h ${minutes} min`;
}
