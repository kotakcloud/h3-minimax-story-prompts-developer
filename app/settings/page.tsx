"use client";

import { useEffect, useRef, useState } from "react";
import { CLIP_ACCEPT, ClipDropArea, ClipPreview, clipSeconds, isClipFile, uploadClip } from "@/components/publish-clip";
import type { AppSettings } from "@/lib/app-settings";
import type { Branding, BrandingClip, PublishOptions, Slot } from "@/lib/publish";

const ORIENTATIONS = [
  { key: "landscape", title: "Landscape", hint: "For wide videos (3:2, 16:9, 4:3)" },
  { key: "portrait", title: "Portrait", hint: "For tall videos (2:3, 9:16, 3:4)" },
] as const;

function megabytes(bytes: number) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// One intro or outro: its video or image with Replace / Remove, or an Upload button; a video or image can also be
// dropped on it. The upload shows its progress. An image gets a seconds box (how long it shows).
function ClipCard({
  slot,
  label,
  orientation,
  clip,
  onChange,
  imageSeconds,
  onImageSeconds,
}: {
  slot: Slot;
  label: string;
  orientation: "landscape" | "portrait";
  clip: BrandingClip | undefined;
  onChange: (branding: Branding) => void;
  imageSeconds: number;
  onImageSeconds: (value: number, save: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");

  async function upload(file: File) {
    if (!isClipFile(file)) {
      setError(`${file.name} is not a video (MP4, MOV, WebM, M4V, MKV) or image (PNG, JPG, WebP).`);
      return;
    }
    setError("");
    setProgress(0);
    try {
      const data = await uploadClip(`/api/branding?${new URLSearchParams({ slot, name: file.name })}`, file, setProgress);
      onChange(data.branding as Branding);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload the file.");
    } finally {
      setProgress(null);
    }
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
  const image = clip?.kind === "image";

  return (
    <ClipDropArea
      disabled={progress !== null}
      dropLabel={`Drop to set the ${orientation} ${label.toLowerCase()}`}
      onFile={(file) => void upload(file)}
      onRefused={setError}
      className="bg-background/40 p-3"
    >
      <input
        ref={input}
        type="file"
        accept={CLIP_ACCEPT}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void upload(file);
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
            {progress !== null ? `Uploading… ${progress}%` : clip ? "Replace" : "Upload"}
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
          <ClipPreview
            key={clip.file}
            src={`/api/branding/file?${new URLSearchParams({ slot, v: clip.uploadedAt })}`}
            kind={clip.kind}
            portrait={orientation === "portrait"}
          />
          <p className="mt-2 break-all text-xs text-muted">
            {clip.name} · {image ? "image" : clipSeconds(clip.duration)} · {clip.width}×{clip.height} · {megabytes(clip.size)}
            {!image && !clip.audio && " · no sound"}
          </p>
          {image && (
            <label className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              Show for
              <input
                type="number"
                min={0.5}
                max={60}
                step={0.5}
                value={imageSeconds}
                onChange={(event) => onImageSeconds(Number(event.target.value), false)}
                onBlur={(event) => onImageSeconds(Number(event.target.value), true)}
                className="w-16 rounded-md border border-line bg-background px-2 py-0.5 text-foreground"
              />
              <span className="text-xs text-muted">seconds</span>
            </label>
          )}
          {wrongShape && (
            <p className="mt-1 text-xs text-amber-300">
              This {image ? "image" : "video"} is {orientation === "landscape" ? "portrait" : "landscape"}: it will show with black bars.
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
          Drop a video or image here, or click to choose one.
          <br />
          None yet: published {orientation} videos are made without one.
        </button>
      )}
      {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
    </ClipDropArea>
  );
}

// App-wide AI switches (lib/app-settings.ts).
function AiSettings() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [note, setNote] = useState("");

  useEffect(() => {
    fetch("/api/app-settings")
      .then((response) => response.json())
      .then((data) => setSettings(data.settings || null))
      .catch(() => setNote("Could not load the AI settings."));
  }, []);

  async function change(next: Partial<AppSettings>) {
    setNote("Saving…");
    try {
      const response = await fetch("/api/app-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save.");
      setSettings(data.settings);
      setNote("Saved.");
    } catch (err) {
      setNote(err instanceof Error ? err.message : "Could not save.");
    }
  }

  return (
    <section className="mb-6 rounded-2xl border border-line bg-card p-4">
      <h2 className="text-sm font-medium uppercase tracking-wider text-muted">AI</h2>
      {settings ? (
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={settings.aiCaching}
            onChange={(event) => void change({ aiCaching: event.target.checked })}
          />
          <span>
            Enable AI prompt caching
            <span className="mt-1 block text-xs text-muted">
              Write H3 prompts sends one request per segment, each with the same long story context (title, gist, character
              lock, location, layout, analysis, all frames). On, that shared context comes first and the segment&rsquo;s own
              part last, so providers that cache a repeated start of a request (DeepSeek, Gemini, OpenAI…) charge less for it
              and answer sooner. The content is the same either way; only the order changes. Off = the order used before.
            </span>
          </span>
        </label>
      ) : null}
      {note && <p className="mt-2 text-xs text-muted">{note}</p>}
    </section>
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
        onBlur={(event) => onChange({ ...value, seconds: Number(event.target.value) }, true)}
        className="w-16 rounded-md border border-line bg-background px-2 py-0.5 text-foreground disabled:opacity-50"
      />
      <span className="text-xs text-muted">s</span>
    </label>
  );
}

// App-wide settings. For now: the intro and outro (video or image) put around a video by "Make published version", one
// pair per orientation, the fades over the whole result, how many times a video outro plays and how long an image shows.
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

  // A file dropped beside a box would make the browser leave the page to open it.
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

      <AiSettings />

      <section className="rounded-2xl border border-line bg-card p-4">
        <h2 className="text-sm font-medium uppercase tracking-wider text-muted">Intro &amp; outro</h2>
        <p className="mb-4 mt-1 text-xs text-muted">
          &ldquo;Make published version&rdquo; under a finished video plays the intro, the video, then the outro, as one MP4. Each
          can be a video or a still image (shown for its seconds). A video gets the pair of its own orientation; each
          publish can change them for itself. The published version takes the size of the intro or outro video (else of
          the image); parts of another shape are fitted with black bars.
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
        {options && (
          <div className="mb-4 flex flex-col gap-2 rounded-xl border border-line bg-background/40 p-3 text-sm">
            <label className="flex flex-wrap items-center gap-2">
              <input
                type="checkbox"
                checked={options.mascot.on}
                onChange={(event) => void changeOptions({ ...options, mascot: { ...options.mascot, on: event.target.checked } }, true)}
              />
              Mascot at the bottom right of the story video (not the intro or outro)
            </label>
            <label className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">Picture (PNG or WebP on this PC)</span>
              <input
                type="text"
                value={options.mascot.file}
                onChange={(event) => void changeOptions({ ...options, mascot: { ...options.mascot, file: event.target.value } }, false)}
                onBlur={(event) => void changeOptions({ ...options, mascot: { ...options.mascot, file: event.target.value } }, true)}
                className="min-w-0 flex-1 rounded-md border border-line bg-background px-2 py-0.5 text-xs text-foreground"
              />
            </label>
            <label className="flex flex-wrap items-center gap-2">
              <input
                type="checkbox"
                checked={options.logo.on}
                onChange={(event) => void changeOptions({ ...options, logo: { ...options.logo, on: event.target.checked } }, true)}
              />
              Logo at the top left of the story video (not the intro or outro), ticked by default, width
              <input
                type="number"
                min={5}
                max={40}
                step={1}
                value={options.logo.size}
                onChange={(event) => void changeOptions({ ...options, logo: { ...options.logo, size: Number(event.target.value) } }, false)}
                onBlur={(event) => void changeOptions({ ...options, logo: { ...options.logo, size: Number(event.target.value) } }, true)}
                className="w-16 rounded-md border border-line bg-background px-2 py-0.5 text-foreground"
              />
              % of the short side
            </label>
            <label className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">Logo picture (PNG or WebP on this PC, transparent background)</span>
              <input
                type="text"
                value={options.logo.file}
                placeholder="e.g. C:\pictures\sponsor-logo.png"
                onChange={(event) => void changeOptions({ ...options, logo: { ...options.logo, file: event.target.value } }, false)}
                onBlur={(event) => void changeOptions({ ...options, logo: { ...options.logo, file: event.target.value } }, true)}
                className="min-w-0 flex-1 rounded-md border border-line bg-background px-2 py-0.5 text-xs text-foreground"
              />
            </label>
            <label className="flex flex-wrap items-center gap-2">
              Speed of the story video
              <input
                type="number"
                min={0.5}
                max={2}
                step={0.05}
                value={options.speed}
                onChange={(event) => void changeOptions({ ...options, speed: Number(event.target.value) }, false)}
                onBlur={(event) => void changeOptions({ ...options, speed: Number(event.target.value) }, true)}
                className="w-20 rounded-md border border-line bg-background px-2 py-0.5 text-foreground"
              />
              <span className="text-xs text-muted">× (1 = as made, 0.5–2). The intro and outro keep their speed; voices keep their pitch.</span>
            </label>
            <label className="flex flex-wrap items-center gap-2">
              <input
                type="checkbox"
                checked={options.disclaimer.on}
                onChange={(event) => void changeOptions({ ...options, disclaimer: { ...options.disclaimer, on: event.target.checked } }, true)}
              />
              Disclaimer ticked by default, shown for the first
              <input
                type="number"
                min={1}
                max={60}
                step={0.5}
                value={options.disclaimer.seconds}
                onChange={(event) => void changeOptions({ ...options, disclaimer: { ...options.disclaimer, seconds: Number(event.target.value) } }, false)}
                onBlur={(event) => void changeOptions({ ...options, disclaimer: { ...options.disclaimer, seconds: Number(event.target.value) } }, true)}
                className="w-20 rounded-md border border-line bg-background px-2 py-0.5 text-foreground"
              />
              seconds of the story video
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted">
                Disclaimer text (small white lines on a dark band at the bottom of the story video, above the mascot; up to
                600 characters). Each publish turns it on or off with a checkbox.
              </span>
              <textarea
                rows={3}
                maxLength={600}
                value={options.disclaimer.text}
                onChange={(event) => void changeOptions({ ...options, disclaimer: { ...options.disclaimer, text: event.target.value } }, false)}
                onBlur={(event) => void changeOptions({ ...options, disclaimer: { ...options.disclaimer, text: event.target.value } }, true)}
                className="rounded-md border border-line bg-background px-2 py-1 text-xs text-foreground"
              />
            </label>
            <span className="text-xs text-muted">Defaults for every publish; each publish can change them for itself.</span>
          </div>
        )}
        {branding && options && (
          <div className="grid gap-4 lg:grid-cols-2">
            {ORIENTATIONS.map((orientation) => {
              const outro = branding[`outro-${orientation.key}`];
              return (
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
                          imageSeconds={options.imageSeconds[slot]}
                          onImageSeconds={(value, save) =>
                            void changeOptions({ ...options, imageSeconds: { ...options.imageSeconds, [slot]: value } }, save)
                          }
                        />
                      );
                    })}
                  </div>
                  {outro?.kind === "image" ? (
                    <p className="mt-2 text-xs text-muted">The {orientation.key} outro is an image: it shows once, for its seconds.</p>
                  ) : (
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
                        onBlur={(event) =>
                          void changeOptions(
                            { ...options, outroLoops: { ...options.outroLoops, [orientation.key]: Number(event.target.value) } },
                            true,
                          )
                        }
                        className="w-16 rounded-md border border-line bg-background px-2 py-0.5 text-foreground"
                      />
                      {options.outroLoops[orientation.key] === 1 ? "time" : "times"}
                      {outro && (
                        <span className="text-xs text-muted">
                          ({clipSeconds(outro.duration * (options.outroLoops[orientation.key] || 1))} in all)
                        </span>
                      )}
                    </label>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
