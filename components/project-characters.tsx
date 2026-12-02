"use client";

import { useState } from "react";
import { CopyCharactersDialog } from "@/components/copy-characters-dialog";
import { parseCharacterCards } from "@/lib/character-cards";
import type { Project, StorySummary } from "@/lib/types";

// A project's characters: paste the character designs, and each numbered heading becomes a card with its S number,
// shared by the project's stories (Edit S numbers on the Frames step offers them).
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
  const cards = project.characters || [];
  const text = draft ?? project.characterText ?? "";
  const preview = draft !== null ? parseCharacterCards(draft) : cards;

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
