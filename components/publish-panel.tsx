"use client";

import { useRef, useState } from "react";
import { CLIP_ACCEPT, ClipDropArea, ClipPreview, clipSeconds, uploadClip } from "@/components/publish-clip";
import type { Branding, BrandingClip, ClipKind, PublishChoice, PublishedPart, PublishOptions } from "@/lib/publish";

type Which = "intro" | "outro";
// The video in the middle: the generation, or a version edited outside the app (uploaded for this publish).
type Edited = { file: string; name: string; width?: number; height?: number; duration?: number };
type Source = "settings" | "none" | "file";
type OwnClip = { file: string; name: string; kind: ClipKind };

// What a publish uses when nothing is changed (lib/publish defaultChoice, repeated here for the browser).
function settingsChoice(options: PublishOptions | null, orientation: "landscape" | "portrait"): PublishChoice {
  return {
    intro: { source: "settings" },
    outro: { source: "settings" },
    introSeconds: options?.imageSeconds[`intro-${orientation}`] ?? 3,
    outroSeconds: options?.imageSeconds[`outro-${orientation}`] ?? 3,
    outroLoops: options?.outroLoops[orientation] ?? 1,
    fadeIn: options?.fadeIn.on ? options.fadeIn.seconds : 0,
    fadeOut: options?.fadeOut.on ? options.fadeOut.seconds : 0,
    mascot: options?.mascot.on ?? false,
    logo: Boolean(options?.logo.on && options.logo.file),
    speed: options?.speed ?? 1,
    disclaimer: options ? { ...options.disclaimer } : undefined,
  };
}

function NumberBox({ value, min, max, step, onChange }: { value: number; min: number; max: number; step: number; onChange: (value: number) => void }) {
  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
      className="w-16 rounded-md border border-line bg-background px-2 py-0.5 text-foreground"
    />
  );
}

// Opened by "Make published version" / "Remake" under a finished video: the video itself (or a version of it edited
// outside the app), the intro, outro, fades and outro plays for this publish only, starting from Settings (or from what
// this video's published version last used). Nothing here changes Settings.
export function PublishPanel({
  storyId,
  runId,
  orientation: givenOrientation,
  branding,
  options,
  previous,
  busy,
  onMake,
  onCancel,
}: {
  storyId: string;
  runId: string;
  orientation: "landscape" | "portrait";
  branding: Branding | null;
  options: PublishOptions | null;
  // The published version already made (its choice and parts), if any.
  previous: { choice?: PublishChoice; intro: PublishedPart | null; outro: PublishedPart | null; main?: PublishedPart } | null;
  busy: boolean;
  onMake: (choice: PublishChoice) => void;
  onCancel: () => void;
}) {
  const [edited, setEdited] = useState<Edited | null>(
    previous?.main?.file ? { file: previous.main.file, name: previous.main.name } : null,
  );
  const [useEdited, setUseEdited] = useState(Boolean(previous?.main?.file && previous.choice?.main));
  const [mainProgress, setMainProgress] = useState<number | null>(null);
  const mainInput = useRef<HTMLInputElement>(null);
  // An edited version of another shape gets the intro and outro of its own orientation.
  const orientation: "landscape" | "portrait" =
    useEdited && edited?.width && edited.height && edited.width !== edited.height
      ? edited.width > edited.height
        ? "landscape"
        : "portrait"
      : givenOrientation;
  const fallback = settingsChoice(options, orientation);
  const start = previous?.choice || fallback;
  const ownFrom = (part: PublishedPart | null | undefined): OwnClip | null =>
    part?.source === "file" && part.file ? { file: part.file, name: part.name, kind: part.kind || "video" } : null;

  const [source, setSource] = useState<Record<Which, Source>>({ intro: start.intro.source, outro: start.outro.source });
  const [own, setOwn] = useState<Record<Which, OwnClip | null>>({ intro: ownFrom(previous?.intro), outro: ownFrom(previous?.outro) });
  const [introSeconds, setIntroSeconds] = useState(start.introSeconds);
  const [outroSeconds, setOutroSeconds] = useState(start.outroSeconds);
  const [outroLoops, setOutroLoops] = useState(start.outroLoops);
  const [fadeIn, setFadeIn] = useState({ on: start.fadeIn > 0, seconds: start.fadeIn || options?.fadeIn.seconds || 1 });
  const [fadeOut, setFadeOut] = useState({ on: start.fadeOut > 0, seconds: start.fadeOut || options?.fadeOut.seconds || 1 });
  const [mascot, setMascot] = useState(start.mascot ?? fallback.mascot ?? false);
  const [speed, setSpeed] = useState(start.speed ?? fallback.speed ?? 1);
  const logoFile = options?.logo.file || "";
  const [logo, setLogo] = useState(start.logo ?? fallback.logo ?? false);
  // The disclaimer's text always comes from Settings (where it is written); this publish only turns it on or off and
  // can change its seconds.
  const [disclaimerOn, setDisclaimerOn] = useState(start.disclaimer?.on ?? fallback.disclaimer?.on ?? false);
  const [disclaimerSeconds, setDisclaimerSeconds] = useState(start.disclaimer?.seconds ?? fallback.disclaimer?.seconds ?? 6);
  const disclaimerText = options?.disclaimer.text.trim() || "";
  const [progress, setProgress] = useState<Record<Which, number | null>>({ intro: null, outro: null });
  const [error, setError] = useState("");
  const inputs = { intro: useRef<HTMLInputElement>(null), outro: useRef<HTMLInputElement>(null) };

  async function uploadEdited(file: File) {
    if (!/\.(mp4|mov|webm|m4v|mkv)$/i.test(file.name) && !file.type.startsWith("video/")) {
      setError(`${file.name} is not a video: the edited version must be one (MP4, MOV, WebM, M4V, MKV).`);
      return;
    }
    setError("");
    setMainProgress(0);
    try {
      const data = await uploadClip(`/api/publish/part?${new URLSearchParams({ storyId, runId, name: file.name })}`, file, setMainProgress);
      const clip = data.clip as BrandingClip;
      if (clip.width === clip.height) setError("That video is square: intros and outros are set for landscape and portrait only.");
      setEdited({ file: clip.file, name: clip.name, width: clip.width, height: clip.height, duration: clip.duration });
      setUseEdited(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload the video.");
    } finally {
      setMainProgress(null);
    }
  }

  async function upload(which: Which, file: File) {
    setError("");
    setProgress((items) => ({ ...items, [which]: 0 }));
    try {
      const data = await uploadClip(
        `/api/publish/part?${new URLSearchParams({ storyId, runId, name: file.name })}`,
        file,
        (percent) => setProgress((items) => ({ ...items, [which]: percent })),
      );
      const clip = data.clip as BrandingClip;
      setOwn((items) => ({ ...items, [which]: { file: clip.file, name: clip.name, kind: clip.kind || "video" } }));
      setSource((items) => ({ ...items, [which]: "file" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload the file.");
    } finally {
      setProgress((items) => ({ ...items, [which]: null }));
    }
  }

  // The clip a part would use now, as far as the page knows.
  const used = (which: Which): { kind: ClipKind; name: string; duration?: number } | null => {
    if (source[which] === "none") return null;
    if (source[which] === "file") return own[which];
    const clip = branding?.[`${which}-${orientation}`];
    return clip ? { kind: clip.kind || "video", name: clip.name, duration: clip.duration } : null;
  };

  function choice(): PublishChoice {
    const clip = (which: Which): PublishChoice["intro"] =>
      source[which] === "file" && own[which] ? { source: "file", file: own[which]!.file } : source[which] === "none" ? { source: "none" } : { source: "settings" };
    return {
      ...(useEdited && edited ? { main: { source: "file" as const, file: edited.file } } : {}),
      intro: clip("intro"),
      outro: clip("outro"),
      introSeconds,
      outroSeconds,
      outroLoops,
      fadeIn: fadeIn.on ? fadeIn.seconds : 0,
      fadeOut: fadeOut.on ? fadeOut.seconds : 0,
      mascot,
      logo: logo && Boolean(logoFile),
      speed: Math.min(2, Math.max(0.5, Math.round((speed || 1) * 100) / 100)),
      disclaimer: { on: disclaimerOn && Boolean(disclaimerText), text: disclaimerText, seconds: Math.min(60, Math.max(1, disclaimerSeconds || 6)) },
    };
  }

  const nothing = !used("intro") && !used("outro");
  const uploading = progress.intro !== null || progress.outro !== null || mainProgress !== null;

  function partRow(which: Which) {
    const label = which === "intro" ? "Intro" : "Outro";
    const settingsClip = branding?.[`${which}-${orientation}`];
    const current = used(which);
    const ownClip = own[which];
    return (
      <ClipDropArea
        disabled={busy || uploading}
        dropLabel={`Drop to use as this video's ${label.toLowerCase()} only`}
        onFile={(file) => void upload(which, file)}
        onRefused={setError}
        className="p-3"
      >
        <input
          ref={inputs[which]}
          type="file"
          accept={CLIP_ACCEPT}
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void upload(which, file);
          }}
        />
        <p className="mb-2 font-medium text-foreground">{label}</p>
        <div className="flex flex-col gap-1.5">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name={`${runId}-${which}`}
              checked={source[which] === "settings"}
              disabled={!settingsClip}
              onChange={() => setSource((items) => ({ ...items, [which]: "settings" }))}
            />
            <span className={settingsClip ? "" : "text-muted"}>
              From Settings:{" "}
              {settingsClip
                ? `${settingsClip.name} (${settingsClip.kind === "image" ? "image" : clipSeconds(settingsClip.duration)})`
                : `no ${orientation} ${label.toLowerCase()} set`}
            </span>
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name={`${runId}-${which}`}
              checked={source[which] === "none"}
              onChange={() => setSource((items) => ({ ...items, [which]: "none" }))}
            />
            None
          </label>
          <label className="flex flex-wrap items-center gap-2">
            <input
              type="radio"
              name={`${runId}-${which}`}
              checked={source[which] === "file"}
              disabled={!ownClip}
              onChange={() => setSource((items) => ({ ...items, [which]: "file" }))}
            />
            <span className={ownClip ? "" : "text-muted"}>Another file, for this video only{ownClip ? `: ${ownClip.name} (${ownClip.kind})` : ""}</span>
            <button
              type="button"
              disabled={busy || uploading}
              onClick={() => inputs[which].current?.click()}
              className="rounded-full border border-line px-2.5 py-0.5 text-foreground hover:border-accent disabled:opacity-50"
            >
              {progress[which] !== null ? `Uploading… ${progress[which]}%` : ownClip ? "Choose another" : "Choose or drop a file"}
            </button>
          </label>
        </div>
        {source[which] === "file" && ownClip && (
          <div className="mt-2 max-w-xs">
            <ClipPreview
              key={ownClip.file}
              src={`/api/publish/part?${new URLSearchParams({ storyId, runId, file: ownClip.file })}`}
              kind={ownClip.kind}
              portrait={orientation === "portrait"}
            />
          </div>
        )}
        {current?.kind === "image" && (
          <label className="mt-2 flex items-center gap-2">
            Show the image for
            <NumberBox
              value={which === "intro" ? introSeconds : outroSeconds}
              min={0.5}
              max={60}
              step={0.5}
              onChange={which === "intro" ? setIntroSeconds : setOutroSeconds}
            />
            seconds
          </label>
        )}
        {which === "outro" && current?.kind === "video" && (
          <label className="mt-2 flex items-center gap-2">
            Play it
            <NumberBox value={outroLoops} min={1} max={20} step={1} onChange={setOutroLoops} />
            {outroLoops === 1 ? "time" : "times"}
            {current.duration ? <span className="text-muted">({clipSeconds(current.duration * (outroLoops || 1))} in all)</span> : null}
          </label>
        )}
      </ClipDropArea>
    );
  }

  return (
    <div className="mt-2 rounded-xl border border-accent/40 bg-card p-3">
      <p className="mb-2 text-muted">For this video only: Settings stay as they are.</p>
      <ClipDropArea
        disabled={busy || uploading}
        dropLabel="Drop to use this edited video in the middle"
        onFile={(file) => void uploadEdited(file)}
        onRefused={setError}
        className="mb-3 p-3"
      >
        <input
          ref={mainInput}
          type="file"
          accept="video/*,.mp4,.mov,.webm,.m4v,.mkv"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void uploadEdited(file);
          }}
        />
        <p className="mb-2 font-medium text-foreground">Video</p>
        <div className="flex flex-col gap-1.5">
          <label className="flex items-center gap-2">
            <input type="radio" name={`${runId}-main`} checked={!useEdited} onChange={() => setUseEdited(false)} />
            This generation, as rendered
          </label>
          <label className="flex flex-wrap items-center gap-2">
            <input type="radio" name={`${runId}-main`} checked={useEdited} disabled={!edited} onChange={() => setUseEdited(true)} />
            <span className={edited ? "" : "text-muted"}>
              A version edited outside the app{edited ? `: ${edited.name}${edited.duration ? ` (${clipSeconds(edited.duration)})` : ""}` : ""}
            </span>
            <button
              type="button"
              disabled={busy || uploading}
              onClick={() => mainInput.current?.click()}
              className="rounded-full border border-line px-2.5 py-0.5 text-foreground hover:border-accent disabled:opacity-50"
            >
              {mainProgress !== null ? `Uploading… ${mainProgress}%` : edited ? "Choose another" : "Choose or drop the edited video"}
            </button>
          </label>
        </div>
        {useEdited && edited && (
          <div className="mt-2 max-w-sm">
            <ClipPreview
              key={edited.file}
              src={`/api/publish/part?${new URLSearchParams({ storyId, runId, file: edited.file })}`}
              kind="video"
              portrait={orientation === "portrait"}
            />
          </div>
        )}
      </ClipDropArea>
      <div className="grid gap-3 md:grid-cols-2">
        {partRow("intro")}
        {partRow("outro")}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        {(
          [
            ["Fade in from black", fadeIn, setFadeIn],
            ["Fade out to black", fadeOut, setFadeOut],
          ] as const
        ).map(([label, value, set]) => (
          <label key={label} className="flex items-center gap-2">
            <input type="checkbox" checked={value.on} onChange={(event) => set({ ...value, on: event.target.checked })} />
            {label}
            <input
              type="number"
              min={0.1}
              max={10}
              step={0.1}
              value={value.seconds}
              disabled={!value.on}
              onChange={(event) => set({ ...value, seconds: Number(event.target.value) })}
              className="w-16 rounded-md border border-line bg-background px-2 py-0.5 text-foreground disabled:opacity-50"
            />
            s
          </label>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        <label className="flex items-center gap-2" title={options?.mascot.file || "Set the mascot picture in Settings"}>
          <input type="checkbox" checked={mascot} onChange={(event) => setMascot(event.target.checked)} />
          Mascot at the bottom right (story video only, not the intro or outro)
        </label>
        <label className="flex items-center gap-2" title={logoFile || "Set the logo picture in Settings first"}>
          <input type="checkbox" checked={logo && Boolean(logoFile)} disabled={!logoFile} onChange={(event) => setLogo(event.target.checked)} />
          <span className={logoFile ? "" : "text-muted"}>Logo at the top left{logoFile ? "" : " (set it in Settings first)"}</span>
        </label>
        <label className="flex items-center gap-2" title="The story video only; the intro and outro keep their speed. Voices keep their pitch.">
          Speed
          <NumberBox value={speed} min={0.5} max={2} step={0.05} onChange={setSpeed} />×
          <span className="text-muted">(1 = as made)</span>
        </label>
      </div>
      <div className="mt-3">
        <label className="flex flex-wrap items-center gap-2" title={disclaimerText || "Write the disclaimer in Settings first"}>
          <input
            type="checkbox"
            checked={disclaimerOn && Boolean(disclaimerText)}
            disabled={!disclaimerText}
            onChange={(event) => setDisclaimerOn(event.target.checked)}
          />
          <span className={disclaimerText ? "" : "text-muted"}>Disclaimer at the bottom of the story video for the first</span>
          <NumberBox value={disclaimerSeconds} min={1} max={60} step={0.5} onChange={setDisclaimerSeconds} />
          seconds
          {!disclaimerText && <span className="text-muted">(write it in Settings first)</span>}
        </label>
        {disclaimerOn && disclaimerText && <p className="mt-1 max-w-2xl whitespace-pre-line text-xs text-muted">{disclaimerText}</p>}
      </div>
      {error && <p className="mt-2 text-red-300">{error}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || uploading || nothing}
          onClick={() => onMake(choice())}
          title={nothing ? "Pick an intro or an outro" : undefined}
          className="rounded-full bg-accent px-3 py-1 font-semibold text-black disabled:opacity-50"
        >
          {busy ? "Making…" : "Make published version"}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className="rounded-full border border-line px-3 py-1 text-muted hover:text-foreground">
          Cancel
        </button>
        {nothing && <span className="text-muted">Pick an intro or an outro.</span>}
      </div>
    </div>
  );
}
