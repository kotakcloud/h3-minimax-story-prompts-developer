import { NextResponse } from "next/server";
import { listSamplers } from "@/lib/comfyui";

export const dynamic = "force-dynamic";

// The samplers ComfyUI offers (KSamplerSelect), for the Sampler list on the Video step.
export async function GET() {
  try {
    return NextResponse.json({ samplers: await listSamplers() });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not list the samplers.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
