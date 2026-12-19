import { NextResponse } from "next/server";
import { listH3Loras, listSamplers, listSchedulers, queueFastStory, queueLongTake, queueStoryV2, type LoraChoice, type StorySegment, type VoiceRef } from "@/lib/comfyui";
import { copyTakeProject, hasContextLatent, keptProjectName, takeProjectProblem, takeSegmentSeeds } from "@/lib/take-projects";
import { FAST_ENGINE_TAG, isFastEngine } from "@/lib/engines";
import { IMAGE_ASPECT_RATIOS, devUpscale } from "@/lib/types";
import { parseDialogue } from "@/lib/dialogue";
import { narratorIds } from "@/lib/narration-text";
import { readStory } from "@/lib/story-store";

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      storyId?: string;
      segments?: { duration?: number; prompt?: string; join?: string; panel?: number; noImage?: boolean; image?: { filename?: string; subfolder?: string; type?: string } }[];
      image?: { filename?: string; subfolder?: string; type?: string };
      devMode?: boolean;
      ultra?: boolean;
      devPlus?: boolean;
      twoPass?: string;
      devTwoPass?: boolean;
      // With devTwoPass: the 2nd pass upscale factor (1.5, 1.7 or 2; default 1.5).
      devUpscale?: number;
      seed?: number;
      engine?: string;
      aspectRatio?: string;
      megapixels?: number;
      steps?: number;
      devMegapixels?: number;
      devSteps?: number;
      // Storyboard grid: "whole" = the grid on every segment, "panels" = each segment's own panel.
      grid?: { feed?: string; panels?: { filename?: string; subfolder?: string; type?: string }[] };
      loras?: { name?: string; strength?: number }[];
      // First-pass sampler instead of the workflow's own (a name ComfyUI lists).
      sampler?: string;
      scheduler?: string;
      // Voice samples per character (ref2va workflows): audio files in ComfyUI's input folder.
      voices?: { subject?: number; name?: string; file?: { filename?: string; subfolder?: string; type?: string } }[];
      // Render into a project folder of this take's own, so its segments can be re-rendered later (ref2va workflows).
      keepSegments?: boolean;
      // Every segment with the seed it had in this take's project folder (Sharp 1.5x from a DEV take): one job per run of
      // segments that share a seed, queued one after the other into this take's own new folder.
      seedsFrom?: string;
      // With devTwoPass: the 2nd pass runs on this take's clips (first pass skipped where a clip fits).
      firstPassFrom?: string;
      // Re-render only these ranges (1-based start, count) of an earlier take; every other segment is reused from it.
      rerender?: {
        project?: string;
        segmentCount?: number;
        createdAt?: string;
        runningSince?: string;
        finishedAt?: string;
        ranges?: { start?: number; count?: number }[];
        // Resume of a stopped take: only the segments before the first range must be stored.
        resume?: boolean;
      };
    };

    const storyId = /^[a-zA-Z0-9_-]+$/.test(body.storyId || "") ? String(body.storyId) : "";
    if (!storyId) {
      return NextResponse.json({ error: "Missing story id." }, { status: 400 });
    }
    const safeImage = (item?: { filename?: string; subfolder?: string; type?: string }) =>
      item?.filename && !/[\\/]/.test(item.filename) && !(item.subfolder || "").includes("..")
        ? { filename: item.filename, subfolder: item.subfolder || "", type: item.type || "output" }
        : null;
    const grid = body.grid && typeof body.grid === "object" ? body.grid : null;
    const panels = (Array.isArray(grid?.panels) ? grid.panels : []).map(safeImage);
    const segments = (Array.isArray(body.segments) ? body.segments : [])
      .map((segment) => {
        const panel = Math.round(Number(segment.panel) || 0);
        // A picture chosen for this prompt on the Prompts step comes first, then its storyboard panel.
        const own = safeImage(segment.image) ?? (grid?.feed === "panels" && panel >= 1 ? panels[panel - 1] : null);
        return {
          duration: Number(segment.duration),
          prompt: segment.prompt?.trim() || "",
          ...(segment.join === "cut" || segment.join === "continuous" ? { join: segment.join } : {}),
          ...(segment.noImage === true ? { noImage: true } : own ? { image: own } : {}),
        } as StorySegment;
      })
      .filter((segment) => segment.prompt && segment.duration >= 4 && segment.duration <= 15);
    if (segments.length === 0 || segments.length !== (body.segments || []).length) {
      return NextResponse.json({ error: "Every segment needs a prompt and a 4–15 s duration." }, { status: 400 });
    }
    // Narration added outside the video: H3 must not speak the narrator (and would move on-screen lips with it).
    const owner = await readStory(storyId);
    if (owner?.narrationOutside) {
      const ids = narratorIds(owner.characters);
      const spoken = segments.flatMap((segment, index) =>
        parseDialogue(segment.prompt).some((line) => line.speakers.length > 0 && line.speakers.every((id) => ids.includes(id))) ? [index + 1] : [],
      );
      if (spoken.length) {
        return NextResponse.json(
          {
            error: `This story's narration is added outside the video, but segment${spoken.length === 1 ? "" : "s"} ${spoken.join(", ")} still ${spoken.length === 1 ? "has" : "have"} the narrator speaking. Use "Move narrator out" (Video › Narration, or h3_narration narrator_out) first, or untick "Narration added outside".`,
          },
          { status: 400 },
        );
      }
    }
    const image = body.image;
    if (!image?.filename || /[\\/]/.test(image.filename) || (image.subfolder || "").includes("..")) {
      return NextResponse.json({ error: "Select a reference image first." }, { status: 400 });
    }

    const aspectRatio = (IMAGE_ASPECT_RATIOS as readonly string[]).includes(body.aspectRatio || "")
      ? String(body.aspectRatio)
      : "16:9 (Widescreen)";
    const comfyImage = { filename: image.filename, subfolder: image.subfolder || "", type: image.type || "output" };
    // Enhancement LoRAs: only names ComfyUI lists, strengths clamped to -2..2.
    const requested = Array.isArray(body.loras) ? body.loras : [];
    let loras: LoraChoice[] = [];
    if (requested.length > 0) {
      const available = new Set(await listH3Loras());
      const unknown = requested.find((lora) => !available.has(String(lora.name)));
      if (unknown) {
        return NextResponse.json({ error: `ComfyUI has no LoRA named ${String(unknown.name).slice(0, 120)}.` }, { status: 400 });
      }
      loras = requested.map((lora) => ({
        name: String(lora.name),
        strength: Math.round(clampNumber(lora.strength, -2, 2, 1) * 100) / 100,
      }));
    }
    const sampler = typeof body.sampler === "string" ? body.sampler.trim() : "";
    if (sampler && !(await listSamplers()).includes(sampler)) {
      return NextResponse.json({ error: `ComfyUI has no sampler named ${sampler.slice(0, 80)}.` }, { status: 400 });
    }
    const scheduler = typeof body.scheduler === "string" ? body.scheduler.trim() : "";
    if (scheduler && !(await listSchedulers()).includes(scheduler)) {
      return NextResponse.json({ error: `ComfyUI has no scheduler named ${scheduler.slice(0, 80)}.` }, { status: 400 });
    }
    const voices: VoiceRef[] = (Array.isArray(body.voices) ? body.voices : []).slice(0, 6).flatMap((voice) => {
      const file = safeImage(voice?.file);
      const subject = Math.round(Number(voice?.subject) || 0);
      const name = String(voice?.name || "").replace(/[\r\n<>]/g, " ").trim().slice(0, 80);
      return file && subject >= 1 && name ? [{ subject, name, file: { ...file, type: file.type === "output" ? "output" : "input" } }] : [];
    });
    if (voices.length && body.engine !== "story-v2" && !isFastEngine(body.engine)) {
      return NextResponse.json({ error: "Voice samples need a ref2va workflow (Veda Turbo, Singularity Veda, Sage SLA or Story V2), not the long take." }, { status: 400 });
    }
    // Storyboard grids need "max" so each panel keeps its detail (render test, docs/RESEARCH_grid_reference_image.md).
    const refImageSize = grid ? ("max" as const) : undefined;
    if (!grid && body.engine !== "story-v2" && !isFastEngine(body.engine) && segments.some((segment) => segment.image)) {
      return NextResponse.json(
        { error: "Pictures chosen for single prompts need a ref2va workflow (Veda Turbo, Singularity Veda, Sage SLA or Story V2), not the long take." },
        { status: 400 },
      );
    }
    if (body.engine !== "story-v2" && !isFastEngine(body.engine) && segments.some((segment) => segment.noImage)) {
      return NextResponse.json(
        { error: "Segments without a reference image need a ref2va workflow (Veda Turbo, Singularity Veda, Sage SLA or Story V2), not the long take." },
        { status: 400 },
      );
    }
    if (grid && body.engine !== "story-v2" && !isFastEngine(body.engine)) {
      return NextResponse.json(
        { error: "Storyboard grids need a ref2va workflow (Veda Turbo, Singularity Veda, Sage SLA or Story V2), not the long take." },
        { status: 400 },
      );
    }

    // Where the take renders: its own project folder (kept takes and re-renders), and for a re-render one job per range
    // of segments, queued one after the other into that folder.
    const isRef2va = body.engine === "story-v2" || isFastEngine(body.engine);
    let ownProject = "";
    let jobs: { start?: number; count?: number; seed?: number }[] = [{}];
    if (body.rerender) {
      if (!isRef2va) return NextResponse.json({ error: "Re-rendering single segments needs a ref2va workflow." }, { status: 400 });
      const base = body.rerender;
      const ranges = (Array.isArray(base.ranges) ? base.ranges : [])
        .map((range) => ({ start: Math.round(Number(range.start) || 0), count: Math.round(Number(range.count) || 0) }))
        .sort((a, b) => a.start - b.start);
      const valid =
        ranges.length > 0 &&
        ranges.every((range, index) => range.start >= 1 && range.count >= 1 && range.start + range.count - 1 <= segments.length && (index === 0 || range.start > ranges[index - 1].start + ranges[index - 1].count - 1));
      if (!valid) return NextResponse.json({ error: "Choose segments of this story to re-render." }, { status: 400 });
      if (typeof base.project !== "string" || Number(base.segmentCount) !== segments.length) {
        return NextResponse.json({ error: "The take does not have this story's segments (its count changed since)." }, { status: 400 });
      }
      const problem = await takeProjectProblem(
        {
          project: base.project,
          segmentCount: segments.length,
          createdAt: String(base.createdAt || ""),
          runningSince: base.runningSince ? String(base.runningSince) : undefined,
          finishedAt: base.finishedAt ? String(base.finishedAt) : undefined,
        },
        base.resume === true ? ranges[0].start - 1 : segments.length,
      );
      if (problem) return NextResponse.json({ error: problem }, { status: 409 });
      for (const range of ranges) {
        if (range.start > 1 && segments[range.start - 1].join === "continuous" && !(await hasContextLatent(base.project, range.start - 2))) {
          return NextResponse.json(
            { error: `Segment ${range.start} continues from segment ${range.start - 1}, whose ending is not stored in the take. Re-render from segment ${range.start - 1}.` },
            { status: 409 },
          );
        }
      }
      ownProject = keptProjectName(base.project);
      await copyTakeProject(base.project, ownProject);
      jobs = ranges;
    }

    if (!body.rerender && typeof body.seedsFrom === "string" && body.seedsFrom && isFastEngine(body.engine)) {
      const seeds = await takeSegmentSeeds(body.seedsFrom, segments.length);
      if (!seeds) {
        return NextResponse.json(
          { error: `Take folder ${body.seedsFrom} has no seed for each of the ${segments.length} segments (deleted, or a different segment count), so its segments cannot be repeated.` },
          { status: 409 },
        );
      }
      const groups: { start: number; count: number; seed: number }[] = [];
      seeds.forEach((seed, index) => {
        const last = groups[groups.length - 1];
        if (last && last.seed === seed) last.count += 1;
        else groups.push({ start: index + 1, count: 1, seed });
      });
      jobs = groups;
      body.keepSegments = true;
    }

    // Veda Turbo / Sage SLA: single pass with the workflow's own steps; DEV switches the canvas.
    if (isFastEngine(body.engine)) {
      const projectBase = `h3s_${storyId.slice(0, 8)}_${FAST_ENGINE_TAG[body.engine]}`;
      const devish = body.devMode !== false || body.ultra === true;
      // DEV 2nd pass: on the DEV canvas or DEV+, not with ultra.
      const devTwoPassOn = body.devMode !== false && body.ultra !== true && body.devTwoPass === true;
      if (!ownProject && body.keepSegments === true) ownProject = keptProjectName(devish ? `${projectBase}_${body.ultra === true ? "ultra" : body.devPlus === true ? "devplus" : "dev"}${devTwoPassOn ? `2p${devUpscale(body.devUpscale) === 1.5 ? "" : Math.round(devUpscale(body.devUpscale) * 10)}` : ""}` : body.twoPass === "fast" || body.twoPass === "sharp" ? `${projectBase}_${body.twoPass === "sharp" ? "2ps" : "2pf"}` : projectBase);
      const promptIds: string[] = [];
      let queued: Awaited<ReturnType<typeof queueFastStory>> | null = null;
      for (const job of jobs) {
        queued = await queueFastStory({
        engine: body.engine,
        segments,
        image: comfyImage,
        devMode: body.devMode !== false,
        ultra: body.ultra === true,
        plus: body.devPlus === true && body.devMode !== false,
        twoPass: body.devMode === false && (body.twoPass === "fast" || body.twoPass === "sharp") ? body.twoPass : undefined,
        devTwoPass: body.devMode !== false && body.ultra !== true && body.devTwoPass === true,
        upscaleBy: devUpscale(body.devUpscale),
        firstPassSource: !body.rerender && typeof body.firstPassFrom === "string" && /^[a-zA-Z0-9_-]+$/.test(body.firstPassFrom) ? body.firstPassFrom : undefined,
        seed: job.seed ?? Math.max(0, Math.floor(Number(body.seed) || 0)),
        aspectRatio,
        projectBase,
        refImageSize,
        loras,
        sampler: sampler || undefined,
        scheduler: scheduler || undefined,
        voices,
        project: ownProject ? { name: ownProject, start: job.start, count: job.count } : undefined,
        });
        promptIds.push(queued.promptId);
      }
      return NextResponse.json({ ...queued, promptIds, kept: Boolean(ownProject) });
    }

    if (body.engine === "story-v2") {
      // Megapixels move in 0.1 steps (Easy-Media rounds anything finer).
      const mp = (value: unknown) => Math.round(clampNumber(value, 0.1, 2, 0.3) * 10) / 10;
      const steps = (value: unknown) => Math.round(clampNumber(value, 4, 60, 10));
      const projectBase = `h3s_${storyId.slice(0, 8)}_v2`;
      if (!ownProject && body.keepSegments === true) ownProject = keptProjectName(body.devMode !== false ? `${projectBase}_dev` : projectBase);
      const promptIds: string[] = [];
      let queued: Awaited<ReturnType<typeof queueStoryV2>> | null = null;
      for (const job of jobs) {
        queued = await queueStoryV2({
        segments,
        image: comfyImage,
        devMode: body.devMode !== false,
        seed: Math.max(0, Math.floor(Number(body.seed) || 0)),
        megapixels: mp(body.megapixels),
        steps: steps(body.steps),
        devMegapixels: mp(body.devMegapixels),
        devSteps: steps(body.devSteps),
        aspectRatio,
        projectBase,
        refImageSize,
        loras,
        sampler: sampler || undefined,
        scheduler: scheduler || undefined,
        voices,
        project: ownProject ? { name: ownProject, start: job.start, count: job.count } : undefined,
        });
        promptIds.push(queued.promptId);
      }
      return NextResponse.json({ ...queued, promptIds, kept: Boolean(ownProject) });
    }

    const { promptId, project } = await queueLongTake({
      segments,
      image: { filename: image.filename, subfolder: image.subfolder || "", type: image.type || "output" },
      devMode: body.devMode !== false,
      seed: Math.max(0, Math.floor(Number(body.seed) || 0)),
      projectBase: `h3s_${storyId.slice(0, 8)}`,
      loras,
      sampler: sampler || undefined,
      scheduler: scheduler || undefined,
    });

    return NextResponse.json({ promptId, project });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not start the video.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
