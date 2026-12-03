"use client";

import { useEffect, useRef, useState } from "react";
import type { VideoFinish, VideoRun } from "@/lib/types";
import { VideoPlayer } from "./video-player";

// "2K finish" under a finished take: Open-H3 Regenerate 2K refines the take at 1080p or 1440p (lib/finish2k.ts), with
// the take's own sound. Slow (measured: 13 s at 1080p in 27:30 on the 16 GB card), so it is a step for the keeper take.

// Minutes per second of video, measured at 1080p; 1440p has 1.78x the pixels (estimate, not measured).
const MIN_PER_SECOND = { "1080p": 2.1, "1440p": 4 } as const;

function viewSrc(file: { filename: string; subfolder: string; type: string }) {
  return `/api/image/view?${new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type })}`;
}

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
  const [size, setSize] = useState<VideoFinish["size"]>(run.finish?.size || "1080p");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const finish = run.finish;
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
        const response = await fetch(`/api/video/finish/status?${new URLSearchParams({ promptId: active })}`);
        const data = await response.json();
        const current = latest.current;
        if (stopped || !response.ok || !current || current.promptId !== active) return;
        if (data.status === "queued" || data.status === "running") {
          if (data.status !== current.status || (data.queuePosition || 0) !== (current.queuePosition || 0)) {
            onChangeRef.current({
              ...current,
              status: data.status,
              queuePosition: data.queuePosition || 0,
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
  }, [active]);

  async function start() {
    if (!run.video || starting) return;
    setStarting(true);
    setError("");
    try {
      const response = await fetch("/api/video/finish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storyId, runId: run.id, video: run.video, size }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not start the 2K finish.");
      onChange({
        promptId: data.promptId,
        size,
        width: data.width,
        height: data.height,
        status: "queued",
        queuePosition: 0,
        video: null,
        startedAt: new Date().toISOString(),
      });
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the 2K finish.");
    } finally {
      setStarting(false);
    }
  }

  async function stop() {
    if (!finish) return;
    await fetch("/api/video/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ promptId: finish.promptId }),
    }).catch(() => undefined);
    onChange({ ...finish, status: "cancelled", finishedAt: new Date().toISOString() });
  }

  const estimate = seconds > 0 ? Math.round(seconds * MIN_PER_SECOND[size]) : 0;
  const busy = finish?.status === "queued" || finish?.status === "running";

  return (
    <div className="mt-2 rounded-lg border border-line px-3 py-2 text-xs text-muted">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-foreground">2K finish</span>
        {busy ? (
          <>
            <span className="text-accent">
              {finish.status === "queued"
                ? `Waiting in ComfyUI${finish.queuePosition ? ` (place ${finish.queuePosition})` : ""}…`
                : `Refining at ${finish.width}x${finish.height}…`}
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
                title="Refine this take at 1080p or 1440p with Open-H3 Regenerate 2K: sharper hair, eyes, skin and fabric, same people, motion and sound. Slow: about 2 minutes per second of video at 1080p."
                className="rounded-full border border-accent/60 px-2.5 py-0.5 text-accent hover:bg-accent/10"
              >
                {finish?.status === "done" ? "Finish again…" : "Finish in 2K…"}
              </button>
            )}
            {open && (
              <>
                <select
                  value={size}
                  onChange={(event) => setSize(event.target.value === "1440p" ? "1440p" : "1080p")}
                  className="rounded-md border border-line bg-background px-2 py-0.5 text-foreground"
                >
                  <option value="1080p">1080p (tested)</option>
                  <option value="1440p">1440p (more RAM, untested)</option>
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
      {finish?.status === "done" && finish.video && (
        <>
          <p className="mt-1">
            {finish.size} · {finish.width}x{finish.height}
            {finish.runningSince && finish.finishedAt
              ? ` · ${Math.round((Date.parse(finish.finishedAt) - Date.parse(finish.runningSince)) / 60000)} min`
              : ""}{" "}
            · <span className="break-all">{finish.video.subfolder}\{finish.video.filename}</span>
          </p>
          <VideoPlayer src={viewSrc(finish.video)} layout="single" className="mt-2 w-full rounded-xl border border-line" />
        </>
      )}
    </div>
  );
}
