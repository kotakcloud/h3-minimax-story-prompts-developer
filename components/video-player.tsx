"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref, type VideoHTMLAttributes } from "react";

// Chrome and Brave: an always-on-top window of its own, which stays open while you switch browser tabs.
type DocumentPip = {
  window: Window | null;
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
};

function documentPip(): DocumentPip | null {
  return typeof window !== "undefined" && "documentPictureInPicture" in window
    ? ((window as unknown as { documentPictureInPicture: DocumentPip }).documentPictureInPicture)
    : null;
}

// Width of the floating window; the height follows the video.
const FLOAT_WIDTH = 480;

// Playback speeds offered under every video. A pick applies to every video on the page and is remembered in this
// browser.
const SPEEDS = [1, 1.5, 1.75, 2];
const SPEED_KEY = "h3-video-speed";

// Player sizes, as a share of the space the page gives the video; remembered the same way, separately for a player
// that has the page's full width ("single": 50% unless changed, so it is not huge) and one beside something else
// ("split": 100%).
const SIZES = [100, 75, 50];
type Layout = "single" | "split";
const SIZE_KEYS: Record<Layout, string> = { single: "h3-video-size-single", split: "h3-video-size" };
const DEFAULT_SIZES: Record<Layout, number> = { single: 50, split: 100 };

function savedSizes(): Record<Layout, number> {
  const read = (layout: Layout) => {
    try {
      const value = Number(localStorage.getItem(SIZE_KEYS[layout]));
      return SIZES.includes(value) ? value : DEFAULT_SIZES[layout];
    } catch {
      return DEFAULT_SIZES[layout];
    }
  };
  return { single: read("single"), split: read("split") };
}

// Tells every player on the page about a new pick, so they all change together.
const PICK_EVENT = "h3-video-pick";
type Pick = { speed?: number; size?: { layout: Layout; value: number } };

function announce(pick: Pick) {
  window.dispatchEvent(new CustomEvent<Pick>(PICK_EVENT, { detail: pick }));
}

function savedSpeed(): number {
  try {
    const value = Number(localStorage.getItem(SPEED_KEY));
    return SPEEDS.includes(value) ? value : 1;
  } catch {
    return 1;
  }
}

// Set once this browser refuses the floating window (the Claude app's browser pane does), for every player on the page.
let windowRefused = false;

// Closes any picture in picture this page opened: the floating window, or a video's own. Its video goes back to the
// page at the position it reached.
export function closePictureInPicture() {
  documentPip()?.window?.close();
  if (typeof document !== "undefined" && document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => {});
}

const ICON_BUTTON = "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs";
const TEXT_BUTTON = "rounded-full border border-line px-2.5 py-1 text-muted hover:text-foreground";
// The shortest part that can be cut, in seconds.
const MIN_CLIP_SECONDS = 0.2;

// Saves a file the page made (a frame or a clip) through a temporary link.
function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// A file name from the video's own name (its ComfyUI file name, or the last part of its address).
function baseName(src: string): string {
  try {
    const url = new URL(src, window.location.href);
    const name = url.searchParams.get("filename") || decodeURIComponent(url.pathname.split("/").pop() || "");
    if (!name || name === "file" || name === "view") return "video";
    return name.replace(/\.[a-z0-9]+$/i, "").replace(/[^\w.-]+/g, "_").slice(0, 80) || "video";
  } catch {
    return "video";
  }
}

// 1:02.35 style, for the clip marks.
function timecode(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${(seconds - minutes * 60).toFixed(2).padStart(5, "0")}`;
}

function CameraIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" className="shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
      <path d="M3.5 8h3.5l2-2.5h6l2 2.5h3.5v11.5h-17z" />
      <circle cx="12" cy="13.5" r="3.5" />
    </svg>
  );
}

function ScissorsIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" className="shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="6" cy="18" r="2.5" />
      <path d="M20 4 8.4 15.6M14.5 14.5 20 20M8.4 8.4 12 12" />
    </svg>
  );
}

// The picture-in-picture icon: a window with a smaller window in its corner.
function PictureInPictureIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" className="shrink-0">
      <rect x="2.5" y="4.5" width="19" height="15" rx="2.5" fill="none" stroke="currentColor" strokeWidth="2" />
      <rect x="11" y="11" width="8" height="6" rx="1" fill="currentColor" />
    </svg>
  );
}

// A video with a Picture-in-picture button, so it keeps playing in a small floating window while you scroll, switch
// tabs or use another app. Where the browser has document picture-in-picture (Chrome, Brave, Edge) a copy of the video
// plays in that window and hands its position back when the window closes; otherwise, or when the browser refuses the
// window (embedded browsers do), the video's own picture-in-picture is used. Browsers with neither (Firefox) do not
// show the button.
// onFloat: called when the video goes into picture in picture (the floating window keeps playing when the page moves on).
// autoStart: play it now ("play"), or play it in picture in picture ("pip"); onAutoStarted is called once that is done.
// Browsers only open picture in picture after a click or key press, so when the window is refused the next click or
// key press anywhere on the page opens it.
// layout: "single" when the player has the page's full width (its own size setting, 50% by default).
export function VideoPlayer({
  ref: forwardedRef,
  onFloat,
  autoStart,
  onAutoStarted,
  layout = "split",
  readout,
  onTimeUpdate,
  onSeeked,
  onLoadedMetadata,
  ...props
}: VideoHTMLAttributes<HTMLVideoElement> & {
  // A parent that needs the element (to seek it, say) gets it here too.
  ref?: Ref<HTMLVideoElement>;
  onFloat?: () => void;
  autoStart?: "play" | "pip";
  onAutoStarted?: () => void;
  layout?: Layout;
  // A line under the controls that follows the playhead: the time and file length in seconds.
  readout?: (time: number, length: number) => ReactNode;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const setVideo = useCallback(
    (element: HTMLVideoElement | null) => {
      video.current = element;
      if (typeof forwardedRef === "function") forwardedRef(element);
      else if (forwardedRef) forwardedRef.current = element;
    },
    [forwardedRef],
  );
  const [now, setNow] = useState(0);
  const [length, setLength] = useState(0);
  const [floating, setFloating] = useState(false);
  const [retry, setRetry] = useState(false);
  const [waitingForClick, setWaitingForClick] = useState(false);
  // Players appear only once a story has loaded in the browser, so localStorage is there to read.
  const [speed, setSpeed] = useState(() => (typeof window === "undefined" ? 1 : savedSpeed()));
  const [sizes, setSizes] = useState(() => (typeof window === "undefined" ? DEFAULT_SIZES : savedSizes()));
  const size = sizes[layout];
  // The copy playing in the floating window, so a speed picked meanwhile reaches it too.
  const floatCopy = useRef<HTMLVideoElement | null>(null);
  const supported = typeof document !== "undefined" && (documentPip() !== null || document.pictureInPictureEnabled);

  // The default rate too, so it holds when the video loads a new file.
  useEffect(() => {
    for (const element of [video.current, floatCopy.current]) {
      if (!element) continue;
      element.defaultPlaybackRate = speed;
      element.playbackRate = speed;
    }
  }, [speed]);

  useEffect(() => {
    const onPick = (event: Event) => {
      const { speed, size } = (event as CustomEvent<Pick>).detail;
      if (speed !== undefined) setSpeed(speed);
      if (size !== undefined) setSizes((current) => ({ ...current, [size.layout]: size.value }));
    };
    window.addEventListener(PICK_EVENT, onPick);
    return () => window.removeEventListener(PICK_EVENT, onPick);
  }, []);

  function pickSize(value: number) {
    announce({ size: { layout, value } });
    try {
      localStorage.setItem(SIZE_KEYS[layout], String(value));
    } catch {
      // Not remembered; it still applies to this video.
    }
  }

  function pickSpeed(value: number) {
    announce({ speed: value });
    try {
      localStorage.setItem(SPEED_KEY, String(value));
    } catch {
      // Not remembered (private window or blocked storage); it still applies to this video.
    }
  }

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const enter = () => setFloating(true);
    const leave = () => setFloating(false);
    // A speed picked in the video's own menu shows on the buttons too (none lit when it is another speed).
    const rate = () => setSpeed(element.playbackRate);
    element.addEventListener("enterpictureinpicture", enter);
    element.addEventListener("leavepictureinpicture", leave);
    element.addEventListener("ratechange", rate);
    return () => {
      element.removeEventListener("enterpictureinpicture", enter);
      element.removeEventListener("leavepictureinpicture", leave);
      element.removeEventListener("ratechange", rate);
    };
  }, []);

  async function floatWindow(pip: DocumentPip, element: HTMLVideoElement) {
    const ratio = element.videoWidth && element.videoHeight ? element.videoHeight / element.videoWidth : 9 / 16;
    const win = await pip.requestWindow({ width: FLOAT_WIDTH, height: Math.round(FLOAT_WIDTH * ratio) });
    win.document.title = document.title;
    win.document.body.style.cssText = "margin:0;background:#000;display:flex;align-items:center;justify-content:center;height:100vh";
    const copy = win.document.createElement("video");
    copy.controls = true;
    copy.defaultPlaybackRate = element.playbackRate;
    copy.playbackRate = element.playbackRate;
    floatCopy.current = copy;
    copy.style.cssText = "width:100%;height:100%;object-fit:contain";
    const playing = !element.paused;
    const start = element.currentTime;
    element.pause();
    copy.src = element.currentSrc;
    copy.addEventListener(
      "loadedmetadata",
      () => {
        copy.currentTime = start;
        copy.playbackRate = element.playbackRate;
        if (playing) void copy.play().catch(() => {});
      },
      { once: true },
    );
    win.document.body.append(copy);
    setFloating(true);
    onFloat?.();
    // Closed by its own button, by Back to page, or by another video taking the window.
    win.addEventListener("pagehide", () => {
      element.currentTime = copy.currentTime;
      if (floatCopy.current === copy) floatCopy.current = null;
      setFloating(false);
    });
  }

  // Picture in picture without the button: the floating window where there is one, else the video's own. False when
  // the browser refused (usually: no click or key press just before).
  async function enterPip(element: HTMLVideoElement): Promise<boolean> {
    const pip = windowRefused ? null : documentPip();
    if (pip) {
      // Read before asking: a refusal uses up the click.
      const afterClick = navigator.userActivation?.isActive ?? false;
      try {
        await floatWindow(pip, element);
        return true;
      } catch {
        // Refused even right after a click: this browser does not allow the window (the Claude app's pane). That
        // click is used up, so the video's own picture in picture waits for the next one.
        if (afterClick) {
          windowRefused = true;
          return false;
        }
      }
    }
    try {
      await element.requestPictureInPicture();
      onFloat?.();
      return true;
    } catch {
      return false;
    }
  }

  useEffect(() => {
    const element = video.current;
    if (!autoStart || !element) return;
    let stopped = false;
    let armed: (() => void) | null = null;
    const start = async () => {
      if (stopped) return;
      element.scrollIntoView({ block: "center", behavior: "smooth" });
      // With sound when the page allows it, else muted (the controls unmute it).
      await element.play().catch(async () => {
        element.muted = true;
        await element.play().catch(() => {});
      });
      if (autoStart === "pip" && !(await enterPip(element)) && !stopped) {
        setWaitingForClick(true);
        // Each click or key press tries again until the browser opens it (a refused floating window uses one up).
        const go = async () => {
          if (!(await enterPip(element))) return;
          disarm();
          setWaitingForClick(false);
          onAutoStarted?.();
        };
        const disarm = () => {
          window.removeEventListener("pointerdown", go, true);
          window.removeEventListener("keydown", go, true);
          armed = null;
        };
        window.addEventListener("pointerdown", go, true);
        window.addEventListener("keydown", go, true);
        armed = disarm;
        // Done once the click opens it (onAutoStarted then), so the waiting listener stays until then.
        return;
      }
      onAutoStarted?.();
    };
    if (element.readyState >= 1) void start();
    else element.addEventListener("loadedmetadata", () => void start(), { once: true });
    return () => {
      stopped = true;
      armed?.();
    };
    // Runs once per request to start; the handlers it uses do not change what it does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  async function toggle() {
    const element = video.current;
    if (!element) return;
    const pip = windowRefused ? null : documentPip();
    setRetry(false);
    setWaitingForClick(false);
    try {
      if (pip && floating && pip.window) {
        pip.window.close();
      } else if (pip && !floating) {
        // A refused window uses up the click, so the video's own picture-in-picture waits for the next one.
        await floatWindow(pip, element).catch(() => {
          windowRefused = true;
          setRetry(true);
        });
      } else if (document.pictureInPictureElement === element) {
        await document.exitPictureInPicture();
      } else {
        await element.requestPictureInPicture();
        onFloat?.();
      }
    } catch {
      // The video has not loaded yet, or the browser refused; the next click tries again.
    }
  }

  // The clip's start and end, in seconds. They belong to the video they were set on (src), so another video starts clean.
  const [marks, setMarks] = useState<{ src?: string; start?: number; end?: number }>({});
  const [clipOpen, setClipOpen] = useState(false);
  const [cutting, setCutting] = useState(false);
  const [clipError, setClipError] = useState("");
  const source = typeof props.src === "string" ? props.src : undefined;
  const start = marks.src === source ? marks.start : undefined;
  const end = marks.src === source ? marks.end : undefined;
  const clipLength = start !== undefined && end !== undefined ? end - start : null;
  const canCut = clipLength !== null && clipLength >= MIN_CLIP_SECONDS;

  function markClip(edge: "start" | "end") {
    const element = video.current;
    if (!element) return;
    const at = element.currentTime;
    setClipError("");
    setMarks((current) => {
      const same = current.src === source;
      return {
        src: source,
        start: edge === "start" ? at : same ? current.start : undefined,
        end: edge === "end" ? at : same ? current.end : undefined,
      };
    });
  }

  // The frame on screen now, at the video's own size, as a PNG.
  function captureFrame() {
    const element = video.current;
    if (!element || !element.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = element.videoWidth;
    canvas.height = element.videoHeight;
    canvas.getContext("2d")?.drawImage(element, 0, 0, canvas.width, canvas.height);
    const name = `${baseName(element.currentSrc)}-frame-${element.currentTime.toFixed(2).replace(".", "_")}s.png`;
    canvas.toBlob((blob) => {
      if (blob) saveFile(blob, name);
    }, "image/png");
  }

  // The part from the start mark to the end mark, cut on the server (re-encoded, so it starts on the frame marked).
  async function downloadClip() {
    const element = video.current;
    if (!element || start === undefined || end === undefined || !canCut) return;
    setCutting(true);
    setClipError("");
    try {
      const response = await fetch("/api/video/clip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ src: element.currentSrc, start, end }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `The clip could not be cut (${response.status}).`);
      }
      const name = `${baseName(element.currentSrc)}-clip-${start.toFixed(2).replace(".", "_")}-${end.toFixed(2).replace(".", "_")}s.mp4`;
      saveFile(await response.blob(), name);
    } catch (error) {
      setClipError(error instanceof Error ? error.message : "The clip could not be cut.");
    } finally {
      setCutting(false);
    }
  }

  const pipTitle = floating
    ? "Back to page: close the floating window"
    : retry
      ? "Click again to open picture in picture"
      : waitingForClick
        ? "Click anywhere on the page to open picture in picture"
        : "Picture in picture: keep playing in a small floating window that stays on top";

  return (
    <>
      <video
        ref={setVideo}
        controls
        {...props}
        onTimeUpdate={(event) => {
          setNow(event.currentTarget.currentTime);
          onTimeUpdate?.(event);
        }}
        onSeeked={(event) => {
          setNow(event.currentTarget.currentTime);
          onSeeked?.(event);
        }}
        onLoadedMetadata={(event) => {
          setLength(event.currentTarget.duration);
          onLoadedMetadata?.(event);
        }}
        style={size === 100 ? props.style : { ...props.style, width: `${size}%` }}
      />
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Playback speed and player size">
          {SPEEDS.map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => pickSpeed(value)}
              aria-pressed={speed === value}
              title={value === 1 ? "Normal speed" : `Play at ${value}× speed (remembered for every video)`}
              className={`rounded-full border px-2.5 py-1 text-xs ${
                speed === value ? "border-accent bg-accent font-semibold text-black" : "border-line text-muted hover:text-foreground"
              }`}
            >
              {value}×
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-line" aria-hidden />
          {SIZES.map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => pickSize(value)}
              aria-pressed={size === value}
              title={value === 100 ? "Full-size player" : `Shrink the player to ${value}% (remembered for every video)`}
              className={`rounded-full border px-2.5 py-1 text-xs ${
                size === value ? "border-accent bg-accent font-semibold text-black" : "border-line text-muted hover:text-foreground"
              }`}
            >
              {value}%
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={captureFrame}
            disabled={!length}
            aria-label="Save this frame as a PNG image"
            title="Save this frame as a PNG image"
            className={`${ICON_BUTTON} border-line text-muted hover:text-foreground disabled:opacity-40`}
          >
            <CameraIcon />
          </button>
          <button
            type="button"
            onClick={() => setClipOpen((open) => !open)}
            aria-pressed={clipOpen}
            aria-label="Cut a part of this video and download it"
            title="Cut a part of this video and download it"
            className={`${ICON_BUTTON} ${clipOpen ? "border-accent bg-accent text-black" : "border-line text-muted hover:text-foreground"}`}
          >
            <ScissorsIcon />
          </button>
          {supported && (
            <button
              type="button"
              onClick={() => void toggle()}
              aria-pressed={floating}
              aria-label={pipTitle}
              title={pipTitle}
              className={`${ICON_BUTTON} ${
                floating
                  ? "border-accent bg-accent text-black"
                  : waitingForClick
                    ? "animate-pulse border-accent text-foreground"
                    : "border-line text-muted hover:text-foreground"
              }`}
            >
              <PictureInPictureIcon />
              {!floating && (retry || waitingForClick) && <span>{retry ? "Click again" : "Click"}</span>}
            </button>
          )}
        </div>
      </div>
      {clipOpen && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-card p-2 text-xs">
          <button type="button" onClick={() => markClip("start")} className={`${TEXT_BUTTON}`}>
            Start at playhead
          </button>
          <span className="font-mono text-foreground">{start === undefined ? "–" : timecode(start)}</span>
          <button type="button" onClick={() => markClip("end")} className={`${TEXT_BUTTON}`}>
            End at playhead
          </button>
          <span className="font-mono text-foreground">{end === undefined ? "–" : timecode(end)}</span>
          <span className="text-muted">
            {clipLength === null
              ? "Move the playhead, then set the start and the end."
              : clipLength < MIN_CLIP_SECONDS
                ? "The end must come after the start."
                : `${clipLength.toFixed(2)} s`}
          </span>
          <button
            type="button"
            onClick={() => void downloadClip()}
            disabled={!canCut || cutting}
            className="ml-auto rounded-full border border-accent px-3 py-1 text-foreground disabled:opacity-40"
          >
            {cutting ? "Cutting…" : "Download clip"}
          </button>
          {clipError && <p className="w-full text-red-300">{clipError}</p>}
        </div>
      )}
      {readout && <div className="mt-1 text-xs text-muted">{readout(now, length)}</div>}
    </>
  );
}
