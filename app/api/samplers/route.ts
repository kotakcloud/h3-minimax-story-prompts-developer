import { NextResponse } from "next/server";
import { listSamplers, listSchedulers } from "@/lib/comfyui";

export const dynamic = "force-dynamic";

// The samplers (KSamplerSelect) and schedulers (BasicScheduler) ComfyUI offers, for the lists on the Video step.
export async function GET() {
  try {
    const [samplers, schedulers] = await Promise.all([listSamplers(), listSchedulers()]);
    return NextResponse.json({ samplers, schedulers });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not list the samplers and schedulers.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
