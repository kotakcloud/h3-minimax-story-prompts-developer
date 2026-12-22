import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { CheckCancelled, throwIfCancelled } from "@/lib/check-jobs";
import { COMFYUI_URL } from "@/lib/comfyui";
import type { VideoRun } from "@/lib/types";
import { VLM_MODELS, VLM_QUESTION, type VlmModel } from "@/lib/vlm-models";

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";
export const COMFY_MODELS_DIR = (process.env.COMFY_MODELS_DIR || "C:/myfiles/VNCCS_Easy-Install/ComfyUI-Easy-Install/ComfyUI/models").replace(/\/+$/, "");
const FRAMES = 4;
const POLL_MS = 3000;
const TIMEOUT_MS = 15 * 60 * 1000;
// Frames and pictures of the checks go into this subfolder of ComfyUI's input folder.
export const CHECK_SUBFOLDER = "h3check";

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

export async function fetchTake(video: NonNullable<VideoRun["video"]>, dest: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ filename: video.filename, subfolder: video.subfolder, type: video.type || "output" });
  const response = await fetch(`${COMFYUI_URL}/view?${params}`, { signal });
  if (!response.ok) throw new Error(`Could not fetch the take from ComfyUI (${response.status}).`);
  await writeFile(dest, Buffer.from(await response.arrayBuffer()));
}

// Uploads one frame into ComfyUI's input folder and returns the name ComfyUI stored it under.
export async function uploadFrame(file: string, name: string, mime = "image/png"): Promise<string> {
  const form = new FormData();
  form.append("image", new Blob([await readFile(file)], { type: mime }), name);
  form.append("subfolder", CHECK_SUBFOLDER);
  form.append("overwrite", "true");
  const response = await fetch(`${COMFYUI_URL}/upload/image`, { method: "POST", body: form });
  if (!response.ok) throw new Error(`ComfyUI refused a frame upload (${response.status}).`);
  const data = (await response.json()) as { name?: string };
  return data.name || name;
}

// A model path is inside ComfyUI's models folder unless it is absolute (a drive letter or a leading slash).
function modelFolder(model: VlmModel): string {
  const path = /^([a-zA-Z]:)?[\\/]/.test(model.path) ? model.path : join(COMFY_MODELS_DIR, model.path);
  return path.replace(/\\/g, "/");
}

// H3VisionCheck (comfy/custom_nodes/h3_workshop_nodes) returns the model's whole answer and fails with the real error.
function checkGraph(model: VlmModel, names: string[]) {
  const nodes: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {};
  const inputs: Record<string, unknown> = {
    model_path: modelFolder(model),
    question: VLM_QUESTION,
    max_new_tokens: 300,
    load_in_4bit: Boolean(model.fourBit),
  };
  names.forEach((name, index) => {
    nodes[`img${index + 1}`] = { class_type: "LoadImage", inputs: { image: `${CHECK_SUBFOLDER}/${name}` } };
    inputs[`image${index + 1}`] = [`img${index + 1}`, 0];
  });
  nodes.vlm = { class_type: "H3VisionCheck", inputs };
  nodes.out = { class_type: "PreviewAny", inputs: { source: ["vlm", 0] } };
  return nodes;
}

async function queueGraph(graph: Record<string, unknown>) {
  return fetch(`${COMFYUI_URL}/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: graph, client_id: crypto.randomUUID() }),
  });
}

// Frees the check model right after it has answered, so the next render gets the GPU memory back.
// Queued behind the check, it runs before anything queued later.
async function queueUnload() {
  await queueGraph({
    unload: { class_type: "H3VisionUnload", inputs: {} },
    out: { class_type: "PreviewAny", inputs: { source: ["unload", 0] } },
  }).catch(() => undefined);
}

async function queueCheck(model: VlmModel, names: string[]): Promise<string> {
  const response = await queueGraph(checkGraph(model, names));
  const data = (await response.json().catch(() => ({}))) as { prompt_id?: string; error?: { message?: string } };
  if (!response.ok || !data.prompt_id) throw new Error(`ComfyUI rejected the check: ${data.error?.message || response.status}`);
  return data.prompt_id;
}

// Takes a cancelled check out of ComfyUI: off the queue if it is waiting, interrupted if it is the one running
// (a targeted interrupt, so a render that is running is never touched).
async function cancelPrompt(promptId: string) {
  const post = (path: string, body: unknown) =>
    fetch(`${COMFYUI_URL}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(
      () => undefined,
    );
  await post("/queue", { delete: [promptId] });
  await post("/interrupt", { prompt_id: promptId });
}

async function waitForText(promptId: string, signal?: AbortSignal): Promise<string> {
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (signal?.aborted) {
      await cancelPrompt(promptId);
      throw new CheckCancelled();
    }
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
export async function checkVideo(video: NonNullable<VideoRun["video"]>, modelId: string, tag: string, signal?: AbortSignal): Promise<string> {
  const model = findVlmModel(modelId);
  const work = await mkdtemp(join(tmpdir(), "h3-vlm-"));
  try {
    const take = join(work, "take.mp4");
    await fetchTake(video, take, signal);
    const seconds = await probeSeconds(take);
    const names: string[] = [];
    for (let index = 0; index < FRAMES; index++) {
      throwIfCancelled(signal);
      const at = (seconds * (index + 0.5)) / FRAMES;
      const frame = join(work, `frame${index + 1}.png`);
      await run(FFMPEG, ["-v", "error", "-y", "-ss", at.toFixed(2), "-i", take, "-frames:v", "1", "-vf", "scale=540:-2", frame], { signal });
      names.push(await uploadFrame(frame, `${tag}_frame${index + 1}.png`));
    }
    throwIfCancelled(signal);
    const promptId = await queueCheck(model, names);
    // Queued behind the check, the unload also runs when the check is cancelled, so the GPU is freed either way.
    await queueUnload();
    return await waitForText(promptId, signal);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
