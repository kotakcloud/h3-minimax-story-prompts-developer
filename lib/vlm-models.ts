// Local vision-language models for the post-render check. They run in ComfyUI (no Ollama, no downloads):
// `path` is inside ComfyUI's models folder and is loaded by the VRGDG_GeneralVLM node.
export type VlmModel = { id: string; label: string; path: string };

export const VLM_MODELS: VlmModel[] = [{ id: "qwen3-vl-4b", label: "Qwen3-VL 4B (local)", path: "LLM/Qwen-VL/Qwen3-VL-4B-Instruct" }];

export const DEFAULT_VLM_MODEL = "qwen3-vl-4b";

// What every check asks about the frames, in order.
export const VLM_QUESTION = [
  "You are checking still frames from one animated video take, in order.",
  "Reply in short bullet points:",
  "1) how many characters are visible and what they are,",
  "2) any visible fault: extra or missing limbs or fingers, a face that changes between frames, blur, garbled text, wrong colours,",
  "3) an overall verdict on its own line: OK or NEEDS REVIEW.",
].join(" ");

export function vlmLabel(id: string): string {
  return VLM_MODELS.find((model) => model.id === id)?.label || id;
}
