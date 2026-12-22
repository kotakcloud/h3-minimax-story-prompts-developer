// Local vision-language models for the post-render check. They run in ComfyUI (no Ollama, no downloads), loaded by the
// H3VisionCheck node from `comfy/custom_nodes/h3_workshop_nodes`.
export type VlmModel = { id: string; label: string; path: string; fourBit?: boolean };

// Tested 2026-12-22 on story 10164 (see README, Post-render check): the 4B is the best balance; the others are there to compare.
// `path` is inside ComfyUI's models folder, or absolute. `fourBit` quantizes a bf16 model while loading (Gemma 4 E4B is 16 GB).
export const VLM_MODELS: VlmModel[] = [
  { id: "qwen3-vl-4b", label: "Qwen3-VL 4B (local)", path: "LLM/Qwen-VL/Qwen3-VL-4B-Instruct" },
  { id: "qwen3-vl-8b-fp8", label: "Qwen3-VL 8B FP8 (local, slow)", path: "LLM/Qwen-VL/Qwen3-VL-8B-Instruct-FP8" },
  { id: "gemma-4-e4b", label: "Gemma 4 E4B 4-bit (local, from E:)", path: "E:/ml-apps/ai-assets/models/LLM/Gemma/gemma-4-E4B-it", fourBit: true },
];

export const DEFAULT_VLM_MODEL = "qwen3-vl-4b";

// What every check asks about the frames, in order.
export const VLM_QUESTION = [
  "You are checking still frames from one animated video take, in order.",
  "Answer once for all the frames together (not frame by frame), in three short bullet points:",
  "1) how many characters are visible and what they are,",
  "2) any visible fault: extra or missing limbs or fingers, a face that changes between frames, blur, garbled text, wrong colours,",
  "3) an overall verdict on its own line: OK or NEEDS REVIEW.",
].join(" ");

export function vlmLabel(id: string): string {
  return VLM_MODELS.find((model) => model.id === id)?.label || id;
}
