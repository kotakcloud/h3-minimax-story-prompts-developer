"use client";

import { useEffect, useState } from "react";
import { CopyCharactersDialog } from "@/components/copy-characters-dialog";
import { useLoggedFetch } from "@/components/debug-log";
import { voiceSampleUrl } from "@/components/voice-samples";
import { parseCharacterCards } from "@/lib/character-cards";
import type { Character, Project, StorySummary, VoiceSample } from "@/lib/types";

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
  const [removeMusic, setRemoveMusic] = useState(true);
  const logged = useLoggedFetch();
  const cards = project.characters || [];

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
      form.append("separate", removeMusic ? "1" : "0");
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
          <label className="flex items-center gap-1.5 text-xs text-muted">
            <input type="checkbox" checked={removeMusic} onChange={(event) => setRemoveMusic(event.target.checked)} />
            Remove the music from new voices (Mel-Band RoFormer in ComfyUI: it waits behind queued renders)
          </label>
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
                          {removeMusic && elapsed > 20 ? " (removing the music waits for ComfyUI's queue; see the debug panel)" : ""}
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
