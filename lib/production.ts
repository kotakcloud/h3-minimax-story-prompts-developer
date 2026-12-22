import { copyFile, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { localOutputFile, promptState, type ComfyImage } from "./comfyui";
import { mixBgm } from "./bgm";
import { probe } from "./compare";
import { finishBySegments, finishedVideo, queueFinish, queueSegmentFinish, segmentFinishState } from "./finish2k";
import { fetchVideo, joinLocalFiles } from "./join";
import { setProjectProduction } from "./project-store";
import { brandingFile, publishedFile, publishPartFile, publishVideo } from "./publish";
import { hardFailures } from "./review";
import { readAllStories, readStory, updateStory } from "./story-store";
import { latestFullTake } from "./video-run";
import { upscaleLabel, type Production, type ProductionChapter, type ProductionJoin, type Project, type Story, type VideoFinish, type VideoRun } from "./types";

// A production: a long video made of a project's stories as chapters, in order. Each chapter has a final take (picked,
// else the Latest FULL take, else the best-rated, else the newest finished one); "finish" gives every final the same finish size, "join" plays the
// finals one after another into one video (with YouTube chapter times), "publish" adds the channel's intro and outro.

type Size = NonNullable<Production["finishSize"]>;

export type ChapterRow = {
  n: number;
  storyId: string;
  code: string;
  title: string;
  step: string;
  run?: VideoRun;
  quality: string;
  rating: number;
  openNotes: number;
  hard: number;
  finish: string;
  seconds: number;
  ready: boolean;
  problem?: string;
  // Takes of the whole story to pick the final from (newest first).
  options: { id: string; label: string }[];
};

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

// The project's stories in title order (Ch01, Ch02, … Ch10), archived ones left out.
export function defaultChapters(stories: Story[]): ProductionChapter[] {
  return stories
    .filter((story) => !story.archived && !/^\(old\)/i.test(story.title))
    .sort((a, b) => natural(a.title, b.title))
    .map((story) => ({ storyId: story.id }));
}

const quality = (run: VideoRun) => (run.ultraFast ? "ultra" : run.devMode && run.devPlus && run.devTwoPass ? `DEV-PLUS ${upscaleLabel(run.devUpscale)}` : run.devMode && run.devTwoPass ? `DEV ${upscaleLabel(run.devUpscale)}` : run.devPlus ? "DEV+" : run.devMode ? (run.devTwoPass ? "DEV 2nd pass" : "DEV") : run.twoPass ? `FULL 2-pass` : "FULL");

// The take that is the chapter's final: the one picked, else the story's Latest FULL take, else among takes of the whole
// story the best-rated, then one with a finished finish, then the newest.
export function chapterTake(story: Story, chapter: ProductionChapter): VideoRun | undefined {
  const done = story.videos.filter((run) => run.status === "done" && run.video);
  if (chapter.runId) return done.find((run) => run.id === chapter.runId);
  const latestFull = latestFullTake(story);
  if (latestFull) return latestFull;
  const whole = done.filter((run) => (run.firstSegment || 1) === 1 && run.segmentCount >= Math.max(1, run.totalSegments || story.segments.length));
  const finished = (run: VideoRun) => (run.finish?.status === "done" && run.finish.video) || run.finish?.previous?.video ? 1 : 0;
  return (whole.length ? whole : done).sort(
    (a, b) => (b.rating || 0) - (a.rating || 0) || finished(b) - finished(a) || b.createdAt.localeCompare(a.createdAt),
  )[0];
}

// The file a chapter contributes: its finish of the production's size when done, else the take as rendered.
export function chapterVideo(run: VideoRun, size?: Size): { video: ComfyImage; label: string; finished: boolean } {
  const finish = run.finish;
  if (size && finish?.size === size && finish.status === "done" && finish.video) return { video: finish.video, label: `${quality(run)} ${size}`, finished: true };
  if (size && finish?.previous?.size === size && finish.previous.video) return { video: finish.previous.video, label: `${quality(run)} ${size}`, finished: true };
  return { video: run.video!, label: quality(run), finished: !size };
}

export function chapterTitle(story: Story, chapter: ProductionChapter): string {
  return chapter.title?.trim() || story.title.replace(/^Ch\d+\s*[-–—:]\s*/i, "").trim() || story.title;
}

export function chapterRows(production: Production, stories: Story[]): ChapterRow[] {
  const byId = new Map(stories.map((story) => [story.id, story]));
  return production.chapters.map((chapter, index) => {
    const story = byId.get(chapter.storyId);
    if (!story) return { n: index + 1, storyId: chapter.storyId, code: "?", title: chapter.title || "?", step: "-", quality: "-", rating: 0, openNotes: 0, hard: 0, finish: "-", seconds: 0, ready: false, problem: "story not found", options: [] };
    const run = chapterTake(story, chapter);
    const notes = (story.reviewNotes || []).filter((note) => !note.fixed && (!run || !note.runId || note.runId === run.id));
    const hard = run ? hardFailures(story, run.id).length : 0;
    const size = production.finishSize;
    const finish = !size ? "-" : run?.finish?.size === size ? run.finish.status + (run.finish.segments ? ` ${run.finish.segmentsDone || 0}/${run.finish.segments}` : "") : run?.finish?.previous?.size === size ? "done" : "not started";
    const problem = !run ? (chapter.runId ? "picked take not found or not finished" : "no finished take") : hard ? `${hard} open hard review note(s)` : undefined;
    return {
      n: index + 1,
      storyId: story.id,
      code: story.code,
      title: chapterTitle(story, chapter),
      step: story.step,
      run,
      quality: run ? quality(run) : "-",
      rating: run?.rating || 0,
      openNotes: notes.length,
      hard,
      finish,
      seconds: run ? Math.round((run.durations || []).reduce((sum, value) => sum + value, 0)) : 0,
      ready: !!run && !hard && (!size || finish === "done"),
      options: story.videos
        .filter((take) => take.status === "done" && take.video && (take.firstSegment || 1) === 1 && take.segmentCount >= Math.max(1, take.totalSegments || story.segments.length))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((take) => ({
          id: take.id,
          label: `${take.id.slice(0, 8)} ${quality(take)} ${take.createdAt.slice(5, 16).replace("T", " ")}${take.rating ? ` ${take.rating}★` : ""}${take.finish?.status === "done" ? ` +${take.finish.size}` : ""}`,
        })),
      ...(problem ? { problem } : {}),
    };
  });
}

const clock = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
};

// Compact text for AI tools: one line per chapter.
export function productionText(project: Project, rows: ChapterRow[]): string {
  const p = project.production!;
  const total = rows.reduce((sum, row) => sum + row.seconds, 0);
  const lines = rows.map(
    (row) =>
      `${row.n}. #${row.code} ${row.title} | ${row.run ? `take ${row.run.id.slice(0, 8)} ${row.quality}${row.rating ? ` ${row.rating}★` : ""}` : "no take"} | ` +
      `${row.seconds}s | notes ${row.openNotes}${row.hard ? ` (${row.hard} hard)` : ""} | finish ${row.finish}${row.problem ? ` | ! ${row.problem}` : ""}`,
  );
  const ready = rows.filter((row) => row.ready).length;
  const joins = (p.joins || []).slice(0, 2).map((join) => `join ${join.id} ${clock(join.duration)} ${join.createdAt.slice(0, 16)}${join.copiedTo ? ` -> ${join.copiedTo}` : ""}`);
  return [
    `Production "${p.title || project.name}" (project ${project.id}): ${rows.length} chapters, ~${clock(total)}, ${ready}/${rows.length} ready; finish size ${p.finishSize || "none"}${p.folder ? `; folder ${p.folder}` : ""}`,
    ...lines,
    ...joins,
  ].join("\n");
}

export async function projectStories(projectId: string): Promise<Story[]> {
  return (await readAllStories()).filter((story) => story.projectId === projectId);
}

// Fills in a production for a project that has none (its stories as chapters, in title order).
export async function productionOf(project: Project): Promise<Production> {
  if (project.production?.chapters?.length) return project.production;
  return { title: project.name, chapters: defaultChapters(await projectStories(project.id)) };
}

async function saveFinish(storyId: string, runId: string, finish: VideoFinish) {
  const story = await readStory(storyId);
  if (!story) return;
  await updateStory(storyId, { videos: story.videos.map((run) => (run.id === runId ? { ...run, finish } : run)) });
}

// Reads the state of every running chapter finish from ComfyUI and saves it on its take.
export async function refreshFinishes(rows: ChapterRow[]): Promise<boolean> {
  let changed = false;
  for (const row of rows) {
    const run = row.run;
    const finish = run?.finish;
    if (!run || !finish || (finish.status !== "queued" && finish.status !== "running")) continue;
    let state: { status: VideoFinish["status"] | "unknown"; queuePosition: number; segmentsDone?: number; video: ComfyImage | null; error: string };
    if (finish.promptIds?.length) {
      state = await segmentFinishState({ storyId: row.storyId, runId: run.id, size: finish.size, promptIds: finish.promptIds });
    } else {
      const raw = await promptState(finish.promptId);
      state = { ...raw, video: raw.status === "done" ? finishedVideo(raw.files) : null };
    }
    if (state.status === "unknown") continue;
    const ended = state.status !== "queued" && state.status !== "running";
    const next: VideoFinish = {
      ...finish,
      status: state.status,
      queuePosition: state.queuePosition || 0,
      ...(typeof state.segmentsDone === "number" ? { segmentsDone: state.segmentsDone } : {}),
      ...(state.status === "running" && !finish.runningSince ? { runningSince: new Date().toISOString() } : {}),
      ...(ended ? { video: state.video || null, error: state.error || "", finishedAt: new Date().toISOString() } : {}),
    };
    if (JSON.stringify(next) === JSON.stringify(finish)) continue;
    await saveFinish(row.storyId, run.id, next);
    changed = true;
  }
  return changed;
}

// Queues the production's finish size for every chapter final that does not have it yet (ComfyUI runs them in turn).
export async function queueProductionFinish(production: Production, stories: Story[]): Promise<string[]> {
  const size = production.finishSize;
  if (!size) throw new Error("Set the production's finish size first (720p, 1080p-vsr, 1080p or 1440p).");
  const done: string[] = [];
  for (const row of chapterRows(production, stories)) {
    const run = row.run;
    if (!run) {
      done.push(`${row.n}: skipped (${row.problem})`);
      continue;
    }
    if (run.finish?.size === size && ["queued", "running", "done"].includes(run.finish.status)) {
      done.push(`${row.n}: already ${run.finish.status}`);
      continue;
    }
    const story = stories.find((item) => item.id === row.storyId)!;
    const base = { size, width: 0, height: 0, status: "queued" as const, queuePosition: 0, video: null, startedAt: new Date().toISOString() };
    let finish: VideoFinish;
    if (finishBySegments(size)) {
      const plan = await queueSegmentFinish({ storyId: story.id, run, takes: story.videos, size });
      const queued = plan.promptIds.filter((id) => id !== "-");
      finish = { ...base, width: plan.width, height: plan.height, promptId: queued.at(-1) || `reused-${Date.now()}`, promptIds: plan.promptIds, segments: plan.promptIds.length, segmentsDone: 0, refined: plan.refined, reused: plan.reused };
    } else {
      const plan = await queueFinish({ storyId: story.id, runId: run.id, video: run.video!, size });
      finish = { ...base, width: plan.width, height: plan.height, promptId: plan.promptId };
    }
    if (run.finish?.status === "done" && run.finish.video) {
      finish.previous = { size: run.finish.size, width: run.finish.width, height: run.finish.height, finishedAt: run.finish.finishedAt, video: run.finish.video, refined: run.finish.refined, reused: run.finish.reused };
    }
    await saveFinish(story.id, run.id, finish);
    done.push(`${row.n}: queued ${size}`);
  }
  return done;
}

const ID = /^[a-zA-Z0-9_-]+$/;

// Plays every chapter final one after another into <ComfyUI output>/h3-production/<project>/<id>.mp4 and writes the
// YouTube chapter list; copies both to the production folder's video\ when one is set.
export async function joinProduction(project: Project, production: Production, stories: Story[], options: { id?: string; allowUnready?: boolean } = {}): Promise<ProductionJoin> {
  const rows = chapterRows(production, stories);
  if (rows.length < 2) throw new Error("A production needs at least 2 chapters.");
  const missing = rows.filter((row) => !row.run);
  if (missing.length) throw new Error(`No final take for chapter(s) ${missing.map((row) => row.n).join(", ")}.`);
  const unready = rows.filter((row) => !row.ready);
  if (unready.length && !options.allowUnready) {
    throw new Error(`Not ready: ${unready.map((row) => `${row.n} (${row.problem || `finish ${row.finish}`})`).join("; ")}. Pass allowUnready to join anyway.`);
  }
  const id = options.id && ID.test(options.id) ? options.id : `join-${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 12)}`;
  const video: ComfyImage = { filename: `${id}.mp4`, subfolder: `h3-production/${project.id}`, type: "output" };
  const root = process.env.COMFYUI_OUTPUT_DIR;
  if (!root) throw new Error("COMFYUI_OUTPUT_DIR is not set, so the joined video has nowhere to go.");
  const output = path.join(root, video.subfolder, video.filename);
  const work = await mkdtemp(path.join(os.tmpdir(), "h3-production-"));
  try {
    const sources: string[] = [];
    const starts: number[] = [];
    let at = 0;
    for (const [index, row] of rows.entries()) {
      const pick = chapterVideo(row.run!, production.finishSize);
      const file = path.join(work, `in${index}.mp4`);
      await fetchVideo(pick.video, file);
      starts.push(at);
      at += (await probe(file)).duration;
      sources.push(`${row.n}: ${pick.label}`);
    }
    const result = await joinLocalFiles(work, rows.length, output, [], true);
    const chapters = rows.map((row, index) => `${clock(starts[index])} ${row.title}`).join("\n");
    const join: ProductionJoin = { id, createdAt: new Date().toISOString(), ...result, video, chapters, sources, starts: starts.map((s) => Math.round(s * 1000) / 1000) };
    if (production.folder) {
      const title = (production.title || project.name).replace(/[<>:"/\\|?*]/g, "").trim();
      const dir = path.join(production.folder, "video");
      await mkdir(dir, { recursive: true });
      const target = path.join(dir, `${title} - ${id} full.mp4`);
      await copyFile(output, target);
      await writeFile(path.join(dir, `${title} - ${id} chapters.txt`), chapters + "\n", "utf8");
      join.copiedTo = target;
    }
    await setProjectProduction(project.id, { ...production, joins: [join, ...(production.joins || [])].slice(0, 10) });
    return join;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

// The join with background music under it: production.bgm's track per chapter section, ducked under the dialogue.
// Saved next to the join (<id>-bgm.mp4) and copied to the production folder's video\ when set.
export async function bgmProduction(project: Project, production: Production, joinId?: string): Promise<NonNullable<ProductionJoin["bgm"]>> {
  const joins = production.joins || [];
  const join = joins.find((item) => !joinId || item.id === joinId);
  if (!join) throw new Error("Join the production first.");
  const sections = production.bgm?.sections || [];
  if (!sections.length) throw new Error('Set the music first: bgm {sections: [{chapter: 1, track: "<file>"}, ...]}.');
  if (!join.starts?.length) throw new Error("This join is older than chapter times: join again.");
  const source = await localOutputFile(join.video);
  if (!source) throw new Error("The joined video is not on this machine (COMFYUI_OUTPUT_DIR).");
  const video = { ...join.video, filename: `${join.id}-bgm.mp4` };
  const output = path.join(path.dirname(source), video.filename);
  await mixBgm(
    source,
    output,
    sections.map((s) => ({ start: join.starts![Math.min(Math.max(1, s.chapter), join.starts!.length) - 1], track: s.track, tempo: s.tempo })),
    production.bgm?.lufs ? { lufs: production.bgm.lufs } : {},
  );
  const bgm: NonNullable<ProductionJoin["bgm"]> = { video, createdAt: new Date().toISOString(), tracks: sections.map((s) => `${s.chapter}: ${path.basename(s.track)}`) };
  if (production.folder) {
    const title = (production.title || project.name).replace(/[<>:"/\\|?*]/g, "").trim();
    const dir = path.join(production.folder, "video");
    await mkdir(dir, { recursive: true });
    bgm.copiedTo = path.join(dir, `${title} - ${join.id} + BGM.mp4`);
    await copyFile(output, bgm.copiedTo);
  }
  await setProjectProduction(project.id, { ...production, joins: joins.map((item) => (item.id === join.id ? { ...item, bgm } : item)) });
  return bgm;
}

// The joined video with the channel's intro and outro (Settings), stored as a published version on chapter 1's story;
// the chapter times move by the intro's length.
export async function publishProduction(project: Project, production: Production, joinId?: string, choice?: unknown) {
  const join = (production.joins || []).find((item) => !joinId || item.id === joinId);
  if (!join) throw new Error("Join the production first.");
  const first = production.chapters[0]?.storyId;
  if (!first) throw new Error("The production has no chapters.");
  // The version with background music when one was made.
  const published = await publishVideo(first, `prod-${join.id}`, join.bgm?.video || join.video, choice);
  // How long the intro plays: an image's seconds, else the intro video's length.
  let intro = 0;
  if (published.intro) {
    if (published.intro.kind === "image") intro = published.intro.seconds || 0;
    else {
      const clip = published.intro.source === "file" && published.intro.file ? publishPartFile(first, `prod-${join.id}`, published.intro.file) : await brandingFile(`intro-${published.orientation}`);
      intro = clip ? (await probe(clip)).duration : 0;
    }
  }
  // A faster or slower story video moves the chapter times too.
  const speed = published.choice?.speed ?? 1;
  const shift = (text: string) =>
    text
      .split("\n")
      .map((line, index) => {
        const [time, ...rest] = line.split(" ");
        const seconds = time.split(":").map(Number).reduce((sum, value) => sum * 60 + value, 0);
        return `${clock(index === 0 ? 0 : seconds / speed + intro)} ${rest.join(" ")}`;
      })
      .join("\n");
  const chapters = intro || speed !== 1 ? shift(join.chapters) : join.chapters;
  const file = await localOutputFile(join.video);
  let copiedTo: string | undefined;
  if (production.folder) {
    const title = (production.title || project.name).replace(/[<>:"/\\|?*]/g, "").trim();
    const dir = path.join(production.folder, "published");
    await mkdir(dir, { recursive: true });
    copiedTo = path.join(dir, `${title} - PUBLISH.mp4`);
    await copyFile(publishedFile(first, `prod-${join.id}`), copiedTo);
    await writeFile(path.join(dir, "chapters.txt"), chapters + "\n", "utf8");
    // A YouTube upload sheet to fill in (kept when it already exists: the owner may have edited it).
    const sheet = path.join(dir, "youtube.md");
    if (!(await stat(sheet).then(() => true, () => false))) {
      const lines = [
        `# ${production.title || project.name}`,
        "",
        "- Title: ",
        "- Made for kids: **No** (never mark FableYatra uploads Made for kids)",
        "- Playlist / series: ",
        "- Tags: ",
        "",
        "## Description",
        "",
        "",
        "## Chapters",
        "",
        chapters,
        "",
      ];
      await writeFile(sheet, lines.join("\n"), "utf8");
    }
  }
  return {
    next: "after the upload: /fy-ship-cleanup (catalog, series bible, folder tidy)",
    published: publishedFile(first, `prod-${join.id}`),
    duration: published.duration,
    chapters, introSeconds: intro, joinFile: file, ...(copiedTo ? { copiedTo } : {}) };
}
