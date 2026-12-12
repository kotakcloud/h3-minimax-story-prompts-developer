"use client";

import { useState } from "react";
import { CopyCharactersDialog } from "@/components/copy-characters-dialog";
import { parseCharacterCards } from "@/lib/character-cards";
import type { Character, Project, StorySummary } from "@/lib/types";

const plainName = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const numberOf = (id: string) => Number(id.slice(1));

// A project's characters: paste the character designs, and each numbered heading becomes a card with its S number,
// shared by the project's stories (the Cast on a story's Frames step picks from them).
export function ProjectCharacters({
  project,
  projects = [],
  stories = [],
  onSave,
}: {
  project: Project;
  // Other projects whose characters can be copied in.
  projects?: Project[];
  // Every story (any project): their characters can be copied in too.
  stories?: StorySummary[];
  onSave: (characterText: string) => Promise<void>;
}) {
  const sources = projects.filter((item) => item.id !== project.id && item.characterText?.trim());
  const [open, setOpen] = useState(false);
  const [copying, setCopying] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [filling, setFilling] = useState(false);
  const [note, setNote] = useState("");
  const cards = project.characters || [];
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
              {note && <span>{note}</span>}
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
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
