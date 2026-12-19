import { NextResponse } from "next/server";
import { uploadReferenceImage } from "@/lib/comfyui";
import { readProject, setProjectSheet } from "@/lib/project-store";

type RouteContext = { params: Promise<{ id: string }> };

const ID = /^[a-zA-Z0-9_-]+$/;

// A character card's reference sheet. POST multipart { cardId, file } stores the picture in ComfyUI's output folder
// h3-cast/<project id>/; DELETE ?cardId= removes it from the card (the file stays).
export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!ID.test(id) || !(await readProject(id))) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  const form = await request.formData();
  const cardId = String(form.get("cardId") || "");
  const file = form.get("file");
  if (!/^S\d+$/.test(cardId)) return NextResponse.json({ error: "Missing character." }, { status: 400 });
  if (!(file instanceof File) || !/^image\/(png|jpe?g|webp)$/.test(file.type)) return NextResponse.json({ error: "Choose a PNG, JPG or WebP picture." }, { status: 400 });
  if (file.size > 30 * 1024 * 1024) return NextResponse.json({ error: "The picture is over 30 MB." }, { status: 400 });
  const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  const image = await uploadReferenceImage(file, `h3-cast/${id}`, `${cardId}-sheet-${stamp}.${ext}`);
  const project = await setProjectSheet(id, cardId, { ...image, source: `upload: ${file.name}`.slice(0, 160), createdAt: new Date().toISOString() });
  return NextResponse.json({ project });
}

export async function DELETE(request: Request, context: RouteContext) {
  const { id } = await context.params;
  const cardId = new URL(request.url).searchParams.get("cardId") || "";
  if (!/^S\d+$/.test(cardId)) return NextResponse.json({ error: "Missing character." }, { status: 400 });
  const project = await setProjectSheet(id, cardId, null);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  return NextResponse.json({ project });
}
