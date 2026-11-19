"use client";

import { useEffect, useMemo, useState } from "react";
import { detectScenes, evenScenes, type SceneRect } from "@/lib/grid-detect";

// label: shown in the list; name: the picture's own name, for the cut scene's name.
export type GridSource = { id: string; label: string; name: string; src: string };

// Pick one scene of a storyboard sheet as a segment's picture: the scenes are found automatically from the gutters
// between them (an even rows x cols split when the sheet has none), shown as tiles, and the clicked one is cut out at
// full size and handed back as a PNG file.
export function GridScenePicker({
  sources,
  initialId,
  title,
  busy,
  onPick,
  onClose,
}: {
  sources: GridSource[];
  initialId: string;
  title: string;
  busy: boolean;
  onPick: (file: File) => void;
  onClose: () => void;
}) {
  const [sourceId, setSourceId] = useState(initialId || sources[0]?.id || "");
  const [picture, setPicture] = useState<{ id: string; canvas: HTMLCanvasElement } | null>(null);
  const [error, setError] = useState("");
  // Even split instead of the found scenes ("" = the found scenes).
  const [even, setEven] = useState<{ rows: number; cols: number } | null>(null);
  const source = sources.find((item) => item.id === sourceId);

  useEffect(() => {
    if (!source) return;
    let stopped = false;
    const image = new Image();
    image.onload = () => {
      if (stopped) return;
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext("2d")!.drawImage(image, 0, 0);
      setPicture({ id: source.id, canvas });
      setError("");
    };
    image.onerror = () => !stopped && setError("Could not load that picture.");
    image.src = source.src;
    return () => {
      stopped = true;
    };
  }, [source]);

  const canvas = picture?.id === sourceId ? picture.canvas : null;
  const found = useMemo<SceneRect[]>(() => {
    if (!canvas) return [];
    const context = canvas.getContext("2d")!;
    return detectScenes(context.getImageData(0, 0, canvas.width, canvas.height));
  }, [canvas]);
  const scenes = canvas && even ? evenScenes(canvas.width, canvas.height, even.rows, even.cols) : found;
  const thumbnails = useMemo(
    () =>
      canvas
        ? scenes.map((scene) => {
            const thumb = document.createElement("canvas");
            const scale = Math.min(1, 320 / scene.w);
            thumb.width = Math.max(1, Math.round(scene.w * scale));
            thumb.height = Math.max(1, Math.round(scene.h * scale));
            thumb.getContext("2d")!.drawImage(canvas, scene.x, scene.y, scene.w, scene.h, 0, 0, thumb.width, thumb.height);
            return thumb.toDataURL("image/jpeg", 0.85);
          })
        : [],
    // scenes is rebuilt every render from canvas/even/found.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canvas, found, even?.rows, even?.cols],
  );

  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [busy, onClose]);

  function pick(index: number) {
    if (!canvas || busy) return;
    const scene = scenes[index];
    const cut = document.createElement("canvas");
    cut.width = scene.w;
    cut.height = scene.h;
    cut.getContext("2d")!.drawImage(canvas, scene.x, scene.y, scene.w, scene.h, 0, 0, scene.w, scene.h);
    cut.toBlob((blob) => {
      if (!blob) {
        setError("Could not cut that scene.");
        return;
      }
      onPick(new File([blob], `scene ${index + 1} of ${(source?.name || "storyboard").replace(/\.[a-z0-9]+$/i, "")}.png`, { type: "image/png" }));
    }, "image/png");
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4" onClick={() => !busy && onClose()}>
      <div
        role="dialog"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-line bg-card p-5 text-sm"
      >
        <h2 className="mb-1 text-base font-medium">{title}</h2>
        <p className="mb-4 text-xs text-muted">
          The scenes are found from the lines between them. Click one: it is cut out at full size and becomes this
          segment&apos;s picture, so the video gets that scene alone instead of the whole sheet (the whole sheet can put
          extra copies of a character in FULL renders). Saved right away; ↩ under the picture goes back.
        </p>
        {sources.length > 1 && (
          <label className="mb-3 flex flex-col gap-1 text-xs text-muted">
            Picture
            <select
              value={sourceId}
              onChange={(event) => {
                setSourceId(event.target.value);
                setEven(null);
              }}
              className="rounded-md border border-line bg-background px-2 py-1 text-foreground"
            >
              {sources.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {error && <p className="mb-3 text-xs text-red-300">{error}</p>}
        {!canvas ? (
          !error && <p className="text-xs text-muted">Finding the scenes…</p>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted">
              <span>
                {even
                  ? `Even split: ${even.rows} × ${even.cols}`
                  : found.length > 1
                    ? `${found.length} scenes found`
                    : "No lines between scenes found: this looks like one picture. Split it evenly instead:"}
              </span>
              <span className="ml-auto flex items-center gap-1">
                Even split
                {[
                  [2, 2],
                  [2, 3],
                  [3, 2],
                  [3, 3],
                  [4, 4],
                ].map(([rows, cols]) => (
                  <button
                    key={`${rows}x${cols}`}
                    type="button"
                    onClick={() => setEven({ rows, cols })}
                    className={`rounded-full border px-2 py-0.5 ${
                      even?.rows === rows && even?.cols === cols ? "border-accent text-foreground" : "border-line hover:border-accent"
                    }`}
                  >
                    {rows}×{cols}
                  </button>
                ))}
                {even && found.length > 1 && (
                  <button type="button" onClick={() => setEven(null)} className="ml-1 underline underline-offset-2 hover:text-foreground">
                    found scenes
                  </button>
                )}
              </span>
            </div>
            <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {thumbnails.map((src, index) => (
                <li key={`${index}-${src.length}`}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => pick(index)}
                    title={`Use scene ${index + 1} (${scenes[index].w}×${scenes[index].h})`}
                    className="group relative block w-full overflow-hidden rounded-lg border-2 border-line hover:border-accent disabled:opacity-50"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt={`Scene ${index + 1}`} className="block h-40 w-full bg-background object-contain" />
                    <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 py-0.5 text-xs text-white">{index + 1}</span>
                  </button>
                </li>
              ))}
            </ol>
          </>
        )}
        <div className="mt-4 flex justify-end gap-2">
          {busy && <span className="mr-auto text-xs text-muted">Saving the scene…</span>}
          <button type="button" onClick={onClose} disabled={busy} className="rounded-full border border-line px-3 py-1 hover:border-accent disabled:opacity-50">
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
