import { NextResponse } from "next/server";
import { NARRATION_OUTSIDE_WRITE } from "@/lib/narration-text";
import { chatJson } from "@/lib/openrouter";
import { parseModelChain } from "@/lib/models";
import { cutOffLines, fitDuration, missingLines, speakerProblems } from "@/lib/dialogue";
import { clampDuration, unwrapPrompt } from "@/lib/parse";
import {
  analysisBlock,
  dialogueTimingFix,
  ensureContinuousOpener,
  missingLinesFix,
  speakerFix,
  onScreenTextFix,
  onScreenTextMentions,
  promptTimestamps,
  readPrompt,
  readPromptWithFormats,
  timestampFix,
  undefinedSubjects,
  undefinedSubjectsFix,
} from "@/lib/prompts";
import { isFreshShot, storyboardInstructions, type GridFeed } from "@/lib/grid";
import { cameraInstruction, cameraMisses, cameraRequirement } from "@/lib/camera";
import { locationForAi, allLocations, frameLocation, frameLocationId, hasManyLocations, propsBlock, withPlaceCuts, type Places } from "@/lib/locations";
import type { BreakdownResult, PromptSegment, StoryLocation, StoryProp } from "@/lib/types";
import { withOtherTool } from "@/lib/other-ai";
import { readAppSettings } from "@/lib/app-settings";

export const maxDuration = 300;

// OpenRouter occasionally stalls on one request for minutes. If a frame has not
// answered by then, send the same request again and keep whichever finishes first.
const BACKUP_AFTER_MS = 75_000;

// Continuation segments carry 0.92 s of the previous segment at their start.
function continuationEnd(duration: number): string {
  const total = duration + 0.92;
  const seconds = Math.floor(total);
  const millis = Math.round((total - seconds) * 1000);
  return `00:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

function withBackupRequest<T>(run: () => Promise<T>, backupAfterMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let running = 0;
    let backupSent = false;

    const sendBackup = (reason: string) => {
      if (settled || backupSent) return;
      backupSent = true;
      clearTimeout(timer);
      console.log(`[prompts] frame ${label}: ${reason}; sending a backup request`);
      launch();
    };

    const launch = () => {
      running += 1;
      run().then(
        (value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          running -= 1;
          if (settled) return;
          if (!backupSent) {
            sendBackup(`request failed (${error instanceof Error ? error.message : error})`);
          } else if (running === 0) {
            settled = true;
            reject(error);
          }
        },
      );
    };

    const timer = setTimeout(() => sendBackup(`no answer after ${backupAfterMs / 1000}s`), backupAfterMs);
    launch();
  });
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function normalize(data: unknown, fallback: BreakdownResult): PromptSegment[] {
  if (!data || typeof data !== "object") {
    throw new Error("Prompt result was not an object.");
  }

  const raw = data as Record<string, unknown>;
  const rows = Array.isArray(raw.segments) ? raw.segments : [];
  const byId = new Map(
    rows.map((item) => {
      const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      return [asString(row.id), row];
    }),
  );

  const segments = fallback.frames.map((frame, index) => {
    const row = byId.get(frame.id) ?? rows[index];
    const record = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
    const prompt = unwrapPrompt(asString(record.prompt));
    if (!prompt) {
      throw new Error(`Missing H3 prompt for frame ${frame.id}.`);
    }
    return {
      id: frame.id,
      // The frame's length, fitted to its lines; timestamps are written for it.
      duration: frame.duration,
      prompt,
    };
  });

  if (segments.length === 0) {
    throw new Error("The model returned no prompts.");
  }

  return segments;
}

// Also answers "… with another AI tool" (lib/other-ai.ts).
export const POST = withOtherTool(handlePost);

async function handlePost(request: Request) {
  try {
    const body = (await request.json()) as {
      gist?: string;
      title?: string;
      characters?: BreakdownResult["characters"];
      frames?: BreakdownResult["frames"];
      reference?: boolean;
      location?: StoryLocation;
      // More places (L2…) and recurring props; a frame's "location" says where it plays (lib/locations.ts).
      moreLocations?: StoryLocation[];
      props?: StoryProp[];
      layout?: string;
      analysis?: unknown;
      promptStyle?: string;
      tips?: boolean;
      model?: string;
      // The story's narration is added outside the video (lib/narration-text.ts).
      narrationOutside?: boolean;
      // The selected reference image is a storyboard grid.
      grid?: { rows?: number; cols?: number; feed?: string };
      // Write prompts only for these frame ids (all frames still go along as context), e.g. after splitting one segment.
      only?: string[];
    };
    // The story's OpenRouter model chain; blank = the .env default.
    const chain = parseModelChain(body.model);
    if (chain.error) {
      return NextResponse.json({ error: chain.error }, { status: 400 });
    }

    // A frame in another place than the one before it is a cut (also when the owner changed a frame's place by hand).
    const frames = withPlaceCuts({ location: body.location, moreLocations: body.moreLocations }, Array.isArray(body.frames) ? body.frames : []);
    if (frames.length === 0) {
      return NextResponse.json({ error: "Add at least one frame first." }, { status: 400 });
    }

    const places: Places = { location: body.location, moreLocations: body.moreLocations, props: body.props };
    const many = hasManyLocations(places);
    const props = propsBlock(places);
    // The story context: one place as before, or every place (the same text for every segment, so caching still works).
    const locationContext = many
      ? [
          `LOCATIONS (L1 is the main location, the place of the reference image; each frame's "location" says where it plays):\n${JSON.stringify(
            allLocations(places).map(({ id, name, description }) => ({ id, name, description })),
            null,
            2,
          )}`,
          ...(props ? ["", props] : []),
        ]
      : [`LOCATION (shown in <Picture 1>):\n${JSON.stringify(locationForAi(body.location), null, 2)}`, ...(props ? ["", props] : [])];
    const breakdown: BreakdownResult = {
      title: body.title?.trim() || "Untitled story",
      characters: Array.isArray(body.characters) ? body.characters : [],
      frames: frames.map((frame, index) => ({
        id: frame.id || `f${index + 1}`,
        title: frame.title?.trim() || `Frame ${index + 1}`,
        summary: frame.summary?.trim() || "",
        // Long dialogue lengthens the frame, also when it was edited after the breakdown.
        duration: fitDuration(clampDuration(frame.duration), frame.summary || "", undefined, body.narrationOutside === true),
        ...(frame.panel ? { panel: Math.round(Number(frame.panel)) } : {}),
        ...(frame.join === "cut" || frame.join === "continuous" ? { join: frame.join } : {}),
        // The owner's camera choice, as the words the AI gets.
        ...(cameraInstruction(frame) ? { camera: cameraInstruction(frame) } : {}),
        ...(many ? { location: frameLocationId(places, frame.location) } : {}),
      })),
    };
    const grid =
      body.grid && Number(body.grid.rows) >= 1 && Number(body.grid.cols) >= 1
        ? {
            rows: Math.round(Number(body.grid.rows)),
            cols: Math.round(Number(body.grid.cols)),
            feed: (body.grid.feed === "panels" ? "panels" : "whole") as GridFeed,
          }
        : null;

    // One call per frame, all in parallel: a single call for the whole story regularly
    // ran past several minutes, while per-frame calls finish in well under that.
    const reference = body.reference === true;
    // Story V2 style exists only for reference-image (Ref2VA) prompts.
    const v2 = reference && body.promptStyle === "story-v2";
    const tips = { tips: body.tips !== false };
    const system = v2
      ? await readPromptWithFormats("prompts/h3-ref2va-v2-system.md", tips)
      : reference
        ? await readPromptWithFormats("prompts/h3-ref2va-system.md", tips)
        : await readPrompt("prompts/h3-t2va-system.md", tips);
    const analysis = analysisBlock(body.analysis);
    const { aiCaching: caching } = await readAppSettings();
    const only = Array.isArray(body.only) && body.only.length > 0 ? new Set(body.only.map(String)) : null;
    const perFrame = await Promise.all(
      breakdown.frames.map(async (frame, index) => {
        if (only && !only.has(frame.id)) return [];
        // A cut (or the first segment) starts a fresh shot; everything else continues the take.
        const fresh = isFreshShot(index, frame.join);
        const storyboard =
          reference && grid && frame.panel
            ? storyboardInstructions(frame.panel, grid.rows, grid.cols, grid.feed, fresh)
            : [];
        // Several places: where this segment plays.
        const here = many && (v2 || reference) ? frameLocation(places, frames[index] || {}) : undefined;
        const lines = v2
          ? [
              `Write exactly one Story V2 Ref2VA H3 prompt for segment ${index + 1} of ${breakdown.frames.length} (id "${frame.id}", ${frame.duration} s). No timestamps anywhere.`,
              index === 0
                ? "This is SEGMENT 1: a fresh shot in the place of <Picture 1>."
                : fresh
                  ? "This segment starts with a CUT: a fresh shot, so it does NOT open with the already-in-progress sentence; one continuous take inside the segment."
                  : "This is a CONTINUOUS segment: [Shot 1] opens with the exact already-in-progress sentence and the take never cuts.",
              "Leave out every character who is not in this segment's shot. Name the background on both sides of the frame.",
              "Keep character identity locked and stay continuous with the neighbouring segments.",
              "",
              `STORY TITLE: ${breakdown.title}`,
              "",
              `ORIGINAL GIST:\n${body.gist?.trim() || "(not provided)"}`,
              "",
              `CHARACTER LOCK (S1 = <Subject 1>, S2 = <Subject 2>, …):\n${JSON.stringify(breakdown.characters, null, 2)}`,
              "",
              ...locationContext,
              "",
              `<Picture 1> LAYOUT: ${body.layout?.trim() || "(not provided)"}`,
            ]
          : reference
          ? [
              `Write exactly one Ref2VA H3 prompt for segment ${index + 1} of ${breakdown.frames.length} (id "${frame.id}", ${frame.duration} s).`,
              fresh
                ? `This is ${index === 0 ? "SEGMENT 1" : "a new shot after a CUT"}: it starts fresh${storyboard.length ? " on its storyboard panel" : here && here.id !== "L1" ? " in this segment's own place (the people come from <Picture 1>, the place does not)" : " from <Picture 1>"}; timestamps run 00:00.000 to 00:${String(frame.duration).padStart(2, "0")}.000, and it does NOT open on the previous shot's final moment.`
                : `This is a CONTINUATION segment: open with the previous shot's final moment; content timestamps run 00:00.920 to ${continuationEnd(frame.duration)}.`,
              "Keep character identity locked and stay continuous with the neighbouring segments.",
              "",
              `STORY TITLE: ${breakdown.title}`,
              "",
              `ORIGINAL GIST:\n${body.gist?.trim() || "(not provided)"}`,
              "",
              `CHARACTER LOCK (S1 = <Subject 1>, S2 = <Subject 2>, …):\n${JSON.stringify(breakdown.characters, null, 2)}`,
              "",
              ...locationContext,
              "",
              `<Picture 1> LAYOUT: ${body.layout?.trim() || "(not provided)"}`,
            ]
          : [
              `Write exactly one T2VA H3 prompt for frame ${index + 1} of ${breakdown.frames.length} (id "${frame.id}"). Keep character identity locked and stay continuous with the neighbouring frames.`,
              "",
              `STORY TITLE: ${breakdown.title}`,
              "",
              `ORIGINAL GIST:\n${body.gist?.trim() || "(not provided)"}`,
              "",
              `CHARACTER LOCK:\n${JSON.stringify(breakdown.characters, null, 2)}`,
            ];
        // Several places: this segment's own place goes with its instructions, restated so a place the story returns
        // to looks the same each time.
        if (here) {
          const where =
            storyboard.length > 0
              ? " (its storyboard panel shows it)"
              : here.id === "L1"
                ? " (the place of <Picture 1>)"
                : ", NOT the place shown in <Picture 1>: keep the people from <Picture 1> and put them in this place";
          lines.splice(
            lines.indexOf(""),
            0,
            `This segment plays in ${here.id} "${here.name}"${where}. Name the place with this exact name and restate its key look from LOCATIONS (walls, floor, main objects, light, time of day) in the same words every time the story is there.`,
          );
        }
        const camera = cameraInstruction(frames[index] || {});
        // The lines before the first blank one are this segment's own instructions; the rest is the story context,
        // the same for every segment.
        const head = lines.slice(0, lines.indexOf(""));
        const thisFrame = `FRAMES (write this one only):\n${JSON.stringify([frame], null, 2)}`;
        const allFrames = `ALL FRAMES (context only):\n${JSON.stringify(breakdown.frames, null, 2)}`;
        const user = caching
          ? // AI prompt caching (Settings): the shared story context first, this segment's part last, so every
            // segment's request (and its correction) starts with the same long text a provider can cache.
            [
              ...lines.slice(lines.indexOf("") + 1),
              ...(analysis ? ["", `STORY ANALYSIS:\n${analysis}`] : []),
              ...(body.narrationOutside === true ? ["", NARRATION_OUTSIDE_WRITE] : []),
              "",
              allFrames,
              "",
              ...head,
              ...(storyboard.length ? ["", ...storyboard] : []),
              "",
              thisFrame,
              ...(camera ? ["", cameraRequirement(camera)] : []),
            ].join("\n")
          : [
              ...lines,
              ...(storyboard.length ? ["", ...storyboard] : []),
              ...(analysis ? ["", `STORY ANALYSIS:\n${analysis}`] : []),
              ...(body.narrationOutside === true ? ["", NARRATION_OUTSIDE_WRITE] : []),
              "",
              allFrames,
              "",
              thisFrame,
              ...(camera ? ["", cameraRequirement(camera)] : []),
            ].join("\n");
        // "… with another AI tool" in one chat: from the second segment on, only what is new for this one (its own
        // instructions, storyboard lines, frame and camera); the rules and the story context were in the first message.
        const contextNames = [
          "STORY TITLE",
          "ORIGINAL GIST",
          "CHARACTER LOCK",
          ...(v2 || reference ? [many ? "LOCATIONS" : "LOCATION", ...(props ? ["PROPS"] : []), "<Picture 1> LAYOUT"] : []),
          ...(analysis ? ["STORY ANALYSIS"] : []),
          "ALL FRAMES",
        ];
        const sameChat = [
          `Next segment, same task: the instructions and story context from my first message in this chat still apply and are not repeated (${contextNames.join(", ")}).`,
          "",
          ...head,
          ...(storyboard.length ? ["", ...storyboard] : []),
          "",
          thisFrame,
          ...(camera ? ["", cameraRequirement(camera)] : []),
        ].join("\n");
        const generate = async (request: string, label: string, shortRequest: string) => {
          const data = await withBackupRequest(
            () =>
              chatJson(system, request, { maxTokens: 6000, timeoutMs: 180_000, models: chain.models, label, short: shortRequest }),
            BACKUP_AFTER_MS,
            frame.id,
          );
          const segments = normalize(data, { ...breakdown, frames: [frame] }).map((segment) => ({
            ...segment,
            ...(frame.panel ? { panel: frame.panel } : {}),
            ...(frame.join ? { join: frame.join } : {}),
          }));
          return v2 && !fresh
            ? segments.map((segment) => ({ ...segment, prompt: ensureContinuousOpener(segment.prompt) }))
            : segments;
        };
        const which = `segment ${index + 1} of ${breakdown.frames.length}`;
        const segments = await generate(user, which, sameChat);
        // One retry when the prompt still asks H3 to draw text (thought bubbles, captions…)
        // or, in Story V2 style, still carries timestamps or names a subject who is not in the shot.
        const hits = segments.flatMap((segment) => onScreenTextMentions(segment.prompt));
        const times = v2 ? segments.flatMap((segment) => promptTimestamps(segment.prompt)) : [];
        const ghosts = v2 ? [...new Set(segments.flatMap((segment) => undefinedSubjects(segment.prompt)))] : [];
        // Storyboard segments must name <Picture 1> as the storyboard.
        const noBoard = storyboard.length > 0 && segments.some((segment) => !/storyboard/i.test(segment.prompt));
        // Timed prompts: a line that starts too late gets cut off in the video.
        const short = segments.flatMap((segment) => cutOffLines(segment.prompt));
        // The speaker has to be on screen: H3 moves the mouth of whoever is.
        const voiceOnly = breakdown.characters.filter((character) => character.voiceOnly).map((character) => character.id);
        const speakers = [...new Set(segments.flatMap((segment) => speakerProblems(segment.prompt, voiceOnly)))];
        const missing = reference ? segments.flatMap((segment) => missingLines(frame.summary, segment.prompt)) : [];
        // The owner's camera choice has to be in the prompt.
        const cameraMissing = [...new Set(segments.flatMap((segment) => cameraMisses(frames[index] || {}, segment.prompt)))];
        const clean = hits.length === 0 && times.length === 0 && ghosts.length === 0 && !noBoard && cameraMissing.length === 0;
        if (clean && short.length === 0 && speakers.length === 0 && missing.length === 0) return segments;
        if (missing.length) console.log(`[prompts] frame ${frame.id}: ${missing.length} spoken line(s) left out; rewriting`);
        if (speakers.length) console.log(`[prompts] frame ${frame.id}: ${speakers.join(", ")}; rewriting`);
        if (short.length) console.log(`[prompts] frame ${frame.id}: ${short.length} spoken line(s) cut off; rewriting`);
        if (noBoard) console.log(`[prompts] frame ${frame.id}: storyboard line missing; rewriting`);
        if (cameraMissing.length) console.log(`[prompts] frame ${frame.id}: camera choice left out (${cameraMissing.join(", ")}); rewriting`);
        if (hits.length) console.log(`[prompts] frame ${frame.id}: on-screen text (${hits.join(", ")}); rewriting`);
        if (times.length) console.log(`[prompts] frame ${frame.id}: timestamps in a V2 prompt (${times.join(", ")}); rewriting`);
        if (ghosts.length) console.log(`[prompts] frame ${frame.id}: undefined subjects in a V2 prompt (${ghosts.join(", ")}); rewriting`);
        const fixes = [
          hits.length ? onScreenTextFix(hits) : "",
          times.length ? timestampFix(times) : "",
          ghosts.length ? undefinedSubjectsFix(ghosts) : "",
          noBoard ? `CORRECTION: the <Picture 1> line is missing. ${storyboard[1]}` : "",
          short.length ? dialogueTimingFix(short) : "",
          speakers.length ? speakerFix(speakers) : "",
          missing.length ? missingLinesFix(missing) : "",
          cameraMissing.length
            ? `CORRECTION: the prompt leaves out the owner's camera choice (${cameraMissing.join(", ")}). Name it plainly in the prompt.\n${cameraRequirement(camera)}`
            : "",
        ].filter(Boolean);
        return generate(
          `${user}

${fixes.join("\n\n")}`,
          `${which} (a correction)`,
          [
            `A correction for ${which} (id "${frame.id}"), which you answered earlier in this chat: write that segment's prompt again with these fixes. Everything else from before still applies.`,
            "",
            ...head,
            "",
            fixes.join("\n\n"),
            "",
            thisFrame,
          ].join("\n"),
        );
      }),
    );
    return NextResponse.json({ segments: perFrame.flat() });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Prompt generation failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
