import { execFile } from "node:child_process";
import { access, copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { comfyViewUrl, historyWorkflow, localOutputFile, promptState, type ApiNode, type ComfyImage } from "./comfyui";
import { fetchVideo } from "./join";
import { publishedFile } from "./publish";
import { frameFor } from "./segment-ids";
import type { ProductionFiles, Story, VideoRun } from "./types";
import { buildVideoPackage } from "./video-package";

// "Prepare production files": everything behind one finished generation, copied into one folder as a backup — the
// video (and its published version), the story and the exact prompt set, the reference image, the API workflow
// ComfyUI ran, the Easy-Media project files (segments, context latents), the models it used and ComfyUI's log of the
// run. One folder per generation; preparing again replaces it.

import { isFullTake, takeQuality } from "./types";
const run = promisify(execFile);
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";
const MODEL_FILE = /\.(safetensors|gguf|ckpt|pt|pth|sft|bin)$/i;
const LOG_LINE = /^\[(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})/;

export function productionRoot(): string {
  return path.join(process.cwd(), "data", "production");
}

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "story"
  );
}

function stamp(iso: string): string {
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}`;
}

export function productionFolder(story: Story, videoRun: VideoRun): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(videoRun.id)) throw new Error("Invalid generation id.");
  return path.join(
    productionRoot(),
    `${story.code}-${slug(story.title)}`,
    `${stamp(videoRun.createdAt)}_${isFullTake(videoRun) ? "final" : "dev"}_${videoRun.id.slice(0, 8)}`,
  );
}

const exists = (file: string) => access(file).then(() => true, () => false);

async function readComfyFile(image: ComfyImage): Promise<Buffer> {
  const local = await localOutputFile(image);
  if (local) return readFile(local);
  const response = await fetch(comfyViewUrl(image)).catch(() => null);
  if (!response?.ok) throw new Error(`Could not read ${image.filename} from ComfyUI. Is it running?`);
  return Buffer.from(await response.arrayBuffer());
}

// The workflow from ComfyUI's history, else the copy ComfyUI embeds in the video file.
async function ranWorkflow(videoRun: VideoRun, videoFile: string): Promise<Record<string, ApiNode> | null> {
  const fromHistory = await historyWorkflow(videoRun.promptId);
  if (fromHistory) return fromHistory;
  const { stdout } = await run(FFPROBE, ["-v", "error", "-show_entries", "format_tags=prompt", "-of", "json", videoFile], {
    maxBuffer: 64 * 1024 * 1024,
  }).catch(() => ({ stdout: "{}" }));
  const tag = (JSON.parse(stdout) as { format?: { tags?: { prompt?: string } } }).format?.tags?.prompt;
  try {
    return tag ? (JSON.parse(tag) as Record<string, ApiNode>) : null;
  } catch {
    return null;
  }
}

function modelsIn(workflow: Record<string, ApiNode>): { node: string; input: string; file: string }[] {
  const found: { node: string; input: string; file: string }[] = [];
  for (const [id, node] of Object.entries(workflow)) {
    for (const [input, value] of Object.entries(node.inputs || {})) {
      if (typeof value === "string" && MODEL_FILE.test(value)) found.push({ node: `${id} ${node.class_type}`, input, file: value });
    }
  }
  return found;
}

// ComfyUI's console log (local time stamps) from when the run started until it finished, across a restart's rotation.
async function runLog(videoRun: VideoRun): Promise<string> {
  const output = process.env.COMFYUI_OUTPUT_DIR;
  if (!output || !videoRun.finishedAt) return "";
  const from = Date.parse(videoRun.runningSince || videoRun.createdAt) - 2000;
  const to = Date.parse(videoRun.finishedAt) + 5000;
  const lines: string[] = [];
  for (const name of ["comfyui.prev2.log", "comfyui.prev.log", "comfyui.log"]) {
    const text = await readFile(path.join(output, "..", "user", name), "utf8").catch(() => "");
    let inside = false;
    for (const line of text.split(/\r?\n/)) {
      const match = LOG_LINE.exec(line);
      if (match) {
        const time = Date.parse(`${match[1]}T${match[2]}`);
        inside = time >= from && time <= to;
      }
      if (inside) lines.push(line);
    }
  }
  return lines.join("\n");
}

async function folderStats(folder: string): Promise<{ files: number; bytes: number }> {
  let files = 0;
  let bytes = 0;
  for (const entry of await readdir(folder, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    files += 1;
    bytes += (await stat(path.join(entry.parentPath, entry.name))).size;
  }
  return { files, bytes };
}

function promptsMarkdown(story: Story, videoRun: VideoRun, segments: { id: string; duration: number; prompt: string }[]): string {
  const parts = [`# ${story.title} — prompts of this generation`, ""];
  segments.forEach((segment, index) => {
    const frame = frameFor(story.frames, segment.id);
    parts.push(`## Segment ${index + 1}${frame?.title ? `: ${frame.title}` : ""} (${segment.duration} s)`, "", segment.prompt, "");
  });
  if (videoRun.firstSegment || videoRun.totalSegments) {
    parts.push(`_Rendered ${videoRun.segmentCount} of ${videoRun.totalSegments || segments.length} segments, from segment ${videoRun.firstSegment || 1}._`, "");
  }
  return parts.join("\n");
}

// The app's own video file (lib/video-package.ts) for exactly this generation, so "Import video file" renders it again.
function storyAsRun(story: Story, videoRun: VideoRun, segments: Story["segments"]): Story {
  const settings = { ...story.videoSettings, devMode: videoRun.devMode, devPlus: Boolean(videoRun.devPlus), devTwoPass: Boolean(videoRun.devTwoPass), ultraFast: Boolean(videoRun.ultraFast), seed: videoRun.seed };
  if (videoRun.engine) settings.engine = videoRun.engine;
  if (videoRun.loras) settings.loras = videoRun.loras.map((lora) => ({ ...lora, enabled: true }));
  if (videoRun.sampler) settings.sampler = videoRun.sampler;
  if (videoRun.scheduler) settings.scheduler = videoRun.scheduler;
  if (videoRun.engine === "story-v2" && videoRun.megapixels !== undefined && videoRun.steps !== undefined) {
    if (videoRun.devMode) Object.assign(settings, { v2DevMegapixels: videoRun.megapixels, v2DevSteps: videoRun.steps });
    else Object.assign(settings, { v2Megapixels: videoRun.megapixels, v2Steps: videoRun.steps });
  }
  return {
    ...story,
    segments,
    selectedImageId: videoRun.imageId || story.selectedImageId,
    gridFeed: videoRun.gridFeed || story.gridFeed,
    activeRevisionId: videoRun.revisionId,
    videoSettings: settings,
  };
}

export async function prepareProductionFiles(story: Story, videoRun: VideoRun): Promise<ProductionFiles> {
  if (videoRun.status !== "done" || !videoRun.video) throw new Error("Only a finished generation has production files.");
  const folder = productionFolder(story, videoRun);
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  const warnings: string[] = [];
  const write = async (relative: string, data: string | Buffer) => {
    const file = path.join(folder, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, data);
  };

  // The video, and its published version (intro + video + outro) when one was made.
  const videoFile = path.join(folder, "video", videoRun.video.filename);
  await mkdir(path.dirname(videoFile), { recursive: true });
  await fetchVideo(videoRun.video, videoFile);
  const published = publishedFile(story.id, videoRun.id);
  if (await exists(published)) {
    await mkdir(path.join(folder, "published"), { recursive: true });
    await copyFile(published, path.join(folder, "published", `${story.code}-published.mp4`));
    await copyFile(published.replace(/\.mp4$/, ".json"), path.join(folder, "published", "published.json")).catch(() => {});
  }

  // The story as it is now, this generation's record, and the exact prompt set it rendered.
  const revision = story.promptRevisions.find((item) => item.id === videoRun.revisionId);
  const segments = revision?.segments || story.segments;
  if (!revision) warnings.push("The prompt set of this generation no longer exists; prompts are the story's current ones.");
  await write("story/story.json", JSON.stringify(story, null, 2));
  await write("story/generation.json", JSON.stringify(videoRun, null, 2));
  await write("story/prompts.json", JSON.stringify(revision || { segments }, null, 2));
  await write("story/prompts.md", promptsMarkdown(story, videoRun, segments));

  // The reference image (and a storyboard's panels).
  const image = story.referenceImages.find((item) => item.id === videoRun.imageId);
  if (image) {
    for (const file of [image, ...(image.grid?.panels || [])]) {
      await write(path.join("reference", file.filename), await readComfyFile(file));
    }
    const pkg = await buildVideoPackage(storyAsRun(story, videoRun, segments), readComfyFile).catch((error: Error) => {
      warnings.push(`No app video file: ${error.message}`);
      return null;
    });
    if (pkg) await write(`story/${story.code}.h3video.json`, JSON.stringify(pkg, null, 2));
  } else {
    warnings.push(`The reference image of this generation is no longer in the story (${videoRun.imageFilename || "not recorded"}).`);
  }

  // What ComfyUI ran: the API workflow, the models it names, the other files the job saved, the Easy-Media project
  // folder (segment videos, context latents, project.json) and its log.
  const workflow = await ranWorkflow(videoRun, videoFile);
  if (workflow) {
    await write("comfyui/workflow_api.json", JSON.stringify(workflow, null, 2));
    const models = modelsIn(workflow);
    await write("comfyui/models.json", JSON.stringify(models, null, 2));
  } else {
    warnings.push("ComfyUI no longer has this job's workflow and the video has none embedded.");
  }
  const state = await promptState(videoRun.promptId).catch(() => null);
  for (const file of state?.files || []) {
    if (file.filename === videoRun.video.filename) continue;
    await write(path.join("comfyui", "outputs", file.subfolder, file.filename), await readComfyFile(file)).catch(() =>
      warnings.push(`Could not copy ComfyUI output ${file.subfolder}/${file.filename}.`),
    );
  }
  const output = process.env.COMFYUI_OUTPUT_DIR;
  const project = output && /^[a-zA-Z0-9_-]+$/.test(videoRun.project) ? path.join(output, "easy_media", "projects", videoRun.project) : "";
  if (project && (await exists(project))) {
    const finished = Date.parse(videoRun.finishedAt) || Date.now();
    const later: string[] = [];
    for (const entry of await readdir(project, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const source = path.join(project, entry.name);
      if ((await stat(source)).mtimeMs > finished + 120_000) later.push(entry.name);
      await mkdir(path.join(folder, "comfyui", "easy_media_project"), { recursive: true });
      await copyFile(source, path.join(folder, "comfyui", "easy_media_project", entry.name));
    }
    if (later.length) {
      warnings.push(`Project ${videoRun.project} was rendered again after this generation; these files are from the later run: ${later.join(", ")}.`);
    }
  } else if (output) {
    warnings.push(`ComfyUI project folder ${videoRun.project} was not found (no per-segment files).`);
  }
  const log = await runLog(videoRun);
  if (log) await write("comfyui/run_log.txt", log);
  else warnings.push("ComfyUI's log no longer covers this run.");

  await write("README.md", readme(story, videoRun, segments, workflow ? modelsIn(workflow) : [], warnings));
  const { files, bytes } = await folderStats(folder);
  return { folder, preparedAt: new Date().toISOString(), files, bytes, warnings };
}

function readme(
  story: Story,
  videoRun: VideoRun,
  segments: { duration: number }[],
  models: { file: string }[],
  warnings: string[],
): string {
  const seconds = segments.reduce((sum, segment) => sum + segment.duration, 0);
  const took =
    videoRun.finishedAt && (videoRun.runningSince || videoRun.createdAt)
      ? Math.round((Date.parse(videoRun.finishedAt) - Date.parse(videoRun.runningSince || videoRun.createdAt)) / 1000)
      : 0;
  const lines = [
    `# Production files — #${story.code} ${story.title}`,
    "",
    `- Generation: ${videoRun.id} (${takeQuality(videoRun)}), made ${new Date(videoRun.createdAt).toLocaleString()}${
      took ? `, render ${Math.floor(took / 60)} min ${took % 60} s` : ""
    }`,
    `- Workflow: ${videoRun.engine || "long take"} · ${[videoRun.width && videoRun.height ? `${videoRun.width}×${videoRun.height}` : "", videoRun.megapixels !== undefined ? `${videoRun.megapixels} MP` : "", videoRun.steps !== undefined ? `${videoRun.steps} steps` : "", videoRun.aspectRatio || ""].filter(Boolean).join(" · ")}`,
    `- Seed: ${videoRun.seed} · sampler ${videoRun.sampler || "workflow's own"} · scheduler ${videoRun.scheduler || "workflow's own"}`,
    `- LoRAs: ${videoRun.loras?.length ? videoRun.loras.map((lora) => `${lora.name} @ ${lora.strength}`).join(", ") : "none"}`,
    `- Segments: ${segments.length} (${seconds} s) · ComfyUI project ${videoRun.project} · prompt ${videoRun.promptId}`,
    "",
    "## In this folder",
    "- `video/` the generated video; `published/` its published version (intro + video + outro), if made",
    "- `story/` the story now (`story.json`), this generation's record, its prompt set (`prompts.json`, readable `prompts.md`)",
    `- \`story/${story.code}.h3video.json\` this exact generation as the app's video file: Import video file renders it again`,
    "- `reference/` the reference image (and storyboard panels) it used",
    "- `comfyui/` the API workflow ComfyUI ran, the models it names, its other outputs, the Easy-Media project files and the run's log",
    "",
    "## Models",
    ...(models.length ? models.map((model) => `- ${model.file}`) : ["- not recorded"]),
  ];
  if (warnings.length) lines.push("", "## Notes", ...warnings.map((warning) => `- ${warning}`));
  return `${lines.join("\n")}\n`;
}
