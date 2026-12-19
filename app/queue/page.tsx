"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { QueueJob } from "@/app/api/comfy-queue/route";

const REFRESH_MS = 3_000;

type Action = "cancel" | "up" | "down" | "top";

// ComfyUI's queue, live: the job running now, then the waiting ones in run order. Move a waiting job up, down or to
// the top, or cancel any job (a running one is stopped). A story's job links to its Video step.
export default function QueuePage() {
  const [jobs, setJobs] = useState<QueueJob[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/comfy-queue", { cache: "no-store" });
      const data = (await response.json()) as { jobs?: QueueJob[]; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not read ComfyUI's queue.");
      setJobs(data.jobs || []);
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not read ComfyUI's queue.");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    let timer = 0;
    let cancelled = false;
    const tick = async () => {
      if (document.visibilityState === "visible") await load();
      if (!cancelled) timer = window.setTimeout(tick, REFRESH_MS);
    };
    void tick();
    const onVisible = () => void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  async function act(job: QueueJob, action: Action) {
    if (action === "cancel") {
      const what = job.state === "running" ? "Stop the job running now? Its progress is lost." : "Remove this job from the queue?";
      const label = job.story ? ` (${job.story.kind === "finish" ? "finish of " : ""}#${job.story.code}${job.story.promptIds.length > 1 ? ", all its jobs" : ""})` : "";
      if (!window.confirm(`${what}${label}`)) return;
    }
    setBusy(job.promptId);
    try {
      const response = await fetch("/api/comfy-queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ promptId: job.promptId, action }),
      });
      const data = (await response.json()) as { jobs?: QueueJob[]; error?: string; result?: string };
      if (!response.ok) throw new Error(data.error || "ComfyUI did not accept the change.");
      setJobs(data.jobs || []);
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "ComfyUI did not accept the change.");
      void load();
    } finally {
      setBusy("");
    }
  }

  const button = "rounded border border-line px-2 py-0.5 text-xs text-muted hover:border-accent hover:text-foreground disabled:opacity-40";

  return (
    <main className="mx-auto max-w-5xl px-5 pb-16 pt-24 sm:px-8">
      <div className="mb-4 flex items-baseline gap-3">
        <h1 className="text-lg font-semibold">ComfyUI queue</h1>
        <span className="text-xs text-muted">live · refreshes every 3 s</span>
      </div>
      {error && <p className="mb-3 rounded border border-line px-3 py-2 text-sm text-red-500">{error}</p>}
      {!loaded ? (
        <p className="text-sm text-muted">Reading ComfyUI&apos;s queue…</p>
      ) : jobs.length === 0 ? (
        <p className="text-sm text-muted">Nothing is queued or running in ComfyUI.</p>
      ) : (
        <ul className="divide-y divide-line rounded border border-line">
          {jobs.map((job) => {
            const running = job.state === "running";
            const first = job.position === 1;
            const last = !running && job.position === jobs.filter((item) => item.state === "pending").length;
            const pending = busy === job.promptId;
            return (
              <li key={job.promptId} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                <span className="w-16 shrink-0 font-mono text-xs text-muted">{running ? "running" : `#${job.position}`}</span>
                <div className="min-w-0 flex-1">
                  {job.story ? (
                    <Link href={`/stories/${job.story.code || job.story.storyId}/video`} className="hover:underline">
                      {job.story.kind === "finish" && <span className="mr-1.5 rounded bg-accent/15 px-1.5 text-xs text-accent">Finish (Open-H3 Regenerate)</span>}
                      <span className="font-mono">#{job.story.code}</span> <span className="truncate">{job.story.title}</span>
                    </Link>
                  ) : (
                    <span className="text-muted">Other ComfyUI job</span>
                  )}
                  <div className="truncate font-mono text-[11px] text-muted">
                    {job.project || job.promptId}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {!running && (
                    <>
                      <button type="button" className={button} disabled={first || pending} onClick={() => act(job, "top")} title="Run next">
                        Top
                      </button>
                      <button type="button" className={button} disabled={first || pending} onClick={() => act(job, "up")} title="Move up one place">
                        ↑
                      </button>
                      <button type="button" className={button} disabled={last || pending} onClick={() => act(job, "down")} title="Move down one place">
                        ↓
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className={`${button} hover:border-red-500 hover:text-red-500`}
                    disabled={pending}
                    onClick={() => act(job, "cancel")}
                    title={running ? "Stop this job now" : "Remove from the queue"}
                  >
                    {running ? "Stop" : "Cancel"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
