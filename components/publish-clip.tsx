"use client";

import { type ReactNode, useRef, useState } from "react";
import type { BrandingClip } from "@/lib/publish";
import { VideoPlayer } from "@/components/video-player";

// Shared by Settings (the intro/outro boxes) and the publish panel under a video (a file for one publish only).

export const CLIP_ACCEPT = "video/*,image/png,image/jpeg,image/webp,.mp4,.mov,.webm,.m4v,.mkv,.png,.jpg,.jpeg,.webp";
const CLIP_NAME = /\.(mp4|mov|webm|m4v|mkv|png|jpe?g|webp)$/i;

export function isClipFile(file: File) {
  return CLIP_NAME.test(file.name) || file.type.startsWith("video/") || /^image\/(png|jpeg|webp)$/.test(file.type);
}

export function clipSeconds(value: number) {
  return value >= 60 ? `${Math.floor(value / 60)}:${String(Math.round(value % 60)).padStart(2, "0")}` : `${value.toFixed(1)} s`;
}

// PUTs the file to `url` with upload progress; resolves to the JSON answer (rejects with its error).
export function uploadClip(url: string, file: File, onProgress: (percent: number) => void): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status >= 400) reject(new Error(data.error || "Could not upload the file."));
        else resolve(data);
      } catch {
        reject(new Error("Could not upload the file."));
      }
    };
    xhr.onerror = () => reject(new Error("The upload was interrupted."));
    xhr.send(file);
  });
}

// A box that takes a dropped video or image (highlighted while one is dragged over it). Non-clips are refused through
// onRefused.
export function ClipDropArea({
  disabled,
  dropLabel,
  onFile,
  onRefused,
  className = "",
  children,
}: {
  disabled?: boolean;
  dropLabel: string;
  onFile: (file: File) => void;
  onRefused: (message: string) => void;
  className?: string;
  children: ReactNode;
}) {
  // A depth count, since dragging over the box's own children fires leave/enter pairs.
  const depth = useRef(0);
  const [dragging, setDragging] = useState(false);
  return (
    <div
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes("Files") || disabled) return;
        event.preventDefault();
        depth.current += 1;
        setDragging(true);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files") || disabled) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        depth.current = 0;
        setDragging(false);
        const file = event.dataTransfer.files[0];
        if (!file || disabled) return;
        if (isClipFile(file)) onFile(file);
        else onRefused(`${file.name} is not a video (MP4, MOV, WebM, M4V, MKV) or image (PNG, JPG, WebP).`);
      }}
      className={`relative rounded-xl border ${dragging ? "border-dashed border-accent bg-accent/10" : "border-line"} ${className}`}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-background/80 text-sm font-medium text-accent">
          {dropLabel}
        </div>
      )}
      {children}
    </div>
  );
}

// A clip's picture: the image, or the video with controls.
export function ClipPreview({ src, kind, portrait }: { src: string; kind?: BrandingClip["kind"]; portrait: boolean }) {
  const size = portrait ? "mx-auto max-h-80" : "w-full";
  return kind === "image" ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" className={`rounded-lg border border-line bg-black object-contain ${size}`} />
  ) : (
    <div className={portrait ? "mx-auto w-fit max-w-full" : "w-full"}>
      <VideoPlayer src={src} layout="split" preload="metadata" className={`rounded-lg border border-line bg-black ${size}`} />
    </div>
  );
}
