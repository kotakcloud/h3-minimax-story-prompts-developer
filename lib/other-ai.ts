import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { recordAnswerSource } from "./story-cost";

// "… with another AI tool": instead of calling OpenRouter, an AI step hands the owner the exact text it would send (to
// paste into any chat tool: ChatGPT, Gemini, Claude…) and then carries on with the pasted reply exactly as if the API
// had answered. A route opts in with withOtherTool(POST); chatJson asks otherAnswer() before calling the API.
//
// The browser sends `other: { answers, tool }` in the body. answers maps a prompt's key (a hash of its text) to the
// reply pasted for it. A step that asks the AI several times (one prompt per segment, a correction after a bad answer)
// is simply run again with every answer so far: calls already answered get their reply at once, and the first call
// still without one comes back as { otherPrompt } for the panel. Keys, not call order, match replies to calls, so calls
// made in parallel are fine.

export type OtherAttachment = { label: string; url: string };
export type OtherPrompt = {
  key: string;
  prompt: string;
  images: OtherAttachment[];
  // What this call is, for a step that asks several times ("segment 3 of 12", "correction").
  label?: string;
  // A shorter text for the same chat as the step's earlier prompts: what is new, without the system instructions and
  // the context already sent (only for calls whose route provides one).
  short?: string;
  // Replies already pasted for this run.
  answered: number;
};

type Store = { answers: Record<string, string>; tool: string; pending: OtherPrompt | null; failed: string };
const store = new AsyncLocalStorage<Store>();

// A chat box has no system field: system prompt and input in one message, with a clear end, the attachments named in
// order and the format reminder.
function otherPromptText(system: string, user: string, images: OtherAttachment[]): string {
  const attached = images.length
    ? `\n\n===== ATTACHED IMAGES (attach them to this message, in this order) =====\n${images
        .map((image, index) => `${index + 1} = ${image.label}`)
        .join("\n")}`
    : "";
  return `${system.trim()}\n\n===== INPUT =====\n\n${user}${attached}\n\n===== END OF INPUT =====\nReply with the JSON object only: no explanation before or after it.`;
}

function promptKey(system: string, user: string, images: OtherAttachment[]): string {
  return createHash("sha1")
    .update(`${system}\u0000${user}\u0000${images.map((image) => image.label).join("\u0000")}`)
    .digest("hex")
    .slice(0, 20);
}

// Thrown (inside the route) for a call still waiting for its reply; the wrapper answers with the prompt instead of
// whatever the route made of the error.
class OtherPromptNeeded extends Error {
  constructor() {
    super("Waiting for the answer from another AI tool.");
  }
}

// The short same-chat text, with the same end and format reminder as the full one.
function otherShortText(short: string): string {
  return `${short.trim()}\n\n===== END OF INPUT =====\nReply with the JSON object only: no explanation before or after it.`;
}

// Outside "another AI tool" mode: null (call the API). In it: the pasted reply for this exact prompt, or (none yet) the
// prompt is kept for the panel and the call stops. short: the route's shorter text for the same chat (see OtherPrompt).
export function otherAnswer(
  system: string,
  user: string,
  images: OtherAttachment[] = [],
  label?: string,
  short?: string,
): { text: string; tool: string } | null {
  const current = store.getStore();
  if (!current) return null;
  const key = promptKey(system, user, images);
  const text = current.answers[key];
  if (typeof text === "string") return { text, tool: current.tool };
  current.pending ??= {
    key,
    prompt: otherPromptText(system, user, images),
    images,
    label,
    ...(short ? { short: otherShortText(short) } : {}),
    answered: Object.keys(current.answers).length,
  };
  throw new OtherPromptNeeded();
}

export function inOtherMode(): boolean {
  return Boolean(store.getStore());
}

// A pasted reply that cannot be used: the run stops with this error, even while other calls still wait for theirs.
export function otherAnswerFailed(message: string) {
  const current = store.getStore();
  if (current && !current.failed) current.failed = message;
}

// Wraps an AI route's POST: a body with `other` runs it in "another AI tool" mode (see above); any other body runs it
// as before.
export function withOtherTool(handler: (request: Request) => Promise<Response>) {
  return async (request: Request): Promise<Response> => {
    let other: { answers?: unknown; tool?: unknown } | undefined;
    try {
      const body = (await request.clone().json()) as { other?: unknown };
      if (body.other && typeof body.other === "object") other = body.other as typeof other;
    } catch {
      // Not JSON: the route reports it.
    }
    if (!other) return handler(request);
    const answers: Record<string, string> = {};
    if (other.answers && typeof other.answers === "object") {
      for (const [key, value] of Object.entries(other.answers as Record<string, unknown>)) {
        if (/^[0-9a-f]{20}$/.test(key) && typeof value === "string") answers[key] = value;
      }
    }
    const tool = (typeof other.tool === "string" ? other.tool.trim().slice(0, 80) : "") || "another AI tool";
    const state: Store = { answers, tool, pending: null, failed: "" };
    const response = await store.run(state, () => handler(request));
    if (state.failed) return Response.json({ error: state.failed }, { status: 400 });
    if (state.pending) return Response.json({ otherPrompt: state.pending });
    // The step's tab shows it was answered by hand.
    if (response.ok && Object.keys(answers).length > 0) await recordAnswerSource(tool);
    return response;
  };
}
