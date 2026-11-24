import { NextResponse } from "next/server";
import { readAppSettings, writeAppSettings } from "@/lib/app-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET — the app-wide switches (Settings page).
export async function GET() {
  return NextResponse.json({ settings: await readAppSettings() });
}

// PATCH { aiCaching? } — changes the switches named.
export async function PATCH(request: Request) {
  const body = await request.json().catch(() => ({}));
  return NextResponse.json({ settings: await writeAppSettings(body) });
}
