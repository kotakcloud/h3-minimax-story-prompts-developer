"use client";

import { useEffect, useRef, useState } from "react";
import type { Branding, BrandingClip, PublishOptions, Slot } from "@/lib/publish";

const ORIENTATIONS = [
  { key: "landscape", title: "Landscape", hint: "For wide videos (3:2, 16:9, 4:3)" },
  { key: "portrait", title: "Portrait", hint: "For tall videos (2:3, 9:16, 3:4)" },
] as const;

function seconds(value: number) {
  return value >= 60 ? `${Math.floor(value / 60)}:${String(Math.round(value % 60)).padStart(2, "0")}` : `${value.toFixed(1)} s`;
}

function megabytes(bytes: number) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// One intro or outro: its video with Replace / Remove, or an Upload button. The upload shows its progress.
function ClipCard({
  slot,
  label,
  orientation,
  clip,
  onChange,
}: {
  slot: Slot;
  label: string;
  orientation: "landscape" | "portrait";
  clip: BrandingClip | undefined;
  onChange: (branding: Branding) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");

  // Drag a video over the card: highlighted while over it (a depth count, since dragging over the card's own children
  // fires leave/enter pairs).
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);

  function upload(file: File) {
    if (!file.type.startsWith("video/") && !/\.(mp4|mov|webm|m4v|mkv)$/i.test(file.name)) {
      setError(`${file.name} is not a video (MP4, MOV, WebM, M4V or MKV).`);
      return;
    }
    setError("");
    setProgress(0);
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api/branding?${new URLSearchParams({ slot, name: file.name })}`);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) setProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      setProgress(null);
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status >= 400) setError(data.error || "Could not upload the video.");
        else onChange(data.branding);
      } catch {
        setError("Could not upload the video.");
      }
    };
    xhr.onerror = () => {
      setProgress(null);
      setError("The upload was interrupted.");
    };
    xhr.send(file);
  }

  async function remove() {
    if (!window.confirm(`Remove the ${orientation} ${label.toLowerCase()}? Published versions already made keep it.`)) return;
    setError("");
    const response = await fetch(`/api/branding?${new URLSearchParams({ slot })}`, { method: "DELETE" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) setError(data.error || "Could not remove it.");
    else onChange(data.branding);
  }

  const wrongShape = clip && (orientation === "landscape" ? clip.width < clip.height : clip.width > clip.height);

  return (
    <div
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes("Files") || progress !== null) return;
        event.preventDefault();
        dragDepth.current += 1;
        setDragging(true);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files") || progress !== null) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        const file = event.dataTransfer.files[0];
        if (file && progress === null) upload(file);
      }}
      className={`relative rounded-xl border bg-background/40 p-3 ${dragging ? "border-dashed border-accent bg-accent/10" : "border-line"}`}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-background/80 text-sm font-medium text-accent">
          Drop to set the {orientation} {label.toLowerCase()}
        </div>
      )}
      <input
        ref={input}
        type="file"
        accept="video/*,.mp4,.mov,.webm,.m4v,.mkv"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) upload(file);
        }}
      />
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{label}</h3>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={progress !== null}
            onClick={() => input.current?.click()}
            className="rounded-full border border-line px-3 py-1 text-xs text-foreground hover:border-accent disabled:opacity-50"
          >
            {progress !== null ? `Uploading… ${progress}%` : clip ? "Replace" : "Upload video"}
          </button>
          {clip && progress === null && (
            <button
              type="button"
              onClick={() => void remove()}
              className="rounded-full border border-line px-3 py-1 text-xs text-muted hover:border-red-400/60 hover:text-red-300"
            >
              Remove
            </button>
          )}
        </div>
      </div>
      {clip ? (
        <>
          <video
            key={clip.file}
            src={`/api/branding/file?${new URLSearchParams({ slot, v: clip.uploadedAt })}`}
            controls
            preload="metadata"
            className={`rounded-lg border border-line bg-black ${orientation === "portrait" ? "mx-auto max-h-80" : "w-full"}`}
          />
          <p className="mt-2 break-all text-xs text-muted">
            {clip.name} · {seconds(clip.duration)} · {clip.width}×{clip.height} · {megabytes(clip.size)}
            {!clip.audio && " · no sound"}
          </p>
          {wrongShape && (
            <p className="mt-1 text-xs text-amber-300">
              This video is {orientation === "landscape" ? "portrait" : "landscape"}: it will show with black bars.
            </p>
          )}
        </>
      ) : (
        <button
          type="button"
          disabled={progress !== null}
          onClick={() => input.current?.click()}
          className="w-full rounded-lg border border-dashed border-line px-3 py-6 text-center text-xs text-muted hover:border-accent hover:text-foreground disabled:opacity-50"
        >
          Drop a video here, or click to choose one.
          <br />
          None yet: published {orientation} videos are made without one.
        </button>
      )}
      {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
    </div>
  );
}

// A fade (in or out) of the whole published video: on/off and its length.
function FadeSetting({
  label,
  value,
  onChange,
}: {
  label: string;
  value: PublishOptions["fadeIn"];
  onChange: (next: PublishOptions["fadeIn"], save: boolean) => void;
}) {
  return (
    <label className="flex flex-wrap items-center gap-2 text-sm">
      <input type="checkbox" checked={value.on} onChange={(event) => onChange({ ...value, on: event.target.checked }, true)} />
      {label}
      <input
        type="number"
        min={0.1}
        max={10}
        step={0.1}
        value={value.seconds}
        disabled={!value.on}
        onChange={(event) => onChange({ ...value, seconds: Number(event.target.value) }, false)}
        onBlur={() => onChange(value, true)}
        className="w-16 rounded-md border border-line bg-background px-2 py-0.5 text-foreground disabled:opacity-50"
      />
      <span className="text-xs text-muted">s</span>
    </label>
  );
}

// App-wide settings. For now: the intro and outro put around a video by "Make published version", one pair per
// orientation, the fades over the whole result and how many times the outro plays.
export default function SettingsPage() {
  const [branding, setBranding] = useState<Branding | null>(null);
  const [options, setOptions] = useState<PublishOptions | null>(null);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/branding")
      .then((response) => response.json())
      .then((data) => {
        setBranding(data.branding || {});
        setOptions(data.options || null);
      })
      .catch(() => setError("Could not load the settings."));
  }, []);

  // A file dropped beside a card would make the browser leave the page to open it.
  useEffect(() => {
    const keep = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    window.addEventListener("dragover", keep);
    window.addEventListener("drop", keep);
    return () => {
      window.removeEventListener("dragover", keep);
      window.removeEventListener("drop", keep);
    };
  }, []);

  // Typing in a number box only updates the page; leaving it (or a checkbox) saves.
  async function changeOptions(next: PublishOptions, save: boolean) {
    setOptions(next);
    if (!save) return;
    setSaved("Saving…");
    try {
      const response = await fetch("/api/branding", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save.");
      setOptions(data.options);
      setSaved("Saved");
    } catch (err) {
      setSaved("");
      setError(err instanceof Error ? err.message : "Could not save.");
    }
  }

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
      <h1 className="text-lg font-semibold">Settings</h1>
      <p className="mb-6 text-xs text-muted">Apply to every project and story.</p>

      <section className="rounded-2xl border border-line bg-card p-4">
        <h2 className="text-sm font-medium uppercase tracking-wider text-muted">Intro &amp; outro</h2>
        <p className="mb-4 mt-1 text-xs text-muted">
          &ldquo;Make published version&rdquo; under a finished video plays the intro, the video, then the outro, as one MP4. A
          video gets the pair of its own orientation. The published version takes the intro&rsquo;s size (else the
          outro&rsquo;s); parts of another shape are fitted with black bars.
        </p>
        {error && <p className="mb-3 text-xs text-red-300">{error}</p>}
        {options && (
          <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-line bg-background/40 p-3">
            <FadeSetting
              label="Fade in from black"
              value={options.fadeIn}
              onChange={(fadeIn, save) => void changeOptions({ ...options, fadeIn }, save)}
            />
            <FadeSetting
              label="Fade out to black"
              value={options.fadeOut}
              onChange={(fadeOut, save) => void changeOptions({ ...options, fadeOut }, save)}
            />
            <span className="text-xs text-muted">
              Over the whole published video (start of the intro, end of the last outro), sound too.{saved && ` ${saved}.`}
            </span>
          </div>
        )}
        {branding && (
          <div className="grid gap-4 lg:grid-cols-2">
            {ORIENTATIONS.map((orientation) => (
              <div key={orientation.key}>
                <h3 className="mb-1 text-sm font-semibold">
                  {orientation.key === "landscape" ? "▭" : "▯"} {orientation.title}
                </h3>
                <p className="mb-2 text-xs text-muted">{orientation.hint}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {(["intro", "outro"] as const).map((part) => {
                    const slot = `${part}-${orientation.key}` as Slot;
                    return (
                      <ClipCard
                        key={slot}
                        slot={slot}
                        label={part === "intro" ? "Intro" : "Outro"}
                        orientation={orientation.key}
                        clip={branding[slot]}
                        onChange={setBranding}
                      />
                    );
                  })}
                </div>
                {options && (
                  <label className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                    Play the {orientation.key} outro
                    <input
                      type="number"
                      min={1}
                      max={20}
                      step={1}
                      value={options.outroLoops[orientation.key]}
                      onChange={(event) =>
                        void changeOptions(
                          { ...options, outroLoops: { ...options.outroLoops, [orientation.key]: Number(event.target.value) } },
                          false,
                        )
                      }
                      onBlur={() => void changeOptions(options, true)}
                      className="w-16 rounded-md border border-line bg-background px-2 py-0.5 text-foreground"
                    />
                    {options.outroLoops[orientation.key] === 1 ? "time" : "times"}
                    {branding[`outro-${orientation.key}`] && (
                      <span className="text-xs text-muted">
                        ({seconds(branding[`outro-${orientation.key}`]!.duration * (options.outroLoops[orientation.key] || 1))} in all)
                      </span>
                    )}
                  </label>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
