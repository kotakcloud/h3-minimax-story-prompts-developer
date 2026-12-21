"use client";

import { useCallback, useEffect, useState } from "react";
import type { TrailerClip, TrailerStatus } from "@/lib/series-trailer";
import { VideoPlayer } from "@/components/video-player";

type TrailerData = { status: TrailerStatus; clips: TrailerClip[]; skipped: string[] };

// Project › Production: one trailer for the whole series, one clip per chapter (its best moment), in chapter order.
export function SeriesTrailer({ projectId }: { projectId: string }) {
  const [data, setData] = useState<TrailerData | null>(null);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  // Ultra takes only: a rough preview of the whole series from the quick ultra renders.
  const [ultraOnly, setUltraOnly] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/trailer?projectId=${encodeURIComponent(projectId)}&ultraOnly=${ultraOnly ? "1" : "0"}`,
        { cache: "no-store" },
      );
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load the trailer.");
      setData(body as TrailerData);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the trailer.");
    }
  }, [projectId, ultraOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  // While a build runs, check its progress every few seconds.
  const building = data?.status.state === "building";
  useEffect(() => {
    if (!building) return;
    const timer = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(timer);
  }, [building, load]);

  async function start() {
    setStarting(true);
    setError("");
    try {
      const response = await fetch("/api/trailer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, ultraOnly }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not start the trailer.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the trailer.");
    } finally {
      setStarting(false);
    }
  }

  const status = data?.status;
  const done = status?.state === "done";
  const clips = done && status?.clips ? status.clips : data?.clips || [];

  return (
    <section className="mb-6 rounded-xl border border-line p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-base font-semibold text-foreground">Series trailer</h2>
        <span className="text-xs text-muted">
          {clips.length} chapter clip{clips.length === 1 ? "" : "s"}
          {clips.length ? ` · about ${Math.round(clips.reduce((sum, clip) => sum + clip.seconds, 0))} s` : ""}
        </span>
        <label className="flex items-center gap-1.5 text-xs text-muted">
          <input
            type="checkbox"
            checked={ultraOnly}
            disabled={building}
            onChange={(event) => setUltraOnly(event.target.checked)}
          />
          Ultra takes only (rough preview)
        </label>
        <button
          type="button"
          onClick={() => void start()}
          disabled={starting || building || clips.length === 0}
          className="ml-auto rounded-full border border-line px-3 py-1 text-sm text-foreground hover:border-accent disabled:opacity-50"
        >
          {building ? "Building…" : done ? "Build again" : "Build series trailer"}
        </button>
      </div>

      {status?.state === "building" && <p className="mt-2 text-sm text-accent">{status.message}</p>}
      {status?.state === "error" && <p className="mt-2 text-sm text-red-300">{status.message}</p>}
      {error && <p className="mt-2 text-sm text-red-300">{error}</p>}
      {done && status?.message && <p className="mt-2 text-xs text-amber-300">{status.message}</p>}

      {done && (
        <div className="mt-3">
          <VideoPlayer
            key={status?.at}
            src={`/api/trailer/file?projectId=${encodeURIComponent(projectId)}&t=${encodeURIComponent(status?.at || "")}`}
            layout="single"
            preload="metadata"
            className="max-h-[60vh] w-full rounded-xl border border-line bg-black object-contain"
          />
        </div>
      )}

      {clips.length > 0 && (
        <ol className="mt-3 space-y-1 text-sm">
          {clips.map((clip) => (
            <li key={clip.storyId} className="flex flex-wrap gap-2">
              <span className="font-mono text-muted">#{clip.code}</span>
              <span className="text-foreground">{clip.title}</span>
              <span className="text-muted">
                segments {clip.from}–{clip.to} · {clip.seconds} s
              </span>
              <span className="w-full pl-8 text-xs text-muted">{clip.why}</span>
            </li>
          ))}
        </ol>
      )}

      {data?.skipped && data.skipped.length > 0 && (
        <p className="mt-3 text-xs text-muted">Not in the trailer: {data.skipped.join("; ")}</p>
      )}
    </section>
  );
}
