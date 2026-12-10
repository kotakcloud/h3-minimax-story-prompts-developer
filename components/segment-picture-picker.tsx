"use client";

import { useEffect } from "react";

export type PictureChoice = { filename: string; subfolder: string; type: string; label: string };
export type PictureGroup = { title: string; pictures: PictureChoice[] };

const src = (picture: PictureChoice) =>
  `/api/image/view?${new URLSearchParams({ filename: picture.filename, subfolder: picture.subfolder, type: picture.type })}`;

// Prompts tab: choose one of the story's own pictures (its place's pictures first, then the storyboard panels, the
// reference images, the other places and other segments' pictures) as this segment's picture. Nothing is uploaded:
// the segment points at the picture that is already in ComfyUI.
export function SegmentPicturePicker({
  title,
  groups,
  current,
  onPick,
  onClose,
}: {
  title: string;
  groups: PictureGroup[];
  current?: { filename: string; subfolder: string };
  onPick: (picture: PictureChoice) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  const shown = groups.filter((group) => group.pictures.length > 0);
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-line bg-card p-5 text-sm"
      >
        <div className="mb-1 flex items-start gap-3">
          <h2 className="text-base font-medium">{title}</h2>
          <button type="button" onClick={onClose} className="ml-auto text-xs text-muted hover:text-foreground" title="Close (Esc)">
            ✕
          </button>
        </div>
        <p className="mb-4 text-xs text-muted">
          Click a picture: the video starts this segment from it (saved right away; ↩ under the picture goes back). Use a
          picture of the same shape as the video.
        </p>
        {shown.length === 0 && <p className="text-xs text-muted">No pictures yet: add a reference image or location pictures on the Image tab.</p>}
        {shown.map((group) => (
          <div key={group.title} className="mb-4">
            <h3 className="mb-2 text-xs uppercase tracking-wider text-muted">{group.title}</h3>
            <div className="flex flex-wrap gap-3">
              {group.pictures.map((picture, index) => {
                const chosen = current?.filename === picture.filename && current?.subfolder === picture.subfolder;
                return (
                  <button
                    key={`${picture.subfolder}/${picture.filename}/${index}`}
                    type="button"
                    onClick={() => onPick(picture)}
                    title={picture.label}
                    className={`w-40 overflow-hidden rounded-lg border-2 text-left ${chosen ? "border-amber-400/80" : "border-line hover:border-accent"}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src(picture)} alt={picture.label} loading="lazy" className="h-24 w-40 object-cover" />
                    <span className="block truncate px-2 py-1 text-[11px] text-muted">{picture.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
