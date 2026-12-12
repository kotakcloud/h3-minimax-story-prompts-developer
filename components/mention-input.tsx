"use client";

import { useRef, useState } from "react";
import type { Character } from "@/lib/types";

// A one-line text box where "@" opens a list of the story's characters: pick one (click, Enter or Tab) and its name is
// written in place of "@…". Characters in the current shot (`firstIds`) come first. Enter with the list closed calls
// onEnter (e.g. Add). Used by the Video step's Review note box, so names are never retyped or misspelt.
export function MentionInput({
  value,
  onChange,
  onEnter,
  characters,
  firstIds = [],
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  onEnter?: () => void;
  characters: Character[];
  firstIds?: string[];
  placeholder?: string;
  className?: string;
}) {
  const box = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);

  const named = characters.filter((c) => c.name.trim());
  const ordered = [...named.filter((c) => firstIds.includes(c.id)), ...named.filter((c) => !firstIds.includes(c.id))];
  const q = (query || "").toLowerCase();
  const options = query === null ? [] : ordered.filter((c) => !q || c.name.toLowerCase().includes(q) || c.id.toLowerCase() === q);
  // With "@" typed and no characters in the story at all, the list says so instead of staying shut.
  const noCharacters = query !== null && named.length === 0;
  const open = options.length > 0 || noCharacters;

  // The "@word" right before the caret, if any.
  const mentionAt = (text: string, caret: number) => {
    const match = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
    return match ? { start: caret - match[2].length - 1, word: match[2] } : null;
  };
  const sync = (text: string, caret: number) => {
    const found = mentionAt(text, caret);
    setQuery(found ? found.word : null);
    setActive(0);
  };
  const pick = (character: Character) => {
    const input = box.current;
    const caret = input?.selectionStart ?? value.length;
    const found = mentionAt(value, caret);
    if (!found) return;
    const insert = `${character.name} `;
    const next = value.slice(0, found.start) + insert + value.slice(caret);
    onChange(next);
    setQuery(null);
    const at = found.start + insert.length;
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(at, at);
    });
  };

  return (
    <div className="relative min-w-0 flex-1">
      <input
        ref={box}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          sync(event.target.value, event.target.selectionStart ?? event.target.value.length);
        }}
        onClick={(event) => sync(event.currentTarget.value, event.currentTarget.selectionStart ?? 0)}
        onBlur={() => setQuery(null)}
        onKeyDown={(event) => {
          if (open) {
            if (event.key === "Escape") {
              event.preventDefault();
              setQuery(null);
              return;
            }
            if (options.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
              event.preventDefault();
              setActive((i) => (i + (event.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
              return;
            }
            if (options.length > 0 && (event.key === "Enter" || event.key === "Tab")) {
              event.preventDefault();
              pick(options[Math.min(active, options.length - 1)]);
              return;
            }
          }
          if (event.key === "Enter") onEnter?.();
        }}
        placeholder={placeholder}
        className={className}
        aria-autocomplete="list"
        aria-expanded={open}
      />
      {open && (
        <ul role="listbox" className="absolute bottom-full left-0 z-20 mb-1 max-h-64 w-72 overflow-auto rounded-lg border border-line bg-card py-1 text-sm shadow-lg">
          {noCharacters && <li className="px-3 py-1.5 text-xs text-muted">No characters in this story yet</li>}
          {options.map((c, i) => (
            <li
              key={c.id}
              role="option"
              aria-selected={i === active}
              onMouseDown={(event) => {
                event.preventDefault();
                pick(c);
              }}
              onMouseEnter={() => setActive(i)}
              className={`flex cursor-pointer items-center gap-2 px-3 py-1 ${i === active ? "bg-accent/15 text-accent" : ""}`}
            >
              <span className="font-mono text-[11px] text-muted">{c.id}</span>
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              {firstIds.includes(c.id) && <span className="text-[10px] uppercase tracking-wider text-muted">in shot</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
