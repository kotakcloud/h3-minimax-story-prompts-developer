import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { replaceFile } from "./story-store";
import { parseCharacterCards } from "./character-cards";
import { DEFAULT_PROJECT_ID, type Character, type Project, type ProjectSheet, type ReleaseJoin, type ReleaseRef, type ReleaseSection, type VoiceJob, type VoiceSample } from "./types";

// Projects group stories (data/projects.json). Stories from before projects existed belong to "unknown", which is
// always there and can be renamed like any other.

const projectsFile = path.join(process.cwd(), "data", "projects.json");
let queue: Promise<unknown> = Promise.resolve();

function cleanName(name: unknown): string {
  return typeof name === "string" ? name.replace(/\s+/g, " ").trim().slice(0, 80) : "";
}

async function readProjects(): Promise<Project[]> {
  let list: Project[] = [];
  try {
    const raw = JSON.parse(await readFile(projectsFile, "utf8")) as unknown;
    list = Array.isArray(raw) ? (raw as Project[]).filter((item) => item && typeof item.id === "string") : [];
  } catch {
    list = [];
  }
  if (!list.some((project) => project.id === DEFAULT_PROJECT_ID)) {
    list.unshift({ id: DEFAULT_PROJECT_ID, name: "unknown", createdAt: "2026-10-01T00:00:00.000Z" });
  }
  return list;
}

async function saveProjects(list: Project[]) {
  await mkdir(path.dirname(projectsFile), { recursive: true });
  const temp = `${projectsFile}.${randomUUID().slice(0, 8)}.tmp`;
  await writeFile(temp, JSON.stringify(list, null, 2), "utf8");
  await replaceFile(temp, projectsFile);
}

// One change at a time, so two quick edits cannot overwrite each other.
function change<T>(task: (list: Project[]) => Promise<T>): Promise<T> {
  const next = queue.then(async () => task(await readProjects()));
  queue = next.catch(() => {});
  return next;
}

export async function readProject(id: string): Promise<Project | null> {
  return (await readProjects()).find((project) => project.id === id) || null;
}

// The project's video seed (a whole number of 0 or more), or null to have none.
export function setProjectSeed(id: string, seed: unknown): Promise<Project | null> {
  const value = seed === null || seed === "" ? null : Number(seed);
  if (value !== null && !(Number.isSafeInteger(value) && value >= 0)) {
    return Promise.reject(new Error("The seed is a whole number of 0 or more."));
  }
  return change(async (list) => {
    const project = list.find((item) => item.id === id);
    if (!project) return null;
    if (value === null) delete project.videoSeed;
    else project.videoSeed = value;
    await saveProjects(list);
    return project;
  });
}

// Archives (or brings back) a project. "unknown" stays, since new stories without a project go there.
// A release section's clip order (the takes themselves are marked on their stories).
export function setProjectReleaseOrder(id: string, section: ReleaseSection, refs: ReleaseRef[]): Promise<Project | null> {
  return change(async (list) => {
    const project = list.find((item) => item.id === id);
    if (!project) return null;
    project.releaseOrder = { ...project.releaseOrder, [section]: refs };
    await saveProjects(list);
    return project;
  });
}

// The last full join of a release section (null to forget it).
export function setProjectReleaseJoin(id: string, section: ReleaseSection, join: ReleaseJoin | null): Promise<Project | null> {
  return change(async (list) => {
    const project = list.find((item) => item.id === id);
    if (!project) return null;
    project.releaseJoins = { ...project.releaseJoins, [section]: join ?? undefined };
    await saveProjects(list);
    return project;
  });
}

export function setProjectArchived(id: string, archived: unknown): Promise<Project | null> {
  if (id === DEFAULT_PROJECT_ID && archived === true) return Promise.reject(new Error("The unknown project cannot be archived."));
  return change(async (list) => {
    const project = list.find((item) => item.id === id);
    if (!project) return null;
    if (archived === true) project.archived = true;
    else delete project.archived;
    await saveProjects(list);
    return project;
  });
}

// Marks a project complete (now) or open again. "unknown" stays open, since new stories without a project go there.
export function setProjectCompleted(id: string, completed: unknown): Promise<Project | null> {
  if (id === DEFAULT_PROJECT_ID && completed === true) return Promise.reject(new Error("The unknown project cannot be marked complete."));
  return change(async (list) => {
    const project = list.find((item) => item.id === id);
    if (!project) return null;
    if (completed === true) project.completedAt = project.completedAt || new Date().toISOString();
    else delete project.completedAt;
    await saveProjects(list);
    return project;
  });
}

export function listProjects(): Promise<Project[]> {
  return readProjects();
}

export async function projectExists(id: string): Promise<boolean> {
  return (await readProjects()).some((project) => project.id === id);
}

export function createProject(name: unknown): Promise<Project> {
  const clean = cleanName(name);
  if (!clean) return Promise.reject(new Error("Give the project a name."));
  return change(async (list) => {
    const project = { id: randomUUID(), name: clean, createdAt: new Date().toISOString() };
    await saveProjects([...list, project]);
    return project;
  });
}

// Saves the pasted character designs and the cards read from them. `before`: the cards as they were (for the look relay).
export function setProjectCharacters(id: string, text: unknown): Promise<{ project: Project; before: Character[] } | null> {
  const characterText = typeof text === "string" ? text.slice(0, 50_000) : "";
  return change(async (list) => {
    const project = list.find((item) => item.id === id);
    if (!project) return null;
    const before = project.characters || [];
    project.characterText = characterText;
    project.characters = parseCharacterCards(characterText);
    await saveProjects(list);
    return { project, before };
  });
}

// The reference sheet of one character card (null removes it).
export function setProjectSheet(id: string, cardId: string, sheet: ProjectSheet | null): Promise<Project | null> {
  return change(async (list) => {
    const project = list.find((item) => item.id === id);
    if (!project) return null;
    const sheets = { ...(project.sheets || {}) };
    if (sheet) sheets[cardId] = sheet;
    else delete sheets[cardId];
    project.sheets = Object.keys(sheets).length ? sheets : undefined;
    await saveProjects(list);
    return project;
  });
}

// The auto-voice job of one card (null forgets it). `patch` is merged into the job there is.
export function setProjectVoiceJob(id: string, cardId: string, patch: Partial<VoiceJob> | null): Promise<Project | null> {
  return change(async (list) => {
    const project = list.find((item) => item.id === id);
    if (!project) return null;
    const jobs = { ...(project.voiceJobs || {}) };
    if (patch) {
      const now = new Date().toISOString();
      const base: VoiceJob = jobs[cardId] || { status: "queued", startedAt: now, updatedAt: now };
      jobs[cardId] = { ...base, ...patch, updatedAt: now };
    } else delete jobs[cardId];
    project.voiceJobs = Object.keys(jobs).length ? jobs : undefined;
    await saveProjects(list);
    return project;
  });
}

// Sets the voice sample of one character card (sample null = removes it). The stories are updated by lib/project-voices.ts.
export function setProjectVoice(id: string, cardId: string, sample: VoiceSample | null): Promise<Project | null> {
  return change(async (list) => {
    const project = list.find((item) => item.id === id);
    if (!project) return null;
    const voices = { ...(project.voices || {}) };
    if (sample) voices[cardId] = sample;
    else delete voices[cardId];
    project.voices = Object.keys(voices).length ? voices : undefined;
    await saveProjects(list);
    return project;
  });
}

export function renameProject(id: string, name: unknown): Promise<Project | null> {
  const clean = cleanName(name);
  if (!clean) return Promise.reject(new Error("Give the project a name."));
  return change(async (list) => {
    const project = list.find((item) => item.id === id);
    if (!project) return null;
    project.name = clean;
    await saveProjects(list);
    return project;
  });
}

// The project's production (chapters, finish size, joins); null removes it.
export function setProjectProduction(id: string, production: Project["production"] | null): Promise<Project | null> {
  return change(async (list) => {
    const project = list.find((item) => item.id === id);
    if (!project) return null;
    if (production) project.production = production;
    else delete project.production;
    await saveProjects(list);
    return project;
  });
}
