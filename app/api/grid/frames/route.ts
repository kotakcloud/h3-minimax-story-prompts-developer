import { NextResponse } from "next/server";
import { comfyViewUrl } from "@/lib/comfyui";
import { parseModelChain } from "@/lib/models";
import { chatJson } from "@/lib/openrouter";
import { MAX_FRAME_SECONDS, fitDuration } from "@/lib/dialogue";
import { analysisBlock, readPrompt } from "@/lib/prompts";
import { locationForAi, frameLocationId, hasManyLocations, locationsBlock, propsBlock, withPlaceCuts, type Places } from "@/lib/locations";
import type { Character, Frame, StoryLocation, StoryProp } from "@/lib/types";
import { withOtherTool } from "@/lib/other-ai";

export const maxDuration = 180;

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

// One frame per storyboard panel, written by a model that looks at the grid picture.
// Also answers "… with another AI tool" (lib/other-ai.ts).
export const POST = withOtherTool(handlePost);

async function handlePost(request: Request) {
  try {
    const body = (await request.json()) as {
      gist?: string;
      title?: string;
      characters?: Character[];
      location?: StoryLocation;
      moreLocations?: StoryLocation[];
      props?: StoryProp[];
      analysis?: unknown;
      image?: { filename?: string; subfolder?: string; type?: string };
      rows?: number;
      cols?: number;
      model?: string;
    };
    const chain = parseModelChain(body.model);
    if (chain.error) {
      return NextResponse.json({ error: chain.error }, { status: 400 });
    }
    const rows = Math.round(Number(body.rows) || 0);
    const cols = Math.round(Number(body.cols) || 0);
    const image = body.image;
    if (rows < 1 || cols < 1 || rows * cols < 2 || rows * cols > 16) {
      return NextResponse.json({ error: "The grid needs 2 to 16 panels." }, { status: 400 });
    }
    if (!image?.filename || /[\\/]/.test(image.filename) || (image.subfolder || "").includes("..")) {
      return NextResponse.json({ error: "Select the storyboard grid image first." }, { status: 400 });
    }

    const picture = await fetch(
      comfyViewUrl({ filename: image.filename, subfolder: image.subfolder || "", type: image.type || "output" }),
    );
    if (!picture.ok) {
      return NextResponse.json({ error: `ComfyUI could not return the grid image (${picture.status}).` }, { status: 502 });
    }
    const dataUrl = `data:image/png;base64,${Buffer.from(await picture.arrayBuffer()).toString("base64")}`;

    const system = await readPrompt("prompts/grid-frames-system.md");
    const analysis = analysisBlock(body.analysis);
    const places: Places = { location: body.location, moreLocations: body.moreLocations, props: body.props };
    const extra = [locationsBlock(places), propsBlock(places)].filter(Boolean).flatMap((block) => ["", block]);
    const user = [
      `The attached picture is a ${rows} x ${cols} storyboard grid: ${rows * cols} panels, read left to right, top to bottom.`,
      "",
      `STORY TITLE: ${body.title?.trim() || "Untitled story"}`,
      "",
      `GIST:\n${body.gist?.trim() || "(not provided: tell the story the panels show)"}`,
      "",
      `CHARACTER LOCK:\n${JSON.stringify(body.characters || [], null, 2)}`,
      "",
      `LOCATION:\n${JSON.stringify(locationForAi(body.location), null, 2)}`,
      ...extra,
      ...(analysis ? ["", `STORY ANALYSIS:\n${analysis}`] : []),
    ].join("\n");

    let data: unknown;
    try {
      data = await chatJson(system, user, {
        maxTokens: 6000,
        models: chain.models,
        images: [dataUrl],
        // The same picture for "… with another AI tool", as the browser can download it.
        attachments: [
          {
            label: `the ${rows} x ${cols} storyboard grid (${image.filename})`,
            url: `/api/image/view?${new URLSearchParams({ filename: image.filename, subfolder: image.subfolder || "", type: image.type || "output" })}`,
          },
        ],
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        `${message} Reading the grid needs a model that can see images, e.g. google/gemini-3.7-flash (sidebar).`,
      );
    }
    const rowsIn = Array.isArray((data as { frames?: unknown })?.frames) ? (data as { frames: unknown[] }).frames : [];
    const count = rows * cols;
    const frames: Frame[] = Array.from({ length: count }, (_, index) => {
      const panel = index + 1;
      const row = (rowsIn.find((item) => Number((item as { panel?: unknown })?.panel) === panel) ??
        rowsIn[index] ??
        {}) as Record<string, unknown>;
      const duration = fitDuration(
        Math.min(MAX_FRAME_SECONDS, Math.max(4, Math.round(Number(row.duration) || 5))),
        asString(row.summary),
        MAX_FRAME_SECONDS,
      );
      return {
        id: `f${panel}`,
        title: asString(row.title) || `Panel ${panel}`,
        summary: asString(row.summary),
        duration,
        panel,
        join: row.join === "continuous" ? "continuous" : "cut",
        ...(hasManyLocations(places) ? { location: frameLocationId(places, row.location) } : {}),
      };
    });
    if (frames.some((frame) => !frame.summary)) {
      throw new Error("The model did not describe every panel. Try again or pick another model.");
    }
    // Character looks as drawn in the panels, for the locked ids only.
    const known = new Set((body.characters || []).map((character) => character.id));
    const looks = (Array.isArray((data as { characters?: unknown })?.characters)
      ? (data as { characters: unknown[] }).characters
      : []
    )
      .map((item) => item as Record<string, unknown>)
      .map((item) => ({ id: asString(item.id), look: asString(item.look) }))
      .filter((item) => item.look && known.has(item.id));
    return NextResponse.json({ frames: withPlaceCuts(places, frames), looks });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Reading the grid failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
