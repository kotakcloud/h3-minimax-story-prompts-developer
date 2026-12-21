"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { Production, ProductionChapter, StorySummary } from "@/lib/types";
import { storyPath } from "@/lib/types";
import { VideoPlayer } from "@/components/video-player";

type Row = {
  n: number;
  storyId: string;
  code: string;
  title: string;
  step: string;
  runId?: string;
  quality: string;
  rating: number;
  openNotes: number;
  hard: number;
  finish: string;
  seconds: number;
  ready: boolean;
  problem?: string;
  options: { id: string; label: string }[];
};

const SIZES = ["", "720p", "1080p-vsr", "1080p", "1440p"] as const;
const viewUrl = (video: { filename: string; subfolder: string; type: string }) => `/api/image/view?${new URLSearchParams(video)}`;
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

// A project's stories as the chapters of one long video: order, chapter titles, each chapter's final take, one finish
// size for all, then one join (with YouTube chapter times) and a published version with the channel intro and outro.
export function ProductionPanel({ projectId, projectName }: { projectId: string; projectName: string }) {
  const base = `/api/projects/${projectId}/production`;
  const [production, setProduction] = useState<Production | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [allowUnready, setAllowUnready] = useState(false);
  const [music, setMusic] = useState<string[]>([]);

  const load = useCallback(async () => {
    const response = await fetch(base, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load the production.");
    setProduction(data.production);
    setRows(data.rows);
  }, [base]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the production once from the server
    load().catch((err) => setError(err instanceof Error ? err.message : String(err)));
    fetch(`${base}?music=1`, { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => setMusic(data.music || []))
      .catch(() => undefined);
    fetch("/api/stories", { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => setStories(data.stories || []))
      .catch(() => undefined);
  }, [load]);

  // While a chapter finish runs, check again every 20 s.
  const running = rows.some((row) => /^(queued|running)/.test(row.finish));
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load().catch(() => undefined), 20_000);
    return () => clearInterval(timer);
  }, [running, load]);

  async function save(patch: Partial<Production>) {
    setBusy("save");
    setError("");
    try {
      const response = await fetch(base, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save.");
      setProduction(data.production);
      setRows(data.rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  }

  async function act(action: "finish" | "join" | "bgm" | "publish") {
    setBusy(action);
    setError("");
    setMessage("");
    try {
      const response = await fetch(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, allowUnready }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `Could not ${action}.`);
      if (action === "finish") setMessage(`Finish: ${(data.queued as string[]).join(" · ")}`);
      if (action === "join") setMessage(`Joined ${data.join.id}: ${clock(data.join.duration)}${data.join.copiedTo ? ` → ${data.join.copiedTo}` : ""}`);
      if (action === "bgm") setMessage(`Music mixed${data.bgm.copiedTo ? ` → ${data.bgm.copiedTo}` : ""}`);
      if (action === "publish") setMessage(`Published (intro ${Number(data.introSeconds).toFixed(1)} s)${data.copiedTo ? ` → ${data.copiedTo}` : ""}\n${data.chapters}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  }

  if (!production) return <main className="p-6 text-sm text-muted">{error || "Loading the production…"}</main>;

  const chapters = production.chapters;
  const setChapters = (next: ProductionChapter[]) => void save({ chapters: next });
  const move = (index: number, by: number) => {
    const next = [...chapters];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item);
    setChapters(next);
  };
  const unused = stories.filter((story) => story.projectId === projectId && !story.archived && !chapters.some((chapter) => chapter.storyId === story.id));
  const total = rows.reduce((sum, row) => sum + row.seconds, 0);
  const ready = rows.filter((row) => row.ready).length;

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="text-xl font-semibold">Production · {production.title || projectName}</h1>
        <Link href="/" className="text-sm text-muted hover:text-foreground">
          ← Projects
        </Link>
      </div>

      <div className="grid gap-3 rounded-2xl border border-line bg-card p-4 text-sm sm:grid-cols-[1fr_2fr_auto]">
        <label className="flex flex-col gap-1 text-xs text-muted">
          Title
          <input
            defaultValue={production.title || projectName}
            onBlur={(event) => event.target.value !== production.title && void save({ title: event.target.value })}
            className="rounded-md border border-line bg-background px-2 py-1 text-sm text-foreground"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Production folder (joins go to its video\, publish to published\)
          <input
            defaultValue={production.folder || ""}
            placeholder="G:\My Drive\FableYatra - Video Productions\NN - Title"
            onBlur={(event) => event.target.value !== (production.folder || "") && void save({ folder: event.target.value })}
            className="rounded-md border border-line bg-background px-2 py-1 font-mono text-xs text-foreground"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Finish size
          <select
            value={production.finishSize || ""}
            onChange={(event) => void save({ finishSize: event.target.value as Production["finishSize"] })}
            className="rounded-md border border-line bg-background px-2 py-1 text-sm text-foreground"
          >
            {SIZES.map((size) => (
              <option key={size} value={size}>
                {size || "none (as rendered)"}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-line">
        <table className="w-full text-sm">
          <thead className="bg-card text-left text-xs uppercase tracking-wider text-muted">
            <tr>
              <th className="px-3 py-2">#</th>
              <th className="px-3 py-2">Chapter title (YouTube)</th>
              <th className="px-3 py-2">Story</th>
              <th className="px-3 py-2">Final take</th>
              <th className="px-3 py-2">Length</th>
              <th className="px-3 py-2">Notes</th>
              <th className="px-3 py-2">Finish</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={`${row.storyId}-${index}`} className="border-t border-line">
                <td className="px-3 py-2">{row.ready ? "✅" : "⏳"} {row.n}</td>
                <td className="px-3 py-2">
                  <input
                    key={row.title}
                    defaultValue={row.title}
                    onBlur={(event) => {
                      if (event.target.value === row.title) return;
                      setChapters(chapters.map((chapter, i) => (i === index ? { ...chapter, title: event.target.value } : chapter)));
                    }}
                    className="w-full min-w-48 rounded-md border border-line bg-background px-2 py-1 text-sm"
                  />
                </td>
                <td className="px-3 py-2">
                  <Link href={storyPath({ id: row.storyId, code: row.code }, "video")} className="text-accent hover:underline">
                    #{row.code}
                  </Link>
                </td>
                <td className="px-3 py-2 font-mono text-xs">
                  <select
                    value={chapters[index]?.runId || ""}
                    disabled={!!busy}
                    onChange={(event) =>
                      setChapters(chapters.map((chapter, i) => (i === index ? { storyId: chapter.storyId, ...(chapter.title ? { title: chapter.title } : {}), ...(event.target.value ? { runId: event.target.value } : {}) } : chapter)))
                    }
                    className="max-w-64 rounded-md border border-line bg-background px-1 py-1 text-xs"
                  >
                    <option value="">auto: {row.runId ? `${row.runId.slice(0, 8)} ${row.quality}` : "none"}</option>
                    {row.options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-3 py-2">{clock(row.seconds)}</td>
                <td className={`px-3 py-2 ${row.hard ? "text-red-400" : row.openNotes ? "text-amber-300" : "text-muted"}`}>
                  {row.openNotes}
                  {row.hard ? ` (${row.hard} hard)` : ""}
                </td>
                <td className="px-3 py-2 text-xs">
                  {row.finish}
                  {row.problem && <div className="text-amber-300">{row.problem}</div>}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-xs">
                  <button type="button" disabled={index === 0 || !!busy} onClick={() => move(index, -1)} className="px-1 disabled:opacity-30">
                    ↑
                  </button>
                  <button type="button" disabled={index === rows.length - 1 || !!busy} onClick={() => move(index, 1)} className="px-1 disabled:opacity-30">
                    ↓
                  </button>
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => setChapters(chapters.filter((_, i) => i !== index))}
                    className="px-1 text-muted hover:text-red-400"
                    title="Remove from the production (the story stays)"
                  >
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">
        {rows.length} chapters · ~{clock(total)} · {ready}/{rows.length} ready. Pick each chapter&apos;s final take; &ldquo;auto&rdquo; = the story&apos;s Latest FULL take, else
        the best-rated take of the whole story, then one with a finish, then the newest. Open hard review notes block the join.
      </p>

      <div className="flex flex-wrap items-center gap-3">
        {unused.length > 0 && (
          <select
            value=""
            onChange={(event) => event.target.value && setChapters([...chapters, { storyId: event.target.value }])}
            className="rounded-md border border-line bg-background px-2 py-1.5 text-sm"
          >
            <option value="">+ Add a story of this project…</option>
            {unused.map((story) => (
              <option key={story.id} value={story.id}>
                #{story.code} {story.title}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          disabled={!!busy || !production.finishSize}
          onClick={() => void act("finish")}
          title={production.finishSize ? `Queue the ${production.finishSize} finish of every chapter final that lacks it` : "Pick a finish size first"}
          className="rounded-full border border-line px-4 py-1.5 text-sm disabled:opacity-40"
        >
          {busy === "finish" ? "Queueing…" : "Finish all"}
        </button>
        <button type="button" disabled={!!busy} onClick={() => void act("join")} className="rounded-full bg-accent px-4 py-1.5 text-sm text-accent-ink disabled:opacity-40">
          {busy === "join" ? "Joining… (minutes)" : "Join all"}
        </button>
        <label className="flex items-center gap-1 text-xs text-muted">
          <input type="checkbox" checked={allowUnready} onChange={(event) => setAllowUnready(event.target.checked)} />
          join even if not ready
        </label>
        <button
          type="button"
          disabled={!!busy || !(production.joins || []).length || !production.bgm?.sections.length}
          onClick={() => void act("bgm")}
          title="Mix the music below under the newest join, ducked under the dialogue"
          className="rounded-full border border-line px-4 py-1.5 text-sm disabled:opacity-40"
        >
          {busy === "bgm" ? "Mixing…" : "Add music"}
        </button>
        <button
          type="button"
          disabled={!!busy || !(production.joins || []).length}
          onClick={() => void act("publish")}
          title="The newest join with the channel intro and outro (Settings)"
          className="rounded-full border border-line px-4 py-1.5 text-sm disabled:opacity-40"
        >
          {busy === "publish" ? "Publishing…" : "Publish newest join"}
        </button>
      </div>
      <div className="space-y-2 rounded-2xl border border-line bg-card p-4 text-sm">
        <h2 className="text-xs uppercase tracking-wider text-muted">Background music (from chapter → track)</h2>
        {(production.bgm?.sections || []).map((section, index, all) => (
          <div key={index} className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted">from chapter</span>
            <input
              type="number"
              min={1}
              max={Math.max(1, rows.length)}
              defaultValue={section.chapter}
              onBlur={(event) =>
                void save({ bgm: { ...production.bgm!, sections: all.map((s, i) => (i === index ? { ...s, chapter: Number(event.target.value) || 1 } : s)) } })
              }
              className="w-16 rounded-md border border-line bg-background px-2 py-1"
            />
            <select
              value={section.track}
              onChange={(event) => void save({ bgm: { ...production.bgm!, sections: all.map((s, i) => (i === index ? { ...s, track: event.target.value } : s)) } })}
              className="min-w-0 flex-1 rounded-md border border-line bg-background px-2 py-1 text-xs"
            >
              {!music.includes(section.track) && <option value={section.track}>{section.track}</option>}
              {music.map((track) => (
                <option key={track} value={track}>
                  {track}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void save({ bgm: { ...production.bgm!, sections: all.filter((_, i) => i !== index) } })}
              className="px-1 text-muted hover:text-red-400"
            >
              ✕
            </button>
          </div>
        ))}
        <button
          type="button"
          disabled={!music.length || !!busy}
          onClick={() => {
            const sections = production.bgm?.sections || [];
            const chapter = sections.length ? Math.min(rows.length, sections[sections.length - 1].chapter + 1) : 1;
            void save({ bgm: { ...(production.bgm || {}), sections: [...sections, { chapter, track: music[0] }] } });
          }}
          className="rounded-full border border-line px-3 py-1 text-xs disabled:opacity-40"
        >
          + Music section
        </button>
        <p className="text-xs text-muted">One track per section, looped and cross-faded at chapter starts, ducked under the dialogue. Publish uses the music version.</p>
      </div>

      {message && <pre className="whitespace-pre-wrap rounded-xl border border-line bg-card p-3 text-xs">{message}</pre>}
      {error && <p className="text-sm text-red-400">{error}</p>}

      {(production.joins || []).length > 0 && (
        <div className="space-y-4">
          <h2 className="text-sm font-medium uppercase tracking-wider text-muted">Joins</h2>
          {(production.joins || []).slice(0, 3).map((join) => (
            <div key={join.id} className="grid gap-3 rounded-2xl border border-line bg-card p-4 md:grid-cols-[2fr_1fr]">
              <div className="min-w-0">
                <VideoPlayer src={viewUrl(join.bgm?.video || join.video)} layout="split" preload="metadata" className="w-full rounded-lg" />
              </div>
              <div className="space-y-2 text-xs">
                <p>
                  {join.id} · {clock(join.duration)} · {join.width}×{join.height} · {new Date(join.createdAt).toLocaleString()}
                </p>
                {join.copiedTo && <p className="break-all font-mono text-muted">{join.copiedTo}</p>}
                {join.bgm && <p className="text-muted">with music: {join.bgm.tracks.join(" · ")}</p>}
                <p className="text-muted">{join.sources.join(" · ")}</p>
                <pre className="whitespace-pre-wrap rounded-md bg-background p-2">{join.chapters}</pre>
                <button type="button" onClick={() => void navigator.clipboard.writeText(join.chapters)} className="rounded-full border border-line px-3 py-1">
                  Copy chapters
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
