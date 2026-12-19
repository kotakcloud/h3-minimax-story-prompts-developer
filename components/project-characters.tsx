"use client";

import { useEffect, useState } from "react";
import { CopyCharactersDialog } from "@/components/copy-characters-dialog";
import { useLoggedFetch } from "@/components/debug-log";
import { voiceSampleUrl } from "@/components/voice-samples";
import { parseCharacterCards } from "@/lib/character-cards";
import type { VoiceLine } from "@/lib/project-cast";
import type { Character, Project, StorySummary, VoiceJob, VoiceSample } from "@/lib/types";

const plainName = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const numberOf = (id: string) => Number(id.slice(1));

// A project's characters: paste the character designs, and each numbered heading becomes a card with its S number,
// shared by the project's stories (the Cast on a story's Frames step picks from them).
export function ProjectCharacters({
  project,
  projects = [],
  stories = [],
  onSave,
  onChanged,
}: {
  project: Project;
  // Other projects whose characters can be copied in.
  projects?: Project[];
  // Every story (any project): their characters can be copied in too.
  stories?: StorySummary[];
  onSave: (characterText: string) => Promise<void>;
  // After a voice is saved (the stories were updated): the page reloads its lists.
  onChanged?: () => void;
}) {
  const sources = projects.filter((item) => item.id !== project.id && item.characterText?.trim());
  const [open, setOpen] = useState(false);
  const [copying, setCopying] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [filling, setFilling] = useState(false);
  const [note, setNote] = useState("");
  const [voices, setVoices] = useState<Record<string, VoiceSample>>(project.voices || {});
  const [voiceWorking, setVoiceWorking] = useState<string | null>(null);
  const [voiceSince, setVoiceSince] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const logged = useLoggedFetch();
  const cards = project.characters || [];
  // The project as the server has it now: sheets and auto-voice jobs change outside this panel.
  const [fresh, setFresh] = useState<{ base: Project; value: Project } | null>(null);
  const live = fresh && fresh.base === project ? fresh.value : project;
  const setLive = (value: Project | ((current: Project) => Project)) =>
    setFresh((previous) => {
      const current = previous && previous.base === project ? previous.value : project;
      return { base: project, value: typeof value === "function" ? value(current) : value };
    });
  const [lines, setLines] = useState<Record<string, VoiceLine | null> | null>(null);
  const [library, setLibrary] = useState<{ id: string; name: string; hasSheet: boolean; hasVoice: boolean; card: string | null }[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const sheets = live.sheets || {};
  const jobs: Record<string, VoiceJob> = live.voiceJobs || {};
  const activeJobs = Object.values(jobs).some((job) => ["queued", "rendering", "extracting"].includes(job.status));

  // While auto voices run, the project is read again every 5 s; when the last one ends, the page reloads its lists.
  useEffect(() => {
    if (!activeJobs) return;
    const timer = setInterval(async () => {
      const response = await fetch("/api/projects").catch(() => null);
      const data = response?.ok ? ((await response.json()) as { projects?: Project[] }) : null;
      const fresh = data?.projects?.find((item) => item.id === project.id);
      if (!fresh) return;
      setLive(fresh);
      setVoices(fresh.voices || {});
      const still = Object.values(fresh.voiceJobs || {}).some((job) => ["queued", "rendering", "extracting"].includes(job.status));
      if (!still) onChanged?.();
    }, 5000);
    return () => clearInterval(timer);
  }, [activeJobs, project.id, onChanged]);

  async function loadLines() {
    const response = await logged(`/api/projects/${encodeURIComponent(project.id)}/auto-voice`);
    const data = (await response.json()) as { lines?: Record<string, VoiceLine | null>; error?: string };
    if (!response.ok) throw new Error(data.error || "Could not find the lines.");
    setLines(data.lines || {});
    return data.lines || {};
  }

  // Auto voice: each card's first mid-to-long line spoken alone is rendered ULTRA FAST, its voice cut out and set.
  async function autoVoice(cardIds: string[]) {
    setNote("");
    try {
      const found = lines ?? (await loadLines());
      const usable = cardIds.filter((cardId) => found[cardId]);
      const missing = cardIds.filter((cardId) => !found[cardId]);
      if (!usable.length) {
        setNote(`No segment where ${missing.join(", ")} speaks alone on screen: upload a voice instead.`);
        return;
      }
      const list = usable.map((cardId) => `${cardId}: #${found[cardId]!.code} segment ${found[cardId]!.segment} (${found[cardId]!.seconds} s) "${found[cardId]!.text.slice(0, 70)}"`).join("\n");
      if (!window.confirm(`Render these lines ULTRA FAST (about 1-2 min each in ComfyUI), take each voice and set it on its card?\n\n${list}${missing.length ? `\n\nNo line for: ${missing.join(", ")}` : ""}\n\nThe throwaway takes are deleted afterwards.`)) return;
      const response = await logged(`/api/projects/${encodeURIComponent(project.id)}/auto-voice`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cardIds: usable }),
      });
      const data = (await response.json()) as { queued?: string[]; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not start the auto voices.");
      const now = new Date().toISOString();
      setLive((current) => ({
        ...current,
        voiceJobs: { ...(current.voiceJobs || {}), ...Object.fromEntries((data.queued || []).map((cardId) => [cardId, { status: "queued" as const, startedAt: now, updatedAt: now }])) },
      }));
      setNote(`Auto voice queued for ${(data.queued || []).join(", ") || "nothing new"}.`);
    } catch (err) {
      setNote(err instanceof Error ? err.message : "Could not start the auto voices.");
    }
  }

  async function uploadSheet(cardId: string, file: File) {
    setNote("");
    const form = new FormData();
    form.append("cardId", cardId);
    form.append("file", file);
    const response = await logged(`/api/projects/${encodeURIComponent(project.id)}/sheet`, { method: "POST", body: form });
    const data = (await response.json()) as { project?: Project; error?: string };
    if (!response.ok || !data.project) return setNote(data.error || "Could not save the sheet.");
    setLive(data.project);
    onChanged?.();
  }

  async function removeSheet(cardId: string) {
    const response = await logged(`/api/projects/${encodeURIComponent(project.id)}/sheet?cardId=${cardId}`, { method: "DELETE" });
    const data = (await response.json()) as { project?: Project; error?: string };
    if (!response.ok || !data.project) return setNote(data.error || "Could not remove the sheet.");
    setLive(data.project);
    onChanged?.();
  }

  async function openLibrary() {
    setNote("");
    const response = await logged(`/api/projects/${encodeURIComponent(project.id)}/cast-library`);
    const data = (await response.json()) as { characters?: NonNullable<typeof library>; error?: string };
    if (!response.ok) return setNote(data.error || "Could not read the cast library.");
    setLibrary(data.characters || []);
    setPicked([]);
  }

  async function importLibrary() {
    setImporting(true);
    setNote("");
    try {
      const response = await logged(`/api/projects/${encodeURIComponent(project.id)}/cast-library`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: picked }),
      });
      const data = (await response.json()) as { project?: Project; added?: number; storiesUpdated?: number; notes?: string[]; error?: string };
      if (!response.ok || !data.project) throw new Error(data.error || "Could not import.");
      setLive(data.project);
      setVoices(data.project.voices || {});
      setLibrary(null);
      setLines(null);
      setNote(`Imported ${picked.length} (${data.added ?? 0} new cards); ${data.storiesUpdated ?? 0} story voices updated.${data.notes?.length ? ` ${data.notes.join("; ")}.` : ""}`);
      onChanged?.();
    } catch (err) {
      setNote(err instanceof Error ? err.message : "Could not import.");
    } finally {
      setImporting(false);
    }
  }

  // While a voice is being saved, the seconds it has taken show on the card (the debug panel lists the request too).
  useEffect(() => {
    if (!voiceWorking) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [voiceWorking]);
  const elapsed = voiceWorking && voiceSince ? Math.floor((now - voiceSince) / 1000) : 0;

  // A voice for one card: the recording (first 15 s, music removed) is made, then saved on the project, which relays it to
  // the stories whose character has the same number and name.
  async function saveVoice(cardId: string, sample: VoiceSample | null) {
    const response = await logged(`/api/projects/${encodeURIComponent(project.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voice: { characterId: cardId, sample } }),
    });
    const data = (await response.json()) as { project?: Project; updated?: number; skipped?: string[]; error?: string };
    if (!response.ok || !data.project) throw new Error(data.error || "Could not save the voice.");
    setVoices(data.project.voices || {});
    const updated = data.updated ?? 0;
    const skipped = data.skipped ?? [];
    setNote(
      `${sample ? "Voice saved" : "Voice removed"} for ${cardId}; ${updated} ${updated === 1 ? "story" : "stories"} updated` +
        (skipped.length ? `. Not updated: ${skipped.join(", ")}` : "") +
        ".",
    );
    onChanged?.();
  }

  async function uploadVoice(cardId: string, file: File) {
    setVoiceWorking(cardId);
    setVoiceSince(Date.now());
    setNow(Date.now());
    setNote("");
    try {
      const form = new FormData();
      form.append("projectId", project.id);
      form.append("characterId", cardId);
      // The sample is taken as it is (no music removal: that would wait in ComfyUI's queue).
      form.append("separate", "0");
      form.append("file", file);
      const response = await logged("/api/voices", { method: "POST", body: form });
      const data = (await response.json()) as { sample?: VoiceSample; error?: string };
      if (!response.ok || !data.sample) throw new Error(data.error || "Could not make the voice sample.");
      await saveVoice(cardId, data.sample);
    } catch (err) {
      setNote(err instanceof Error ? err.message : "Could not save the voice.");
    } finally {
      setVoiceWorking(null);
    }
  }

  async function removeVoice(cardId: string) {
    setVoiceWorking(cardId);
    try {
      await saveVoice(cardId, null);
    } catch (err) {
      setNote(err instanceof Error ? err.message : "Could not remove the voice.");
    } finally {
      setVoiceWorking(null);
    }
  }

  const text = draft ?? project.characterText ?? "";
  const preview = draft !== null ? parseCharacterCards(draft) : cards;
  const storiesHere = stories.filter((story) => story.projectId === project.id && (story.characterCount ?? 0) > 0);

  // Every character of this project's stories that the list does not have yet is added to the box (no AI): a name the
  // list has is skipped, and a number another character already uses gets the next free one. Check the box, then Save.
  async function fillFromStories() {
    setFilling(true);
    setNote("");
    try {
      const found: Character[] = [];
      for (const story of storiesHere) {
        const response = await fetch(`/api/stories/${encodeURIComponent(story.id)}`);
        if (!response.ok) continue;
        const data = (await response.json()) as { story?: { characters?: Character[] } };
        found.push(...(data.story?.characters || []));
      }
      const list = parseCharacterCards(text);
      const names = new Set(list.map((card) => plainName(card.name)));
      const numbers = new Set(list.map((card) => numberOf(card.id)));
      let added = 0;
      for (const character of found) {
        const name = character.name.trim();
        if (!name || names.has(plainName(name))) continue;
        let number = numberOf(character.id);
        if (!(number >= 1 && number < 100) || numbers.has(number)) {
          number = 1;
          while (numbers.has(number)) number += 1;
        }
        numbers.add(number);
        names.add(plainName(name));
        list.push({ id: `S${number}`, name, look: character.look.trim() || name });
        added += 1;
      }
      if (added === 0) {
        setNote(`Nothing new: every character of the ${storiesHere.length} stories is already in the list.`);
        return;
      }
      list.sort((a, b) => numberOf(a.id) - numberOf(b.id));
      setDraft(list.map((card) => `### ${numberOf(card.id)}. ${card.name}\n${card.look}`).join("\n\n"));
      setNote(`Added ${added} from ${storiesHere.length} ${storiesHere.length === 1 ? "story" : "stories"}. Check the box, then Save.`);
    } catch (err) {
      setNote(err instanceof Error ? err.message : "Could not read the stories.");
    } finally {
      setFilling(false);
    }
  }

  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="text-sm text-muted underline-offset-2 hover:text-foreground hover:underline"
      >
        {open ? "▾" : "▸"} Characters of {project.name} ({cards.length})
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          {storiesHere.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <button
                type="button"
                disabled={filling}
                onClick={() => void fillFromStories()}
                title="Adds the characters of this project's stories that the list does not have yet"
                className="rounded-full border border-accent px-3 py-1 text-accent disabled:opacity-50"
              >
                {filling ? "Reading the stories…" : "Get cast from its stories"}
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <button
              type="button"
              onClick={() => void (library ? setLibrary(null) : openLibrary())}
              title="Add characters from the channel's cast library (FableYatra HQ cast.json) with their look, reference sheet and voice"
              className="rounded-full border border-line px-3 py-1 text-foreground hover:border-accent"
            >
              {library ? "Close cast library" : "Import from cast library…"}
            </button>
            {cards.some((card) => !voices[card.id]) && (
              <button
                type="button"
                disabled={activeJobs}
                onClick={() => void autoVoice(cards.filter((card) => !voices[card.id]).map((card) => card.id))}
                title="For every card without a voice: render its first mid-to-long line (spoken alone) ULTRA FAST, take the voice from it and set it on the card"
                className="rounded-full border border-accent px-3 py-1 text-accent disabled:opacity-50"
              >
                Auto voice for {cards.filter((card) => !voices[card.id]).length} without a voice
              </button>
            )}
          </div>
          {library && (
            <div className="rounded-xl border border-line bg-card p-3 text-xs">
              <p className="mb-2 text-muted">Cast library: tick the characters to add (a name the project has keeps its card; its sheet and voice are updated).</p>
              <ul className="grid gap-1 sm:grid-cols-2">
                {library.map((item) => (
                  <li key={item.id}>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={picked.includes(item.id)}
                        onChange={(event) => setPicked((list) => (event.target.checked ? [...list, item.id] : list.filter((value) => value !== item.id)))}
                      />
                      <span className="text-foreground">{item.name}</span>
                      <span className="text-muted">
                        {item.hasSheet ? "sheet" : "no sheet"} · {item.hasVoice ? "voice" : "no voice"}
                        {item.card ? ` · is ${item.card}` : ""}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                disabled={importing || picked.length === 0}
                onClick={() => void importLibrary()}
                className="mt-2 rounded-full bg-accent px-4 py-1.5 font-medium text-accent-ink disabled:opacity-50"
              >
                {importing ? "Importing…" : `Import ${picked.length}`}
              </button>
            </div>
          )}
          {(sources.length > 0 || stories.some((story) => (story.characterCount ?? 0) > 0)) && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <button
                type="button"
                onClick={() => setCopying(true)}
                className="rounded-full border border-line px-3 py-1 text-foreground hover:border-accent"
              >
                Copy from a story or project…
              </button>
              <span>fills the box below; check it, then Save (or Cancel).</span>
            </div>
          )}
          {copying && (
            <CopyCharactersDialog
              project={project}
              projects={projects}
              stories={stories}
              existing={cards}
              onClose={() => setCopying(false)}
              onCopy={(copied, mode) => {
                const base = text.trim();
                setDraft(mode === "add" && base ? `${base}\n\n${copied}` : copied);
                setCopying(false);
              }}
            />
          )}
          <label className="block text-xs text-muted">
            Paste the character designs. Each numbered heading (<code>### 1. NAME</code>) becomes a card: its number is the S
            number (S1, S2…) and the text under it the description.
            <textarea
              value={text}
              onChange={(event) => setDraft(event.target.value)}
              rows={draft !== null || !cards.length ? 10 : 4}
              placeholder={"### 1. ADHIYO BRAHMAN\nA sturdy wanderer in his early thirties…\n\n### 2. GURUJI\nAn elderly saint…"}
              className="mt-1 w-full resize-y rounded-lg border border-line bg-background px-3 py-2 font-mono text-xs text-foreground outline-none focus:border-accent"
            />
          </label>
          {draft !== null && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await onSave(draft);
                    setDraft(null);
                  } finally {
                    setSaving(false);
                  }
                }}
                className="rounded-full bg-accent px-4 py-1.5 text-xs font-medium text-accent-ink disabled:opacity-50"
              >
                {saving ? "Saving…" : `Save ${preview.length} ${preview.length === 1 ? "character" : "characters"}`}
              </button>
              <button type="button" onClick={() => setDraft(null)} className="px-2 py-1.5 text-xs text-muted hover:text-foreground">
                Cancel
              </button>
            </div>
          )}
          {note && <p className="text-xs text-muted">{note}</p>}
          {preview.length > 0 && (
            <ul className="grid gap-2 sm:grid-cols-2">
              {preview.map((card) => (
                <li key={card.id} className="rounded-xl border border-line bg-card p-3 text-xs">
                  <p className="text-foreground">
                    <span className="mr-2 font-mono text-accent">{card.id}</span>
                    {card.name}
                  </p>
                  <p className="mt-1 line-clamp-3 text-muted" title={card.look}>
                    {card.look}
                  </p>
                  {draft === null && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-2">
                      {sheets[card.id] ? (
                        <a href={voiceSampleUrl(sheets[card.id])} target="_blank" rel="noreferrer" title={sheets[card.id].source}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={voiceSampleUrl(sheets[card.id])} alt={`${card.name} sheet`} className="h-16 rounded border border-line object-contain" />
                        </a>
                      ) : (
                        <span className="text-muted">No sheet yet</span>
                      )}
                      <label className="cursor-pointer rounded-full border border-line px-3 py-1 text-muted hover:text-foreground">
                        {sheets[card.id] ? "Replace sheet" : "Upload sheet"}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = "";
                            if (file) void uploadSheet(card.id, file);
                          }}
                        />
                      </label>
                      {sheets[card.id] && (
                        <button type="button" onClick={() => void removeSheet(card.id)} className="rounded-full border border-line px-3 py-1 text-muted hover:text-red-300">
                          Remove
                        </button>
                      )}
                    </div>
                  )}
                  {draft === null && jobs[card.id] && (
                    <p className={`mt-2 ${jobs[card.id].status === "error" ? "text-red-300" : jobs[card.id].status === "done" ? "text-muted" : "text-amber-300"}`} title={jobs[card.id].line}>
                      Auto voice: {jobs[card.id].status}
                      {jobs[card.id].code ? ` · #${jobs[card.id].code} segment ${jobs[card.id].segment}` : ""}
                      {jobs[card.id].error ? ` · ${jobs[card.id].error}` : ""}
                      {(jobs[card.id].status === "done" || jobs[card.id].status === "error") && (
                        <button
                          type="button"
                          onClick={async () => {
                            const response = await logged(`/api/projects/${encodeURIComponent(project.id)}/auto-voice?cardId=${card.id}`, { method: "DELETE" });
                            const data = (await response.json()) as { project?: Project };
                            if (data.project) setLive(data.project);
                          }}
                          className="ml-2 text-muted underline-offset-2 hover:text-foreground hover:underline"
                        >
                          dismiss
                        </button>
                      )}
                    </p>
                  )}
                  {draft === null && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-2">
                      {voices[card.id] ? (
                        <>
                          <audio controls preload="none" src={voiceSampleUrl(voices[card.id])} className="h-8 max-w-[14rem]" />
                          <span className="text-muted" title={voices[card.id].source}>
                            {voices[card.id].seconds} s
                          </span>
                        </>
                      ) : (
                        <span className="text-muted">No voice yet</span>
                      )}
                      {voiceWorking === card.id ? (
                        <span className="text-amber-300">
                          Saving voice… {elapsed} s
                        </span>
                      ) : (
                        <>
                          <label className="cursor-pointer rounded-full border border-line px-3 py-1 text-muted hover:text-foreground">
                            {voices[card.id] ? "Replace voice" : "Upload voice"}
                            <input
                              type="file"
                              accept="audio/*,video/*"
                              className="hidden"
                              onChange={(event) => {
                                const file = event.target.files?.[0];
                                event.target.value = "";
                                if (file) void uploadVoice(card.id, file);
                              }}
                            />
                          </label>
                          {!["queued", "rendering", "extracting"].includes(jobs[card.id]?.status || "") && (
                            <button
                              type="button"
                              onClick={() => void autoVoice([card.id])}
                              title="Render this character's first mid-to-long line (spoken alone) ULTRA FAST, take the voice from it and set it here"
                              className="rounded-full border border-line px-3 py-1 text-muted hover:text-foreground"
                            >
                              {voices[card.id] ? "Redo auto voice" : "Auto voice"}
                            </button>
                          )}
                          {voices[card.id] && (
                            <button
                              type="button"
                              onClick={() => void removeVoice(card.id)}
                              className="rounded-full border border-line px-3 py-1 text-muted hover:text-red-300"
                            >
                              Remove
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
