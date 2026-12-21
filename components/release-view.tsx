"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { ReleaseJoin, ReleaseRef, ReleaseSection } from "@/lib/types";
import { VideoPlayer } from "@/components/video-player";

type Clip = {
  storyId: string;
  runId: string;
  code: string;
  title: string;
  label: string;
  seconds: number;
  video: { filename: string; subfolder: string; type: string };
};
type Sections = Record<ReleaseSection, Clip[]>;

const SECTIONS: { id: ReleaseSection; title: string; hint: string }[] = [
  { id: "dev", title: "Dev release", hint: "Takes marked as dev release chunks, in the order to join them." },
  { id: "prod", title: "Prod release", hint: "Takes marked as prod release chunks, in the order to join them." },
];

const viewSrc = (video: { filename: string; subfolder: string; type: string }) =>
  `/api/image/view?${new URLSearchParams({ filename: video.filename, subfolder: video.subfolder, type: video.type })}`;
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

// Project › Release: the takes marked as dev or prod release chunks, each section on its own. Clips play one by one,
// can be moved up or down, taken out of the section, and joined into one full video per section.
export function ReleaseView({ projectId, projectName }: { projectId: string; projectName: string }) {
  const base = `/api/projects/${projectId}/release`;
  const [sections, setSections] = useState<Sections>({ dev: [], prod: [] });
  const [joins, setJoins] = useState<Partial<Record<ReleaseSection, ReleaseJoin>>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch(base, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load the release.");
    setSections(data.sections);
    setJoins(data.joins || {});
    setLoaded(true);
  }, [base]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the release once from the server
    load().catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [load]);

  async function saveOrder(section: ReleaseSection, clips: Clip[]) {
    setError("");
    const order: ReleaseRef[] = clips.map((clip) => ({ storyId: clip.storyId, runId: clip.runId }));
    try {
      const response = await fetch(base, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ section, order }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save the order.");
      setSections(data.sections);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      void load().catch(() => undefined);
    }
  }

  function move(section: ReleaseSection, index: number, by: -1 | 1) {
    const clips = [...sections[section]];
    const target = index + by;
    if (target < 0 || target >= clips.length) return;
    [clips[index], clips[target]] = [clips[target], clips[index]];
    setSections((current) => ({ ...current, [section]: clips }));
    void saveOrder(section, clips);
  }

  async function unmark(section: ReleaseSection, clip: Clip) {
    if (!window.confirm(`Take ${clip.code} out of the ${section} release? The take itself stays.`)) return;
    setError("");
    setBusy(`${section}:${clip.runId}`);
    try {
      const response = await fetch(`/api/stories/${clip.storyId}/release`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId: clip.runId, section, on: false }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not change the take.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  }

  // Moves a take from one section to the other: it is marked in the new section first, then taken out of the old one
  // (so a failure leaves it in at least one section).
  async function moveTo(from: ReleaseSection, clip: Clip) {
    const to: ReleaseSection = from === "dev" ? "prod" : "dev";
    setError("");
    setBusy(`${from}:${clip.runId}`);
    try {
      for (const [section, on] of [
        [to, true],
        [from, false],
      ] as const) {
        const response = await fetch(`/api/stories/${clip.storyId}/release`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ runId: clip.runId, section, on }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not move the take.");
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      await load().catch(() => undefined);
    } finally {
      setBusy("");
    }
  }

  async function join(section: ReleaseSection) {
    setError("");
    setBusy(`join:${section}`);
    try {
      const response = await fetch(`${base}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ section }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not join the release.");
      setJoins((current) => ({ ...current, [section]: data.join }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  }

  return (
    <main className="mx-auto max-w-5xl space-y-8 px-4 py-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{projectName}: release</h1>
          <p className="text-sm text-muted">Mark takes as release chunks on each story&apos;s Video tab, then arrange and join them here.</p>
        </div>
        <Link href="/" className="text-sm text-muted underline-offset-2 hover:text-foreground hover:underline">
          ← Projects
        </Link>
      </header>

      {error && <p className="rounded border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      {!loaded && !error && <p className="text-sm text-muted">Loading…</p>}

      {SECTIONS.map((section) => {
        const clips = sections[section.id];
        const joined = joins[section.id];
        const joining = busy === `join:${section.id}`;
        const seconds = clips.reduce((sum, clip) => sum + clip.seconds, 0);
        return (
          <section key={section.id} className="space-y-4 rounded-lg border border-line p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">{section.title}</h2>
                <p className="text-xs text-muted">
                  {section.hint} {clips.length} clip{clips.length === 1 ? "" : "s"}
                  {seconds ? ` · ${clock(seconds)} in all` : ""}
                </p>
              </div>
              <button
                type="button"
                disabled={clips.length === 0 || busy !== ""}
                onClick={() => void join(section.id)}
                className="rounded-full border border-accent/60 px-3 py-1 text-sm text-accent hover:bg-accent/10 disabled:opacity-50"
              >
                {joining ? "Joining… (a few minutes)" : joined ? "Join again" : "Join all clips"}
              </button>
            </div>

            {joined && (
              <div className="space-y-2 rounded border border-line/60 p-3">
                <p className="text-xs text-muted">
                  Full {section.title.toLowerCase()} video · {clock(joined.duration)} · {joined.width}×{joined.height} · {joined.clips} clip
                  {joined.clips === 1 ? "" : "s"} · joined {new Date(joined.createdAt).toLocaleString()}
                </p>
                <div className="w-full max-w-3xl">
                  <VideoPlayer
                    key={joined.createdAt}
                    src={`/api/projects/${projectId}/release/file?section=${section.id}&v=${encodeURIComponent(joined.createdAt)}`}
                    layout="single"
                    preload="metadata"
                    className="w-full rounded bg-black"
                  />
                </div>
                <a
                  href={`/api/projects/${projectId}/release/file?section=${section.id}`}
                  download={`${projectName}-${section.id}-release.mp4`}
                  className="text-xs text-muted underline-offset-2 hover:text-foreground hover:underline"
                >
                  Download
                </a>
              </div>
            )}

            {clips.length === 0 && loaded && <p className="text-sm text-muted">No takes marked for this release yet.</p>}

            <ol className="space-y-3">
              {clips.map((clip, index) => (
                <li key={`${clip.storyId}:${clip.runId}`} className="flex flex-wrap items-start gap-3 rounded border border-line/60 p-3">
                  <div className="w-full max-w-md">
                    <VideoPlayer src={viewSrc(clip.video)} layout="split" preload="metadata" className="w-full rounded bg-black" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-2">
                    <div>
                      <p className="text-sm font-medium">
                        {index + 1}. {clip.code} · {clip.title}
                      </p>
                      <p className="text-xs text-muted">
                        {clock(clip.seconds)} · {clip.label}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs">
                      <button
                        type="button"
                        disabled={index === 0 || busy !== ""}
                        onClick={() => move(section.id, index, -1)}
                        className="rounded-full border border-line px-2.5 py-0.5 text-foreground hover:border-accent disabled:opacity-40"
                      >
                        Move up
                      </button>
                      <button
                        type="button"
                        disabled={index === clips.length - 1 || busy !== ""}
                        onClick={() => move(section.id, index, 1)}
                        className="rounded-full border border-line px-2.5 py-0.5 text-foreground hover:border-accent disabled:opacity-40"
                      >
                        Move down
                      </button>
                      <button
                        type="button"
                        disabled={busy !== ""}
                        onClick={() => void moveTo(section.id, clip)}
                        title={section.id === "dev" ? "Take this clip out of Dev release and add it to Prod release" : "Take this clip out of Prod release and add it to Dev release"}
                        className="rounded-full border border-accent/60 px-2.5 py-0.5 text-accent hover:bg-accent/10 disabled:opacity-40"
                      >
                        {busy === `${section.id}:${clip.runId}` ? "Moving…" : section.id === "dev" ? "Move to Prod" : "Move to Dev"}
                      </button>
                      <button
                        type="button"
                        disabled={busy !== ""}
                        onClick={() => void unmark(section.id, clip)}
                        className="rounded-full border border-line px-2.5 py-0.5 text-foreground hover:border-red-400 disabled:opacity-40"
                      >
                        {busy === `${section.id}:${clip.runId}` ? "Removing…" : "Take out of release"}
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        );
      })}
    </main>
  );
}
