import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { FAST_ENGINE_STEPS, TWO_PASS_UPSCALE, ULTRA_STEPS, fastStorySize, twoPassSizes, type FastStoryEngine, type Size } from "./engines";
import { devUpscale } from "./types";

export const COMFYUI_URL = (process.env.COMFYUI_URL || "http://127.0.0.1:8188").replace(/\/+$/, "");

// Node ids in comfy/z-image-turbo-t2i.json (ComfyUI API format).
const NODE = {
  save: "9",
  positive: "67",
  sampler: "70",
  negative: "71",
  resolution: "72",
} as const;

const DEFAULT_NEGATIVE = "low quality, bad anatomy, extra digits, missing digits, extra limbs, missing limbs";
const POLL_MS = 1500;
const TIMEOUT_MS = 280_000;

export type ComfyImage = { filename: string; subfolder: string; type: string };

type ApiNode = { inputs: Record<string, unknown>; class_type: string };

async function loadTemplate(): Promise<Record<string, ApiNode>> {
  const text = await readFile(path.join(process.cwd(), "comfy", "z-image-turbo-t2i.json"), "utf8");
  return JSON.parse(text) as Record<string, ApiNode>;
}

async function comfyJson(url: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new Error(`ComfyUI is not reachable at ${COMFYUI_URL}. Start ComfyUI or set COMFYUI_URL.`);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = JSON.stringify(body).slice(0, 400);
    throw new Error(`ComfyUI request failed (${response.status}): ${detail}`);
  }
  return body;
}

// A user's own reference picture (already PNG, see the Image tab), stored next to the generated
// ones in ComfyUI's output folder so both video workflows read it the same way.
export async function uploadReferenceImage(png: Blob, subfolder: string, filename: string): Promise<ComfyImage> {
  const form = new FormData();
  form.append("image", png, filename);
  form.append("type", "output");
  form.append("subfolder", subfolder);
  const uploaded = (await comfyJson(`${COMFYUI_URL}/upload/image`, { method: "POST", body: form })) as {
    name?: string;
    subfolder?: string;
    type?: string;
  };
  if (!uploaded.name) throw new Error("ComfyUI did not accept the image.");
  return { filename: uploaded.name, subfolder: uploaded.subfolder ?? subfolder, type: uploaded.type || "output" };
}

export async function generateReferenceImage(options: {
  prompt: string;
  negative: string;
  aspectRatio: string;
  megapixels: number;
  seed: number;
  filenamePrefix: string;
}): Promise<ComfyImage[]> {
  const workflow = await loadTemplate();
  workflow[NODE.positive].inputs.text = options.prompt;
  workflow[NODE.negative].inputs.text = options.negative || DEFAULT_NEGATIVE;
  workflow[NODE.sampler].inputs.seed = options.seed;
  workflow[NODE.resolution].inputs.aspect_ratio = options.aspectRatio;
  workflow[NODE.resolution].inputs.megapixels = options.megapixels;
  workflow[NODE.save].inputs.filename_prefix = options.filenamePrefix;

  const promptId = await queueWorkflow(workflow);

  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    const entry = await historyEntry(promptId);
    if (!entry) continue;
    if (entry.status?.status_str === "error") {
      throw new Error(`ComfyUI failed: ${executionError(entry)}`);
    }
    if (entry.status?.completed) {
      const images = entry.outputs?.[NODE.save]?.images || [];
      if (images.length === 0) {
        throw new Error("ComfyUI finished but saved no image.");
      }
      return images;
    }
  }
  throw new Error("ComfyUI took too long. The image may still appear in ComfyUI's queue.");
}

type HistoryEntry = {
  status?: { status_str?: string; completed?: boolean; messages?: [string, Record<string, unknown>][] };
  outputs?: Record<string, { images?: ComfyImage[] }>;
};

async function queueWorkflow(workflow: Record<string, ApiNode>): Promise<string> {
  const queued = (await comfyJson(`${COMFYUI_URL}/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: workflow, client_id: randomUUID() }),
  })) as { prompt_id?: string; node_errors?: Record<string, unknown> };

  if (queued.node_errors && Object.keys(queued.node_errors).length > 0) {
    throw new Error(`ComfyUI rejected the workflow: ${JSON.stringify(queued.node_errors).slice(0, 400)}`);
  }
  if (!queued.prompt_id) {
    throw new Error("ComfyUI did not return a prompt id.");
  }
  return queued.prompt_id;
}

async function historyEntry(promptId: string): Promise<HistoryEntry | undefined> {
  const history = (await comfyJson(`${COMFYUI_URL}/history/${promptId}`)) as Record<string, HistoryEntry>;
  return history[promptId];
}

// The exact API workflow a job ran, while ComfyUI still has it in its history (lost when ComfyUI restarts).
export async function historyWorkflow(promptId: string): Promise<Record<string, ApiNode> | null> {
  const history = (await comfyJson(`${COMFYUI_URL}/history/${promptId}`).catch(() => ({}))) as Record<
    string,
    { prompt?: [number, string, Record<string, ApiNode>] }
  >;
  return history[promptId]?.prompt?.[2] || null;
}

function wasInterrupted(entry: HistoryEntry): boolean {
  return Boolean(entry.status?.messages?.some(([kind]) => kind === "execution_interrupted"));
}

// Stops only this job: a running one is interrupted by prompt id (ComfyUI ignores the call when
// another prompt is running), a pending one is removed from the queue. Other work on the GPU is untouched.
export async function cancelPrompt(promptId: string): Promise<"interrupted" | "removed" | "not-found"> {
  const queue = (await comfyJson(`${COMFYUI_URL}/queue`)) as {
    queue_running?: [number, string][];
    queue_pending?: [number, string][];
  };
  if ((queue.queue_running || []).some((item) => item[1] === promptId)) {
    await comfyJson(`${COMFYUI_URL}/interrupt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt_id: promptId }),
    });
    return "interrupted";
  }
  if ((queue.queue_pending || []).some((item) => item[1] === promptId)) {
    await comfyJson(`${COMFYUI_URL}/queue`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ delete: [promptId] }),
    });
    return "removed";
  }
  return "not-found";
}

function executionError(entry: HistoryEntry): string {
  const failure = entry.status?.messages?.find(([kind]) => kind === "execution_error")?.[1];
  return String(failure?.exception_message || "unknown error").trim();
}

// ---------------------------------------------------------------------------
// Enhancement LoRAs (models/loras/minimax-h3), chained right after the UNET loader of any workflow
// ---------------------------------------------------------------------------

export type LoraChoice = { name: string; strength: number };

// The H3 LoRAs ComfyUI can load, fresh on every call (ComfyUI rescans the folder when it changes).
export async function listH3Loras(): Promise<string[]> {
  const info = (await comfyJson(`${COMFYUI_URL}/object_info/LoraLoaderModelOnly`)) as Record<
    string,
    { input?: { required?: { lora_name?: unknown[] } } }
  >;
  const spec = info.LoraLoaderModelOnly?.input?.required?.lora_name || [];
  const options = Array.isArray(spec[0])
    ? (spec[0] as unknown[])
    : ((spec[1] as { options?: unknown[] } | undefined)?.options ?? []);
  return options
    .map(String)
    .filter((name) => /^minimax-h3[\\/]/i.test(name))
    .sort((a, b) => a.localeCompare(b));
}

// The choices of a node's list input, as ComfyUI offers them, fresh on every call.
async function comboOptions(nodeType: string, input: string): Promise<string[]> {
  const info = (await comfyJson(`${COMFYUI_URL}/object_info/${nodeType}`)) as Record<
    string,
    { input?: { required?: Record<string, unknown[] | undefined> } }
  >;
  const spec = info[nodeType]?.input?.required?.[input] || [];
  const options = Array.isArray(spec[0])
    ? (spec[0] as unknown[])
    : ((spec[1] as { options?: unknown[] } | undefined)?.options ?? []);
  return options.map(String);
}

// The samplers (KSamplerSelect) and schedulers (BasicScheduler) ComfyUI offers.
export function listSamplers(): Promise<string[]> {
  return comboOptions("KSamplerSelect", "sampler_name");
}

export function listSchedulers(): Promise<string[]> {
  return comboOptions("BasicScheduler", "scheduler");
}

// The first-pass sampler of an H3 workflow: the KSamplerSelect feeding Easy-Media's multitrackProject `sampler` input.
// Pass 2 keeps its own (the single-pass workflows never run it; Story V2's pass 2 takes its sampler from the preset).
export function applySampler(workflow: Record<string, ApiNode>, sampler: string | undefined): void {
  if (!sampler) return;
  const ids = Object.values(workflow)
    .filter((node) => node.class_type === "easy multitrackProject" && Array.isArray(node.inputs.sampler))
    .map((node) => String((node.inputs.sampler as unknown[])[0]))
    .filter((id) => workflow[id]?.class_type === "KSamplerSelect");
  if (ids.length === 0) throw new Error("This workflow has no first-pass sampler to change.");
  for (const id of ids) workflow[id].inputs.sampler_name = sampler;
}

// The first-pass scheduler: the BasicScheduler feeding multitrackProject's `sigmas` input (pass 2 keeps its own sigmas).
export function applyScheduler(workflow: Record<string, ApiNode>, scheduler: string | undefined): void {
  if (!scheduler) return;
  const ids = Object.values(workflow)
    .filter((node) => node.class_type === "easy multitrackProject" && Array.isArray(node.inputs.sigmas))
    .map((node) => String((node.inputs.sigmas as unknown[])[0]))
    .filter((id) => workflow[id]?.class_type === "BasicScheduler");
  if (ids.length === 0) throw new Error("This workflow has no first-pass scheduler to change.");
  for (const id of ids) workflow[id].inputs.scheduler = scheduler;
}

// Inserts LoraLoaderModelOnly nodes between each UNET loader and whatever used it, in order.
export function applyLoras(workflow: Record<string, ApiNode>, loras: LoraChoice[] | undefined): void {
  if (!loras?.length) return;
  for (const unetId of Object.keys(workflow).filter((id) => workflow[id].class_type === "UNETLoader")) {
    const consumers = Object.values(workflow).flatMap((node) =>
      Object.entries(node.inputs)
        .filter(([, value]) => Array.isArray(value) && value[0] === unetId && value[1] === 0)
        .map(([key]) => ({ node, key })),
    );
    let previous: [string, number] = [unetId, 0];
    loras.forEach((lora, index) => {
      const id = `workshop_lora_${unetId.replace(/[^A-Za-z0-9]/g, "_")}_${index + 1}`;
      workflow[id] = {
        class_type: "LoraLoaderModelOnly",
        inputs: { lora_name: lora.name, strength_model: lora.strength, model: previous },
      };
      previous = [id, 0];
    });
    for (const { node, key } of consumers) node.inputs[key] = previous;
  }
}

// ---------------------------------------------------------------------------
// H3 long take (comfy/h3-long-take-ref.json, ComfyUI API format)
// ---------------------------------------------------------------------------

const LONG_TAKE = {
  project: "15",
  combine: "17",
  save: "25",
  editor: "29",
  devMode: "43",
  devProject: "50",
  finalProject: "51",
  resolutionPreset: "56",
  baseImage: "57",
} as const;

const FPS = 24;

async function referenceImageSize(image: ComfyImage): Promise<{ width: number; height: number }> {
  const response = await fetch(comfyViewUrl(image));
  if (!response.ok) {
    throw new Error(`Could not read the reference image from ComfyUI (${response.status}).`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const png = [0x89, 0x50, 0x4e, 0x47];
  if (bytes.length < 24 || png.some((value, index) => bytes[index] !== value)) {
    throw new Error("The reference image is not a PNG.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

export async function queueLongTake(options: {
  loras?: LoraChoice[];
  sampler?: string;
  scheduler?: string;
  segments: { duration: number; prompt: string }[];
  image: ComfyImage;
  devMode: boolean;
  seed: number;
  projectBase: string;
}): Promise<{ promptId: string; project: string }> {
  const text = await readFile(path.join(process.cwd(), "comfy", "h3-long-take-ref.json"), "utf8");
  const workflow = JSON.parse(text) as Record<string, ApiNode>;

  // Base canvas takes the reference image's aspect ratio; the workflow then scales it
  // to the dev/final megapixels.
  const size = await referenceImageSize(options.image);
  delete workflow[LONG_TAKE.resolutionPreset];
  workflow[LONG_TAKE.baseImage].inputs.width = size.width;
  workflow[LONG_TAKE.baseImage].inputs.height = size.height;

  const devProject = `${options.projectBase}_dev`;
  const finalProject = `${options.projectBase}_final`;
  workflow[LONG_TAKE.devMode].inputs.value = options.devMode;
  workflow[LONG_TAKE.devProject].inputs.value = devProject;
  workflow[LONG_TAKE.finalProject].inputs.value = finalProject;
  workflow[LONG_TAKE.project].inputs.seed = options.seed;
  workflow[LONG_TAKE.project].inputs.segment_start_number = 1;
  workflow[LONG_TAKE.project].inputs.segment_count = -1;
  const project = options.devMode ? devProject : finalProject;
  workflow[LONG_TAKE.combine].inputs.project_data = JSON.stringify({ project_name: project, auto_combine: true });

  const imagePath = [...options.image.subfolder.split(/[\\/]+/).filter(Boolean), options.image.filename].join("/");
  const trackData = JSON.parse(String(workflow[LONG_TAKE.editor].inputs.track_data)) as {
    tracks: { type: string; segments: unknown[] }[];
    total_length: number;
    frame_rate: number;
  };
  let start = 0;
  const segments = options.segments.map((segment, index) => {
    const frames = Math.round(segment.duration * FPS);
    const entry = {
      id: randomUUID(),
      start_frame: start,
      end_frame: start + frames,
      color: "var(--multitrack-task-bg)",
      content: {
        media_type: "none",
        task_mode: index === 0 ? "ref" : "edit",
        continuity_mode: index === 0 ? "shot" : "context_swap",
        ref_image_size: "match",
        images: [
          {
            id: randomUUID(),
            source_type: options.image.type === "input" ? "input" : "output",
            file_path: imagePath,
            file_name: options.image.filename,
            shared_reference: true,
            ...(index > 0 ? { shared_reference_copy: true } : {}),
          },
        ],
        muted: false,
        volume_db: 0,
        user_prompt: segment.prompt,
      },
    };
    start += frames;
    return entry;
  });
  const task = trackData.tracks.find((track) => track.type === "task");
  if (!task) {
    throw new Error("The long-take template has no task track.");
  }
  task.segments = segments;
  trackData.total_length = start;
  trackData.frame_rate = FPS;
  workflow[LONG_TAKE.editor].inputs.track_data = JSON.stringify(trackData);

  applyLoras(workflow, options.loras);
  applySampler(workflow, options.sampler);
  applyScheduler(workflow, options.scheduler);
  const promptId = await queueWorkflow(workflow);
  return { promptId, project };
}

// ---------------------------------------------------------------------------
// H3 Story V2 (comfy/h3-story-v2-ref2va.json, ComfyUI API format), ported from the Themed
// Transformation Video Pipeline (core/h3_v2.py). Every segment is a `ref` task on the same image;
// dual-pass render (x1.25 latent upscale refine). See docs/handoffs/h3-story-v2-for-workshop-app.md.
// ---------------------------------------------------------------------------

// MP, steps and the project folder are links through DEV switches: set the primitives, never
// nodes 29 / 22 / 15 for those values.
const STORY_V2 = {
  project: "15",
  combine: "17",
  editor: "29",
  devMode: "40",
  megapixels: "41",
  devMegapixels: "42",
  projectName: "44",
  devProjectName: "45",
  steps: "48",
  devSteps: "49",
} as const;

// A segment of a ref2va story. join "cut" starts a fresh shot (continuity "shot"); image gives the
// segment its own reference (a storyboard panel) instead of the story's shared picture. noImage gives it no picture at
// all: a continuing segment then starts only from the previous segment's last frames (context_swap carries its latent
// tail), so a character that moved stays where it ended; on a cut or the first segment it is text only.
export type StorySegment = { duration: number; prompt: string; join?: "cut" | "continuous"; image?: ComfyImage; noImage?: boolean };

// A character's voice sample (audio in ComfyUI's input folder) given to H3 on every segment as a voice-timbre
// reference, so cut segments keep one voice per character. `subject` is the S-number the prompts use (S2 → 2).
export type VoiceRef = { subject: number; name: string; file: ComfyImage };

// The prompt with its <Audio k> lines: who each voice sample belongs to (subject definitions) and that only the timbre
// is used (retention analysis). <Audio k> follows the order of the voice tracks.
export function withVoiceLines(prompt: string, voices: VoiceRef[]): string {
  if (!voices.length) return prompt;
  const definitions = voices
    .map(
      (voice, index) =>
        `<Audio ${index + 1}> is the voice-timbre reference for ${voice.name} (S${voice.subject}): whenever ${voice.name} speaks, the voice follows <Audio ${index + 1}>'s timbre, pitch and accent exactly, without copying its words or signal.`,
    )
    .join("\n");
  const retention = voices
    .map((voice, index) => `<Audio ${index + 1}> (voice-timbre reference for S${voice.subject}): reference - only the voice timbre is used, the signal is not copied.`)
    .join("\n");
  let out = prompt.includes("\n\nsummary:") ? prompt.replace("\n\nsummary:", `\n${definitions}\n\nsummary:`) : `${definitions}\n\n${prompt}`;
  if (out.includes("\n\ndetailed_description:")) out = out.replace("\n\ndetailed_description:", `\n${retention}\n\ndetailed_description:`);
  return out;
}

// H3's reference mode takes at most 3 audios per segment (Easy-Media MAX_REF_AUDIOS, MiniMax's own limit).
export const MAX_VOICES_PER_SEGMENT = 3;

// The voice samples one segment gets: only the characters who SPEAK in it ("(SN)" label before a <d> line), at most
// MAX_VOICES_PER_SEGMENT, in the story's voice order (that order is the segment's <Audio k> order). A character who is
// on screen but silent gets none: H3 speaks a sample's own words in a segment with no line for it (Sherdil Ch1 DEV,
// 2026-12-10: his sample's sentence came out in 4 silent shots).
export function segmentVoices(prompt: string, voices: VoiceRef[]): VoiceRef[] {
  const speakers = new Set([...prompt.matchAll(/\(S(\d+)\)[^\n<]{0,160}<d>/g)].map((match) => Number(match[1])));
  return voices.filter((voice) => speakers.has(voice.subject)).slice(0, MAX_VOICES_PER_SEGMENT);
}

// The Mel-Band RoFormer vocal model ComfyUI offers (ComfyUI-MelBandRoFormer), or null when the nodes are missing.
async function melBandModel(): Promise<string | null> {
  try {
    const info = (await comfyJson(`${COMFYUI_URL}/object_info/MelBandRoFormerModelLoader`)) as Record<
      string,
      { input?: { required?: { model_name?: [string[]] } } }
    >;
    const options = info.MelBandRoFormerModelLoader?.input?.required?.model_name?.[0] || [];
    const vocal = options.filter((name) => /melband/i.test(name));
    return vocal.find((name) => /fp16/i.test(name)) || vocal[0] || null;
  } catch {
    return null;
  }
}

// Only the voice of an audio file in ComfyUI's input folder (music and effects removed with Mel-Band RoFormer),
// saved to ComfyUI's output folder. Runs at the front of ComfyUI's queue; null when the nodes are missing. Throws when
// ComfyUI is still busy after `waitMs` (the job is then taken out of the queue).
export async function separateVocals(input: ComfyImage, outputPrefix: string, waitMs = 240_000): Promise<ComfyImage | null> {
  const model = await melBandModel();
  if (!model) return null;
  const workflow: Record<string, ApiNode> = {
    "1": { class_type: "LoadAudio", inputs: { audio: [input.subfolder, input.filename].filter(Boolean).join("/") } },
    "2": { class_type: "MelBandRoFormerModelLoader", inputs: { model_name: model } },
    "3": { class_type: "MelBandRoFormerSampler", inputs: { model: ["2", 0], audio: ["1", 0] } },
    "4": { class_type: "SaveAudio", inputs: { audio: ["3", 0], filename_prefix: outputPrefix } },
  };
  const queued = (await comfyJson(`${COMFYUI_URL}/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: workflow, client_id: randomUUID(), front: true }),
  })) as { prompt_id?: string; node_errors?: Record<string, unknown> };
  if (!queued.prompt_id || (queued.node_errors && Object.keys(queued.node_errors).length > 0)) {
    throw new Error(`ComfyUI rejected the vocal separation: ${JSON.stringify(queued.node_errors || {}).slice(0, 300)}`);
  }
  const promptId = queued.prompt_id;
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    const state = await promptState(promptId);
    if (state.status === "done") {
      return state.files.find((file) => /\.(flac|wav|mp3|ogg)$/i.test(file.filename)) || null;
    }
    if (state.status === "error" || state.status === "cancelled") throw new Error(`Vocal separation failed: ${state.error || state.status}`);
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  await comfyJson(`${COMFYUI_URL}/queue`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ delete: [promptId] }),
  }).catch(() => undefined);
  throw new Error("ComfyUI is busy (a video is rendering), so the music could not be removed now. Try again when it is free, or untick Remove music.");
}

// An audio file in ComfyUI's input folder (voice samples), in a subfolder.
export async function uploadInputAudio(file: Blob, subfolder: string, filename: string): Promise<ComfyImage> {
  const form = new FormData();
  form.append("image", file, filename);
  form.append("type", "input");
  form.append("subfolder", subfolder);
  form.append("overwrite", "true");
  const uploaded = (await comfyJson(`${COMFYUI_URL}/upload/image`, { method: "POST", body: form })) as { name?: string; subfolder?: string };
  if (!uploaded.name) throw new Error("ComfyUI did not accept the audio file.");
  return { filename: uploaded.name, subfolder: uploaded.subfolder ?? subfolder, type: "input" };
}

// A take's own project folder (kept takes), and for a re-render only segments start..start+count-1 of it (1-based;
// the others keep their active generation and the combine node joins them all).
export type ProjectTarget = { name: string; start?: number; count?: number };

export type StoryV2Options = {
  segments: StorySegment[];
  image: ComfyImage;
  devMode: boolean;
  seed: number;
  megapixels: number;
  steps: number;
  devMegapixels: number;
  devSteps: number;
  aspectRatio: string;
  projectBase: string;
  startSegment?: number;
  // Storyboard grids use "max" so the panels keep their detail.
  refImageSize?: "match" | "max";
  loras?: LoraChoice[];
  sampler?: string;
  scheduler?: string;
  // Voice samples given to every segment (ref2va workflows).
  voices?: VoiceRef[];
  // The Easy-Media project folder and which segments to render in it (default: the workflow's own folder, all).
  project?: ProjectTarget;
};

type TrackData = { tracks: { type: string; segments: unknown[] }[]; total_length: number; frame_rate: number };

export function storyV2TrackData(
  template: string,
  segments: StoryV2Options["segments"],
  image: ComfyImage,
  refImageSize = "match",
  voices: VoiceRef[] = [],
): string {
  const trackData = JSON.parse(template) as TrackData;
  const pathOf = (item: ComfyImage) => [...item.subfolder.split(/[\\/]+/).filter(Boolean), item.filename].join("/");
  let start = 0;
  // The shared picture is defined on the first segment that uses it; later ones point back to it (a copy).
  let sharedDefined = false;
  // Each segment gets only the voices of the characters who speak in it (segmentVoices), as clips under that segment on
  // the voice tracks. (Giving every voice to every segment as a shared reference broke two ways: more than 3 voices is
  // refused, and silent segments spoke a sample's words.)
  const voiceWindows: { start: number; end: number; voices: VoiceRef[] }[] = [];
  const entries = segments.map((segment, index) => {
    const frames = Math.max(1, Math.round(segment.duration * FPS));
    const ownVoices = segmentVoices(segment.prompt, voices);
    voiceWindows.push({ start, end: start + frames, voices: ownVoices });
    const own = segment.image;
    const sharedCopy = sharedDefined;
    if (!segment.noImage && !own) sharedDefined = true;
    const entry = {
      id: randomUUID(),
      start_frame: start,
      end_frame: start + frames,
      color: "var(--multitrack-task-bg)",
      content: {
        media_type: "none",
        task_mode: "ref",
        // Segments continue the same take unless their join is a cut (storyboard grids).
        continuity_mode: index === 0 || segment.join === "cut" ? "shot" : "context_swap",
        ref_image_size: refImageSize,
        images: segment.noImage
          ? []
          : [
          own
            ? {
                id: randomUUID(),
                source_type: own.type === "input" ? "input" : "output",
                file_path: pathOf(own),
                file_name: own.filename,
              }
            : {
                id: randomUUID(),
                source_type: image.type === "input" ? "input" : "output",
                file_path: pathOf(image),
                file_name: image.filename,
                shared_reference: true,
                ...(sharedCopy ? { shared_reference_copy: true } : {}),
              },
            ],
        muted: false,
        volume_db: 0,
        user_prompt: withVoiceLines(segment.prompt, ownVoices),
      },
    };
    start += frames;
    return entry;
  });
  if (!trackData.tracks.some((track) => track.type === "task")) {
    throw new Error("The Story V2 template has no task track.");
  }
  for (const track of trackData.tracks) {
    track.segments = track.type === "task" ? entries : [];
  }
  // One audio track per voice sample, with one clip under each segment that uses the voice, so only that task gets it
  // (trimmed to the segment); a track with no clip under a segment is skipped there. The clips are references only,
  // not mixed into the video's sound (only locked audio is).
  for (const voice of voices) {
    const clips = voiceWindows.filter((window) => window.voices.includes(voice));
    if (!clips.length) continue;
    trackData.tracks.push({
      id: randomUUID(),
      name: `Voice ${voice.name}`,
      type: "audio",
      color: "var(--primary)",
      muted: false,
      solo: false,
      volume_db: 0,
      locked: false,
      audio_locked: false,
      segments: clips.map((clip) => ({
        id: randomUUID(),
        start_frame: clip.start,
        end_frame: clip.end,
        content: {
          media_type: "audio",
          source_type: voice.file.type === "output" ? "output" : "input",
          file_path: pathOf(voice.file),
          file_name: voice.file.filename,
          muted: false,
          volume_db: 0,
        },
      })),
    } as TrackData["tracks"][number]);
  }
  trackData.total_length = start;
  trackData.frame_rate = FPS;
  return JSON.stringify(trackData);
}

export async function buildStoryV2(options: StoryV2Options): Promise<{ workflow: Record<string, ApiNode>; project: string }> {
  const text = await readFile(path.join(process.cwd(), "comfy", "h3-story-v2-ref2va.json"), "utf8");
  const workflow = JSON.parse(text) as Record<string, ApiNode>;
  const editor = workflow[STORY_V2.editor].inputs;
  editor.track_data = storyV2TrackData(
    String(editor.track_data),
    options.segments,
    options.image,
    options.refImageSize || "match",
    options.voices || [],
  );
  editor["resolution.aspect_ratio"] = options.aspectRatio;

  const fullProject = options.projectBase;
  const devProject = `${options.projectBase}_dev`;
  workflow[STORY_V2.devMode].inputs.value = options.devMode;
  workflow[STORY_V2.megapixels].inputs.value = options.megapixels;
  workflow[STORY_V2.devMegapixels].inputs.value = options.devMegapixels;
  workflow[STORY_V2.steps].inputs.value = options.steps;
  workflow[STORY_V2.devSteps].inputs.value = options.devSteps;
  workflow[STORY_V2.projectName].inputs.value = options.project?.name || fullProject;
  workflow[STORY_V2.devProjectName].inputs.value = options.project?.name || devProject;

  const project = workflow[STORY_V2.project].inputs;
  project.project_save = "override";
  project.segment_start_number = options.project?.start || options.startSegment || 1;
  project.segment_count = options.project?.count || -1;
  project.seed = options.seed;

  const active = options.project?.name || (options.devMode ? devProject : fullProject);
  workflow[STORY_V2.combine].inputs.project_data = JSON.stringify({ project_name: active, clips: [], auto_combine: true });
  return { workflow, project: active };
}

export async function queueStoryV2(options: StoryV2Options): Promise<{ promptId: string; project: string }> {
  const { workflow, project } = await buildStoryV2(options);
  applyLoras(workflow, options.loras);
  applySampler(workflow, options.sampler);
  applyScheduler(workflow, options.scheduler);
  const promptId = await queueWorkflow(workflow);
  return { promptId, project };
}

// ---------------------------------------------------------------------------
// H3 Story fast workflows (ComfyUI "Story Speed Tests", converted to API format):
// comfy/h3-story-veda-turbo.json  ref2va w4a8 mixed + Taomate 3-step LoRA + Veda sparse attention, 4 steps
// comfy/h3-story-veda-turbo-mt.json  same + qwen3vl w4a8_convrot text encoder + mt int8 video VAE (decode 87 s -> 33 s)
// comfy/h3-story-veda-turbo8.json  MT + ref2v turbo 8-step LoRA, 8 steps, no sigma shift
// comfy/h3-story-pika-flex.json   ref2va w4a8 mixed + Pika H3 Flex LoRA (avg rank 55) + shift 12/3 + Veda, Pika's fixed 6-step sigmas (ManualSigmas as node 21), lcm
// comfy/h3-story-sage-sla.json    ref2va w4a8 mixed + ref2v turbo 8-step LoRA + Sage + H3 SLA 0.85, 10 steps
// Both: single pass, every segment a `ref` task (ref_image_size max). DEV only changes the
// canvas (editor size preset) and the project folder, both through switches fed by primitives.
// ---------------------------------------------------------------------------

const FAST_TEMPLATES: Record<FastStoryEngine, string> = {
  "veda-turbo": "h3-story-veda-turbo.json",
  "veda-turbo-mt": "h3-story-veda-turbo-mt.json",
  "veda-turbo8": "h3-story-veda-turbo8.json",
  "pika-flex": "h3-story-pika-flex.json",
  "singularity-veda": "h3-story-singularity-veda.json",
  "sage-sla": "h3-story-sage-sla.json",
};

const TWO_PASS_UPSCALER = "minimax-h3\\minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors";

// DEV+ 2nd pass (veda-turbo only): the refine sigmas. The template's own run starts at 0.50, which redraws half the
// upscaled picture and can add extra characters; this softer run keeps more of the first pass.
const DEV_SECOND_SIGMAS = "0.30, 0.18, 0.09, 0.04, 0.0";

const STORY_FAST = {
  project: "32",
  combine: "29",
  editor: "33",
  steps: "21",
  devMode: "47",
  size: "48",
  devSize: "49",
  projectName: "51",
  devProjectName: "52",
} as const;

export type FastStoryOptions = {
  engine: FastStoryEngine;
  segments: StorySegment[];
  image: ComfyImage;
  devMode: boolean;
  // On top of DEV: the small preview canvas and fewer steps.
  ultra?: boolean;
  // With DEV: the larger DEV+ canvas.
  plus?: boolean;
  // FULL only: the render node's second pass (see twoPassSizes).
  twoPass?: "fast" | "sharp";
  // DEV only (fast engines, not ultra): the second pass on the DEV canvas (or DEV+), final x1.5.
  devTwoPass?: boolean;
  // With devTwoPass: the upscale factor (1.5, 1.7 or 2; default 1.5).
  upscaleBy?: number;
  seed: number;
  aspectRatio: string;
  projectBase: string;
  refImageSize?: "match" | "max";
  // With devTwoPass: a finished project on the first-pass canvas whose clips stand in for the first pass.
  firstPassSource?: string;
  loras?: LoraChoice[];
  sampler?: string;
  scheduler?: string;
  // Voice samples given to every segment.
  voices?: VoiceRef[];
  // The Easy-Media project folder and which segments to render in it (default: the workflow's own folder, all).
  project?: ProjectTarget;
};

export async function buildFastStory(
  options: FastStoryOptions,
): Promise<{ workflow: Record<string, ApiNode>; project: string; steps: number; size: Size }> {
  const text = await readFile(path.join(process.cwd(), "comfy", FAST_TEMPLATES[options.engine]), "utf8");
  const workflow = JSON.parse(text) as Record<string, ApiNode>;
  const editor = workflow[STORY_FAST.editor].inputs;
  const template = JSON.parse(String(editor.track_data)) as {
    tracks: { type: string; segments: { content?: { ref_image_size?: string } }[] }[];
  };
  const refImageSize =
    template.tracks.find((track) => track.type === "task")?.segments[0]?.content?.ref_image_size || "max";
  editor.track_data = storyV2TrackData(
    String(editor.track_data),
    options.segments,
    options.image,
    options.refImageSize || refImageSize,
    options.voices || [],
  );

  const longest = Math.max(...options.segments.map((segment) => segment.duration));
  const full = fastStorySize(options.aspectRatio, false, false, longest);
  const dev = fastStorySize(options.aspectRatio, true, options.ultra, 0, options.plus && !options.ultra);
  const devMode = options.devMode || Boolean(options.ultra);
  let size = (devMode ? dev : full).size;
  // DEV 2nd pass: first pass = the DEV canvas (same as the DEV take), final = x1.5.
  const devScale = devUpscale(options.upscaleBy);
  const devSecond = devMode && options.devTwoPass && !options.ultra ? twoPassSizes(options.aspectRatio, "sharp", longest, dev.size, devScale) : null;
  const twoPass = devSecond ?? (!devMode && options.twoPass ? twoPassSizes(options.aspectRatio, options.twoPass, longest) : null);
  if (twoPass) {
    // The editor canvas is the first pass; the render node upscales it.
    editor.resolution = "width x height (custom)";
    editor["resolution.width"] = twoPass.first.width;
    editor["resolution.height"] = twoPass.first.height;
    workflow[STORY_FAST.size].inputs.value = "width x height (custom)";
    workflow[STORY_FAST.devSize].inputs.value = "width x height (custom)";
    size = twoPass.final;
  } else if (full.preset && dev.preset) {
    workflow[STORY_FAST.size].inputs.value = full.preset;
    workflow[STORY_FAST.devSize].inputs.value = dev.preset;
  } else {
    // No preset for this aspect ratio: give the editor a custom size directly (the switch only
    // carries preset names).
    editor.resolution = "width x height (custom)";
    editor["resolution.width"] = size.width;
    editor["resolution.height"] = size.height;
    workflow[STORY_FAST.size].inputs.value = "width x height (custom)";
    workflow[STORY_FAST.devSize].inputs.value = "width x height (custom)";
  }

  const fullProject = `${options.projectBase}${twoPass && !devSecond ? (options.twoPass === "sharp" ? "_2ps" : "_2pf") : ""}`;
  const devProject = `${options.projectBase}_${options.ultra ? "ultra" : options.plus ? "devplus" : "dev"}${devSecond ? `2p${devScale === 1.5 ? "" : Math.round(devScale * 10)}` : ""}`;
  workflow[STORY_FAST.devMode].inputs.value = devMode;
  workflow[STORY_FAST.projectName].inputs.value = options.project?.name || fullProject;
  workflow[STORY_FAST.devProjectName].inputs.value = options.project?.name || devProject;

  const project = workflow[STORY_FAST.project].inputs;
  project.project_save = "override";
  project.segment_start_number = options.project?.start || 1;
  project.segment_count = options.project?.count || -1;
  project.seed = options.seed;
  if (twoPass) {
    project.sampling_mode = "dual";
    project.upscale_model = TWO_PASS_UPSCALER;
    project.upscale_by = devSecond ? devScale : TWO_PASS_UPSCALE;
  if (devSecond && options.firstPassSource) project.first_pass_source = options.firstPassSource;
    if (twoPass.tiles) {
      project.enabled_tiling = "true";
      project["enabled_tiling.tile_count"] = twoPass.tiles;
    }
  }
  if (devSecond && options.engine === "veda-turbo") {
    const sigmaId = Array.isArray(project.sigmas_2nd) ? String(project.sigmas_2nd[0]) : "";
    if (workflow[sigmaId]?.class_type === "ManualSigmas") workflow[sigmaId].inputs.sigmas = DEV_SECOND_SIGMAS;
  }

  const activeProject = options.project?.name || (devMode ? devProject : fullProject);
  workflow[STORY_FAST.combine].inputs.project_data = JSON.stringify({
    project_name: activeProject,
    clips: [],
    auto_combine: true,
  });
  // Pika Flex has fixed sigmas (no step count to change).
  if (options.ultra && "steps" in workflow[STORY_FAST.steps].inputs) workflow[STORY_FAST.steps].inputs.steps = ULTRA_STEPS[options.engine];
  const steps = Number(workflow[STORY_FAST.steps]?.inputs.steps) || FAST_ENGINE_STEPS[options.engine];
  return { workflow, project: activeProject, steps, size };
}

export async function queueFastStory(
  options: FastStoryOptions,
): Promise<{ promptId: string; project: string; steps: number; size: Size }> {
  const { workflow, project, steps, size } = await buildFastStory(options);
  applyLoras(workflow, options.loras);
  applySampler(workflow, options.sampler);
  applyScheduler(workflow, options.scheduler);
  const promptId = await queueWorkflow(workflow);
  return { promptId, project, steps, size };
}

export type LongTakeStatus = {
  status: "queued" | "running" | "done" | "error" | "cancelled";
  queuePosition: number;
  segmentsDone: number;
  video: ComfyImage | null;
  error: string;
};

// ComfyUI's whole queue: the prompt ids running now and waiting, in run order.
export async function comfyQueue(): Promise<{ running: string[]; pending: string[] }> {
  const queue = (await comfyJson(`${COMFYUI_URL}/queue`)) as {
    queue_running?: [number, string][];
    queue_pending?: [number, string][];
  };
  return {
    running: (queue.queue_running || []).map((item) => item[1]),
    pending: (queue.queue_pending || [])
      .slice()
      .sort((a, b) => a[0] - b[0])
      .map((item) => item[1]),
  };
}

export async function longTakeStatus(
  promptId: string,
  project: string,
  segmentCount: number,
  startedAt: number,
  // Re-renders: the jobs queued before promptId into the same folder (one per range of segments). The take fails when
  // one of them failed, and is running while one of them runs.
  earlier: string[] = [],
  // Re-renders: the 1-based segments rendered again; the others are reused from the base take (already done).
  redo: number[] = [],
): Promise<LongTakeStatus> {
  for (const [index, id] of earlier.entries()) {
    const before = await historyEntry(id);
    if (before?.status?.status_str === "error") {
      if (wasInterrupted(before)) return { status: "cancelled", queuePosition: 0, segmentsDone: 0, video: null, error: "" };
      return { status: "error", queuePosition: 0, segmentsDone: 0, video: null, error: `Part ${index + 1}: ${executionError(before)}` };
    }
    if (!before?.status?.completed) {
      const queue = (await comfyJson(`${COMFYUI_URL}/queue`)) as { queue_running?: [number, string][] };
      if ((queue.queue_running || []).some((item) => item[1] === id)) {
        return { status: "running", queuePosition: 0, segmentsDone: await segmentsWritten(project, segmentCount, startedAt, redo), video: null, error: "" };
      }
    }
  }
  const entry = await historyEntry(promptId);
  if (entry?.status?.status_str === "error") {
    if (wasInterrupted(entry)) {
      return { status: "cancelled", queuePosition: 0, segmentsDone: 0, video: null, error: "" };
    }
    return { status: "error", queuePosition: 0, segmentsDone: 0, video: null, error: executionError(entry) };
  }
  if (entry?.status?.completed) {
    // Long take / Story V2 save from node 25, the fast story workflows from node 35.
    const video =
      entry.outputs?.[LONG_TAKE.save]?.images?.[0] ||
      Object.values(entry.outputs || {})
        .flatMap((output) => output.images || [])
        .find((file) => /\.(mp4|webm|mov|mkv)$/i.test(file.filename)) ||
      null;
    return {
      status: video ? "done" : "error",
      queuePosition: 0,
      segmentsDone: segmentCount,
      video,
      error: video ? "" : "ComfyUI finished but saved no video.",
    };
  }

  const queue = (await comfyJson(`${COMFYUI_URL}/queue`)) as {
    queue_running?: [number, string][];
    queue_pending?: [number, string][];
  };
  const running = (queue.queue_running || []).some((item) => item[1] === promptId);
  const pendingIndex = (queue.queue_pending || [])
    .slice()
    .sort((a, b) => a[0] - b[0])
    .findIndex((item) => item[1] === promptId);
  if (!running && pendingIndex === -1) {
    return {
      status: "error",
      queuePosition: 0,
      segmentsDone: 0,
      video: null,
      error: "The job is no longer in ComfyUI's queue (cancelled or ComfyUI restarted).",
    };
  }
  if (!running) {
    return { status: "queued", queuePosition: pendingIndex + 1, segmentsDone: 0, video: null, error: "" };
  }

  return { status: "running", queuePosition: 0, segmentsDone: await segmentsWritten(project, segmentCount, startedAt, redo), video: null, error: "" };
}

// Segments of a running take that are done: segment files appear in the project folder one by one while a job runs
// (written since the take started). A re-render (`redo` = segments rendered again) also counts the segments it reuses
// from the base take, and counts on past them, since its jobs skip those segments.
async function segmentsWritten(project: string, segmentCount: number, startedAt: number, redo: number[]): Promise<number> {
  let done = 0;
  for (let index = 0; index < segmentCount; index += 1) {
    if (redo.length && !redo.includes(index + 1)) {
      done += 1;
      continue;
    }
    const response = await fetch(
      comfyViewUrl({ filename: `video_${index}_1.mp4`, subfolder: `easy_media/projects/${project}`, type: "output" }),
      { method: "HEAD" },
    ).catch(() => null);
    const modified = Date.parse(response?.headers.get("Last-Modified") || "");
    if (response?.ok && modified >= startedAt - 2000) done += 1;
    else if (!redo.length) break;
  }
  return done;
}

// COMFYUI_OUTPUT_DIR (optional): ComfyUI's output folder on this machine. Read from there when possible: faster than
// ComfyUI's /view, and /view can stall (headers at once, then no bytes, for images and videos alike).
export async function localOutputFile(image: ComfyImage): Promise<string | null> {
  const root = process.env.COMFYUI_OUTPUT_DIR;
  if (!root || image.type !== "output" || image.subfolder.includes("..") || /[\\/]/.test(image.filename)) return null;
  const file = path.join(root, ...image.subfolder.split(/[\\/]+/).filter(Boolean), image.filename);
  return access(file).then(
    () => file,
    () => null,
  );
}

export function comfyViewUrl(image: ComfyImage): string {
  const query = new URLSearchParams({
    filename: image.filename,
    subfolder: image.subfolder,
    type: image.type,
  });
  return `${COMFYUI_URL}/view?${query}`;
}

// ---------------------------------------------------------------------------
// Small building blocks for other workflows (the story bridge, lib/bridge.ts)
// ---------------------------------------------------------------------------

export type { ApiNode };

export function queueApiWorkflow(workflow: Record<string, ApiNode>): Promise<string> {
  return queueWorkflow(workflow);
}

// A file in ComfyUI's input folder (top level), for LoadImage / LoadVideo.
export async function uploadInputFile(file: Blob, filename: string): Promise<string> {
  const form = new FormData();
  form.append("image", file, filename);
  form.append("type", "input");
  form.append("overwrite", "true");
  const uploaded = (await comfyJson(`${COMFYUI_URL}/upload/image`, { method: "POST", body: form })) as { name?: string };
  if (!uploaded.name) throw new Error("ComfyUI did not accept the file.");
  return uploaded.name;
}

// Where a job stands: waiting (with its place in the queue), running, done (with every file it saved), failed or
// stopped.
export async function promptState(promptId: string): Promise<{
  status: "queued" | "running" | "done" | "error" | "cancelled" | "unknown";
  queuePosition: number;
  files: ComfyImage[];
  error: string;
}> {
  const entry = await historyEntry(promptId);
  if (entry?.status?.status_str === "error") {
    return wasInterrupted(entry)
      ? { status: "cancelled", queuePosition: 0, files: [], error: "" }
      : { status: "error", queuePosition: 0, files: [], error: executionError(entry) };
  }
  if (entry?.status?.completed) {
    const files = Object.values((entry.outputs || {}) as Record<string, Record<string, unknown>>).flatMap((output) =>
      Object.values(output).flatMap((value) =>
        Array.isArray(value)
          ? value.filter(
              (item): item is ComfyImage =>
                Boolean(item) && typeof item === "object" && typeof (item as ComfyImage).filename === "string",
            )
          : [],
      ),
    );
    return { status: "done", queuePosition: 0, files, error: "" };
  }
  const queue = await comfyQueue();
  if (queue.running.includes(promptId)) return { status: "running", queuePosition: 0, files: [], error: "" };
  const position = queue.pending.indexOf(promptId);
  if (position >= 0) return { status: "queued", queuePosition: position + 1, files: [], error: "" };
  return { status: "unknown", queuePosition: 0, files: [], error: "" };
}
