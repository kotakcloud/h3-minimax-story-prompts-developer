import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { COMFYUI_URL } from "@/lib/comfyui";
import type { VideoRun } from "@/lib/types";
import { VLM_MODELS, VLM_QUESTION, type VlmModel } from "@/lib/vlm-models";

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";
const MODELS_DIR = (process.env.COMFY_MODELS_DIR || "C:/myfiles/VNCCS_Easy-Install/ComfyUI-Easy-Install/ComfyUI/models").replace(/\/+$/, "");
const FRAMES = 4;
const POLL_MS = 3000;
const TIMEOUT_MS = 15 * 60 * 1000;

export function findVlmModel(id: string): VlmModel {
  const model = VLM_MODELS.find((item) => item.id === id);
  if (!model) throw new Error(`Unknown check model "${id}".`);
  return model;
}

async function probeSeconds(file: string): Promise<number> {
  const { stdout } = await run(FFPROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  const seconds = Number(stdout.trim());
  if (!(seconds > 0)) throw new Error("Could not read the length of the take.");
  return seconds;
}

async function fetchTake(video: NonNullable<VideoRun["video"]>, dest: string) {
  const params = new URLSearchParams({ filename: video.filename, subfolder: video.subfolder, type: video.type || "output" });
  const response = await fetch(`${COMFYUI_URL}/view?${params}`);
  if (!response.ok) throw new Error(`Could not fetch the take from ComfyUI (${response.status}).`);
  await writeFile(dest, Buffer.from(await response.arrayBuffer()));
}

// Uploads one frame into ComfyUI's input folder and returns the name ComfyUI stored it under.
async function uploadFrame(file: string, name: string): Promise<string> {
  const form = new FormData();
  form.append("image", new Blob([await readFile(file)], { type: "image/png" }), name);
  form.append("overwrite", "true");
  const response = await fetch(`${COMFYUI_URL}/upload/image`, { method: "POST", body: form });
  if (!response.ok) throw new Error(`ComfyUI refused a frame upload (${response.status}).`);
  const data = (await response.json()) as { name?: string };
  return data.name || name;
}

function checkGraph(model: VlmModel, names: string[]) {
  const nodes: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {};
  const inputs: Record<string, unknown> = {
    model_preset: "custom",
    custom_model_id: join(MODELS_DIR, model.path).replace(/\\/g, "/"),
    task_preset: "custom",
    custom_instructions: "",
    user_input: VLM_QUESTION,
    trigger_word: "",
    image_count: names.length,
    download_if_missing: false,
    device: "cuda",
    dtype: "bfloat16",
    temperature: 0.2,
    top_p: 0.9,
    max_new_tokens: 300,
    hf_token: "",
    allow_custom_model_code: false,
  };
  names.forEach((name, index) => {
    nodes[`img${index + 1}`] = { class_type: "LoadImage", inputs: { image: name } };
    inputs[`image${index + 1}`] = [`img${index + 1}`, 0];
  });
  nodes.vlm = { class_type: "VRGDG_GeneralVLM", inputs };
  nodes.out = { class_type: "PreviewAny", inputs: { source: ["vlm", 0] } };
  return nodes;
}

async function queueCheck(model: VlmModel, names: string[]): Promise<string> {
  const response = await fetch(`${COMFYUI_URL}/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: checkGraph(model, names), client_id: crypto.randomUUID() }),
  });
  const data = (await response.json().catch(() => ({}))) as { prompt_id?: string; error?: { message?: string } };
  if (!response.ok || !data.prompt_id) throw new Error(`ComfyUI rejected the check: ${data.error?.message || response.status}`);
  return data.prompt_id;
}

async function waitForText(promptId: string): Promise<string> {
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    const response = await fetch(`${COMFYUI_URL}/history/${promptId}`);
    const history = (await response.json().catch(() => ({}))) as Record<
      string,
      { status?: { status_str?: string; messages?: unknown[] }; outputs?: Record<string, { text?: string[] }> }
    >;
    const entry = history[promptId];
    if (entry?.status?.status_str === "error") {
      const failure = (entry.status.messages || []).find((item) => Array.isArray(item) && item[0] === "execution_error") as
        | [string, { exception_message?: string }]
        | undefined;
      throw new Error(`The local model failed: ${(failure?.[1]?.exception_message || "unknown error").trim()}`);
    }
    if (entry?.status?.status_str === "success") {
      const text = (entry.outputs?.out?.text || []).join("\n").trim();
      if (!text) throw new Error("The local model returned no text.");
      return text;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error("The local model did not finish in time.");
}

// Checks one finished take: four frames spread over its length, read by the chosen local model in one call.
export async function checkVideo(video: NonNullable<VideoRun["video"]>, modelId: string): Promise<string> {
  const model = findVlmModel(modelId);
  const work = await mkdtemp(join(tmpdir(), "h3-vlm-"));
  try {
    const take = join(work, "take.mp4");
    await fetchTake(video, take);
    const seconds = await probeSeconds(take);
    const names: string[] = [];
    for (let index = 0; index < FRAMES; index++) {
      const at = (seconds * (index + 0.5)) / FRAMES;
      const frame = join(work, `frame${index + 1}.png`);
      await run(FFMPEG, ["-v", "error", "-y", "-ss", at.toFixed(2), "-i", take, "-frames:v", "1", "-vf", "scale=540:-2", frame]);
      names.push(await uploadFrame(frame, `h3check_${Date.now()}_${index + 1}.png`));
    }
    return await waitForText(await queueCheck(model, names));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
