"use client";

import { type ReactNode, useCallback, useRef, useState } from "react";
import type { OtherPrompt } from "@/lib/other-ai";
import { copyText } from "@/lib/browser-safe";

// "… with another AI tool" in the browser: the panel that shows the exact text an AI step would send, lists the
// pictures to attach, and takes the reply pasted back from any chat tool (ChatGPT, Gemini, Claude…). The server side is
// lib/other-ai.ts.

export type OtherReply = { answer: string; tool: string };

const TOOL_KEY = "h3-other-ai-tool";

function savedTool(): string {
  try {
    return window.localStorage.getItem(TOOL_KEY) || "";
  } catch {
    return "";
  }
}

// The second button beside an AI step's own button.
export function OtherAiButton({
  onClick,
  disabled,
  label = "with another AI tool",
  className = "",
}: {
  onClick: () => void;
  disabled?: boolean;
  label?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title="The same step, answered by another AI tool: copy the prompt into ChatGPT, Gemini, Claude… and paste its reply back. No API call, nothing spent through the app's key."
      className={`rounded-full border border-dashed border-line px-3 py-1.5 text-xs text-muted hover:border-accent hover:text-foreground disabled:opacity-50 ${className}`}
    >
      ↗ {label}
    </button>
  );
}

function OtherAiPanel({ prompt, onDone }: { prompt: OtherPrompt; onDone: (reply: OtherReply | null) => void }) {
  const [answer, setAnswer] = useState("");
  const [tool, setTool] = useState(savedTool);
  const [copied, setCopied] = useState(false);
  // From the step's second prompt on, a shorter text for the same chat (only what is new) when the step offers one.
  const canShorten = Boolean(prompt.short) && prompt.answered > 0;
  const [useShort, setUseShort] = useState(canShorten);
  const text = canShorten && useShort ? prompt.short! : prompt.prompt;
  const words = text.trim().split(/\s+/).length;

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 p-4">
      <div className="flex max-h-full w-full max-w-4xl flex-col overflow-y-auto rounded-2xl border border-line bg-card p-5 text-sm">
        <h2 className="text-base font-semibold">
          {prompt.label
            ? `${prompt.label[0].toUpperCase()}${prompt.label.slice(1)}: answer with another AI tool`
            : prompt.answered > 0
              ? `Prompt ${prompt.answered + 1}: answer with another AI tool`
              : "Answer with another AI tool"}
        </h2>
        <p className="mt-1 text-xs text-muted">
          1. Copy the prompt. 2. Paste it into any chat tool (ChatGPT, Gemini, Claude…){prompt.images.length ? " with the pictures below" : ""}. 3. Paste
          its whole reply below. The app carries on exactly as if its own AI had answered.
          {prompt.answered > 0 && ` ${prompt.answered} answer${prompt.answered === 1 ? "" : "s"} already pasted for this step.`}
        </p>
        {canShorten && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            {(
              [
                [true, "Short: same chat", "Paste into the same chat as this step's earlier prompts: only what is new for this one."],
                [false, "Full: new chat", "Everything again (rules and story context): for a new chat, or when the earlier ones went elsewhere."],
              ] as const
            ).map(([value, label, hint]) => (
              <button
                key={label}
                type="button"
                onClick={() => setUseShort(value)}
                title={hint}
                className={`rounded-full border px-3 py-1 ${useShort === value ? "border-accent bg-accent/15 text-foreground" : "border-line text-muted hover:text-foreground"}`}
              >
                {label}
              </button>
            ))}
            <span className="text-muted">
              {useShort
                ? "Only what is new: paste it in the same chat as the earlier prompts of this step."
                : "The whole prompt again: for a new chat."}
            </span>
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              void copyText(text).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              });
            }}
            className="rounded-full bg-accent px-4 py-1.5 font-semibold text-black"
          >
            {copied ? "Copied" : "Copy prompt"}
          </button>
          <span className="text-xs text-muted">
            {text.length.toLocaleString()} characters, ~{words.toLocaleString()} words
            {canShorten && useShort && ` (the full one: ${prompt.prompt.length.toLocaleString()})`}
          </span>
        </div>
        <textarea
          readOnly
          value={text}
          onFocus={(event) => event.target.select()}
          className="mt-2 h-40 w-full shrink-0 resize-y rounded-lg border border-line bg-background p-2 font-mono text-xs text-foreground"
        />
        {prompt.images.length ? (
          <div className="mt-3 rounded-lg border border-amber-400/50 bg-amber-400/5 p-3">
            <b className="text-amber-300">
              Also attach {prompt.images.length === 1 ? "this picture" : `these ${prompt.images.length} pictures, in this order,`} in the same message:
            </b>
            <ol className="mt-2 flex flex-wrap gap-3">
              {prompt.images.map((image, index) => (
                <li key={`${index}-${image.url}`}>
                  <a href={image.url} download className="flex items-center gap-2 text-xs text-foreground hover:text-accent">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={image.url} alt="" className="h-16 w-auto rounded border border-line" />
                    {index + 1}. {image.label} (download)
                  </a>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <p className="mt-2 text-xs text-muted">No pictures to attach: this prompt is text only.</p>
        )}
        <label className="mt-4 text-xs font-medium uppercase tracking-wider text-muted" htmlFor="other-ai-answer">
          Its answer
        </label>
        <textarea
          id="other-ai-answer"
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
          placeholder="Paste the other tool's whole reply here"
          className="mt-1 h-40 w-full shrink-0 resize-y rounded-lg border border-line bg-background p-2 font-mono text-xs text-foreground outline-none focus:border-accent"
        />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-xs text-muted">
            Which tool answered (optional)
            <input
              value={tool}
              onChange={(event) => setTool(event.target.value)}
              placeholder="e.g. ChatGPT"
              className="w-40 rounded-md border border-line bg-background px-2 py-1 text-foreground"
            />
          </label>
          <div className="flex gap-2">
            <button type="button" onClick={() => onDone(null)} className="rounded-full border border-line px-4 py-1.5 text-muted hover:text-foreground">
              Cancel
            </button>
            <button
              type="button"
              disabled={!answer.trim()}
              onClick={() => {
                try {
                  window.localStorage.setItem(TOOL_KEY, tool.trim());
                } catch {
                  // Asked again next time.
                }
                // Read here, when clicked, and handed over: the waiting step must not read panel state itself.
                onDone({ answer, tool: tool.trim() });
              }}
              className="rounded-full bg-foreground px-4 py-1.5 font-medium text-background disabled:opacity-50"
            >
              Use this answer
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// The panel and the wait. ask() shows one prompt and resolves with the pasted reply (null = cancelled).
export function useOtherAi(): { panel: ReactNode; ask: (prompt: OtherPrompt) => Promise<OtherReply | null> } {
  const [prompt, setPrompt] = useState<OtherPrompt | null>(null);
  const resolver = useRef<(reply: OtherReply | null) => void>(() => {});
  const ask = useCallback(
    (next: OtherPrompt) =>
      new Promise<OtherReply | null>((resolve) => {
        resolver.current = resolve;
        setPrompt(next);
      }),
    [],
  );
  const panel = prompt ? (
    <OtherAiPanel
      key={prompt.key}
      prompt={prompt}
      onDone={(reply) => {
        setPrompt(null);
        resolver.current(reply);
      }}
    />
  ) : null;
  return { panel, ask };
}

// Sends an AI step's request in "another AI tool" mode: each prompt still without a reply opens the panel, and the
// request is sent again with every reply so far, until the step answers as it would with its own AI. send() posts the
// step's own body plus `other`.
export async function runWithOtherAi(
  send: (other: { answers: Record<string, string>; tool: string }) => Promise<Response>,
  ask: (prompt: OtherPrompt) => Promise<OtherReply | null>,
): Promise<Response> {
  const answers: Record<string, string> = {};
  let tool = "";
  for (;;) {
    const response = await send({ answers, tool });
    const data = (await response
      .clone()
      .json()
      .catch(() => null)) as { otherPrompt?: OtherPrompt } | null;
    if (!data?.otherPrompt) return response;
    const reply = await ask(data.otherPrompt);
    if (!reply) throw new Error("Cancelled.");
    answers[data.otherPrompt.key] = reply.answer;
    tool = reply.tool || tool;
  }
}
