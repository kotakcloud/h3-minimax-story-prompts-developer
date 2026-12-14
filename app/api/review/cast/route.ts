import { readFile } from "node:fs/promises";
import path from "node:path";
import { REVIEW_CAST, REVIEW_CAST_DIR } from "@/lib/review-cast";

// A cast portrait for the Review step: ?name=<cast name>. Only names in lib/review-cast.ts are served.
export async function GET(request: Request) {
  const name = new URL(request.url).searchParams.get("name") || "";
  const fileName = Object.prototype.hasOwnProperty.call(REVIEW_CAST, name) ? REVIEW_CAST[name] : "";
  if (!fileName) return new Response("Unknown cast member", { status: 404 });
  const file = path.join(REVIEW_CAST_DIR, fileName);
  try {
    const bytes = await readFile(file);
    return new Response(bytes, {
      headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600" },
    });
  } catch {
    return new Response("Picture not found", { status: 404 });
  }
}
