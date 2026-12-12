"use client";

import { useState } from "react";
import { castProblems, nextFreeCastId, type CastRow } from "@/lib/character-ids";
import type { Character, Story } from "@/lib/types";

// "Cast": the story's characters in one form. Each row has its S number, name and look; a row can take a character card
// from the project's cast (number, name and description), and rows can be added (from the project's cast or blank) and
// removed. Saving hands the rows to the page, which updates the frames and the analysis to the new numbers (no AI).
export function CastEditor({
  story,
  cards = [],
  onSave,
}: {
  story: Pick<Story, "characters">;
  // The project's cast (its character list).
  cards?: Character[];
  onSave: (rows: CastRow[]) => void;
}) {
  const characters = story.characters;
  const [draft, setDraft] = useState<CastRow[] | null>(null);
  if (!draft) {
    return (
      <button
        type="button"
        onClick={() =>
          setDraft(characters.map((character) => ({ from: character.id, id: character.id, name: character.name, look: character.look })))
        }
        title="The story's cast: add, edit or remove characters, and pick them from the project's cast (the frames are updated to match, without the AI)"
        className="rounded-full border border-line px-3 py-1 text-xs text-foreground hover:border-accent"
      >
        Cast
      </button>
    );
  }
  const rows = draft;
  const oldOf = (from: string | null) => characters.find((character) => character.id === from);
  const setRow = (index: number, next: Partial<CastRow>) => setDraft(rows.map((row, i) => (i === index ? { ...row, ...next } : row)));
  const usedIds = new Set(rows.map((row) => row.id.trim().toUpperCase()));
  const addable = cards.filter((card) => !usedIds.has(card.id));
  const problems = castProblems(rows);
  const removed = characters.filter((character) => !rows.some((row) => row.from === character.id));
  const unchanged = removed.length === 0 && rows.every((row) => {
    const old = oldOf(row.from);
    return Boolean(old) && row.id.trim().toUpperCase() === old!.id && row.name.trim() === old!.name && row.look.trim() === old!.look;
  }) && rows.length === characters.length;

  return (
    <div className="w-full rounded-xl border border-accent/60 bg-card p-4 text-sm">
      <p className="mb-3 text-xs text-muted">
        Cast of this story. Pick a character from the project&apos;s cast, or type its number, name and look. The frames and
        the analysis are updated to the new numbers (no AI). The current prompts are cleared when a number, name or look
        changes or a character is removed; a removed number stays in the frame text, so check those frames.
      </p>
      {rows.length === 0 && <p className="mb-3 text-xs text-muted">No characters in this story yet.</p>}
      <div className="grid gap-3">
        {rows.map((row, index) => {
          const old = oldOf(row.from);
          const changed = !old || row.id.trim().toUpperCase() !== old.id || row.name !== old.name || row.look !== old.look;
          return (
            <div key={index} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={row.id}
                  onChange={(event) => setRow(index, { id: event.target.value.toUpperCase() })}
                  aria-label={`Number for ${row.name || "new character"}`}
                  className={`w-16 rounded-md border bg-background px-2 py-1 font-mono text-xs ${changed ? "border-accent" : "border-line"}`}
                />
                <input
                  value={row.name}
                  onChange={(event) => setRow(index, { name: event.target.value })}
                  placeholder="Name"
                  aria-label={`Name of ${row.id}`}
                  className="min-w-40 flex-1 rounded-md border border-line bg-background px-2 py-1 text-xs text-foreground"
                />
                {cards.length > 0 && (
                  <select
                    value=""
                    onChange={(event) => {
                      const card = cards.find((item) => item.id === event.target.value);
                      if (card) setRow(index, { id: card.id, name: card.name, look: card.look });
                    }}
                    aria-label={`Pick ${row.id} from the project cast`}
                    className="max-w-56 rounded-md border border-line bg-background px-2 py-1 text-xs text-muted"
                  >
                    <option value="">Pick from project cast…</option>
                    {cards.map((card) => (
                      <option key={card.id} value={card.id}>
                        {card.id} · {card.name}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => setDraft(rows.filter((_, i) => i !== index))}
                  className="ml-auto text-xs text-red-300 hover:text-red-200"
                >
                  Remove
                </button>
              </div>
              <textarea
                value={row.look}
                onChange={(event) => setRow(index, { look: event.target.value })}
                placeholder="Look (what the character looks like)"
                aria-label={`Look of ${row.id}`}
                rows={2}
                className="mt-2 w-full resize-y rounded-md border border-line bg-background px-2 py-1 text-xs text-foreground"
              />
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        {addable.length > 0 && (
          <select
            value=""
            onChange={(event) => {
              const card = cards.find((item) => item.id === event.target.value);
              if (card) setDraft([...rows, { from: null, id: card.id, name: card.name, look: card.look }]);
            }}
            aria-label="Add a character from the project cast"
            className="max-w-56 rounded-md border border-line bg-background px-2 py-1 text-muted"
          >
            <option value="">+ Add from project cast…</option>
            {addable.map((card) => (
              <option key={card.id} value={card.id}>
                {card.id} · {card.name}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          onClick={() => setDraft([...rows, { from: null, id: nextFreeCastId(rows), name: "", look: "" }])}
          className="rounded-full border border-line px-3 py-1 text-foreground hover:border-accent"
        >
          + Add blank character
        </button>
      </div>
      {removed.length > 0 && (
        <p className="mt-2 text-xs text-muted">
          Removed: {removed.map((character) => `${character.id} ${character.name}`).join(", ")}.
        </p>
      )}
      {problems.length > 0 && <p className="mt-2 text-xs text-red-300">{problems.join(" ")}</p>}
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          disabled={unchanged || problems.length > 0}
          onClick={() => {
            onSave(rows);
            setDraft(null);
          }}
          className="rounded-full bg-accent px-4 py-1.5 text-xs font-medium text-accent-ink disabled:opacity-50"
        >
          Save cast
        </button>
        <button type="button" onClick={() => setDraft(null)} className="px-2 py-1.5 text-xs text-muted hover:text-foreground">
          Cancel
        </button>
      </div>
    </div>
  );
}
