import { NextResponse } from "next/server";
import { isSlot, readBranding, readPublishOptions, removeBrandingClip, saveBrandingClip, writePublishOptions } from "@/lib/publish";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

// GET — the intro and outro videos set for landscape and portrait, and the publish options (fades, outro plays).
export async function GET() {
  return NextResponse.json({ branding: await readBranding(), options: await readPublishOptions() });
}

// PATCH { fadeIn: {on, seconds}, fadeOut: {on, seconds}, outroLoops: {landscape, portrait} } — saves the publish options.
export async function PATCH(request: Request) {
  const body = await request.json().catch(() => ({}));
  return NextResponse.json({ options: await writePublishOptions(body) });
}

// PUT ?slot=intro-landscape|outro-landscape|intro-portrait|outro-portrait&name=<file name>, the video file as the
// body — sets that intro or outro (replacing the one there).
export async function PUT(request: Request) {
  const params = new URL(request.url).searchParams;
  const slot = params.get("slot");
  if (!isSlot(slot)) return NextResponse.json({ error: "Unknown intro/outro slot." }, { status: 400 });
  if (!request.body) return NextResponse.json({ error: "Choose a video to upload." }, { status: 400 });
  try {
    return NextResponse.json({ branding: await saveBrandingClip(slot, params.get("name") || "video.mp4", request.body) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the video.";
    return NextResponse.json({ error: message.slice(0, 600) }, { status: 400 });
  }
}

// DELETE ?slot= — removes that intro or outro.
export async function DELETE(request: Request) {
  const slot = new URL(request.url).searchParams.get("slot");
  if (!isSlot(slot)) return NextResponse.json({ error: "Unknown intro/outro slot." }, { status: 400 });
  return NextResponse.json({ branding: await removeBrandingClip(slot) });
}
