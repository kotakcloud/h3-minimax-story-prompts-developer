import { NextResponse } from "next/server";
import { chatJson } from "@/lib/openrouter";
import { parseModelChain } from "@/lib/models";
import { readPrompt } from "@/lib/prompts";
import { normalizeShortsCheck } from "@/lib/shorts";
import type { ShortsCandidate, ShortsCheck } from "@/lib/types";
import { withOtherTool } from "@/lib/other-ai";

export const maxDuration = 180;

// Shorts check (stateless like the other AI steps; the caller saves story.shortsCheck).
// Body: {text: shortsInput(story).text, source, unit, model}.
export const POST = withOtherTool(handlePost);

async function handlePost(request: Request) {
  try {
    const body = (await request.json()) as { text?: string; source?: ShortsCheck["source"]; unit?: ShortsCandidate["unit"]; model?: string };
    const chain = parseModelChain(body.model);
    if (chain.error) {
      return NextResponse.json({ error: chain.error }, { status: 400 });
    }
    const text = body.text?.trim();
    if (!text) {
      return NextResponse.json({ error: "Write a story gist first." }, { status: 400 });
    }
    const system = await readPrompt("prompts/shorts-check-system.md");
    const data = await chatJson(system, `Check this story for Shorts.\n\n${text}`, { maxTokens: 5000, models: chain.models });
    const source = body.source === "segments" ? "segments" : "gist";
    const unit = body.unit === "segment" ? "segment" : "beat";
    return NextResponse.json({ shortsCheck: normalizeShortsCheck(data, source, unit) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Shorts check failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
