import { NextResponse } from "next/server";
import { chatJson } from "@/lib/openrouter";
import { parseModelChain } from "@/lib/models";
import { clampDuration } from "@/lib/parse";
import { MAX_FRAME_SECONDS, fitDuration } from "@/lib/dialogue";
import { analysisBlock, readPromptWithFormats } from "@/lib/prompts";
import { locationForAi, frameLocationId, hasManyLocations, locationsBlock, propsBlock, withPlaceCuts, type Places } from "@/lib/locations";
import type { BreakdownResult, Character, Frame, StoryLocation, StoryProp } from "@/lib/types";
import { withOtherTool } from "@/lib/other-ai";

export const maxDuration = 120;

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function normalize(data: unknown, lockedCharacters: Character[], places: Places = {}): BreakdownResult {
  if (!data || typeof data !== "object") {
    throw new Error("Breakdown result was not an object.");
  }

  const raw = data as Record<string, unknown>;
  const charactersIn = Array.isArray(raw.characters) ? raw.characters : [];
  const framesIn = Array.isArray(raw.frames) ? raw.frames : [];

  const characters: Character[] = lockedCharacters.length > 0 ? lockedCharacters : charactersIn.map((item, index) => {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    return {
      id: asString(row.id, `S${index + 1}`),
      name: asString(row.name, `Character ${index + 1}`),
      look: asString(row.look, "Appearance not specified."),
    };
  });

  const frames: Frame[] = framesIn.map((item, index) => {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    return {
      id: asString(row.id, `f${index + 1}`),
      title: asString(row.title, `Frame ${index + 1}`),
      summary: asString(row.summary),
      duration: fitDuration(clampDuration(row.duration, 8, MAX_FRAME_SECONDS), asString(row.summary), MAX_FRAME_SECONDS),
      // Stories with more than one place: which one this frame plays in.
      ...(hasManyLocations(places) ? { location: frameLocationId(places, row.location) } : {}),
    };
  });

  if (frames.length === 0) {
    throw new Error("The model returned no frames.");
  }

  return {
    title: asString(raw.title, "Untitled story"),
    characters,
    frames: withPlaceCuts(places, frames),
  };
}

// Also answers "… with another AI tool" (lib/other-ai.ts).
export const POST = withOtherTool(handlePost);

async function handlePost(request: Request) {
  try {
    const body = (await request.json()) as {
      gist?: string;
      characters?: Character[];
      location?: StoryLocation;
      moreLocations?: StoryLocation[];
      props?: StoryProp[];
      layout?: string;
      analysis?: unknown;
      model?: string;
      // The owner's own instructions for this break-down.
      instructions?: string;
    };
    // The story's OpenRouter model chain; blank = the .env default.
    const chain = parseModelChain(body.model);
    if (chain.error) {
      return NextResponse.json({ error: chain.error }, { status: 400 });
    }
    const gist = body.gist?.trim();
    if (!gist) {
      return NextResponse.json({ error: "Paste a story gist first." }, { status: 400 });
    }
    const characters = Array.isArray(body.characters) ? body.characters : [];

    const parts = [`Break this story gist into H3 frames.`, "", `GIST:\n${gist}`];
    if (characters.length > 0) {
      parts.push("", `CHARACTERS (locked):\n${JSON.stringify(characters, null, 2)}`);
    }
    if (body.location?.description?.trim()) {
      parts.push("", `LOCATION:\n${JSON.stringify(locationForAi(body.location), null, 2)}`);
    }
    const places: Places = { location: body.location, moreLocations: body.moreLocations, props: body.props };
    for (const block of [locationsBlock(places), propsBlock(places)]) if (block) parts.push("", block);
    if (body.layout?.trim()) {
      parts.push("", `REFERENCE LAYOUT:\n${body.layout.trim()}`);
    }
    const analysis = analysisBlock(body.analysis);
    if (analysis) {
      parts.push("", `STORY ANALYSIS:\n${analysis}`);
    }
    const instructions = typeof body.instructions === "string" ? body.instructions.trim().slice(0, 2000) : "";
    if (instructions) {
      parts.push(
        "",
        "EXTRA INSTRUCTIONS FROM THE OWNER (follow them; where they differ from the rules above, they win, except that every spoken line stays word for word):",
        instructions,
      );
    }

    const system = await readPromptWithFormats("prompts/breakdown-system.md");
    const data = await chatJson(system, parts.join("\n"), { maxTokens: 4000, models: chain.models });

    return NextResponse.json(normalize(data, characters, places));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Breakdown failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
