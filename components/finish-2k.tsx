"use client";

import { useEffect, useRef, useState } from "react";
import type { FinishedVersion, VideoFinish, VideoRun } from "@/lib/types";
import { VideoPlayer } from "./video-player";

// "2K finish" under a finished take: Open-H3 Regenerate 2K refines the take at 1080p or 1440p (lib/finish2k.ts), with
// the take's own sound. Slow (measured: 13 s at 1080p in 27:30 on the 16 GB card), so it is a step for the keeper take.

// Minutes per second of video, measured at 720p (5 s segment in 2:15) and 1080p; 1440p has 1.78x the pixels of
// 1080p (estimate, not measured).
import { isFullTake } from "@/lib/types";
const MIN_PER_SECOND = { "720p": 0.45, "1080p-vsr": 0.47, "1080p": 2.1, "1440p": 4 } as const;

const SIZES: { value: VideoFinish["size"]; label: string }[] = [
  { value: "720p", label: "720p DEV finish (per segment; can draw double outlines on faces)" },
  { value: "1080p-vsr", label: "1080p fast: 720p finish + RTX VSR (per segment; can draw double outlines on faces)" },
  { value: "1080p", label: "1080p (recommended for DEV+ takes: clean, ~9 min per 10 s)" },
  { value: "1440p", label: "1440p (more RAM, untested)" },
];

// The finish's status query: one job, or one job per segment (720p).
function statusQuery(storyId: string, runId: string, finish: VideoFinish): string {
  return finish.promptIds?.length
    ? new URLSearchParams({ storyId, runId, size: finish.size, promptIds: finish.promptIds.join(",") }).toString()
    : new URLSearchParams({ promptId: finish.promptId }).toString();
}

// Starts a finish of a finished take; resolves to the finish state to save on the take.
// segments (1-based): refine only those again with a new seed (the others keep their refined files). Without it, the
// server reuses segments a re-render took unchanged from an earlier finished take.
export async function startFinish(
  storyId: string,
  run: VideoRun,
  size: VideoFinish["size"],
  segments?: number[],
): Promise<VideoFinish> {
  const response = await fetch("/api/video/finish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      storyId,
      runId: run.id,
      video: run.video,
      size,
      ...(segments?.length ? { segments, seed: Math.floor(Math.random() * 2 ** 31) } : {}),
    }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not start the finish.");
  const previous = lastFinished(run.finish);
  return {
    ...(previous ? { previous } : {}),
    promptId: data.promptId,
    ...(Array.isArray(data.promptIds) ? { promptIds: data.promptIds, segments: data.promptIds.length, segmentsDone: 0 } : {}),
    ...(Array.isArray(data.refined) ? { refined: data.refined } : {}),
    ...(Array.isArray(data.reused) ? { reused: data.reused } : {}),
    size,
    width: data.width,
    height: data.height,
    status: "queued",
    queuePosition: 0,
    video: null,
    startedAt: new Date().toISOString(),
  };
}

// The newest completed finish of a take: the current one when done, else the one kept from before it.
export function lastFinished(finish: VideoFinish | undefined): FinishedVersion | undefined {
  if (!finish) return undefined;
  if (finish.status === "done" && finish.video) {
    const { size, width, height, finishedAt, refined, reused, video } = finish;
    return { size, width, height, finishedAt, refined, reused, video };
  }
  return finish.previous;
}

// version: the finish time, so a re-joined file (same name) is not served from the browser's cache.
function viewSrc(file: { filename: string; subfolder: string; type: string }, version = "") {
  return `/api/image/view?${new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type, v: version })}`;
}

// "6" / "2, 5" / "1-4, 7": segment numbers for the finish summary.
function segmentList(numbers: number[]): string {
  const parts: string[] = [];
  for (let index = 0; index < numbers.length; index += 1) {
    let end = index;
    while (end + 1 < numbers.length && numbers[end + 1] === numbers[end] + 1) end += 1;
    parts.push(end > index ? `${numbers[index]}-${numbers[end]}` : String(numbers[index]));
    index = end;
  }
  return parts.join(", ");
}

const SIZE_NAMES: Record<VideoFinish["size"], string> = {
  "720p": "720p",
  "1080p-vsr": "1080p fast",
  "1080p": "1080p",
  "1440p": "1440p",
};

export function Finish2k({
  storyId,
  run,
  seconds,
  onChange,
}: {
  storyId: string;
  run: VideoRun;
  // The take's length (for the time estimate); 0 when unknown.
  seconds: number;
  // Saves the new finish state on this take.
  onChange: (finish: VideoFinish | undefined) => void;
}) {
  const [size, setSize] = useState<VideoFinish["size"]>(run.finish?.size || (isFullTake(run) ? "1080p" : "720p"));
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [redo, setRedo] = useState(1);
  const finish = run.finish;
  const runId = run.id;
  // The poller reads the latest finish state and save callback (it lives across renders).
  const latest = useRef(finish);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    latest.current = finish;
    onChangeRef.current = onChange;
  });

  const active = finish && (finish.status === "queued" || finish.status === "running") ? finish.promptId : "";
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    async function check() {
      try {
        const first = latest.current;
        if (!first || first.promptId !== active) return;
        const response = await fetch(`/api/video/finish/status?${statusQuery(storyId, runId, first)}`);
        const data = await response.json();
        const current = latest.current;
        if (stopped || !response.ok || !current || current.promptId !== active) return;
        if (data.status === "queued" || data.status === "running") {
          const done = typeof data.segmentsDone === "number" ? data.segmentsDone : current.segmentsDone;
          if (
            data.status !== current.status ||
            (data.queuePosition || 0) !== (current.queuePosition || 0) ||
            done !== current.segmentsDone
          ) {
            onChangeRef.current({
              ...current,
              status: data.status,
              queuePosition: data.queuePosition || 0,
              ...(typeof done === "number" ? { segmentsDone: done } : {}),
              ...(data.status === "running" && !current.runningSince ? { runningSince: new Date().toISOString() } : {}),
            });
          }
          return;
        }
        if (data.status === "unknown") return;
        onChangeRef.current({
          ...current,
          status: data.status,
          queuePosition: 0,
          ...(typeof data.segmentsDone === "number" ? { segmentsDone: data.segmentsDone } : {}),
          video: data.video || null,
          error: data.error || "",
          finishedAt: new Date().toISOString(),
        });
      } catch {
        // ComfyUI or the app was briefly unreachable; the next check tries again.
      }
    }
    void check();
    const timer = window.setInterval(check, 10_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [active, storyId, runId]);

  async function start() {
    if (!run.video || starting) return;
    setStarting(true);
    setError("");
    try {
      onChange(await startFinish(storyId, run, size));
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the 2K finish.");
    } finally {
      setStarting(false);
    }
  }

  // Refines one segment of a finished segment-by-segment finish again (new seed) and re-joins the take.
  async function refinishSegment() {
    if (!run.video || !finish || starting) return;
    setStarting(true);
    setError("");
    try {
      onChange(await startFinish(storyId, run, finish.size, [redo]));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the 2K finish.");
    } finally {
      setStarting(false);
    }
  }

  async function stop() {
    if (!finish) return;
    for (const promptId of (finish.promptIds?.length ? finish.promptIds : [finish.promptId]).filter((id) => /^[a-f0-9-]{8,}$/i.test(id))) {
      await fetch("/api/video/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ promptId }),
      }).catch(() => undefined);
    }
    onChange({ ...finish, status: "cancelled", finishedAt: new Date().toISOString() });
  }

  const estimate = seconds > 0 ? Math.round(seconds * MIN_PER_SECOND[size]) : 0;
  const busy = finish?.status === "queued" || finish?.status === "running";
  const shown = lastFinished(finish);

  return (
    <div className="mt-2 rounded-lg border border-line px-3 py-2 text-xs text-muted">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-foreground">Finish (Open-H3 Regenerate)</span>
        {busy ? (
          <>
            <span className="text-accent">
              {finish.status === "queued"
                ? `Waiting in ComfyUI${finish.queuePosition ? ` (place ${finish.queuePosition})` : ""}…`
                : `Refining at ${finish.width}x${finish.height}${
                    finish.segments ? ` · segment ${Math.min(finish.segments, (finish.segmentsDone || 0) + 1)} of ${finish.segments}` : ""
                  }…`}
              {finish.runningSince ? ` since ${new Date(finish.runningSince).toLocaleTimeString()}` : ""}
            </span>
            <button
              type="button"
              onClick={() => void stop()}
              className="rounded-full border border-line px-2.5 py-0.5 text-foreground hover:border-red-300"
            >
              Stop
            </button>
          </>
        ) : (
          <>
            {!open && (
              <button
                type="button"
                onClick={() => setOpen(true)}
                title="Refine this take with Open-H3 Regenerate: sharper hair, eyes, skin and fabric, same people, motion and sound. 720p (for DEV takes): segment by segment, about half a minute per second of video. 1080p: about 2 minutes per second."
                className="rounded-full border border-accent/60 px-2.5 py-0.5 text-accent hover:bg-accent/10"
              >
                {finish?.status === "done" ? "Finish again…" : isFullTake(run) ? "Finish in 2K…" : "Finish (720p / 2K)…"}
              </button>
            )}
            {open && (
              <>
                <select
                  value={size}
                  onChange={(event) => setSize(SIZES.find((item) => item.value === event.target.value)?.value || "1080p")}
                  className="rounded-md border border-line bg-background px-2 py-0.5 text-foreground"
                >
                  {SIZES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
                {estimate > 0 && <span>about {estimate} min</span>}
                <button
                  type="button"
                  disabled={starting}
                  onClick={() => void start()}
                  className="rounded-full border border-accent/60 px-2.5 py-0.5 text-accent hover:bg-accent/10 disabled:opacity-50"
                >
                  {starting ? "Queuing…" : "Start"}
                </button>
                <button type="button" onClick={() => setOpen(false)} className="px-1 hover:text-foreground">
                  Cancel
                </button>
              </>
            )}
            {finish?.status === "error" && <span className="text-red-300">Failed: {finish.error || "unknown error"}</span>}
            {finish?.status === "cancelled" && <span>Stopped.</span>}
          </>
        )}
        {error && <span className="text-red-300">{error}</span>}
      </div>
      {shown && (
        <>
          <p className="mt-1">
            <span className="rounded-full bg-accent/15 px-2 py-0.5 font-medium text-accent">{SIZE_NAMES[shown.size]} ✓</span>{" "}
            {finish?.status !== "done" && <span className="text-foreground">earlier finish (the newest one {busy ? "is still running" : "did not complete"}) · </span>}
            {shown.width}x{shown.height}
            {shown.reused?.length
              ? ` · segment${(shown.refined || []).length === 1 ? "" : "s"} ${segmentList(shown.refined || []) || "none"} refined anew, ${shown.reused.length} reused`
              : ""}
            {finish?.status === "done" && finish.runningSince && finish.finishedAt
              ? ` · ${Math.round((Date.parse(finish.finishedAt) - Date.parse(finish.runningSince)) / 60000)} min`
              : ""}{" "}
            · <span className="break-all">{shown.video.subfolder}\{shown.video.filename}</span>
          </p>
          {finish?.status === "done" && finish.segments && finish.segments > 1 && (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span>Re-finish one segment (new seed; the others stay as they are):</span>
              <select
                value={redo}
                onChange={(event) => setRedo(Number(event.target.value))}
                className="rounded-md border border-line bg-background px-2 py-0.5 text-foreground"
              >
                {Array.from({ length: finish.segments }, (_, index) => (
                  <option key={index + 1} value={index + 1}>
                    segment {index + 1}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={starting}
                onClick={() => void refinishSegment()}
                className="rounded-full border border-accent/60 px-2.5 py-0.5 text-accent hover:bg-accent/10 disabled:opacity-50"
              >
                {starting ? "Queuing…" : "Re-finish segment"}
              </button>
            </div>
          )}
          <VideoPlayer src={viewSrc(shown.video, shown.finishedAt || "")} layout="single" className="mt-2 w-full rounded-xl border border-line" />
        </>
      )}
    </div>
  );
}
