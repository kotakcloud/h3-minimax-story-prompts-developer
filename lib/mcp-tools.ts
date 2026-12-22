// The tools app/api/mcp/route.ts gives Claude Code (see lib/mcp.ts). They call the app's own API routes, and the
// step tools then save the result into the story the same way components/workshop.tsx does (runAnalyze, runCast,
// runImagePrompt, runImage, runBreakdown, runPrompts, runTranslate, saveRevision). When one of those changes in the
// page, change it here too. Video renders use lib/video-run.ts, the same code as the page's Generate video button
// and status poll.

import { framesFromAnalysis } from "@/lib/beats";
import { newId } from "@/lib/browser-safe";
import { selectedGrid } from "@/lib/grid";
import { allLocations, keepPictures, placesOf } from "@/lib/locations";
import type { McpTool } from "@/lib/mcp";
import { str } from "@/lib/mcp";
import { IMAGE_ASPECT_RATIOS, type LocationImage, type StoryLocation } from "@/lib/types";
import { stepModel } from "@/lib/models";
import { shortTakes, shortsInput, type ShortCut } from "@/lib/shorts";
import { hardFailures, reviewReport, reviewRound, reviewTakes } from "@/lib/review";
import { scriptCheck, scriptCheckText } from "@/lib/script-check";
import { projectDir } from "@/lib/take-projects";
import {
  activePromptStyle,
  aiTitle,
  effectiveGist,
  type PromptRevision,
  type PromptSegment,
  type PromptStyle,
  type ReferenceImage,
  type Story,
  type StorySummary,
  type StoryStep,
  type VideoFinish,
  type VideoRun,
} from "@/lib/types";
import { isWholeFullTake, latestFullTake, planRerender, planResume, planVideo, videoRunChanges, videoRunRecord, videoStatusQuery, type VideoStatus } from "@/lib/video-run";
import { nearestAspectRatio } from "@/lib/grid";
import fs from "node:fs";
import path from "node:path";
import { castCheck, findVoiceLine } from "@/lib/project-cast";
import { readProject, setProjectVoiceJob } from "@/lib/project-store";
import { readAllStories } from "@/lib/story-store";

// Frames from grid needs a model that sees images; this one read the grid in the research test (README, Storyboard grids).
import { isFullTake, takeQuality } from "@/lib/types";
const GRID_VISION_MODEL = "google/gemini-3.7-flash";

// Width and height from a PNG's header, or null when the bytes are not a PNG.
function pngSize(bytes: Buffer): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || !signature.every((b, i) => bytes[i] === b)) return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

type Api = (
  path: string,
  init?: { method?: string; body?: unknown; form?: FormData; storyId?: string; step?: StoryStep },
) => Promise<unknown>;

export function apiCaller(origin: string): Api {
  return async (path, init = {}) => {
    const headers: Record<string, string> = {};
    if (init.body !== undefined && !init.form) headers["Content-Type"] = "application/json";
    // The same headers the story page sends, so AI costs are counted on the story and its step.
    if (init.storyId) headers["X-Story-Id"] = init.storyId;
    if (init.step) headers["X-Story-Step"] = init.step;
    const res = await fetch(`${origin}${path.startsWith("/") ? path : `/${path}`}`, {
      method: init.method || (init.body !== undefined || init.form ? "POST" : "GET"),
      headers,
      body: init.form ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
      cache: "no-store",
    });
    const type = res.headers.get("content-type") || "";
    const data = type.includes("json") ? await res.json() : { contentType: type, bytes: (await res.arrayBuffer()).byteLength };
    if (!res.ok) {
      const message = (data as { error?: string })?.error || `HTTP ${res.status}`;
      throw new Error(`${init.method || (init.body !== undefined || init.form ? "POST" : "GET")} ${path} failed: ${message}`);
    }
    return data;
  };
}

const HEAVY = ["promptRevisions", "videos", "comparisons", "joins", "promptNoteHistory"] as const;

const cut = (text: string, n: number) => {
  const t = (text || "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

// One line for a take: what an agent needs to decide its next call.
export function takeLine(v: VideoRun): string {
  const kind = takeQuality(v);
  const fin = v.finish ? ` finish:${v.finish.size}/${v.finish.status}` : "";
  const rr = v.rerendered?.length ? ` rerendered:${v.rerendered.join(",")}` : "";
  const err = v.error ? ` error:${cut(v.error, 80)}` : "";
  return `${v.id} ${v.status} ${kind} ${v.engine || "-"} segs ${v.segmentsDone}/${v.segmentCount}${rr}${fin} rating:${v.rating || 0} ${v.createdAt.slice(0, 16)}${err}`;
}

// The default view of a story for agents: small (~1-2k tokens) and enough to pick the next call; the full text of
// prompts, frames and lists stays one `fields` call away.
function briefStory(story: Story) {
  const segments = story.segments || [];
  const videos = story.videos || [];
  const newest = [...videos].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 3);
  return {
    id: story.id,
    code: story.code,
    title: story.title,
    projectId: story.projectId,
    step: story.step,
    storyType: story.storyType,
    completedAt: story.completedAt || null,
    archived: story.archived,
    narrationOutside: Boolean(story.narrationOutside),
    gist: cut(story.gist, 300),
    characters: (story.characters || []).map((c) => `${c.id} ${c.name}`),
    frames: { count: story.frames?.length || 0, approved: story.framesApproved },
    prompts: {
      activeRevisionId: story.activeRevisionId,
      revisions: story.promptRevisions?.length || 0,
      reviewed: story.promptsReviewed,
      totalSeconds: segments.reduce((s, x) => s + (Number(x.duration) || 0), 0),
      segments: segments.map((s, i) => `${i + 1}. ${s.duration}s${s.panel ? ` p${s.panel}` : ""}${s.join ? ` ${s.join}` : ""} | ${cut(s.prompt, 90)}`),
    },
    storyboard: story.referenceImages?.find((r) => r.id === story.selectedImageId) ? "selected" : story.referenceImages?.length ? "not selected" : "none",
    takes: { count: videos.length, newest: newest.map(takeLine) },
    // The FULL take segment fixes go into (Video step badge; h3_rerender_segments runId "latest-full").
    latestFull: (() => {
      const run = latestFullTake(story);
      return run ? takeLine(run) : null;
    })(),
    shorts: story.shortsCheck ? `${story.shortsCheck.count} Shorts (7+)` : "not checked",
    reviewNotes: story.reviewNotes?.length || 0,
    more: "Full data: fields [\"segments\"], [\"frames\"], [\"videos\"], [\"analysis\"], [\"shortsCheck\"], [\"characters\"], or view \"detail\".",
  };
}

// What is done, what blocks, and the one next call, from the story's saved state alone (no AI, no ComfyUI): lets a
// cheap agent drive a story without reading it.
export function whatNext(story: Story, base = "http://localhost:38217"): string {
  const url = (step: string) => `${base}/stories/${story.id}/${step}`;
  const done: string[] = [];
  const out = (now: string, call: string) =>
    [`#${story.code} ${story.title} (step ${story.step})`, done.length ? `done: ${done.join(", ")}` : "done: nothing yet", `now: ${now}`, `next: ${call}`].join("\n");
  const videos = [...(story.videos || [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const active = videos.filter((v) => v.status === "queued" || v.status === "running");
  if (story.completedAt) return out("story is marked complete (shipped).", "nothing; for Shorts use h3_run_step shorts / h3_cut_short");
  if (!story.analysis) return out("the gist has no analysis yet.", `h3_run_step {id, step:"analyze"}`);
  done.push("analysis");
  if (!story.shortsCheck) return out("Shorts not counted yet (channel needs 3+ per story).", `h3_run_step {id, step:"shorts"}`);
  done.push(`shorts ${story.shortsCheck.count}`);
  if (story.storyType === "regular" && !(story.characters || []).length) return out("no cast.", `h3_run_step {id, step:"cast"}`);
  if ((story.characters || []).length) done.push(`cast ${story.characters.length}`);
  if (!(story.referenceImages || []).length)
    return out("no reference image / storyboard.", `storyboard route: ssp_* then h3_set_storyboard; or h3_run_step image_prompt then h3_generate_image`);
  done.push("image");
  if (!(story.frames || []).length) {
    const grid = story.referenceImages.find((r) => r.id === story.selectedImageId)?.grid;
    return out("no frames.", grid ? `h3_run_step {id, step:"frames_from_grid"}` : `h3_run_step {id, step:"frames"}`);
  }
  if (!story.framesApproved) return out(`${story.frames.length} frames wait for the owner's approval.`, `ask the owner to approve frames at ${url("frames")}`);
  done.push(`frames ${story.frames.length}`);
  if (!(story.segments || []).length) return out("no H3 prompts.", `h3_run_step {id, step:"prompts"}`);
  done.push(`prompts ${story.segments.length} segs`);
  const script = scriptCheck(story).issues.filter((x) => x.hard);
  if (script.length && !videos.length)
    return out(`script check: ${script.length} hard issue(s) (missing / invented / repeated lines).`, `h3_script_check {id}, fix those segments' prompts, then check again before any render`);
  if (!story.promptsReviewed) return out("prompts not reviewed yet.", `review them in Dialogue view at ${url("prompts")} (or tell the owner)`);
  if (active.length) return out(`${active.length} take(s) rendering: ${active.map(takeLine).join(" ; ")}`, `h3_wait {runs:[{id, runId:"${active[0].id}"}]}`);
  const finished = videos.filter((v) => v.status === "done");
  if (!finished.length) return out("no take yet.", `h3_start_video {id, devMode:true} (DEV first; owner reviews before FULL)`);
  const full = finished.find((v) => isFullTake(v));
  const dev = finished.find((v) => !isFullTake(v));
  done.push(`takes ${finished.length}`);
  const notes = (story.reviewNotes || []).length;
  const blocked = dev ? hardFailures(story, dev.id) : [];
  if (!full && blocked.length) {
    return out(
      `DEV take ${dev?.id} is BLOCKED by ${blocked.length} hard failure note(s) (duplicate, wrong speaker, missing line, hidden cut…).`,
      `h3_review_report {id, runId:"${dev?.id}"} → fix those segments → h3_rerender_segments; no FULL until they pass`,
    );
  }
  const round = dev ? reviewRound(story, dev.id) : null;
  // A re-rendered DEV take the owner has not looked at yet (no notes, no stars): only its new segments need a look.
  if (!full && dev && round && round.round > 1 && !dev.rating && !(story.reviewNotes || []).some((n) => n.runId === dev.id)) {
    return out(
      `DEV take ${dev?.id} is review round ${round.round} (re-rendered from ${round.basedOn}).`,
      `owner re-checks only segment(s) ${round.recheck.join(", ") || "?"}${round.carried.length ? `; ${round.carried.length} older open note(s) on untouched segments still apply` : ""}; then h3_review_report {id, runId:"${dev?.id}"}`,
    );
  }
  if (!full) {
    return out(
      `newest DEV take ${dev?.id} is done${notes ? `, ${notes} review notes` : ""}.`,
      `review it: h3_review_report {id, runId:"${dev?.id}"} + AI-CHECKLIST-video-review.md; fix with h3_rerender_segments; when the owner approves, h3_start_video {id, devMode:false}`,
    );
  }
  done.push("FULL");
  return out(`FULL take ${full.id} is done.`, `publish from the Video step (${url("video")}), cut Shorts (h3_run_step shorts, h3_cut_short), then /fy-ship-cleanup`);
}

// A story without its long lists (they can be asked for with `fields`).
function compactStory(story: Story) {
  const out: Record<string, unknown> = { ...story };
  for (const key of HEAVY) {
    const value = story[key];
    if (Array.isArray(value)) out[key] = `[${value.length} items: ask with fields]`;
    else if (value && typeof value === "object") out[key] = `[${Object.keys(value).length} entries: ask with fields]`;
  }
  return out;
}

// Full help for h3_narration (served by h3_guide topic narration, kept out of the tool list to save tokens).
const NARRATION_HELP = [
        "Narration as a separate voice-over track (Video step › Narration) for a narration-driven story: the narrator is NOT",
        "spoken by H3 but by a TTS engine in one narrator voice (IndicF5 for Hindi/Gujarati/other Indian languages, local",
        "service my\\indic-tts on :49430; Qwen3-TTS in the same service for English), then mixed over a take with the take's own sound",
        "dipped under each line. Actions: get (default: lines, voices, engine status, narrator lines in the prompts);",
        "pull (lines from the narrator's <d> lines in the prompts, with their timing); write {language, instructions?} (AI",
        "writes lines into the gaps between the characters' dialogue: for stories whose prompts have no narrator); save",
        "{voiceId?, engine?, speed?, duck?, gain?, lines?:[{id?, segment, at, text, language}]}; speak {ids?, force?} (TTS for",
        "lines that need audio; ~10 s a line on the GPU, slower while ComfyUI renders); mix {runId} (default newest finished",
        "take) -> mixed MP4 + narration-only WAV + SRT, with where each line landed; kit {runId} -> a folder for an outside editor",
        "(take, numbered line WAVs, SRT, placement.json with start times and volume points): for OpenReel, the owner drags the",
        "files into the project (its MCP cannot import local files), then place them with add_track / add_clip /",
        "add_audio_automation / import_srt from placement.json; strip (new ACTIVE prompt set without the",
        "narrator's lines, so the next render has no narrator: tell the owner to review it in the Prompts step);",
        "narrator_out (pull + strip in one: the active set's narrator lines become the track with timing and tone, and a new",
        "active set has none, on-screen mouths closed while the narration plays); script {runId?} -> the NARRATION SCRIPT",
        "(Markdown + JSON files: per line when to start in the video, max seconds before the next speech, text, tone, file",
        "name, plus the voice and how to hand the WAVs back): give it to any AI tool with TTS; upload_line {lineId, path}",
        "puts a WAV made outside (absolute path on this PC) on a line, then mix. Story flag narrationOutside (h3_update_story",
        "patch {narrationOutside: true}, or the checkbox on the Gist step / Narration card): H3 must not speak the",
        "narrator; h3_run_step prompts then runs narrator_out by itself, and a render whose prompts still have narrator",
        "lines is refused. translate {language, instructions?, runId?}: ALL lines into another language in ONE AI call",
        "(the whole narration as one text, each line within its time, tone and timing kept); the lines then need speak;",
        "undo_translation puts the previous lines back. review_report {runId?, includeFixed?}: the owner's review of a",
        "MIXED video (Narration card, under the mix: problems by time with the narration line, section-N check ids and a",
        "note) as a fix report: which line, what is wrong, how to fix it (save / speak force / mix again; N1-N2 are",
        "video fixes); read it before fixing a narration the owner reviewed, and fix only what is listed. Voices:",
        "voices lists the library; add_voice {name, language, text?, sample:\"S3\"} or {…, runId, start, end} makes one from",
        "a voice sample or seconds of a take (text = what it says; Whisper writes it when missing). Ask the owner which",
        "narrator voice to use when the library has none or several.",
      ].join(" ");

// h3_guide: one topic, or one section of it (split at "## " headings), from the shared handoff docs.
const HANDOFFS = path.resolve(process.cwd(), "..", "ai-handoffs");
const GUIDE_FILES: Record<string, string> = {
  start: path.join(HANDOFFS, "START-HERE.md"),
  lessons: path.join(process.cwd(), "prompts", "h3-production-lessons.md"),
  checklist: path.join(HANDOFFS, "AI-CHECKLIST-video-review.md"),
  pipeline: path.join(HANDOFFS, "AI-HANDOFF-story-to-video-pipeline.md"),
};

export function guideText(topic: string, section = ""): string {
  const text = topic === "narration" ? NARRATION_HELP : (() => {
    const file = GUIDE_FILES[topic];
    if (!file) throw new Error(`Unknown topic ${topic}: use start, lessons, narration, checklist or pipeline.`);
    return fs.readFileSync(file, "utf8");
  })();
  const parts = text.split(/\n(?=## )/);
  if (!section) {
    if (text.length < 6000) return text;
    return [`${topic}: ${parts.length} sections; ask with section (part of a heading):`, ...parts.map((p) => `- ${p.split("\n")[0].replace(/^#+\s*/, "")} (${Math.round(p.length / 4)} tokens)`)].join("\n");
  }
  const want = section.toLowerCase();
  const hits = parts.filter((p) => p.split("\n")[0].toLowerCase().includes(want));
  if (!hits.length) return `No section of ${topic} matches "${section}". Call without section for the list.`;
  return hits.join("\n\n");
}

export function h3Tools(api: Api): McpTool[] {
  const getStory = async (id: string) => ((await api(`/api/stories/${encodeURIComponent(id)}`)) as { story: Story }).story;

  // Saves only the changed fields, with the copy's updatedAt, like the page's persist().
  const save = async (before: Story, after: Partial<Story>, step?: StoryStep) => {
    const changes: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(after)) {
      if (JSON.stringify(value) !== JSON.stringify(before[key as keyof Story])) changes[key] = value ?? null;
    }
    changes.baseUpdatedAt = before.updatedAt;
    const data = (await api(`/api/stories/${before.id}`, { method: "PATCH", body: changes, storyId: before.id, step })) as { story: Story };
    return data.story;
  };

  // A new prompt set, made active (the page's saveRevision).
  const saveRevision = async (current: Story, segments: PromptSegment[], promptStyle?: PromptStyle, language?: string) => {
    const prior: PromptRevision[] = current.promptRevisions.length
      ? current.promptRevisions
      : current.segments.length
        ? [{ id: current.activeRevisionId || "1", createdAt: current.updatedAt, segments: current.segments }]
        : [];
    const revision: PromptRevision = {
      id: newId(),
      createdAt: new Date().toISOString(),
      segments,
      ...(promptStyle ? { promptStyle } : {}),
      ...(language ? { language } : {}),
    };
    return save(
      current,
      {
        segments,
        frames: current.frames.map((frame) => ({
          ...frame,
          duration: segments.find((segment) => segment.id === frame.id)?.duration ?? frame.duration,
        })),
        promptRevisions: [...prior, revision],
        activeRevisionId: revision.id,
        promptsReviewed: false,
        step: "prompts",
      },
      "prompts",
    );
  };

  const stepSummary = (story: Story) => ({
    id: story.id,
    code: story.code,
    title: story.title,
    step: story.step,
    url: `/stories/${story.code || story.id}/${story.step}`,
  });

  async function runStep(args: Record<string, unknown>) {
    const id = str(args, "id", true);
    const step = str(args, "step", true);
    const comment = str(args, "comment");
    const story = await getStory(id);
    const call = (path: string, body: unknown, costStep: StoryStep) => api(path, { body, storyId: id, step: costStep });

    if (step === "analyze") {
      const data = (await call("/api/analyze", { gist: story.gist, model: story.aiModel }, "gist")) as { analysis: Story["analysis"] };
      const saved = await save(story, { analysis: data.analysis, useOriginalGist: false }, "gist");
      const shorts = saved.analysis?.shorts;
      return {
        ...stepSummary(saved),
        analysis: saved.analysis,
        ...(shorts && shorts.count < 2
          ? { shortsWarning: `Only ${shorts.count} possible YouTube Short(s): run h3_run_step shorts and tell the owner how to get 3+.` }
          : {}),
      };
    }
    if (step === "shorts") {
      const input = shortsInput(story);
      const data = (await call("/api/shorts", { ...input, model: story.aiModel }, story.step)) as { shortsCheck: Story["shortsCheck"] };
      const saved = await save(story, { shortsCheck: data.shortsCheck }, story.step);
      const check = saved.shortsCheck;
      return {
        id: saved.id,
        code: saved.code,
        shortsCheck: check,
        verdict: !check ? "" : check.count === 0 ? "no Shorts" : check.count === 1 ? "only 1 Short" : `${check.count} Shorts`,
        next: check && check.count < 3
          ? "Show the owner the candidates, issues and suggestions (and shortsGist if any) before going on."
          : "Good Shorts potential: mention the candidates and their cut points to the owner.",
      };
    }
    if (step === "cast") {
      const data = (await call(
        "/api/cast",
        {
          model: story.aiModel,
          gist: effectiveGist(story),
          comment,
          previous: { characters: story.characters, location: story.location, ...placesOf(story) },
          analysis: story.analysis,
        },
        "cast",
      )) as { title?: string; characters?: Story["characters"]; location?: Story["location"]; moreLocations?: Story["moreLocations"]; props?: Story["props"] };
      const saved = await save(
        story,
        {
          title: aiTitle(story, data.title),
          characters: data.characters || [],
          ...(() => {
            const kept = keepPictures(story, data.location || story.location, data.moreLocations || []);
            return { location: kept.location, moreLocations: kept.moreLocations.length ? kept.moreLocations : undefined };
          })(),
          props: data.props?.length ? data.props : undefined,
          step: "cast",
        },
        "cast",
      );
      return { ...stepSummary(saved), characters: saved.characters, location: saved.location, moreLocations: saved.moreLocations, props: saved.props };
    }
    if (step === "image_prompt") {
      const data = (await call(
        "/api/image-prompt",
        {
          model: story.aiModel,
          gist: effectiveGist(story),
          title: story.title,
          characters: story.characters,
          location: story.location,
          analysis: story.analysis,
          noCast: story.storyType === "type-1",
        },
        "image",
      )) as { prompt?: string; negative?: string; layout?: string; aspectRatio?: string };
      const saved = await save(
        story,
        {
          imagePrompt: data.prompt || "",
          imageNegative: data.negative || "",
          imageLayout: data.layout || "",
          imageSettings: { ...story.imageSettings, aspectRatio: data.aspectRatio || story.imageSettings.aspectRatio },
          step: "image",
        },
        "image",
      );
      return { ...stepSummary(saved), imagePrompt: saved.imagePrompt, imageNegative: saved.imageNegative, imageLayout: saved.imageLayout, imageSettings: saved.imageSettings };
    }
    if (step === "frames") {
      const data = (await call(
        "/api/breakdown",
        {
          model: stepModel(story, "frames"),
          gist: effectiveGist(story),
          characters: story.characters,
          location: story.location,
          ...placesOf(story),
          layout: story.imageLayout,
          analysis: story.analysis,
          instructions: comment || story.frameInstructions,
        },
        "frames",
      )) as { title?: string; characters?: Story["characters"]; frames?: Story["frames"] };
      const saved = await save(
        story,
        {
          title: aiTitle(story, data.title),
          characters: data.characters || [],
          frames: data.frames || [],
          framesApproved: false,
          segments: [],
          step: "frames",
        },
        "frames",
      );
      return { ...stepSummary(saved), framesApproved: false, frames: saved.frames };
    }
    if (step === "frames_from_grid") {
      // The page's runGridFrames: one frame per panel (all cuts), and the character looks read from the panels.
      const grid = selectedGrid(story);
      if (!grid?.grid) throw new Error("The selected reference image is not a storyboard grid: run h3_set_storyboard first.");
      const data = (await call(
        "/api/grid/frames",
        {
          // It must see images: the .env default (blank model) may not, so blank means the tested vision model.
          model: str(args, "model") || stepModel(story, "frames") || GRID_VISION_MODEL,
          gist: effectiveGist(story),
          title: story.title,
          characters: story.characters,
          location: story.location,
          ...placesOf(story),
          analysis: story.analysis,
          image: { filename: grid.filename, subfolder: grid.subfolder, type: grid.type },
          rows: grid.grid.rows,
          cols: grid.grid.cols,
        },
        "frames",
      )) as { frames?: Story["frames"]; looks?: { id: string; look: string }[] };
      const looks = new Map((data.looks || []).map((item) => [item.id, item.look]));
      const saved = await save(
        story,
        {
          characters: story.characters.map((character) => (looks.has(character.id) ? { ...character, look: looks.get(character.id) as string } : character)),
          frames: data.frames || [],
          framesApproved: false,
          segments: [],
          step: "frames",
        },
        "frames",
      );
      return { ...stepSummary(saved), framesApproved: false, frames: saved.frames };
    }
    if (step === "prompts") {
      if (!story.selectedImageId && args.allowTextOnly !== true) {
        throw new Error(
          "No reference image is selected, so the prompts would be text-only (T2VA) and the video workflows need a reference image. Generate and select an image first (h3_generate_image), or pass allowTextOnly: true.",
        );
      }
      let current = story;
      // Writing prompts means the frames were accepted (the page asks to confirm this).
      if (!current.framesApproved && current.frames.length > 0) current = await save(current, { framesApproved: true }, "frames");
      let frames = current.frames;
      if (frames.length === 0) {
        frames = framesFromAnalysis(current.analysis);
        if (frames.length === 0) throw new Error("No frames and no analysis beats. Run analyze or frames first.");
        current = await save(current, { frames }, "frames");
      }
      const grid = selectedGrid(current)?.grid;
      const data = (await call(
        "/api/prompts",
        {
          model: stepModel(current, "prompts"),
          gist: effectiveGist(current),
          title: current.title,
          characters: current.characters,
          frames,
          reference: Boolean(current.selectedImageId),
          location: current.location,
          ...placesOf(current),
          layout: current.imageLayout,
          analysis: current.analysis,
          promptStyle: current.promptStyle,
          tips: current.h3Tips,
          grid: grid ? { rows: grid.rows, cols: grid.cols, feed: current.gridFeed } : null,
          narrationOutside: Boolean(current.narrationOutside),
        },
        "prompts",
      )) as { segments?: PromptSegment[] };
      const saved = await saveRevision(current, data.segments || [], current.selectedImageId ? current.promptStyle : undefined);
      // Narration added outside the video: the narrator's lines go to the narration track and out of the prompts.
      if (saved.narrationOutside) {
        const moved = (await api(`/api/stories/${saved.id}/narration`, { body: { action: "narrator_out" }, storyId: saved.id, step: "prompts" })) as {
          removed?: number;
          lines?: number;
          leftover?: string[];
        };
        const after = await getStory(saved.id);
        return {
          ...stepSummary(after),
          activeRevisionId: after.activeRevisionId,
          segments: after.segments,
          narrationOutside: moved.removed
            ? `${moved.lines} narrator line(s) moved to the narration track (h3_narration get / script); this prompt set has no narrator voice.${moved.leftover?.length ? ` Check: ${moved.leftover.join(" · ")}` : ""}`
            : "The prompts had no narrator lines (write them with h3_narration write).",
        };
      }
      return { ...stepSummary(saved), activeRevisionId: saved.activeRevisionId, segments: saved.segments };
    }
    if (step === "translate") {
      const language = str(args, "language", true);
      if (story.segments.length === 0) throw new Error("This story has no prompts to translate.");
      const data = (await call(
        "/api/prompts/translate",
        { model: stepModel(story, "prompts"), language, segments: story.segments, context: effectiveGist(story) },
        "prompts",
      )) as { segments?: PromptSegment[]; lines?: number };
      if (!data.lines) throw new Error("These prompts have no spoken lines to translate.");
      const saved = await saveRevision(story, data.segments || [], activePromptStyle(story), language);
      return { ...stepSummary(saved), language, activeRevisionId: saved.activeRevisionId, segments: saved.segments };
    }
    throw new Error(`Unknown step: ${step}`);
  }

  // "3-6", "4", "3-", "-4" or "all" -> the Only segments range (onlyFrom, onlyFirst; 0 = open end).
  function parseRange(text: string): { onlyFrom: number; onlyFirst: number } {
    const t = text.trim().toLowerCase();
    if (!t || t === "all") return { onlyFrom: 0, onlyFirst: 0 };
    const m = t.match(/^(\d*)\s*(-?)\s*(\d*)$/);
    if (!m || (!m[1] && !m[3])) throw new Error(`Bad segment range "${text}": use 3-6, 4, 3- or -4.`);
    const from = Number(m[1]) || 0;
    const to = m[2] ? Number(m[3]) || 0 : from;
    return { onlyFrom: from, onlyFirst: to };
  }

  // A finished video's file: the app URL, and the path on disk when COMFYUI_OUTPUT_DIR is set.
  function videoFile(video: VideoRun["video"]) {
    if (!video) return null;
    const query = new URLSearchParams({ filename: video.filename, subfolder: video.subfolder, type: video.type });
    const root = process.env.COMFYUI_OUTPUT_DIR;
    return {
      ...video,
      url: `http://localhost:38217/api/image/view?${query}`,
      ...(root && video.type === "output" ? { path: path.join(root, video.subfolder, video.filename) } : {}),
    };
  }

  const runSummary = (run: VideoRun) => ({
    runId: run.id,
    status: run.status,
    segmentsDone: run.segmentsDone,
    segmentCount: run.segmentCount,
    engine: run.engine,
    quality: run.twoPass && !run.devMode ? `FULL 2-pass ${run.twoPass}` : run.ultraFast ? "ultra fast" : takeQuality(run),
    seed: run.seed,
    createdAt: run.createdAt,
    ...(run.runningSince ? { runningSince: run.runningSince } : {}),
    ...(run.finishedAt ? { finishedAt: run.finishedAt } : {}),
    ...(run.error ? { error: run.error } : {}),
    ...(run.video ? { video: videoFile(run.video) } : {}),
    ...(run.autoFinish ? { autoFinish: run.autoFinish } : {}),
    ...(run.finish
      ? {
          finish: {
            size: run.finish.size,
            status: run.finish.status,
            width: run.finish.width,
            height: run.finish.height,
            ...(run.finish.segments ? { segmentsDone: run.finish.segmentsDone || 0, segments: run.finish.segments } : {}),
            ...(run.finish.error ? { error: run.finish.error } : {}),
            ...(run.finish.video ? { video: videoFile(run.finish.video) } : {}),
          },
        }
      : {}),
  });

  // "DEV + Open-H3 Regenerate": queues the 720p (or 720p + RTX VSR 1080p) finish of a take that is done and was queued with autoFinish.
  async function startAutoFinish(id: string, run: VideoRun) {
    const data = (await api(`/api/video/finish`, {
      method: "POST",
      body: { storyId: id, runId: run.id, video: run.video, size: run.autoFinish || "720p" },
    })) as { promptId: string; promptIds?: string[]; width: number; height: number; refined?: number[]; reused?: number[] };
    const finish: VideoFinish = {
      promptId: data.promptId,
      ...(data.promptIds ? { promptIds: data.promptIds, segments: data.promptIds.length, segmentsDone: 0 } : {}),
      ...(data.refined ? { refined: data.refined } : {}),
      ...(data.reused ? { reused: data.reused } : {}),
      size: run.autoFinish || "720p",
      width: data.width,
      height: data.height,
      status: "queued",
      queuePosition: 0,
      video: null,
      startedAt: new Date().toISOString(),
    };
    const story = await getStory(id);
    await save(story, { videos: story.videos.map((item) => (item.id === run.id ? { ...item, finish } : item)) }, "video");
  }

  // Reads a running finish's state (one job or one per segment) and saves it on the take.
  async function refreshFinish(id: string, run: VideoRun) {
    const finish = run.finish;
    if (!finish || (finish.status !== "queued" && finish.status !== "running")) return;
    const query = finish.promptIds?.length
      ? new URLSearchParams({ storyId: id, runId: run.id, size: finish.size, promptIds: finish.promptIds.join(",") })
      : new URLSearchParams({ promptId: finish.promptId });
    const data = (await api(`/api/video/finish/status?${query}`)) as {
      status: VideoFinish["status"] | "unknown";
      queuePosition?: number;
      segmentsDone?: number;
      video?: VideoFinish["video"];
      error?: string;
    };
    if (data.status === "unknown") return;
    const ended = data.status !== "queued" && data.status !== "running";
    const next: VideoFinish = {
      ...finish,
      status: data.status,
      queuePosition: data.queuePosition || 0,
      ...(typeof data.segmentsDone === "number" ? { segmentsDone: data.segmentsDone } : {}),
      ...(data.status === "running" && !finish.runningSince ? { runningSince: new Date().toISOString() } : {}),
      ...(ended ? { video: data.video || null, error: data.error || "", finishedAt: new Date().toISOString() } : {}),
    };
    if (JSON.stringify(next) === JSON.stringify(finish)) return;
    const story = await getStory(id);
    await save(story, { videos: story.videos.map((item) => (item.id === run.id ? { ...item, finish: next } : item)) }, "video");
  }

  // A storyboard grid from local PNG files, stored and selected the way the Image tab's grid upload does it.
  async function setStoryboard(args: Record<string, unknown>) {
    const story = await getStory(str(args, "id", true));
    const rows = Math.round(Number(args.rows));
    const cols = Math.round(Number(args.cols));
    const panels = Array.isArray(args.panels) ? (args.panels as unknown[]).map(String) : [];
    if (!(rows >= 1 && cols >= 1 && rows <= 4 && cols <= 4 && rows * cols >= 2)) throw new Error("rows and cols must be 1-4 each, with at least 2 panels.");
    if (panels.length !== rows * cols) throw new Error(`A ${rows}x${cols} grid needs ${rows * cols} panels; got ${panels.length}.`);
    const feed = str(args, "feed") || "panels";
    if (feed !== "panels" && feed !== "whole") throw new Error("feed is panels or whole.");
    const read = (file: string) => {
      const bytes = fs.readFileSync(file);
      const size = pngSize(bytes);
      if (!size) throw new Error(`${file} is not a PNG.`);
      return { bytes, ...size };
    };
    const gridFile = read(str(args, "grid", true));
    const panelFiles = panels.map(read);
    const first = panelFiles[0];
    if (panelFiles.some((p) => p.width !== first.width || p.height !== first.height)) throw new Error("The panels are not all the same size.");
    const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
    const upload = async (bytes: Buffer, suffix: string) => {
      const form = new FormData();
      form.append("storyId", story.id);
      form.append("image", new Blob([new Uint8Array(bytes)], { type: "image/png" }), "upload.png");
      form.append("stamp", stamp);
      if (suffix) form.append("suffix", suffix);
      return ((await api("/api/image/upload", { form, storyId: story.id, step: "image" })) as { image: { filename: string; subfolder: string; type: string } }).image;
    };
    const stored = await upload(gridFile.bytes, "");
    const storedPanels = [];
    for (const [index, panel] of panelFiles.entries()) storedPanels.push(await upload(panel.bytes, `_p${index + 1}`));
    const image: ReferenceImage = {
      id: newId(),
      filename: stored.filename,
      subfolder: stored.subfolder,
      type: stored.type,
      prompt: "",
      seed: 0,
      aspectRatio: nearestAspectRatio(gridFile.width, gridFile.height),
      megapixels: Math.round((gridFile.width * gridFile.height) / 10_000) / 100,
      createdAt: new Date().toISOString(),
      source: "upload",
      originalName: path.basename(str(args, "grid")),
      grid: { rows, cols, panelAspectRatio: nearestAspectRatio(first.width, first.height), panels: storedPanels },
    };
    const current = await getStory(story.id);
    const longTake = current.videoSettings.engine === "long-take";
    const saved = await save(
      current,
      {
        referenceImages: [image, ...current.referenceImages],
        selectedImageId: image.id,
        gridFeed: feed,
        ...(longTake ? { videoSettings: { ...current.videoSettings, engine: "veda-turbo" as const } } : {}),
        step: "image",
      },
      "image",
    );
    return {
      ...stepSummary(saved),
      imageId: image.id,
      rows,
      cols,
      panelAspectRatio: image.grid!.panelAspectRatio,
      feed,
      ...(longTake ? { note: "Video engine switched from long-take to veda-turbo (grids need a ref2va workflow)." } : {}),
      next: "h3_run_step frames_from_grid, then prompts, then h3_start_video.",
    };
  }

  async function startVideo(args: Record<string, unknown>) {
    let story = await getStory(str(args, "id", true));
    if (story.segments.length === 0) throw new Error("This story has no prompts yet: run h3_run_step prompts first.");
    const settings: Partial<Story["videoSettings"]> = { ...((args.settings as Partial<Story["videoSettings"]>) || {}) };
    for (const key of ["engine", "devMode", "ultraFast", "devPlus", "devTwoPass", "devUpscale", "twoPass", "seed", "sampler", "scheduler"] as const) {
      if (args[key] !== undefined) (settings as Record<string, unknown>)[key] = args[key];
    }
    if (typeof args.segments === "string") Object.assign(settings, parseRange(args.segments));
    // Saved on the story like the Generate video box (the page keeps its settings), unless only for this run.
    if (args.onlyThisRun !== true && Object.keys(settings).length) {
      story = await save(story, { videoSettings: { ...story.videoSettings, ...settings } }, "video");
    }
    // aspectRatio: a video shape other than the picture's for this take only (e.g. a portrait Short from landscape
    // panels: they are references, not first frames). Exact names from IMAGE_ASPECT_RATIOS or just "9:16".
    const shape = typeof args.aspectRatio === "string" ? args.aspectRatio.trim() : "";
    const aspectRatio = shape ? IMAGE_ASPECT_RATIOS.find((name) => name === shape || name.split(" ")[0] === shape) : undefined;
    if (shape && !aspectRatio) throw new Error(`Unknown aspectRatio ${shape}: use one of ${IMAGE_ASPECT_RATIOS.join(", ")}.`);
    const plan = await planVideo(story, args.onlyThisRun === true ? settings : {}, async (ref) => {
      try {
        return await getStory(ref.storyId);
      } catch {
        throw new Error(`Could not load #${ref.code}.`);
      }
    }, aspectRatio);
    const data = (await api("/api/video", { body: plan.body, storyId: story.id, step: "video" })) as Parameters<typeof videoRunRecord>[2];
    const run = videoRunRecord(plan, story, data);
    const latest = await getStory(story.id);
    await save(latest, { videos: [run, ...latest.videos], step: "video" }, "video");
    return {
      ...runSummary(run),
      story: { id: story.id, code: story.code, title: story.title, url: `http://localhost:38217/stories/${story.code || story.id}/video` },
      next: `Follow it with h3_video_status {id, runId: "${run.id}", wait: up to 1800} until status is done.`,
    };
  }

  // Re-renders some segments of a finished take (and the ones continuing from them), reusing every other segment.
  async function rerenderSegments(args: Record<string, unknown>) {
    const story = await getStory(str(args, "id", true));
    const runId = str(args, "runId", true);
    const base = runId === "latest-full" ? latestFullTake(story) : story.videos.find((run) => run.id === runId);
    if (!base) throw new Error(runId === "latest-full" ? "This story has no Latest FULL take (a finished FULL take of the whole story)." : `No take ${runId} on this story.`);
    const numbers = str(args, "segments", true)
      .split(",")
      .flatMap((part) => {
        const [from, to] = part.trim().split("-").map((value) => Math.round(Number(value)));
        if (!from) return [];
        const last = to || from;
        return Array.from({ length: Math.max(0, last - from + 1) }, (_, index) => from + index);
      });
    const seed = typeof args.seed === "number" ? args.seed : Math.floor(Math.random() * 1e15);
    const { plan, ranges, rerendered } = await planRerender(story, base, numbers, seed, async (ref) => getStory(ref.storyId));
    const data = (await api("/api/video", { body: plan.body, storyId: story.id, step: "video" })) as Parameters<typeof videoRunRecord>[2];
    const run: VideoRun = { ...videoRunRecord(plan, story, data), basedOn: { runId: base.id }, rerendered };
    const latest = await getStory(story.id);
    await save(latest, { videos: [run, ...latest.videos], step: "video" }, "video");
    return {
      ...runSummary(run),
      basedOn: base.id,
      rerendered,
      jobs: ranges.map((range) => (range.count > 1 ? `${range.start}-${range.start + range.count - 1}` : String(range.start))),
      next: `Follow it with h3_video_status {id, runId: "${run.id}", wait} until done: the take is the whole video, with these segments new. Its segment files are video_<segment - 1>_1.mp4 in ComfyUI output/easy_media/projects/${run.project}.`,
    };
  }

  // A fixed storyboard panel (e.g. from ssp_fix_scenes): becomes the picture of every segment that plays that panel
  // (segmentImages, like "Pick from grid" on the Prompts step); with runId, those segments are re-rendered at once.
  async function replacePanels(args: Record<string, unknown>) {
    const story = await getStory(str(args, "id", true));
    const panels = (args.panels && typeof args.panels === "object" ? args.panels : {}) as Record<string, string>;
    const entries = Object.entries(panels).map(([n, file]) => [Math.round(Number(n)), String(file)] as const);
    if (!entries.length || entries.some(([n]) => !(n >= 1))) throw new Error('panels is {"<panel number>": "<png path>", ...}.');
    const images = { ...(story.segmentImages || {}) };
    const noReference = new Set(story.noReference || []);
    const touched: number[] = [];
    for (const [n, file] of entries) {
      const bytes = fs.readFileSync(file);
      if (!pngSize(bytes)) throw new Error(`${file} is not a PNG.`);
      const numbers = story.frames.map((frame, index) => (frame.panel === n ? index : -1)).filter((index) => index >= 0 && story.segments[index]);
      if (!numbers.length) throw new Error(`No segment plays panel ${n}.`);
      for (const index of numbers) {
        const segment = story.segments[index];
        const form = new FormData();
        form.append("storyId", story.id);
        form.append("image", new Blob([new Uint8Array(bytes)], { type: "image/png" }), "upload.png");
        form.append("suffix", `_s${index + 1}`);
        const { image } = (await api("/api/image/upload", { form, storyId: story.id, step: "prompts" })) as { image: { filename: string; subfolder: string; type: string } };
        images[segment.id] = { ...image, originalName: path.basename(file) };
        noReference.delete(segment.id);
        touched.push(index + 1);
      }
    }
    const latest = await getStory(story.id);
    await save(latest, { segmentImages: images, noReference: [...noReference] }, "prompts");
    const segments = [...new Set(touched)].sort((a, b) => a - b);
    const runId = str(args, "runId");
    if (!runId) return { segments, next: `h3_rerender_segments {id, runId, segments:"${segments.join(",")}"}` };
    return { segments, rerender: await rerenderSegments({ id: story.id, runId, segments: segments.join(","), ...(typeof args.seed === "number" ? { seed: args.seed } : {}) }) };
  }

  // Pictures of the story's places (the Image tab's Location pictures): add PNGs to a place (L1 = main location,
  // L2… = more locations), name their views, remove some, or make a new place from them.
  async function locationPictures(args: Record<string, unknown>) {
    const story = await getStory(str(args, "id", true));
    const create = str(args, "create");
    const key = create ? "" : (str(args, "location") || "L1").toUpperCase();
    const more = [...(story.moreLocations ?? [])];
    let place: StoryLocation;
    if (create) place = { id: `L${more.length + 2}`, name: create, description: str(args, "description"), generated: false };
    else if (key === "L1") place = story.location;
    else {
      const at = Number(key.slice(1)) - 2;
      if (!/^L\d+$/.test(key) || !more[at]) throw new Error(`No location ${key}: the story has L1${more.map((_, i) => `, L${i + 2}`).join("")} (create: "<name>" makes a new one).`);
      place = more[at];
    }
    const remove = new Set(Array.isArray(args.remove) ? (args.remove as string[]).map(String) : []);
    const images: LocationImage[] = (place.images ?? []).filter((image) => !remove.has(image.filename));
    const files = Array.isArray(args.files) ? (args.files as string[]).map(String) : [];
    const views = Array.isArray(args.views) ? (args.views as string[]).map(String) : [];
    for (const [index, file] of files.entries()) {
      const bytes = fs.readFileSync(file);
      if (!pngSize(bytes)) throw new Error(`${file} is not a PNG (convert it first).`);
      const form = new FormData();
      form.append("storyId", story.id);
      form.append("image", new Blob([new Uint8Array(bytes)], { type: "image/png" }), "upload.png");
      form.append("suffix", `_l${Math.random().toString(36).slice(2, 8)}`);
      const { image } = (await api("/api/image/upload", { form, storyId: story.id, step: "image" })) as { image: LocationImage };
      const view = views[index] || (images.length === 0 ? "master" : "");
      images.push({ ...image, originalName: path.basename(file), ...(view ? { view } : {}) });
    }
    const next: StoryLocation = { ...place, images: images.length ? images : undefined };
    const latest = await getStory(story.id);
    const patch = create
      ? { moreLocations: [...(latest.moreLocations ?? []), next] }
      : key === "L1"
        ? { location: { ...latest.location, images: next.images } }
        : { moreLocations: (latest.moreLocations ?? []).map((item, at) => (at === Number(key.slice(1)) - 2 ? { ...item, images: next.images } : item)) };
    const saved = await save(latest, patch, "image");
    return {
      locations: allLocations(saved).map(({ id, name, images: pictures }) => ({ id, name, pictures: (pictures ?? []).map((image) => ({ filename: image.filename, view: image.view })) })),
      next: "h3_segment_picture {id, segment, picture: \"L2:reverse\"} makes a segment start from one of them.",
    };
  }

  // A segment's picture from the story's own pictures (the Prompts tab's picture picker): "L2" / "L2:<view>" (a place's
  // picture), "panel:3", "ref:2" (reference image 2), or "none" to go back to its panel / the reference image.
  async function segmentPicture(args: Record<string, unknown>) {
    const story = await getStory(str(args, "id", true));
    const which = str(args, "segment", true);
    const index = /^\d+$/.test(which) ? Number(which) - 1 : story.segments.findIndex((segment) => segment.id === which);
    const segment = story.segments[index];
    if (!segment) throw new Error(`No segment ${which} (1-${story.segments.length} or a segment id).`);
    const pick = str(args, "picture", true).trim();
    const images = { ...(story.segmentImages || {}) };
    if (pick === "none") {
      delete images[segment.id];
      await save(await getStory(story.id), { segmentImages: images }, "prompts");
      return { segment: index + 1, picture: "its panel / the reference image" };
    }
    let chosen: { filename: string; subfolder: string; type: string; originalName: string } | null = null;
    const place = /^(L\d+)(?::(.+))?$/i.exec(pick);
    const panel = /^panel:(\d+)$/i.exec(pick);
    const ref = /^ref:(\d+)$/i.exec(pick);
    if (place) {
      const found = allLocations(story).find((item) => item.id === place[1].toUpperCase());
      const list = found?.images ?? [];
      const image = place[2] ? list.find((item) => item.view === place[2]) : list.find((item) => item.view === "master") ?? list[0];
      if (!found || !image) throw new Error(`${pick}: no such place picture. Place pictures: ${allLocations(story).map((item) => `${item.id} [${(item.images ?? []).map((x) => x.view || "?").join(", ")}]`).join("; ")}.`);
      chosen = { filename: image.filename, subfolder: image.subfolder, type: image.type, originalName: `${found.id} · ${found.name}${image.view ? ` · ${image.view}` : ""}` };
    } else if (panel) {
      const grid = story.referenceImages.find((item) => item.id === story.selectedImageId)?.grid ?? story.referenceImages.find((item) => item.grid)?.grid;
      const cell = grid?.panels[Number(panel[1]) - 1];
      if (!cell) throw new Error(`${pick}: the storyboard has ${grid?.panels.length ?? 0} panels.`);
      chosen = { ...cell, originalName: `Panel ${panel[1]}` };
    } else if (ref) {
      const image = story.referenceImages[Number(ref[1]) - 1];
      if (!image) throw new Error(`${pick}: the story has ${story.referenceImages.length} reference images.`);
      chosen = { filename: image.filename, subfolder: image.subfolder, type: image.type, originalName: image.originalName || `Reference image ${ref[1]}` };
    } else throw new Error('picture is "L2", "L2:<view>", "panel:<n>", "ref:<n>" or "none".');
    images[segment.id] = chosen;
    const latest = await getStory(story.id);
    await save(latest, { segmentImages: images, noReference: (latest.noReference || []).filter((id) => id !== segment.id) }, "prompts");
    return { segment: index + 1, picture: chosen.originalName, next: "Render or re-render that segment (h3_rerender_segments) to use it." };
  }

  // Continues a stopped or failed take from its first missing segment; the finished ones are reused (Resume).
  async function resumeVideo(args: Record<string, unknown>) {
    const story = await getStory(str(args, "id", true));
    const runId = str(args, "runId", true);
    const base = story.videos.find((run) => run.id === runId);
    if (!base) throw new Error(`No take ${runId} on this story.`);
    const stored = Number(
      ((await api(`/api/video/stored?storyId=${encodeURIComponent(story.id)}&runId=${encodeURIComponent(runId)}`)) as { stored?: number }).stored,
    ) || 0;
    const { plan, rerendered, from } = await planResume(story, base, stored, async (ref) => getStory(ref.storyId));
    const data = (await api("/api/video", { body: plan.body, storyId: story.id, step: "video" })) as Parameters<typeof videoRunRecord>[2];
    const run: VideoRun = { ...videoRunRecord(plan, story, data), basedOn: { runId: base.id, resumed: true }, rerendered };
    const latest = await getStory(story.id);
    await save(latest, { videos: [run, ...latest.videos], step: "video" }, "video");
    return {
      ...runSummary(run),
      resumedFrom: base.id,
      reused: `segments 1-${from - 1}`,
      rendering: from === base.segmentCount ? `segment ${from}` : `segments ${from}-${base.segmentCount}`,
      ...(base.revisionId !== story.activeRevisionId ? { note: "The prompts changed since the stopped take: the resumed segments use the current prompt set." } : {}),
      next: `Follow it with h3_video_status {id, runId: "${run.id}", wait} until done: the take is the whole video.`,
    };
  }

  // Reads ComfyUI's state for the story's queued / running takes (or one take) and saves it, like the open page's poll.
  async function refreshRuns(id: string, runId: string) {
    let story = await getStory(id);
    const targets = story.videos.filter((run) => (runId ? run.id === runId : run.status === "queued" || run.status === "running"));
    if (runId && targets.length === 0) throw new Error(`No take ${runId} on this story.`);
    const changes = new Map<string, Partial<VideoRun>>();
    const queue = new Map<string, number>();
    for (const run of targets) {
      if (run.status !== "queued" && run.status !== "running") continue;
      try {
        const data = (await api(`/api/video/status?${videoStatusQuery(run)}`)) as VideoStatus;
        if (data.queuePosition) queue.set(run.id, data.queuePosition);
        const change = videoRunChanges(run, data);
        if (change) changes.set(run.id, change);
      } catch {
        // ComfyUI briefly unreachable: keep what is saved.
      }
    }
    if (changes.size) {
      story = await getStory(id);
      story = await save(story, { videos: story.videos.map((run) => (changes.has(run.id) ? { ...run, ...changes.get(run.id) } : run)) }, "video");
    }
    // Finishes: start the ticked 720p finish of takes that just got done; read the progress of running ones.
    let finishChanged = false;
    for (const run of story.videos) {
      const wanted = runId ? run.id === runId : changes.has(run.id) || run.finish?.status === "queued" || run.finish?.status === "running";
      if (!wanted) continue;
      try {
        if (run.status === "done" && run.video && run.autoFinish && !run.finish) {
          await startAutoFinish(id, run);
          finishChanged = true;
        } else if (run.finish?.status === "queued" || run.finish?.status === "running") {
          await refreshFinish(id, run);
          finishChanged = true;
        }
      } catch {
        // ComfyUI or the app briefly unreachable: the next status reading tries again.
      }
    }
    if (finishChanged) story = await getStory(id);
    const ids = new Set(targets.map((run) => run.id));
    return story.videos
      .filter((run) => ids.has(run.id))
      .map((run) => ({ ...runSummary(run), ...(queue.get(run.id) ? { queuePosition: queue.get(run.id) } : {}) }));
  }

  async function videoStatus(args: Record<string, unknown>) {
    const id = str(args, "id", true);
    const runId = str(args, "runId");
    const waitMs = Math.min(Math.max(0, Number(args.wait) || 0), 1800) * 1000;
    const until = Date.now() + waitMs;
    for (;;) {
      const runs = await refreshRuns(id, runId);
      const active = runs.some((run) => run.status === "queued" || run.status === "running");
      if (!active || Date.now() >= until) {
        if (runs.length === 0) {
          // Without runId only active takes are checked: show the newest take too, so a job that just ended (or was
          // saved over) is not mistaken for nothing.
          const newest = (await getStory(id)).videos[0];
          return {
            runs,
            ...(newest ? { newestTake: runSummary(newest) } : {}),
            note: "No take is queued or running on this story. newestTake is the latest take; pass runId to follow a specific one (recommended).",
          };
        }
        return { runs, ...(active ? { note: "Still rendering: call again (wait) to keep following it." } : {}) };
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(10_000, Math.max(1000, until - Date.now()))));
    }
  }

  // Auto voice for one project card: the first mid-to-long line the character speaks alone (findVoiceLine) is rendered
  // ULTRA FAST as a one-segment take, its voice is cut out (music removed, loudness matched) and set as the card's voice,
  // which relays it to the project's stories; the throwaway take and its output file are deleted. The job's progress is
  // kept on the project (voiceJobs) for the page. dryRun: only says which line it would use.
  async function projectVoice(args: Record<string, unknown>) {
    const projectId = str(args, "projectId", true);
    const cardId = str(args, "cardId", true).toUpperCase();
    const project = await readProject(projectId);
    if (!project) throw new Error("Project not found.");
    const card = (project.characters || []).find((item) => item.id === cardId);
    if (!card) throw new Error(`The project has no card ${cardId}.`);
    const stories = (await readAllStories()).filter((story) => story.projectId === projectId);
    const line = findVoiceLine(stories, card);
    if (args.dryRun === true) return { card: `${card.id} ${card.name}`, line, hasVoice: Boolean(project.voices?.[cardId]) };
    const fail = async (message: string) => {
      await setProjectVoiceJob(projectId, cardId, { status: "error", error: message });
      throw new Error(message);
    };
    if (!line) return fail(`No segment where ${card.name} (${card.id}) speaks alone on screen: give the voice by upload or from the Segment studio.`);
    await setProjectVoiceJob(projectId, cardId, {
      status: "queued", storyId: line.storyId, code: line.code, segment: line.segment, line: line.text.slice(0, 200),
      runId: undefined, error: undefined, startedAt: new Date().toISOString(),
    });
    try {
      const story = await getStory(line.storyId);
      const settings: Partial<Story["videoSettings"]> = {
        devMode: true, ultraFast: true, devPlus: false, devTwoPass: false, twoPass: "",
        onlyFrom: line.segment, onlyFirst: line.segment, continueInto: undefined, startFrom: undefined,
        keepTakeSegments: false, notifySound: false, autoPlay: false, autoPlayPip: false,
        seedsFromTake: undefined, firstPassFromTake: undefined,
      };
      const plan = await planVideo(story, settings, async (ref) => getStory(ref.storyId));
      const data = (await api("/api/video", { body: plan.body, storyId: story.id, step: "video" })) as Parameters<typeof videoRunRecord>[2];
      const run = { ...videoRunRecord(plan, story, data), note: `Auto voice for ${card.id} ${card.name} (deleted when the voice is made)` } as VideoRun;
      const latest = await getStory(story.id);
      await save(latest, { videos: [run, ...latest.videos] }, "video");
      await setProjectVoiceJob(projectId, cardId, { status: "rendering", runId: run.id });
      // Ultra fast is about a minute per segment; wait up to an hour for the queue ahead of it.
      const until = Date.now() + 60 * 60 * 1000;
      let done: VideoRun | undefined;
      for (;;) {
        await refreshRuns(story.id, run.id);
        done = (await getStory(story.id)).videos.find((item) => item.id === run.id);
        if (!done || done.status === "done" || done.status === "error" || done.status === "cancelled" || Date.now() > until) break;
        await new Promise((resolve) => setTimeout(resolve, 10_000));
      }
      if (!done || done.status !== "done" || !done.video) return fail(`The ultra fast take ${done?.status === "error" ? `failed: ${done.error || ""}` : done?.status || "is missing"}.`);
      await setProjectVoiceJob(projectId, cardId, { status: "extracting" });
      const seconds = Math.min(15, (done.durations || []).reduce((sum, value) => sum + value, 0) || 15);
      const made = (await api("/api/voices", {
        body: {
          storyId: `project-${projectId}`, characterId: cardId, separate: true,
          source: `auto: #${line.code} seg ${line.segment} ultra · "${line.text.slice(0, 60)}"`,
          take: { video: done.video }, ranges: [{ start: 0, end: seconds }],
        },
      })) as { sample: unknown };
      await api(`/api/projects/${encodeURIComponent(projectId)}`, { method: "PATCH", body: { voice: { characterId: cardId, sample: made.sample } } });
      // The throwaway take: off the story, and its output file deleted (the voice sample is its own file).
      const after = await getStory(story.id);
      await save(after, { videos: after.videos.filter((item) => item.id !== run.id) }, "video");
      const root = process.env.COMFYUI_OUTPUT_DIR;
      if (root && done.video.type === "output" && !done.video.subfolder.includes("..")) {
        fs.rmSync(path.join(root, done.video.subfolder, done.video.filename), { force: true });
      }
      await setProjectVoiceJob(projectId, cardId, { status: "done" });
      return { card: `${card.id} ${card.name}`, line, sample: made.sample };
    } catch (error) {
      return fail(error instanceof Error ? error.message.slice(0, 400) : "The auto voice failed.");
    }
  }

  async function cancelVideo(args: Record<string, unknown>) {
    const id = str(args, "id", true);
    const runId = str(args, "runId", true);
    const story = await getStory(id);
    const run = story.videos.find((item) => item.id === runId);
    if (!run) throw new Error(`No take ${runId} on this story.`);
    if (args.keepGoing === true) {
      await api(`/api/video/stop-after?runId=${encodeURIComponent(runId)}`, { method: "DELETE" });
      return { runId, note: "The stop after a segment is cancelled: the take renders to the end." };
    }
    if (args.afterSegment !== undefined && args.afterSegment !== false) {
      const after = typeof args.afterSegment === "number" ? args.afterSegment : undefined;
      const data = (await api("/api/video/stop-after", { body: { storyId: story.id, runId, after } })) as { after: number; done: number };
      return {
        runId,
        stopsAfterSegment: data.after,
        segmentsDone: data.done,
        note: `ComfyUI stops this take as soon as segment ${data.after} is written (the server watches it). Resume it later with h3_resume_video from segment ${data.after + 1}.`,
      };
    }
    const data = (await api("/api/video/cancel", { body: { promptIds: run.promptIds || [run.promptId] } })) as { result?: string };
    if (data.result === "not-found") return { note: "ComfyUI no longer has this job (it may have just finished); check h3_video_status." };
    const latest = await getStory(id);
    await save(latest, {
      videos: latest.videos.map((item) =>
        item.id === runId ? { ...item, status: "cancelled", error: "", finishedAt: new Date().toISOString() } : item,
      ),
    }, "video");
    return { runId, status: "cancelled" };
  }

  const tools: McpTool[] = [
    {
      name: "h3_guide",
      description: "Returns one section of the pipeline guides, so you read only what you need. topic: start (read first, short), lessons (H3 prompt lessons), narration, checklist (video review checklist), pipeline (full handoff). Without section: the section list of that topic.",
      inputSchema: {
        type: "object",
        properties: {
          topic: { type: "string", enum: ["start", "lessons", "narration", "checklist", "pipeline"] },
          section: { type: "string", description: "Part of a section heading, e.g. \"Shorts\" or \"B\"." },
        },
        required: ["topic"],
      },
      run: async (args) => guideText(str(args, "topic", true), str(args, "section")),
    },
    {
      name: "h3_api_catalog",
      description:
        "Lists every HTTP endpoint of the H3 Story Prompt Workshop with what it takes, for use with h3_api (video renders, comparisons, joins, bridges, video files, projects…). Read this before calling h3_api.",
      inputSchema: { type: "object", properties: {} },
      run: async () => CATALOG,
    },
    {
      name: "h3_api",
      description:
        "Calls any H3 Workshop endpoint (see h3_api_catalog) and returns its JSON. Pass storyId (and step) for AI calls so their cost is counted on the story. Prefer the dedicated tools for the story steps: they also save the result into the story.",
      inputSchema: {
        type: "object",
        properties: {
          method: { type: "string", enum: ["GET", "POST", "PATCH", "PUT", "DELETE"], description: "Default GET, or POST when a body is given." },
          path: { type: "string", description: "e.g. /api/stories/<id>/cost or /api/video/status?promptId=…" },
          body: { type: "object", description: "JSON body." },
          storyId: { type: "string", description: "Sent as X-Story-Id (AI cost tracking)." },
          step: { type: "string", enum: ["gist", "cast", "image", "frames", "prompts", "export", "review", "video"], description: "Sent as X-Story-Step." },
        },
        required: ["path"],
      },
      run: async (args) =>
        api(str(args, "path", true), {
          method: str(args, "method") || undefined,
          body: args.body,
          storyId: str(args, "storyId") || undefined,
          step: (str(args, "step") || undefined) as StoryStep | undefined,
        }),
    },
    {
      name: "h3_list_projects",
      description: "Lists the projects (groups of stories) with their ids.",
      inputSchema: { type: "object", properties: {} },
      run: async () => api("/api/projects"),
    },
    {
      name: "h3_list_stories",
      description: "Lists stories, newest first, one line each: code, title, step, frames/segments, newest take, id. Filter with query (title or code), projectId, step. Archived and completed stories are left out unless asked.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Part of the title or the code, case-insensitive." },
          projectId: { type: "string", description: "Only this project's stories." },
          step: { type: "string", description: "Only stories at this step (gist, cast, image, frames, prompts, video)." },
          includeArchived: { type: "boolean" },
          includeCompleted: { type: "boolean" },
          limit: { type: "number", description: "Default 20." },
          json: { type: "boolean", description: "Full objects instead of lines (costs ~10x more tokens)." },
        },
      },
      run: async (args) => {
        const { stories } = (await api("/api/stories")) as { stories: StorySummary[] };
        const projectId = str(args, "projectId");
        const q = str(args, "query").toLowerCase();
        const step = str(args, "step");
        const list = stories
          .filter((s) => (args.includeArchived ? true : !s.archived))
          .filter((s) => (args.includeCompleted || args.includeArchived || q ? true : !s.completedAt))
          .filter((s) => !projectId || s.projectId === projectId)
          .filter((s) => !step || s.step === step)
          .filter((s) => !q || s.title.toLowerCase().includes(q) || s.code === q)
          .slice(0, Number(args.limit) || 20);
        if (args.json) return list.map(({ latestVideo, ...rest }) => ({ ...rest, hasVideo: Boolean(latestVideo), rating: latestVideo?.rating || 0 }));
        if (!list.length) return "No stories match.";
        return list
          .map((s) => {
            const v = s.latestVideo;
            const take = v ? `${takeQuality(v)} ${v.createdAt.slice(0, 10)}` : "no video";
            const flags = `${s.archived ? " archived" : ""}${s.completedAt ? " done" : ""}`;
            return `#${s.code} ${s.title} | ${s.step} | f${s.frameCount}/s${s.segmentCount} | ${take}${flags} | ${s.id}`;
          })
          .join("\n");
      },
    },
    {
      name: "h3_get_story",
      description:
        "Reads one story. Default = a short brief (step, cast, one line per prompt segment, newest takes). Ask for full data with `fields` (e.g. [\"segments\"], [\"videos\"]) or view \"detail\" (everything except long lists).",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          fields: { type: "array", items: { type: "string" }, description: "Only these Story fields (plus id, code, title)." },
          view: { type: "string", enum: ["brief", "detail"], description: "Without fields: brief (default) or detail." },
        },
        required: ["id"],
      },
      run: async (args) => {
        const story = await getStory(str(args, "id", true));
        const fields = Array.isArray(args.fields) ? (args.fields as string[]) : [];
        if (!fields.length) return str(args, "view") === "detail" ? compactStory(story) : briefStory(story);
        const out: Record<string, unknown> = { id: story.id, code: story.code, title: story.title };
        for (const f of fields) out[f] = story[f as keyof Story];
        return out;
      },
    },
    {
      name: "h3_create_story",
      description:
        "Creates a story with a gist and returns it. Then run h3_run_step: analyze, cast (regular stories only), image_prompt, then h3_generate_image, frames, prompts. type-1 (the UI's default) has no Cast step.",
      inputSchema: {
        type: "object",
        properties: {
          gist: { type: "string" },
          projectId: { type: "string", description: "Default: unknown project." },
          storyType: { type: "string", enum: ["type-1", "regular"], description: "Default type-1." },
          title: { type: "string", description: "Typed title (kept; AI steps will not replace it)." },
          aiModel: { type: "string", description: "OpenRouter model or comma-separated chain; blank = .env default." },
          narrationOutside: {
            type: "boolean",
            description: "Narrator-driven story whose narration is added later with TTS: H3 renders no narrator voice (see h3_narration).",
          },
        },
        required: ["gist"],
      },
      run: async (args) => {
        const created = (await api("/api/stories", {
          body: { storyType: str(args, "storyType") || "type-1", ...(str(args, "projectId") ? { projectId: str(args, "projectId") } : {}) },
        })) as { story: Story };
        const title = str(args, "title");
        const saved = await save(created.story, {
          ...(args.narrationOutside === true ? { narrationOutside: true } : {}),
          gist: str(args, "gist", true),
          ...(title ? { title, titleEdited: true } : {}),
          ...(str(args, "aiModel") ? { aiModel: str(args, "aiModel") } : {}),
        });
        return briefStory(saved);
      },
    },
    {
      name: "h3_update_story",
      description:
        "Changes story fields (any Story field: gist, title, characters, location, moreLocations ([{name, description}] = L2, L3…), props ([{id P1…, name, look}]), imagePrompt, imageSettings, selectedImageId, frames, framesApproved, segments, videoSettings, aiModel, stepModels, frameInstructions, promptStyle, h3Tips…). `note`, `archived` and `projectId` are not changed here: use h3_api POST /api/stories/<id>/note, /archive or /project. Editing `segments` by hand edits the active prompt set in place.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string" }, patch: { type: "object" } },
        required: ["id", "patch"],
      },
      run: async (args) => {
        const story = await getStory(str(args, "id", true));
        const patch = (args.patch as Partial<Story>) || {};
        if (typeof patch.title === "string" && !("titleEdited" in patch)) patch.titleEdited = true;
        return briefStory(await save(story, patch));
      },
    },
    {
      name: "h3_run_step",
      description: [
        "Runs one AI step on a story and saves the result into it, like the buttons on the story page:",
        "- analyze: story analysis (beats, corrected gist, quick estimate of how many YouTube Shorts it can give) — Gist step.",
        "- shorts: Shorts check — how many moments can be published alone as YouTube Shorts / Reels (cut points by segment once prompts exist, hook, payoff, score 1-10; 7+ counts), what limits it, suggestions and a Shorts-ready gist when fewer than 3. The channel needs Shorts views for monetisation: run it after analyze and after prompts, and warn the owner when it finds 0 or 1.",
        "- cast: characters + main location + moreLocations (L2…) + props (comment = what to change) — Cast step; regular stories. With more than one location, frames / frames_from_grid give every frame a location id (frame.location) and prompts restate that place.",
        "- image_prompt: Z-Image Turbo prompt, negative, layout, aspect ratio — Image step.",
        "- frames: break into frames (comment = extra instructions; else the story's frameInstructions).",
        "- frames_from_grid: Frames from grid — a vision model reads the selected storyboard grid (h3_set_storyboard) and writes one frame per panel, each a cut, and the character looks from the panels. Needs a model that sees images: `model`, else the story's Frames model, else google/gemini-3.7-flash when the story uses the .env default.",
        "- prompts: one H3 prompt per frame as a new active prompt set (needs a selected reference image unless allowTextOnly). Marks the frames approved.",
        "- translate: copy of the active prompt set with only spoken lines in `language`.",
        "AI calls cost money (OpenRouter) and take 20 s to a few minutes.",
      ].join("\n"),
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          step: { type: "string", enum: ["analyze", "shorts", "cast", "image_prompt", "frames", "frames_from_grid", "prompts", "translate"] },
          comment: { type: "string" },
          language: { type: "string", description: "translate only, e.g. Gujarati." },
          allowTextOnly: { type: "boolean", description: "prompts only." },
          model: { type: "string", description: "frames_from_grid only: the vision model for this call." },
        },
        required: ["id", "step"],
      },
      run: runStep,
    },
    {
      name: "h3_generate_image",
      description:
        "Generates a reference image in ComfyUI (Z-Image Turbo) from the story's image prompt and settings, adds it to the story and selects it. Needs ComfyUI running. Pass seed for a new variation (it is saved in imageSettings).",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string" }, seed: { type: "number" } },
        required: ["id"],
      },
      run: async (args) => {
        let story = await getStory(str(args, "id", true));
        if (typeof args.seed === "number") story = await save(story, { imageSettings: { ...story.imageSettings, seed: args.seed } }, "image");
        const settings = story.imageSettings;
        const data = (await api("/api/image", {
          body: {
            storyId: story.id,
            prompt: story.imagePrompt,
            negative: story.imageNegative,
            aspectRatio: settings.aspectRatio,
            megapixels: settings.megapixels,
            seed: settings.seed,
          },
          storyId: story.id,
          step: "image",
        })) as { image: { filename: string; subfolder: string; type: string } };
        const current = await getStory(story.id);
        const image: ReferenceImage = {
          id: newId(),
          filename: data.image.filename,
          subfolder: data.image.subfolder,
          type: data.image.type,
          prompt: current.imagePrompt,
          seed: settings.seed,
          aspectRatio: settings.aspectRatio,
          megapixels: settings.megapixels,
          createdAt: new Date().toISOString(),
        };
        await save(current, { referenceImages: [image, ...current.referenceImages], selectedImageId: image.id }, "image");
        const view = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder, type: image.type });
        return { image, viewUrl: `http://localhost:38217/api/image/view?${view}` };
      },
    },
    {
      name: "h3_set_storyboard",
      description: [
        "Makes a storyboard grid the story's reference image, like Upload image with 'Storyboard grid of scenes' ticked: the grid picture plus its panels (one image per scene, reading order), stored in ComfyUI's output folder and selected. The video then opens each segment on its panel.",
        "Typical source: the scene images of a Story Scene Prompter render (ssp_storyboard returns grid, panels, rows and cols). Any local PNGs work: panels must be rows x cols images (2-16), all the same shape.",
        "feed: 'panels' (default; each segment gets only its own panel, faster) or 'whole' (the grid on every segment). The video engine is switched from long-take to veda-turbo, since grids need a ref2va workflow.",
        "Next: h3_run_step frames_from_grid, then prompts, then h3_start_video.",
      ].join("\n"),
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          grid: { type: "string", description: "Local path of the grid picture (PNG)." },
          panels: { type: "array", items: { type: "string" }, description: "Local paths of the panel PNGs, in reading order." },
          rows: { type: "number" },
          cols: { type: "number" },
          feed: { type: "string", enum: ["panels", "whole"] },
        },
        required: ["id", "grid", "panels", "rows", "cols"],
      },
      run: setStoryboard,
    },
    {
      name: "h3_start_video",
      description: [
        "Renders the story's active prompt set as a video in ComfyUI with the selected reference image, exactly like Generate video on the Video step, and records the take on the story (it shows on the Video step). Needs ComfyUI running. Returns at once with runId; follow it with h3_video_status.",
        "Settings not given keep the story's Video settings (default for new stories: veda-turbo, DEV). The ones given are saved on the story, unless onlyThisRun.",
        "engine: veda-turbo (fastest) | veda-turbo-mt (same + w4a8_convrot TE + mt int8 VAE, faster decode) | veda-turbo8 (MT + ref2v turbo 8-step LoRA, 8 steps) | pika-flex (Pika H3 Flex LoRA + Veda, 6 steps, ~Veda Turbo speed) | singularity-veda | sage-sla | story-v2 | long-take. devMode true = DEV size, false = FULL. ultraFast (fast engines with DEV): a rough quick check. settings.devPlus (fast engines with DEV): DEV+ canvas ~0.74 MP, made to be finished with 1080p fast. settings.devTwoPass (fast engines with DEV, not ultra): second pass on the DEV canvas (or DEV+ canvas), latent upscale x1.5 + refine (final = that canvas x1.5, sharper, slower). twoPass (fast engines, FULL): \"fast\" = first pass at FULL/2.25 px + latent upscale x1.5 refine (same final size, faster) | \"sharp\" = first pass at FULL + x1.5 (final ~2016x1152, slower) | \"\" = off.",
        "segments: render only some, e.g. \"3-6\", \"4\", \"3-\", \"-4\"; \"all\" clears it. aspectRatio \"9:16\": a portrait take (e.g. a Short regenerated in portrait). Other VideoSettings (loras, continueInto, startFrom, v2Megapixels, notifySound…) go in settings.",
      ].join("\n"),
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          engine: { type: "string", enum: ["veda-turbo", "veda-turbo-mt", "veda-turbo8", "pika-flex", "singularity-veda", "sage-sla", "story-v2", "long-take"] },
          devMode: { type: "boolean" },
          ultraFast: { type: "boolean" },
          twoPass: { type: "string", enum: ["", "fast", "sharp"] },
          devTwoPass: { type: "boolean" },
          devUpscale: { type: "number", enum: [1.5, 1.7, 2], description: "With devTwoPass: the 2nd pass upscale factor (default 1.5). 1.7 = about +24% time, 2 = about +64% (1920x1088 from DEV); larger drifts a little more from the DEV take." },
          seed: { type: "number" },
          sampler: { type: "string" },
          scheduler: { type: "string" },
          segments: { type: "string" },
          settings: { type: "object", description: "Any other VideoSettings fields." },
          onlyThisRun: { type: "boolean", description: "Do not save these settings on the story." },
          aspectRatio: { type: "string", description: "Video shape for this take only, e.g. \"9:16\" for a portrait Short from a landscape story (default: the picture's)." },
        },
        required: ["id"],
      },
      run: startVideo,
    },
    {
      name: "h3_rerender_segments",
      description: [
        "Re-renders only some segments of a finished take (ref2va workflows) and reuses all the others, giving a new take of the whole video. Uses the story's current prompts and pictures for those segments and the take's workflow, quality and canvas.",
        "segments: e.g. \"6\" or \"2,6-7\". A segment whose next one continues from it (join continuous) takes that one along. seed: default a new random seed.",
        "Needs the take's segments still stored: takes made with keepTakeSegments (default) keep their own; older takes only while no later render replaced them.",
        "runId \"latest-full\": the story's Latest FULL take (h3_get_story latestFull): fixing a FULL video segment by segment; the result becomes the Latest FULL. Older FULL takes stay (h3_rate_video latestFull to switch back).",
      ].join("\n"),
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          runId: { type: "string", description: "The take to start from, or \"latest-full\"." },
          segments: { type: "string" },
          seed: { type: "number" },
        },
        required: ["id", "runId", "segments"],
      },
      run: rerenderSegments,
    },
    {
      name: "h3_video_status",
      description:
        "Checks the story's queued / running takes in ComfyUI (or one take with runId) and saves their progress on the story, like the open Video step does. wait: keep checking every 10 s for up to this many seconds (max 1800) until they finish. A finished take gives its video file: url (open in a browser) and path on disk.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string" }, runId: { type: "string" }, wait: { type: "number", description: "Seconds, default 0." } },
        required: ["id"],
      },
      run: videoStatus,
    },
    {
      name: "h3_script_check",
      description: "Checks the active prompts against the approved frames (the script), without AI: every quoted line spoken exactly once in its segment, nothing invented or repeated, narrator kept out when narration is outside, enough time per line, speaker visible. Run it before every render; HARD issues must be fixed first.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      run: async (args) => scriptCheckText(await getStory(str(args, "id", true))),
    },
    {
      name: "h3_what_next",
      description: "Says in a few lines what is done on a story, what blocks it, and the exact next tool call. Cheapest way to drive a story: call this instead of reading the story.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      run: async (args) => whatNext(await getStory(str(args, "id", true))),
    },
    {
      name: "h3_wait",
      description: "Waits for several takes at once (any stories) and returns one line per take when any (default) or all of them have ended, or when wait runs out. Use instead of polling h3_video_status.",
      inputSchema: {
        type: "object",
        properties: {
          runs: { type: "array", items: { type: "object", properties: { id: { type: "string", description: "story id" }, runId: { type: "string" } }, required: ["id", "runId"] } },
          until: { type: "string", enum: ["any", "all"], description: "Default any." },
          wait: { type: "number", description: "Seconds, default 1800 (max 3600)." },
        },
        required: ["runs"],
      },
      run: async (args) => {
        const runs = (Array.isArray(args.runs) ? args.runs : []) as { id: string; runId: string }[];
        if (!runs.length) throw new Error("runs is empty.");
        const all = str(args, "until") === "all";
        const until = Date.now() + Math.min(Math.max(10, Number(args.wait) || 1800), 3600) * 1000;
        const ended = (s: string) => s === "done" || s === "error" || s === "cancelled";
        for (;;) {
          const lines: string[] = [];
          let endedCount = 0;
          for (const r of runs) {
            try {
              const [run] = await refreshRuns(r.id, r.runId);
              if (ended(run.status)) endedCount += 1;
              const file = (run as { video?: { path?: string } }).video?.path;
              lines.push(`${r.id} ${run.runId} ${run.status} ${run.quality} segs ${run.segmentsDone}/${run.segmentCount}${run.error ? ` error: ${run.error}` : ""}${file ? ` file: ${file}` : ""}`);
            } catch (e) {
              lines.push(`${r.id} ${r.runId} unknown: ${e instanceof Error ? e.message : String(e)}`);
            }
          }
          const finished = all ? endedCount === runs.length : endedCount > 0;
          if (finished || Date.now() >= until) return `${finished ? "ended" : "still rendering (call again)"}:\n${lines.join("\n")}`;
          await new Promise((resolve) => setTimeout(resolve, Math.min(15_000, Math.max(1000, until - Date.now()))));
        }
      },
    },
    {
      name: "h3_location_pictures",
      description:
        'Pictures of the story\'s places (Image tab > Location pictures). location: "L1" (main, default) or "L2"… (Cast step\'s more locations); or create: "<name>" (+ description) for a new place. files: local PNGs to add; views: their view names in the same order (master, reverse, left45…; the first picture of a place defaults to master); remove: filenames to take off. Returns every place with its pictures. The AI steps never see them; use them per segment with h3_segment_picture.',
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          location: { type: "string" },
          create: { type: "string" },
          description: { type: "string" },
          files: { type: "array", items: { type: "string" } },
          views: { type: "array", items: { type: "string" } },
          remove: { type: "array", items: { type: "string" } },
        },
        required: ["id"],
      },
      run: locationPictures,
    },
    {
      name: "h3_segment_picture",
      description:
        'Sets the picture a segment\'s video starts from, from the story\'s own pictures (the Prompts tab\'s picture picker): picture "L2" (that place\'s master picture) or "L2:reverse" (a named view), "panel:3", "ref:2" (reference image 2), or "none" (back to its panel / the reference image). segment: number (1-based) or segment id. Saved at once; re-render the segment to use it.',
      inputSchema: {
        type: "object",
        properties: { id: { type: "string" }, segment: { type: "string" }, picture: { type: "string" } },
        required: ["id", "segment", "picture"],
      },
      run: segmentPicture,
    },
    {
      name: "h3_replace_panels",
      description:
        'One-step panel fix: new storyboard panel PNGs (e.g. ssp_fix_scenes output) become the picture of every segment that plays that panel; with runId those segments are re-rendered at once (h3_rerender_segments). panels: {"11": "C:/…/scene_11.png"}.',
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          panels: { type: "object", additionalProperties: { type: "string" } },
          runId: { type: "string", description: "Take to re-render the affected segments of (optional)." },
          seed: { type: "number" },
        },
        required: ["id", "panels"],
      },
      run: replacePanels,
    },
    {
      name: "h3_production",
      description: [
        "A long video made of a project's stories as chapters (e.g. a 12-chapter YouTube video). action:",
        "status (default; one line per chapter: final take, length, open notes, finish state, what blocks it) |",
        "set {title?, folder? (production folder, joins are copied to its video\\), finishSize? 720p|1080p-vsr|1080p|1440p|\"\",",
        "chapters?: [{storyId, title? (YouTube chapter name), runId? (the final take; default the Latest FULL take, else best-rated, else newest)}]} |",
        "finish (queues finishSize for every chapter final lacking it; follow with status) |",
        "join {joinId?, allowUnready?} (all finals into one video + YouTube chapter times) |",
        "music (lists the background music library) | set {bgm: {sections: [{chapter, track, tempo?}], lufs?}} then",
        "bgm {joinId?} (that music per chapter section, ducked under the dialogue; publish then uses it) |",
        "publish {joinId?} (adds the channel intro/outro; writes published\\ in the folder, chapter times moved by the intro).",
      ].join(" "),
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string" },
          action: { type: "string", enum: ["status", "set", "finish", "join", "music", "bgm", "publish"] },
          bgm: { type: "object", description: "{sections: [{chapter: 1, track: \"<file under the music library>\"}, ...], lufs?: -22}" },
          title: { type: "string" },
          folder: { type: "string" },
          finishSize: { type: "string" },
          chapters: { type: "array", items: { type: "object", properties: { storyId: { type: "string" }, title: { type: "string" }, runId: { type: "string" } }, required: ["storyId"] } },
          joinId: { type: "string" },
          allowUnready: { type: "boolean" },
        },
        required: ["projectId"],
      },
      run: async (args) => {
        const base = `/api/projects/${encodeURIComponent(str(args, "projectId", true))}/production`;
        const action = str(args, "action") || "status";
        if (action === "status") return ((await api(base)) as { text: string }).text;
        if (action === "set") {
          const body: Record<string, unknown> = {};
          for (const key of ["title", "folder", "finishSize", "chapters", "bgm"]) if (args[key] !== undefined) body[key] = args[key];
          return ((await api(base, { method: "PATCH", body })) as { text: string }).text;
        }
        if (action === "music") return ((await api(`${base}?music=1`)) as { music: string[] }).music.join("\n");
        if (action === "bgm") {
          const { bgm } = (await api(base, { body: { action, joinId: str(args, "joinId") || undefined } })) as { bgm: { video: VideoRun["video"]; tracks: string[]; copiedTo?: string } };
          return [`Music mixed (${bgm.tracks.join("; ")})`, `file: ${videoFile(bgm.video)?.path || videoFile(bgm.video)?.url}`, ...(bgm.copiedTo ? [`copied to ${bgm.copiedTo}`] : [])].join("\n");
        }
        if (action === "finish") return `Queued:\n${((await api(base, { body: { action } })) as { queued: string[] }).queued.join("\n")}`;
        if (action === "join") {
          const { join } = (await api(base, { body: { action, id: str(args, "joinId") || undefined, allowUnready: args.allowUnready === true } })) as {
            join: { id: string; duration: number; width: number; height: number; chapters: string; copiedTo?: string; video: VideoRun["video"] };
          };
          return [`Joined ${join.id}: ${Math.round(join.duration)} s, ${join.width}x${join.height}`, `file: ${videoFile(join.video)?.path || videoFile(join.video)?.url}`, ...(join.copiedTo ? [`copied to ${join.copiedTo}`] : []), "YouTube chapters:", join.chapters].join("\n");
        }
        if (action === "publish") {
          const r = (await api(base, { body: { action, joinId: str(args, "joinId") || undefined } })) as { published: string; duration: number; chapters: string; introSeconds: number; copiedTo?: string };
          return [`Published ${Math.round(r.duration)} s (intro ${r.introSeconds.toFixed(1)} s): ${r.copiedTo || r.published}`, "YouTube chapters:", r.chapters].join("\n");
        }
        throw new Error("action is status, set, finish, join, music, bgm or publish.");
      },
    },
    {
      name: "h3_project_cast",
      description: [
        "The project cast (a project's character cards) for its stories. action check (projectId): per story, where its cast differs from the cards (look, name, missing voice or sheet).",
        "action voice_line (projectId, cardId): the line auto voice would use. action auto_voice (projectId, cardId): renders that line ULTRA FAST as a one-segment take",
        "(only that character speaks in it), cuts its voice out (music removed), sets it as the card's voice (relayed to the stories) and deletes the take. Needs ComfyUI; waits until done (a few minutes).",
      ].join(" "),
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["check", "voice_line", "auto_voice"] },
          projectId: { type: "string" },
          cardId: { type: "string", description: "S1, S2…" },
        },
        required: ["action", "projectId"],
      },
      run: async (args) => {
        const action = str(args, "action", true);
        if (action === "voice_line") return projectVoice({ ...args, dryRun: true });
        if (action === "auto_voice") return projectVoice(args);
        const projectId = str(args, "projectId", true);
        const project = await readProject(projectId);
        if (!project) throw new Error("Project not found.");
        const stories = (await readAllStories()).filter((story) => story.projectId === projectId && !story.archived);
        return {
          cards: (project.characters || []).map((card) => `${card.id} ${card.name}${project.voices?.[card.id] ? " · voice" : ""}${project.sheets?.[card.id] ? " · sheet" : ""}`),
          stories: stories
            .map((story) => ({ code: story.code, title: story.title, issues: castCheck(story, project).map((issue) => `${issue.characterId} ${issue.name} ${issue.text}`) }))
            .filter((item) => item.issues.length),
        };
      },
    },
    {
      name: "h3_cancel_video",
      description: [
        "Stops a queued or running take in ComfyUI and marks it cancelled on the story.",
        "afterSegment: true = let the segment rendering now finish, then stop (nothing finished is lost; frees ComfyUI for",
        "another story at a segment boundary); a number = stop once that many segments are done. keepGoing: true cancels such a stop.",
        "Resume a stopped take later with h3_resume_video.",
      ].join(" "),
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          runId: { type: "string" },
          afterSegment: { type: ["boolean", "number"], description: "true or a segment number: stop after it instead of now." },
          keepGoing: { type: "boolean" },
        },
        required: ["id", "runId"],
      },
      run: cancelVideo,
    },
    {
      name: "h3_resume_video",
      description:
        "Resumes a stopped (cancelled) or failed take of the whole story (ref2va workflows): renders only the segments it did not finish, with the take's seed, quality and workflow, reuses the finished ones and gives a new take of the whole video. Uses the story's current prompts for the resumed segments. Follow it with h3_video_status {runId, wait}.",
      inputSchema: { type: "object", properties: { id: { type: "string" }, runId: { type: "string", description: "The stopped take." } }, required: ["id", "runId"] },
      run: resumeVideo,
    },
    {
      name: "h3_narration",
      description:
        "Narration as a separate TTS voice-over track (Video step › Narration): the narrator is spoken by IndicF5 / Qwen3-TTS (service :49430), not by H3, and mixed over a take. Actions: get, pull, write, save, speak, mix, kit, strip, narrator_out, script, upload_line, translate, undo_translation, review_report, voices, add_voice. Read h3_guide {topic:\"narration\"} before the first use: it explains each action and its arguments.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          action: {
            type: "string",
            enum: ["get", "pull", "write", "save", "speak", "mix", "kit", "strip", "narrator_out", "script", "upload_line", "translate", "undo_translation", "review_report", "voices", "add_voice"],
          },
          includeFixed: { type: "boolean", description: "review_report: also list notes marked fixed" },
          lineId: { type: "string" },
          path: { type: "string", description: "upload_line: absolute path of the line's audio file on this PC" },
          language: { type: "string" },
          instructions: { type: "string" },
          voiceId: { type: "string" },
          engine: { type: "string", enum: ["auto", "indicf5", "qwen"] },
          speed: { type: "number" },
          duck: { type: "number", description: "dB the take's sound dips under the narration (default 10)" },
          gain: { type: "number" },
          lines: { type: "array", items: { type: "object" } },
          ids: { type: "array", items: { type: "string" } },
          force: { type: "boolean" },
          runId: { type: "string" },
          name: { type: "string" },
          text: { type: "string" },
          sample: { type: "string" },
          start: { type: "number" },
          end: { type: "number" },
        },
        required: ["id"],
      },
      run: async (args) => {
        const story = await getStory(str(args, "id", true));
        const action = str(args, "action") || "get";
        const base = `/api/stories/${story.id}/narration`;
        const call = (body: Record<string, unknown>) => api(base, { body, storyId: story.id, step: "video" });
        const brief = (data: unknown) => {
          const view = data as { narration: { lines: { id: string; segment: number; at: number; text: string; audio?: { seconds: number } ; needsAudio?: boolean }[]; mixes: unknown[] } & Record<string, unknown> } & Record<string, unknown>;
          return {
            ...view,
            narration: {
              ...view.narration,
              lines: view.narration.lines.map((line) => ({
                id: line.id, segment: line.segment, at: line.at, text: line.text, seconds: line.audio?.seconds ?? null, needsAudio: line.needsAudio,
              })),
            },
            url: `/stories/${story.code || story.id}/video`,
          };
        };
        if (action === "get") return brief(await api(base));
        if (action === "voices") return api("/api/narration/voices");
        if (action === "add_voice") {
          return api("/api/narration/voices", {
            body: {
              name: str(args, "name") || "Narrator",
              language: str(args, "language") || "Hindi",
              text: str(args, "text"),
              story: story.id,
              ...(str(args, "sample") ? { sample: str(args, "sample") } : { runId: str(args, "runId"), start: Number(args.start), end: Number(args.end) }),
            },
          });
        }
        if (action === "mix") {
          const runId = str(args, "runId") || story.videos.find((run) => run.status === "done" && run.video && run.durations?.length)?.id || "";
          const data = (await call({ action: "mix", runId })) as { mix: { runId: string; file: string } };
          const dir = path.join(process.cwd(), "data", "narration", story.id, "mixes");
          return {
            mix: data.mix,
            files: {
              video: path.join(dir, data.mix.file),
              narrationOnly: path.join(dir, `${data.mix.runId}.narration.wav`),
              subtitles: path.join(dir, `${data.mix.runId}.srt`),
            },
            url: `/api/narration/file?story=${encodeURIComponent(story.id)}&mix=${encodeURIComponent(data.mix.file)}`,
          };
        }
        if (action === "kit") {
          const runId = str(args, "runId") || story.videos.find((run) => run.status === "done" && run.video && run.durations?.length)?.id || "";
          return call({ action: "kit", runId });
        }
        if (action === "strip" || action === "narrator_out") return call({ action });
        if (action === "review_report") {
          const data = (await call({
            action,
            ...(str(args, "runId") ? { runId: str(args, "runId") } : {}),
            includeFixed: args.includeFixed === true,
          })) as { runId: string; markdown: string; open: number; fixed: number };
          return { runId: data.runId, open: data.open, fixed: data.fixed, report: data.markdown };
        }
        if (action === "script") {
          const data = (await call({ action: "script", ...(str(args, "runId") ? { runId: str(args, "runId") } : {}) })) as {
            markdown: string;
            files: { markdown: string; json: string };
          };
          return { files: data.files, markdown: data.markdown };
        }
        const body: Record<string, unknown> = { action };
        for (const key of ["language", "instructions", "voiceId", "engine", "speed", "duck", "gain", "lines", "ids", "force", "lineId", "path", "runId"]) {
          if (args[key] !== undefined) body[key] = args[key];
        }
        return brief(await call(body));
      },
    },
    {
      name: "h3_cut_short",
      description: [
        "Cuts a YouTube Short out of a finished take of the whole story: segments from..to (1-based, whole segments, e.g. a",
        "candidate of h3_run_step shorts), PORTRAIT 1080x1920 by default also from a landscape take (mode blur = whole frame on a blurred background, the",
        "default; crop = centre crop, can cut people at the sides), or landscape 1920x1080 only when the owner asks (mode landscape).",
        "Short fade in/out, loudness -14 LUFS. runId: the take (default the newest finished full-story take).",
        "Returns the file path (data/shorts/<story id>/) and its URL. Subtitles and end card are not added.",
      ].join(" "),
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          from: { type: "number" },
          to: { type: "number" },
          runId: { type: "string" },
          mode: { type: "string", enum: ["crop", "blur", "landscape"], description: "Default blur (portrait, whole frame)." },
        },
        required: ["id", "from", "to"],
      },
      run: async (args) => {
        const story = await getStory(str(args, "id", true));
        const runId = str(args, "runId") || shortTakes(story)[0]?.id || "";
        if (!runId) throw new Error("This story has no finished take of the whole story to cut from.");
        const mode = str(args, "mode") || "blur";
        const data = (await api("/api/shorts/cut", {
          body: { storyId: story.id, runId, from: Number(args.from), to: Number(args.to), mode },
          storyId: story.id,
          step: "video",
        })) as { cut: ShortCut };
        return {
          cut: data.cut,
          path: path.join(process.cwd(), "data", "shorts", story.id, data.cut.name),
          url: `/api/shorts/file?storyId=${encodeURIComponent(story.id)}&name=${encodeURIComponent(data.cut.name)}`,
        };
      },
    },
    {
      name: "h3_review_report",
      description: [
        "The owner's video review of a take (Video step › Review): every problem they marked by time, with the segment it",
        "falls in, checklist ids (A1, B1… of AI-CHECKLIST-video-review.md) and their note, as a report of what to fix around",
        "which second plus the segments to re-render. runId: the take (default the take with the most open notes, else the",
        "newest). Read this before fixing a story the owner reviewed; fix only what is listed.",
      ].join(" "),
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          runId: { type: "string" },
          includeFixed: { type: "boolean", description: "Also list notes marked fixed." },
        },
        required: ["id"],
      },
      run: async (args) => {
        const story = await getStory(str(args, "id", true));
        const notes = story.reviewNotes || [];
        const openBy = (runId: string) => notes.filter((n) => n.runId === runId && !n.fixed).length;
        const takes = reviewTakes(story);
        const runId =
          str(args, "runId") || [...takes].sort((a, b) => openBy(b.id) - openBy(a.id))[0]?.id || "";
        if (!runId) throw new Error("This story has no finished take to review.");
        const bounds = ((await api(`/api/segments/bounds?storyId=${encodeURIComponent(story.id)}&runId=${encodeURIComponent(runId)}`).catch(
          () => ({ bounds: [] }),
        )) as { bounds?: number[] }).bounds;
        const project = story.videos.find((t) => t.id === runId)?.project || "";
        let folder: string | undefined;
        try {
          folder = project ? projectDir(project) : undefined;
        } catch {
          folder = undefined;
        }
        return {
          runId,
          report: reviewReport(story, runId, { includeFixed: args.includeFixed === true, bounds, projectDir: folder }),
          notes: notes.filter((n) => n.runId === runId),
          otherTakesWithNotes: takes.filter((t) => t.id !== runId && openBy(t.id) > 0).map((t) => ({ runId: t.id, open: openBy(t.id) })),
        };
      },
    },
    {
      name: "h3_rate_video",
      description:
        "Gives a finished take 1-5 stars (0 clears) and/or a note, as on the Video step. latestFull: true makes a finished FULL take of the whole story the Latest FULL (Make Latest FULL: e.g. back to an older FULL; a FULL take finishing later takes over again).",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string" }, runId: { type: "string" }, rating: { type: "number" }, note: { type: "string" }, latestFull: { type: "boolean" }, force: { type: "boolean", description: "Rate 4-5 despite open hard failures (owner's call only)." } },
        required: ["id", "runId"],
      },
      run: async (args) => {
        const story = await getStory(str(args, "id", true));
        const runId = str(args, "runId", true);
        const take = story.videos.find((run) => run.id === runId);
        if (!take) throw new Error(`No take ${runId} on this story.`);
        if (args.latestFull === true && !isWholeFullTake(take)) throw new Error("Only a finished FULL take of the whole story can be the Latest FULL.");
        const rating = typeof args.rating === "number" ? Math.max(0, Math.min(5, Math.round(args.rating))) : undefined;
        const hard = hardFailures(story, runId);
        if (rating !== undefined && rating >= 4 && hard.length && args.force !== true)
          throw new Error(`Take has ${hard.length} open hard-failure review note(s) (${[...new Set(hard.flatMap((n) => n.checks))].join(", ")}): fix them (h3_review_report) or mark them fixed before rating it 4-5. force: true only when the owner says so.`);
        await save(story, {
          videos: story.videos.map((run) =>
            run.id === runId
              ? { ...run, ...(rating !== undefined ? { rating } : {}), ...(typeof args.note === "string" ? { note: args.note } : {}) }
              : run,
          ),
          ...(args.latestFull === true ? { fullTakeMark: { runId, at: new Date().toISOString() } } : {}),
        }, "video");
        return { runId, rating, note: args.note, ...(args.latestFull === true ? { latestFull: true } : {}) };
      },
    },
  ];
  // Every tool's `id` may be the story's number (10081) instead of its id: it is swapped for the id first.
  return tools.map((tool) => ({
    ...tool,
    run: async (args) => {
      const ref = typeof args.id === "string" ? args.id.trim().replace(/^#/, "") : "";
      return tool.run(/^\d{1,9}$/.test(ref) ? { ...args, id: (await getStory(ref)).id } : args);
    },
  }));
}

const CATALOG = `H3 Story Prompt Workshop API (call with h3_api; ids are story ids unless said otherwise)

Stories & projects
  GET    /api/stories                          all stories (summaries + aiCostUsd)
  POST   /api/stories                          {storyType?, projectId?, stepModels?} -> new empty story
  GET    /api/stories/<id>                     {story}
  PATCH  /api/stories/<id>                     partial Story (+ baseUpdatedAt) -> {story}
  DELETE /api/stories/<id>
  POST   /api/stories/<id>/archive             {archived: boolean}
  POST   /api/stories/<id>/complete            {completed: boolean} (marks it complete / open again; completedAt)
  POST   /api/stories/<id>/note                {note}
  POST   /api/stories/<id>/project             {projectId}  (move)
  POST   /api/stories/<id>/duplicate           {title?, upTo?, fromFrames?, stepModels?}
  GET    /api/stories/<id>/cost                AI cost so far
  GET    /api/stories/<id>/prompts-file        {duration, prompt}[] export
  GET    /api/stories/<id>/video-package       video file (large JSON, embedded PNG)
  GET    /api/projects                         {projects}
  POST   /api/projects                         {name}
  PATCH  /api/projects/<id>                    {name?, archived?, completed?, characterText?, videoSeed?}
  POST   /api/projects/<id>/apply-seed         copy the project video seed to its stories

AI text steps (stateless: they return results, the caller saves them; h3_run_step does both)
  POST /api/analyze            {gist, model}
  POST /api/shorts/cut         {storyId, runId, from, to, mode crop|blur|landscape} cut a Short (portrait 1080x1920 by default); GET ?storyId= lists them; GET /api/shorts/file?storyId=&name= serves one
  POST /api/shorts             {text, source, unit, model}  Shorts check (build the body with lib/shorts shortsInput; h3_run_step shorts does it and saves)
  POST /api/cast               {gist, model, comment, previous:{characters,location,moreLocations,props}, analysis}  -> {title, characters, location, moreLocations, props}
  POST /api/image-prompt       {gist, title, characters, location, analysis, model, noCast}
  POST /api/breakdown          {gist, characters, location, moreLocations, props, layout, analysis, instructions, model}
  POST /api/grid/frames        {image, rows, cols, gist, characters, location, moreLocations, props, analysis, title, model}  frames from a storyboard grid
  POST /api/frames/split       {frame, frames, parts, splitDialogue, gist, characters, analysis, model}
  POST /api/prompts            {gist, title, characters, frames, reference, location, moreLocations, props, layout, analysis, promptStyle, tips, grid, model, only?: frame ids to write (split one segment: /api/frames/split, then prompts with only = the new ids)}
  POST /api/prompts/update     {comment, targets, frames, ... same context} -> changed prompts (preview, not saved)
  POST /api/prompts/translate  {segments, language, context, model}
  GET  /api/openrouter-models  ·  GET/POST /api/openrouter-usage

Images (ComfyUI)
  POST /api/image              {storyId, prompt, negative, aspectRatio, megapixels, seed} -> {image:{filename,subfolder,type}}
  POST /api/image/upload       multipart (storyId, image, stamp, suffix?)
  GET  /api/image/view?filename=&subfolder=&type=

Video (ComfyUI). Use h3_start_video / h3_video_status / h3_cancel_video instead: they build the request and keep the
VideoRun on story.videos like the page (lib/video-run.ts). The raw endpoints:
  POST /api/video              {storyId, segments:[{duration,prompt,join?,panel?,image?}], image:{filename,subfolder,type},
                                grid?, loras:[{name,strength}], sampler?, scheduler?, devMode, ultra, seed, engine,
                                aspectRatio, megapixels, steps, devMegapixels, devSteps}
                                -> {promptId, project, size?, steps?}
                                engine: veda-turbo | veda-turbo-mt | veda-turbo8 | pika-flex | singularity-veda | sage-sla | story-v2 | long-take
  GET  /api/video/status?promptId=…&…   progress / result of a render
  GET  /api/video/active                renders queued or running
  POST /api/video/cancel       {promptId} or {promptIds} (every job of a re-render)
  POST /api/video {…plan body, rerender: {project, segmentCount, createdAt, runningSince, finishedAt, ranges:[{start,count}]}}
                               re-render ranges of a take (use h3_rerender_segments); {…, keepSegments: true} = own folder
  POST /api/video/last-frame   {storyId, video}
  GET  /api/loras · GET /api/samplers
  POST /api/video/finish       {storyId, runId, video, size: "720p"|"1080p-vsr"|"1080p"|"1440p", seed?, segments?: [n]}  finish of a take
                               (Open-H3 Regenerate; 720p / 1080p-vsr = one job per segment -> promptIds, refined, reused). Segment sizes
                               reuse segments a re-render kept from an earlier finished take ("-" in promptIds); segments: [n] refines
                               only those again. Save {promptId, promptIds, size, width, height, status, refined, reused} as the take's finish
  GET  /api/video/finish/status?promptId=…   queued / running / done {video} / error / cancelled  ·  stop: POST /api/video/cancel {promptId}
  GET  /api/video/finish/status?storyId&runId&size&promptIds=a,-,c   per-segment finish; joins (again when segments changed) when all done

Comparisons, joins, bridges
  POST/DELETE /api/compare     {storyId, tiles, audioFrom} / {storyId, id}   ·  GET /api/compare/file
  POST/DELETE /api/joins       {storyId, videos} / {storyId, id}             ·  GET /api/joins/file
  POST /api/bridges            {from, to, seconds, prompt?, seed?, steps?, quality?, endPin?, id}
  GET  /api/bridges/status?promptId=…  ·  POST /api/bridges/assemble {storyId, id, from, to, bridge, pinnedHead, pinnedTail}

Segment studio (one segment of a take as a clip; one video from a take picked per segment)
  GET  /api/segments/bounds?storyId=&runId=   a take's real segment start/end seconds (snapped to its cuts)
  GET  /api/segments/clip?storyId=&runId=&index=&durations=8,13,7&filename=&subfolder=&type=   the clip (cut once, cached)
  POST /api/segments/assemble  {storyId, id, parts:[{runId, video, durations, index}]} -> {duration, width, height}
                               (file: GET /api/joins/file?storyId=&id=; add it to story.joins with kind "assembled")
  story.segmentPicks           segment id -> picked take (VideoRun id), set with PATCH /api/stories/<id>
  story.reviewNotes            the owner's review notes by take/time/segment/check ids (Video › Review); h3_review_report turns them into a fix list
  story.noReference            segment ids rendered with no picture (continue from the previous segment's last frames), PATCH /api/stories/<id>

Voice samples (one per character, given to every segment of new ref2va videos when videoSettings.useVoiceSamples)
  POST /api/voices  JSON {storyId, characterId: "S2", separate, source, clip:{runId, video, durations, index}, ranges:[{start,end}]}
                    or {…, take:{video}, ranges} · multipart storyId, characterId, separate ("1"), file   -> {sample}
                    then PATCH story.voiceSamples[characterId] = sample (and videoSettings.useVoiceSamples = true)

Narration (separate voice-over track; use h3_narration, which wraps these)
  GET  /api/stories/<id>/narration            {narration:{voiceId, engine, speed, duck, gain, lines, mixes}, voices, inPrompts, status}
  POST /api/stories/<id>/narration            {action: save|pull|write|speak|place|mix|strip, …} · multipart {lineId, file} = own recording
                                              {action: review, reviewNotes} (owner's notes on a mix) · {action: review_report, runId?} -> {markdown}
  GET/POST/PATCH/DELETE /api/narration/voices narrator voice library (POST multipart file | JSON {story, sample} | {story, runId, start, end})
  GET  /api/narration/file?voice=… | ?story=…&line=… | ?story=…&mix=<runId>.mp4|.narration.wav|.srt (&download=1)
  Engines: IndicF5 (Indian languages) and Qwen3-TTS (English…), both in the my\\indic-tts service on :49430.

Published versions (intro + video + outro, set in Settings)
  GET/PATCH /api/branding      intros, outros and options / {fadeIn:{on,seconds}, fadeOut:{on,seconds}, outroLoops:{landscape,portrait}, mascot:{on,file}, logo:{on,file,size}, speed, disclaimer:{on,text,seconds}}
  PUT  /api/branding?slot=intro-landscape|outro-landscape|intro-portrait|outro-portrait&name=  (video as the body)
  DELETE /api/branding?slot=   ·  GET /api/branding/file?slot=
  GET  /api/publish?storyId=   ·  POST /api/publish {storyId, runId, video, choice?}  ·  DELETE /api/publish?storyId=&runId=
       choice (this publish only): {main?: {source: file, file} (an edited video uploaded via /api/publish/part), intro, outro: {source: settings|none} | {source: file, file}, introSeconds, outroSeconds,
       outroLoops, fadeIn, fadeOut (0 = off), mascot (true = mascot at the bottom right of the story video), logo (true = Settings' logo at the top left), speed (0.5-2, story video only), disclaimer (true/false, or {on, seconds}: Settings' text at the bottom of the story video for its first seconds)}
  PUT  /api/publish/part?storyId=&runId=&name=  (video or image as the body) -> {clip}  ·  GET ?…&file= its preview
  GET  /api/publish/file?storyId=&runId=

Other
  POST /api/video-package      import a video file  ·  GET /api/comfy-logs  ·  POST /api/system/hibernate (hibernates the PC!)
`;
