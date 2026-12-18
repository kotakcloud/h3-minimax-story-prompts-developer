// The Easy-Media project folder behind a take (ComfyUI output/easy_media/projects/<name>): every segment's video and
// context latent, and project.json naming the active generation of each. Re-rendering some segments of a take copies its
// folder into a new one and lets Easy-Media render only those segments there (segment_start_number / segment_count);
// its combine node then joins the active generation of every segment, so the result is the whole video again.
// Server only (needs COMFYUI_OUTPUT_DIR: ComfyUI's output folder on this machine).

import { randomBytes } from "node:crypto";
import { cp, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";

const NAME = /^[a-zA-Z0-9_-]+$/;
// Kept takes: one folder per take, "<project>_k<6 hex>".
const KEPT = /_k[0-9a-f]{6}$/;

type Generation = { video?: string; context_latent?: string; updated_at?: number };
type Manifest = { segments?: Record<string, { active_generation?: number; generations?: Record<string, Generation> }> };

function outputRoot(): string {
  const root = process.env.COMFYUI_OUTPUT_DIR;
  if (!root) throw new Error("Re-rendering single segments needs COMFYUI_OUTPUT_DIR (ComfyUI's output folder) in .env.");
  return root;
}

export function projectDir(project: string): string {
  if (!NAME.test(project)) throw new Error("Invalid project name.");
  return path.join(outputRoot(), "easy_media", "projects", project);
}

// A new kept-take folder name for a workflow's project (its DEV / ultra / FULL name).
export function keptProjectName(project: string): string {
  return `${project.replace(KEPT, "")}_k${randomBytes(3).toString("hex")}`;
}

export function isKeptProject(project: string): boolean {
  return KEPT.test(project);
}

// The seed each segment of a take was rendered with (its active generation), 0-based, or null when the folder or a
// segment's seed is missing. Re-rendered segments carry their own seed, so a take can mix several.
export async function takeSegmentSeeds(project: string, segmentCount: number): Promise<number[] | null> {
  const manifest = await readManifest(project);
  if (!manifest?.segments) return null;
  const seeds: number[] = [];
  for (let index = 0; index < segmentCount; index++) {
    const entry = manifest.segments[String(index)];
    const generation = entry?.generations?.[String(entry.active_generation ?? 1)] as (Generation & { seed?: number }) | undefined;
    const seed = Number(generation?.seed);
    if (!Number.isFinite(seed) || seed < 0) return null;
    seeds.push(seed);
  }
  return seeds;
}

async function readManifest(project: string): Promise<Manifest | null> {
  try {
    return JSON.parse(await readFile(path.join(projectDir(project), "project.json"), "utf8")) as Manifest;
  } catch {
    return null;
  }
}

function activeGeneration(manifest: Manifest, index: number): Generation | null {
  const segment = manifest.segments?.[String(index)];
  const generation = segment?.generations?.[String(segment.active_generation ?? 1)];
  return generation?.video ? generation : null;
}

export type TakeRef = { project: string; segmentCount: number; createdAt: string; runningSince?: string; finishedAt?: string };

// Why the take's segments cannot be reused, or null when its folder still holds them. A kept take's folder is its own;
// a shared one (takes from before kept folders) must still hold exactly this take: one active generation per segment,
// each written while the take ran (a later run in the same folder replaces them).
// upTo: only the first upTo segments must be there (Resume of a stopped take: the rest is rendered now).
export async function takeProjectProblem(take: TakeRef, upTo = take.segmentCount): Promise<string | null> {
  const manifest = await readManifest(take.project);
  if (!manifest) return "This take's segments are no longer stored (its Easy-Media project folder is gone).";
  for (let index = 0; index < Math.min(upTo, take.segmentCount); index += 1) {
    const problem = await segmentProblem(take, manifest, index);
    if (problem) return problem;
  }
  if (Object.keys(manifest.segments || {}).length > take.segmentCount) return "The take's folder holds more segments than the take.";
  return null;
}

async function segmentProblem(take: TakeRef, manifest: Manifest, index: number): Promise<string | null> {
  const generation = activeGeneration(manifest, index);
  if (!generation?.video) return `Segment ${index + 1} of this take is no longer stored.`;
  const exists = await stat(path.join(projectDir(take.project), generation.video)).then(() => true, () => false);
  if (!exists) return `Segment ${index + 1}'s video file is missing from the take's folder.`;
  if (isKeptProject(take.project)) return null;
  const written = (generation.updated_at || 0) * 1000;
  const from = Date.parse(take.runningSince || take.createdAt) - 120_000;
  const to = Date.parse(take.finishedAt || "") + 120_000 || Date.now();
  if (!(written >= from && written <= to)) {
    return "A later render replaced this take's segments in the shared project folder, so they cannot be reused. Takes made with \"Keep each take's segments\" on keep their own.";
  }
  return null;
}

// How many segments of a take, from the first, are stored and reusable: what a stopped take can resume from.
export async function storedSegments(take: TakeRef): Promise<number> {
  const manifest = await readManifest(take.project);
  if (!manifest) return 0;
  let count = 0;
  while (count < take.segmentCount && !(await segmentProblem(take, manifest, count))) count += 1;
  return count;
}

// Whether segment index (0-based) of the take has a context latent, which a continuing segment after it starts from.
export async function hasContextLatent(project: string, index: number): Promise<boolean> {
  const manifest = await readManifest(project);
  const latent = manifest ? activeGeneration(manifest, index)?.context_latent : undefined;
  if (!latent) return false;
  return stat(path.join(projectDir(project), latent)).then(() => true, () => false);
}

// Copies a take's segments (everything but its combined videos in out/) into a new project folder.
export async function copyTakeProject(from: string, to: string): Promise<void> {
  const source = projectDir(from);
  const target = projectDir(to);
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(source)) {
    if (entry === "out") continue;
    await cp(path.join(source, entry), path.join(target, entry), { recursive: true });
  }
}

// Removes kept-take folders (only those: shared folders belong to every take rendered into them).
export async function removeKeptProjects(projects: string[]): Promise<void> {
  for (const project of new Set(projects)) {
    if (!isKeptProject(project)) continue;
    await rm(projectDir(project), { recursive: true, force: true }).catch(() => undefined);
  }
}
