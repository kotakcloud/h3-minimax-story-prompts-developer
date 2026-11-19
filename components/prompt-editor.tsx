"use client";

import { Fragment } from "react";

// Spoken lines in a written H3 prompt: <d>…</d> (tags included).
const SPOKEN = /<d>[\s\S]*?<\/d>/g;

function pieces(text: string): { text: string; spoken: boolean }[] {
  const out: { text: string; spoken: boolean }[] = [];
  let last = 0;
  for (const match of text.matchAll(SPOKEN)) {
    if (match.index > last) out.push({ text: text.slice(last, match.index), spoken: false });
    out.push({ text: match[0], spoken: true });
    last = match.index + match[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), spoken: false });
  return out;
}

// The editable prompt of a segment, with its spoken lines in their own colour. The text is drawn by a layer behind a
// transparent textarea with the same font, padding and wrapping (so the caret and selection line up); the textarea
// grows with its text, so the two never scroll apart.
export function PromptEditor({
  value,
  onChange,
  edited,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  edited: boolean;
  label: string;
}) {
  const fit = (element: HTMLTextAreaElement | null) => {
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight + 2}px`;
  };
  const box = "prompt-text w-full whitespace-pre-wrap break-words rounded-lg border p-2";
  return (
    <div className="relative">
      <div aria-hidden className={`${box} pointer-events-none absolute inset-0 border-transparent ${edited ? "text-foreground" : "text-muted"}`}>
        {pieces(value).map((piece, index) =>
          piece.spoken ? (
            <span key={index} className="text-yellow-300">
              {piece.text}
            </span>
          ) : (
            <Fragment key={index}>{piece.text}</Fragment>
          ),
        )}
        {/* A last empty line still takes room, as it does in the textarea. */}
        {value.endsWith("\n") ? " " : null}
      </div>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={3}
        spellCheck={false}
        aria-label={label}
        // As tall as its text (wrapped lines too), so it never scrolls on its own.
        ref={fit}
        onInput={(event) => fit(event.currentTarget)}
        className={`${box} relative block resize-none overflow-hidden bg-transparent text-transparent caret-foreground outline-none selection:bg-accent/30 ${
          edited ? "border-accent" : "border-transparent hover:border-line focus:border-line"
        }`}
      />
    </div>
  );
}
