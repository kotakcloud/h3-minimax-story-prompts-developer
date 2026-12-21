import { cutClip } from "@/lib/clip";

export const maxDuration = 600;

// POST {src, start, end} — the part of one of the app's own videos from start to end (seconds), as an MP4 download.
// src is the address the player plays (an /api/ address on this server); anything else is refused.
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { src?: string; start?: number; end?: number };
    // The address the browser used (Host): the request URL names the server's bind address, not that.
    const host = request.headers.get("host") || "";
    let source: URL;
    try {
      source = new URL(body.src || "", `http://${host}`);
    } catch {
      return Response.json({ error: "Pick a video to cut." }, { status: 400 });
    }
    if (!host || source.host !== host || !source.pathname.startsWith("/api/")) {
      return Response.json({ error: "Only the app's own videos can be cut." }, { status: 400 });
    }
    const clip = await cutClip(source, Number(body.start), Number(body.end));
    return new Response(new Uint8Array(clip), {
      headers: { "Content-Type": "video/mp4", "Cache-Control": "no-store" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not cut the clip.";
    return Response.json({ error: message.slice(0, 800) }, { status: 400 });
  }
}
