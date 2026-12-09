"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { NarrationReview } from "@/components/narration-review";
import { copyText } from "@/lib/browser-safe";
import type { NarrationReviewNote } from "@/lib/narration-review";
import { takeName } from "@/lib/review";
import { hasIndicScript, romanize } from "@/lib/romanize";
import type { Story } from "@/lib/types";

// Narration (Video step): the narrator as a separate voice-over track. Lines come from the narrator's lines in the
// prompts, are written by AI, or typed by hand; a TTS engine speaks them in a voice from the shared voice library
// (IndicF5 for Indian languages, Qwen3-TTS in ComfyUI for English and others); Mix lays them on a take at each
// segment's real start, with the take's own sound dipped under them. lib/narration.ts has the details.

type Voice = { id: string; name: string; text: string; language: string; seconds: number; source: string };
type Audio = { file: string; seconds: number; engine: string; uploaded?: boolean };
type Line = { id: string; segment: number; at: number; text: string; language: string; tone?: string; audio?: Audio; needsAudio?: boolean };
type Placed = { id: string; segment: number; start: number; end: number; pushed: number };
type Mix = { runId: string; file: string; createdAt: string; duration: number; placed: Placed[]; skipped: { id: string; why: string }[]; extended: number };
type Overview = {
  storyId: string;
  code: string;
  narration: {
    voiceId: string;
    engine: string;
    speed: number;
    duck: number;
    gain: number;
    gap: number;
    lines: Line[];
    mixes: Mix[];
    beforeTranslation?: { language: string; at: string };
    reviewNotes: NarrationReviewNote[];
  };
  voices: Voice[];
  narratorIds: string[];
  narrationOutside: boolean;
  inPrompts: { revisionId: string | null; active: boolean; lines: number; activeLines: number };
  status: { ok: boolean; engines?: string[]; loaded?: string | null; error?: string };
};

const button = "rounded-full border border-line px-3 py-1 text-xs text-muted hover:text-foreground disabled:opacity-40";
const input = "rounded-lg border border-line bg-background px-2 py-1 text-xs";

export function NarrationPanel({
  story,
  onStrip,
  onOutside,
}: {
  story: Story;
  // Moves the active set's narrator lines here and makes a prompt set without them (the page reloads on it).
  onStrip: () => Promise<void>;
  onOutside: (on: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Overview | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  // Speaking line by line: which line, how many done, and how long each took (for the time left).
  const [progress, setProgress] = useState<{ total: number; done: number; current: string; started: number; lineStarted: number; times: number[] } | null>(null);
  const stopRef = useRef(false);
  const [busyStarted, setBusyStarted] = useState(0);
  // A clock for the progress bars while something runs.
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!busy && !progress) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [busy, progress]);
  const [writeLanguage, setWriteLanguage] = useState("Hindi");
  const [writeNote, setWriteNote] = useState("");
  const [translateTo, setTranslateTo] = useState("Hindi");
  const [translateNote, setTranslateNote] = useState("");
  const [addingVoice, setAddingVoice] = useState(false);
  const [mixTake, setMixTake] = useState("");
  // The lines in English letters (romanised Hinglish), shown after "Copy in English letters".
  const [english, setEnglish] = useState<string | null>(null);
  const base = `/api/stories/${story.id}/narration`;
  const takes = story.videos.filter((run) => run.status === "done" && run.video && run.durations?.length);

  const adopt = useCallback((next: Overview) => {
    setData(next);
    setLines(next.narration.lines);
  }, []);

  const load = useCallback(async () => {
    const response = await fetch(base, { cache: "no-store" });
    const next = await response.json();
    if (!response.ok) throw new Error(next.error || "Could not load the narration.");
    adopt(next);
  }, [base, adopt]);


  async function post(body: Record<string, unknown>, label: string) {
    setBusy(label);
    setBusyStarted(Date.now());
    setError("");
    try {
      const response = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const next = await response.json();
      if (!response.ok) throw new Error(next.error || "Narration failed.");
      if (next.narration) adopt(next);
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Narration failed.");
      return null;
    } finally {
      setBusy("");
    }
  }

  const saveLines = (next: Line[]) => post({ action: "save", lines: next }, "save");
  const saveSettings = (patch: Record<string, unknown>) => post({ action: "save", ...patch }, "save");
  const editLine = (id: string, patch: Partial<Line>) => setLines((current) => current.map((line) => (line.id === id ? { ...line, ...patch } : line)));
  const shape = (list: Line[]) => JSON.stringify(list.map(({ id, segment, at, text, language, tone }) => ({ id, segment, at, text, language, tone: tone || "" })));
  const changed = data ? shape(lines) !== shape(data.narration.lines) : false;

  // The narration script (when, what, tone, max seconds, voice) for an AI tool or a person with TTS: saved by the
  // server and downloaded here. Times are the chosen take's real cuts, else the planned segment lengths.
  async function downloadScript(kind: "md" | "json") {
    if (changed && !(await saveLines(lines))) return;
    const result = await post({ action: "script", runId: chosenTake || undefined }, "script");
    if (!result?.markdown) return;
    const body = kind === "md" ? result.markdown : JSON.stringify(result.json, null, 2);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([body], { type: kind === "md" ? "text/markdown" : "application/json" }));
    link.download = `${story.code || story.id}-narration-script.${kind}`;
    link.click();
    URL.revokeObjectURL(link.href);
    setNote(`Narration script saved: ${kind === "md" ? result.files.markdown : result.files.json}${chosenTake ? "" : " (planned timing: pick a take for its real cut points)"}.`);
  }

  // One line per request, so each line's audio shows up as soon as it is spoken.
  // Progress shows which line is being spoken, how many are left and about how long (from the lines done so far).
  async function speak(ids: string[]) {
    if (changed && !(await saveLines(lines))) return;
    stopRef.current = false;
    const started = Date.now();
    const times: number[] = [];
    let stopped = false;
    for (const [index, id] of ids.entries()) {
      if (stopRef.current) {
        stopped = true;
        break;
      }
      const lineStarted = Date.now();
      setProgress({ total: ids.length, done: index, current: id, started, lineStarted, times: [...times] });
      const result = await post({ action: "speak", ids: [id] }, `speak:${id}`);
      if (!result) break;
      times.push(Date.now() - lineStarted);
    }
    setProgress(null);
    setNote(stopped ? `Stopped after ${times.length} of ${ids.length} lines; Speak again for the rest.` : "");
  }

  async function uploadLine(id: string, file: File) {
    if (changed && !(await saveLines(lines))) return;
    setBusy(`speak:${id}`);
    setError("");
    const form = new FormData();
    form.append("lineId", id);
    form.append("file", file);
    const response = await fetch(base, { method: "POST", body: form });
    const next = await response.json();
    setBusy("");
    if (!response.ok) setError(next.error || "Upload failed.");
    else adopt(next);
  }

  const narration = data?.narration;
  const voice = data?.voices.find((item) => item.id === narration?.voiceId);
  const needing = lines.filter((line) => line.needsAudio !== false || !line.audio).map((line) => line.id);
  const spoken = lines.filter((line) => line.audio && !line.needsAudio).length;
  // The take to mix onto: the one picked, else the one mixed last.
  const chosenTake = mixTake || narration?.mixes[0]?.runId || "";
  const mix = narration?.mixes.find((item) => item.runId === chosenTake);
  const fileUrl = (query: Record<string, string>) => `/api/narration/file?${new URLSearchParams(query)}`;
  const nativeScript = lines.some((line) => hasIndicScript(line.text));

  // The same words in English letters, one narration line per line (no AI: lib/romanize.ts), copied and shown.
  async function copyEnglish() {
    const text = lines.map((line) => romanize(line.text, story.characters.map((character) => character.name))).join("\n");
    setEnglish(text);
    try {
      await copyText(text);
      setNote(`Copied ${lines.length} line${lines.length === 1 ? "" : "s"} in English letters.`);
    } catch {
      setNote("Copy was refused by the browser: select the text below and copy it.");
    }
  }

  return (
    <div className="mb-6 rounded-2xl border border-line bg-card px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => {
            if (!open && !data) load().catch((err) => setError(err.message));
            setOpen((value) => !value);
          }}
          aria-expanded={open}
          className="flex items-center gap-2 text-left text-xs uppercase tracking-wider text-muted hover:text-foreground"
        >
          <span className={`inline-block transition-transform ${open ? "rotate-90" : ""}`}>▸</span>
          Narration
        </button>
        <span className="text-xs text-muted">
          {data ? `${lines.length} line${lines.length === 1 ? "" : "s"} · ${spoken} spoken${voice ? ` · ${voice.name}` : ""}` : "separate voice-over track"}
        </span>
        {data && (
          <span
            className={`ml-auto text-[11px] ${data.status.ok ? "text-emerald-300" : "text-amber-300"}`}
            title={data.status.error || "IndicF5 (Hindi, Gujarati and 9 more) and Qwen3-TTS (English and others)"}
          >
            TTS service {data.status.ok ? `ready${data.status.loaded ? ` · ${data.status.loaded}` : ""}` : "off: start my\\indic-tts\\start.ps1"}
          </span>
        )}
      </div>

      {open && (
        <div className="mt-3 space-y-4 pb-2 text-xs">
          <p className="text-muted">
            For a narration-driven story: H3 renders the pictures and the characters&apos; own lines, and the narrator is
            recorded separately and laid over the take. One narrator voice for the whole video (and the whole series),
            changed without a new render. Indian languages use IndicF5, English and others Qwen3-TTS, both in the local
            TTS service (<span className="text-foreground">my\indic-tts\start.ps1</span>).
          </p>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={Boolean(story.narrationOutside)} onChange={(event) => onOutside(event.target.checked)} />
            <span>
              <span className="text-foreground">Narration added outside</span>{" "}
              <span className="text-muted">
                (no narrator voice in the video): new prompts get their narrator lines moved here with timing and tone, every
                on-screen mouth stays closed while the narration plays, and a render that still has the narrator is refused.
              </span>
            </span>
          </label>
          {error && <p className="text-red-300">{error}</p>}
          {note && <p className="text-amber-300">{note}</p>}
          {!data ? (
            <p className="text-muted">Loading…</p>
          ) : (
            <>
              {/* Voice and settings */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted">Narrator voice</span>
                <select className={input} value={narration!.voiceId} onChange={(event) => saveSettings({ voiceId: event.target.value })}>
                  <option value="">Pick a voice…</option>
                  {data.voices.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({item.language}, {item.seconds} s)
                    </option>
                  ))}
                </select>
                {voice && <audio controls preload="none" src={fileUrl({ voice: voice.id })} className="h-8 max-w-[16rem]" />}
                <button type="button" className={button} onClick={() => setAddingVoice((value) => !value)}>
                  {addingVoice ? "Close" : "Add a voice…"}
                </button>
                <span className="ml-2 text-muted">Engine</span>
                <select className={input} value={narration!.engine} onChange={(event) => saveSettings({ engine: event.target.value })}>
                  <option value="auto">Auto (by language)</option>
                  <option value="indicf5">IndicF5</option>
                  <option value="qwen">Qwen3-TTS</option>
                </select>
                <NumberField key={`pace-${narration!.speed}`} label="Pace" value={narration!.speed} step={0.05} min={0.7} max={1.4} onSave={(speed) => saveSettings({ speed })} />
                <NumberField key={`duck-${narration!.duck}`} label="Dip video sound (dB)" value={narration!.duck} step={1} min={0} max={30} onSave={(duck) => saveSettings({ duck })} />
                <NumberField key={`gain-${narration!.gain}`} label="Narration (dB)" value={narration!.gain} step={1} min={-12} max={12} onSave={(gain) => saveSettings({ gain })} />
              </div>
              {voice && <VoiceText key={voice.id} voice={voice} onSaved={() => load()} />}
              {addingVoice && (
                <AddVoice
                  story={story}
                  takes={takes}
                  onAdded={async (id) => {
                    setAddingVoice(false);
                    await saveSettings({ voiceId: id });
                  }}
                />
              )}

              {/* Where the lines come from */}
              <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                <span className="text-muted">Lines</span>
                <button
                  type="button"
                  className={button}
                  disabled={!data.inPrompts.lines || Boolean(busy)}
                  onClick={() => (!lines.length || window.confirm("Replace the lines with the narrator's lines from the prompts?")) && post({ action: "pull" }, "pull")}
                  title={data.inPrompts.lines ? "The narrator's <d> lines, with their timing" : "The prompts have no narrator lines"}
                >
                  From the prompts ({data.inPrompts.lines})
                </button>
                <input className={`${input} w-24`} value={writeLanguage} onChange={(event) => setWriteLanguage(event.target.value)} aria-label="Narration language" />
                <input className={`${input} min-w-0 flex-1`} value={writeNote} onChange={(event) => setWriteNote(event.target.value)} placeholder="Note for the AI (optional), e.g. only open and close the story" />
                <button
                  type="button"
                  className={button}
                  disabled={Boolean(busy) || !story.segments.length}
                  onClick={() => (!lines.length || window.confirm("Replace the lines with new ones written by AI?")) && post({ action: "write", language: writeLanguage, instructions: writeNote }, "write")}
                >
                  {busy === "write" ? "Writing…" : "Write with AI"}
                </button>
                <button
                  type="button"
                  className={button}
                  onClick={() => setLines((current) => [...current, { id: `n${Date.now().toString(36)}`, segment: 1, at: 0.5, text: "", language: writeLanguage }])}
                >
                  + Line
                </button>
              </div>

              {/* The whole narration into another language in one AI call, so the lines read as one text. */}
              {lines.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted" title="All lines go to the AI together with the story, so they read as one narration; each line stays within its time">
                    Translate all into
                  </span>
                  <input
                    className={`${input} w-28`}
                    value={translateTo}
                    onChange={(event) => setTranslateTo(event.target.value)}
                    list="narration-languages"
                    aria-label="Translate into"
                  />
                  <datalist id="narration-languages">
                    {["Hindi", "English", "Gujarati", "Marathi", "Bengali", "Tamil", "Telugu", "Kannada", "Punjabi", "Malayalam"].map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                  <input
                    className={`${input} min-w-0 flex-1`}
                    value={translateNote}
                    onChange={(event) => setTranslateNote(event.target.value)}
                    placeholder="Note for the AI (optional), e.g. simple Hindi for small children, keep English words like temple"
                  />
                  <button
                    type="button"
                    className={button}
                    disabled={Boolean(busy) || !translateTo.trim()}
                    onClick={async () => {
                      if (changed && !(await saveLines(lines))) return;
                      if (!window.confirm(`Translate all ${lines.length} lines into ${translateTo.trim()}? They then need speaking again (Undo translation puts the current ones back).`)) return;
                      const result = await post({ action: "translate", language: translateTo.trim(), instructions: translateNote, runId: chosenTake || undefined }, "translate");
                      if (result?.translated) setNote(`Translated ${result.translated} lines from ${result.from} into ${result.to}: check them, then Speak.`);
                    }}
                  >
                    {busy === "translate" ? "Translating…" : "Translate all"}
                  </button>
                  {narration!.beforeTranslation && (
                    <button
                      type="button"
                      className={button}
                      disabled={Boolean(busy)}
                      title={`Translated ${new Date(narration!.beforeTranslation.at).toLocaleString()}`}
                      onClick={() => void post({ action: "undo_translation" }, "undo")}
                    >
                      Undo translation (back to {narration!.beforeTranslation.language})
                    </button>
                  )}
                </div>
              )}

              {data.narratorIds.length > 0 && data.inPrompts.activeLines > 0 && (
                <div className="rounded-xl border border-amber-400/40 bg-amber-400/5 px-3 py-2 text-amber-200">
                  The active prompt set still has the narrator speaking ({data.inPrompts.activeLines} lines), so H3 would speak them
                  too{story.narrationOutside ? " (renders are refused while it does)" : ""}.{" "}
                  <button type="button" className={button} disabled={Boolean(busy)} onClick={() => void onStrip()}>
                    Move narrator out of the prompts
                  </button>{" "}
                  (its lines replace the list below, with timing and tone; a new prompt set without them, mouths closed while
                  the narration plays; review it in the Prompts step, then render)
                </div>
              )}

              {(progress || ONE_CALL[busy]) && (
                <RunProgress
                  now={now}
                  progress={progress}
                  label={ONE_CALL[busy]?.(lines.length) || ""}
                  started={busyStarted}
                  lineNumber={progress ? lines.findIndex((line) => line.id === progress.current) + 1 : 0}
                  onStop={() => {
                    stopRef.current = true;
                    setNote("Stopping after the line in progress…");
                  }}
                />
              )}

              {lines.length > 0 && (
                <ul className="space-y-2">
                  {lines.map((line) => (
                    <li
                      key={line.id}
                      className={`flex flex-wrap items-start gap-2 rounded-xl border px-3 py-2 ${
                        progress?.current === line.id ? "border-accent bg-accent/10 ring-1 ring-accent" : "border-line bg-background/40"
                      }`}
                    >
                      {progress?.current === line.id && <span className="w-full text-[11px] font-medium text-accent">Speaking this line…</span>}
                      <label className="flex items-center gap-1 text-muted">
                        Seg
                        <input type="number" min={1} className={`${input} w-14`} value={line.segment} onChange={(event) => editLine(line.id, { segment: Number(event.target.value) })} />
                      </label>
                      <label className="flex items-center gap-1 text-muted">
                        at
                        <input type="number" min={0} step={0.1} className={`${input} w-16`} value={line.at} onChange={(event) => editLine(line.id, { at: Number(event.target.value) })} />
                        s
                      </label>
                      <textarea
                        rows={1}
                        className={`${input} min-w-[16rem] flex-1`}
                        value={line.text}
                        onChange={(event) => editLine(line.id, { text: event.target.value })}
                      />
                      <input className={`${input} w-20`} value={line.language} onChange={(event) => editLine(line.id, { language: event.target.value })} aria-label="Language" />
                      <input
                        className={`${input} w-56`}
                        value={line.tone || ""}
                        onChange={(event) => editLine(line.id, { tone: event.target.value })}
                        placeholder="Tone, e.g. warm, gentle suspense"
                        aria-label="Tone"
                      />
                      <span className="flex items-center gap-2">
                        {line.audio && (
                          <>
                            <audio controls preload="none" src={fileUrl({ story: story.id, line: line.audio.file })} className="h-8 w-48" />
                            <span className={line.needsAudio ? "text-amber-300" : "text-muted"}>
                              {line.audio.seconds.toFixed(1)} s{line.audio.uploaded ? " · recorded" : ""}
                              {line.needsAudio ? " · out of date" : ""}
                            </span>
                          </>
                        )}
                        <button type="button" className={button} disabled={Boolean(busy) || !narration!.voiceId} onClick={() => void speak([line.id])}>
                          {busy === `speak:${line.id}` ? "…" : line.audio ? "Again" : "Speak"}
                        </button>
                        <label className={`${button} cursor-pointer`} title="Use your own recording of this line">
                          Upload
                          <input
                            type="file"
                            accept="audio/*,video/*"
                            className="hidden"
                            onChange={(event) => {
                              const file = event.target.files?.[0];
                              event.target.value = "";
                              if (file) void uploadLine(line.id, file);
                            }}
                          />
                        </label>
                        <button type="button" className={`${button} hover:text-red-300`} onClick={() => setLines((current) => current.filter((item) => item.id !== line.id))}>
                          ✕
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={button} disabled={!changed || Boolean(busy)} onClick={() => void saveLines(lines)}>
                  {changed ? "Save lines" : "Lines saved"}
                </button>
                {needing.length > 0 && (
                  <button type="button" className={button} disabled={Boolean(busy) || !narration!.voiceId} onClick={() => void speak(needing)}>
                    Speak {needing.length} line{needing.length === 1 ? "" : "s"}
                  </button>
                )}
                {/* Every line again (a new take of the whole narration), also those already up to date. */}
                {lines.length > 0 && needing.length < lines.length && (
                  <button
                    type="button"
                    className={button}
                    disabled={Boolean(busy) || !narration!.voiceId}
                    title="Speak every line again, also the ones already spoken (their current audio is replaced)"
                    onClick={() => {
                      if (!window.confirm(`Speak all ${lines.length} lines again? Their current audio is replaced; mix again afterwards.`)) return;
                      void speak(lines.map((line) => line.id));
                    }}
                  >
                    Speak all {lines.length} again
                  </button>
                )}
                {nativeScript && (
                  <button
                    type="button"
                    className={button}
                    title="The same words in English letters (Hinglish, not a translation), one line per narration line, copied to the clipboard"
                    onClick={() => void copyEnglish()}
                  >
                    Copy in English letters
                  </button>
                )}
                {!narration!.voiceId && <span className="text-amber-300">Pick a narrator voice to speak the lines.</span>}
                <span className="ml-auto flex items-center gap-2" title="When, what and in which tone to speak, with each line's max seconds: give it to any AI tool or person with TTS">
                  <span className="text-muted">Narration script</span>
                  <button type="button" className={button} disabled={!lines.length || Boolean(busy)} onClick={() => void downloadScript("md")}>
                    {busy === "script" ? "…" : ".md"}
                  </button>
                  <button type="button" className={button} disabled={!lines.length || Boolean(busy)} onClick={() => void downloadScript("json")}>
                    .json
                  </button>
                </span>
              </div>

              {english !== null && (
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-muted">In English letters (transliterated, not translated; edit the lines above to change it)</span>
                    <button type="button" className={`${button} ml-auto`} onClick={() => void copyEnglish()}>
                      Copy again
                    </button>
                    <button type="button" className={button} onClick={() => setEnglish(null)}>
                      Hide
                    </button>
                  </div>
                  <textarea readOnly className={`${input} w-full`} rows={Math.min(12, Math.max(2, lines.length))} value={english} onFocus={(event) => event.target.select()} />
                </div>
              )}

              {/* Mix onto a take */}
              <div className="space-y-2 border-t border-line pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted">Mix onto take</span>
                  <select className={`${input} max-w-[28rem]`} value={chosenTake} onChange={(event) => setMixTake(event.target.value)}>
                    <option value="">Pick a take…</option>
                    {takes.map((run) => (
                      <option key={run.id} value={run.id}>
                        {takeName(run)}
                        {narration!.mixes.some((item) => item.runId === run.id) ? " · mixed" : ""}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className={button}
                    disabled={!chosenTake || Boolean(busy) || !spoken}
                    onClick={async () => {
                      if (changed && !(await saveLines(lines))) return;
                      await post({ action: "mix", runId: chosenTake }, "mix");
                    }}
                  >
                    {busy === "mix" ? "Mixing…" : "Mix narration"}
                  </button>
                  <button
                    type="button"
                    className={button}
                    disabled={!chosenTake || Boolean(busy) || !spoken}
                    title="The take, one WAV per line, SRT and placement.json, to drag into OpenReel / CapCut / DaVinci"
                    onClick={async () => {
                      if (changed && !(await saveLines(lines))) return;
                      const result = await post({ action: "kit", runId: chosenTake }, "kit");
                      if (result?.folder) {
                        setNote(`Editor files: ${result.folder} (drag them into the editor; an AI can place them from placement.json).`);
                        void navigator.clipboard?.writeText(result.folder).catch(() => undefined);
                      }
                    }}
                  >
                    {busy === "kit" ? "Exporting…" : "Files for an editor"}
                  </button>
                </div>
                {mix && (
                  <div className="space-y-1.5">
                    <NarrationReview
                      storyId={story.id}
                      storyCode={story.code || ""}
                      mix={mix}
                      take={story.videos.find((run) => run.id === mix.runId)}
                      src={`${fileUrl({ story: story.id, mix: mix.file })}&v=${encodeURIComponent(mix.createdAt)}`}
                      lines={narration!.lines}
                      notes={narration!.reviewNotes || []}
                      onSave={async (reviewNotes) => {
                        const result = await post({ action: "review", reviewNotes }, "review");
                        if (!result) throw new Error("Could not save the review.");
                      }}
                    />
                    <p className="text-muted">
                      Take {takes.find((run) => run.id === mix.runId) ? takeName(takes.find((run) => run.id === mix.runId)!) : mix.runId.slice(0, 8)} ·{" "}
                      {mix.duration.toFixed(1)} s{mix.extended ? ` (last frame held ${mix.extended.toFixed(1)} s for the narration)` : ""} ·{" "}
                      <a className="text-accent hover:underline" href={fileUrl({ story: story.id, mix: mix.file, download: "1" })}>video</a> ·{" "}
                      <a className="text-accent hover:underline" href={fileUrl({ story: story.id, mix: `${mix.runId}.narration.wav`, download: "1" })}>narration alone (WAV)</a> ·{" "}
                      <a className="text-accent hover:underline" href={fileUrl({ story: story.id, mix: `${mix.runId}.srt`, download: "1" })}>subtitles (SRT)</a>
                    </p>
                    {mix.placed.some((item) => item.pushed > 0.05) && (
                      <p className="text-amber-300">
                        Waited for the line before:{" "}
                        {mix.placed.filter((item) => item.pushed > 0.05).map((item) => `segment ${item.segment} +${item.pushed.toFixed(1)} s`).join(", ")}. Shorten a line or
                        raise the pace if it drifts off its picture.
                      </p>
                    )}
                    {mix.skipped.length > 0 && <p className="text-amber-300">Left out: {mix.skipped.map((item) => item.why).join("; ")}.</p>}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// Single AI or ffmpeg calls: no per-line progress, so a running bar with the time so far.
const ONE_CALL: Record<string, (lines: number) => string> = {
  translate: (lines) => `Translating all ${lines} lines in one AI call (they are translated together, so there is no per-line progress)…`,
  write: () => "Writing the narration lines with AI…",
  mix: () => "Mixing the narration onto the take…",
  kit: () => "Preparing the files for an editor…",
  script: () => "Writing the narration script…",
};

function RunProgress({
  now,
  progress,
  label,
  started,
  lineNumber,
  onStop,
}: {
  now: number;
  progress: { total: number; done: number; started: number; lineStarted: number; times: number[] } | null;
  label: string;
  started: number;
  lineNumber: number;
  onStop: () => void;
}) {
  const clock = Math.max(now, progress?.lineStarted || started);
  if (!progress) {
    const seconds = Math.max(0, Math.round((clock - started) / 1000));
    return (
      <div className="space-y-1.5 rounded-xl border border-accent/40 bg-accent/5 px-3 py-2">
        <div className="flex items-center justify-between gap-3 text-foreground">
          <span>{label}</span>
          <span className="tabular-nums text-muted">{seconds} s</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-line">
          <div className="h-full w-1/3 animate-pulse rounded-full bg-accent" />
        </div>
      </div>
    );
  }
  // The line in progress counts as part done, from the average time of the lines spoken so far (12 s before any).
  const average = progress.times.length ? progress.times.reduce((sum, value) => sum + value, 0) / progress.times.length : 12_000;
  const current = Math.min(0.95, (clock - progress.lineStarted) / average);
  const share = Math.min(1, (progress.done + current) / progress.total);
  const left = progress.total - progress.done;
  const remaining = Math.max(0, Math.round((left * average - (clock - progress.lineStarted)) / 1000));
  const elapsed = Math.round((clock - progress.started) / 1000);
  return (
    <div className="space-y-1.5 rounded-xl border border-accent/40 bg-accent/5 px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-foreground">
          Speaking line {progress.done + 1} of {progress.total}
          {lineNumber ? ` (line ${lineNumber} in the list)` : ""} · {left - 1} left after this
        </span>
        <span className="flex items-center gap-3 tabular-nums text-muted">
          {elapsed} s · about {remaining} s to go{progress.times.length ? "" : " (estimate)"}
          <button type="button" onClick={onStop} className="rounded-full border border-line px-3 py-0.5 text-xs text-muted hover:text-foreground">
            Stop after this line
          </button>
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${Math.round(share * 100)}%` }} />
      </div>
    </div>
  );
}

function NumberField({ label, value, step, min, max, onSave }: { label: string; value: number; step: number; min: number; max: number; onSave: (value: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  return (
    <label className="flex items-center gap-1 text-muted">
      {label}
      <input
        type="number"
        className={`${input} w-16`}
        value={draft}
        step={step}
        min={min}
        max={max}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => Number(draft) !== value && Number.isFinite(Number(draft)) && onSave(Number(draft))}
      />
    </label>
  );
}

// What the voice recording says: the engines follow it closely, so a wrong word here shows up in every line.
function VoiceText({ voice, onSaved }: { voice: Voice; onSaved: () => void }) {
  const [text, setText] = useState(voice.text);
  const [saving, setSaving] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-muted" title="What the voice recording says (the engines follow it closely)">Recording says</span>
      <input className={`${input} min-w-0 flex-1`} value={text} onChange={(event) => setText(event.target.value)} />
      <span className="text-muted">{voice.source}</span>
      {text !== voice.text && (
        <button
          type="button"
          className={button}
          disabled={saving}
          onClick={async () => {
            setSaving(true);
            await fetch("/api/narration/voices", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: voice.id, text }) });
            setSaving(false);
            onSaved();
          }}
        >
          Save
        </button>
      )}
    </div>
  );
}

function AddVoice({ story, takes, onAdded }: { story: Story; takes: Story["videos"]; onAdded: (id: string) => Promise<void> }) {
  const samples = Object.entries(story.voiceSamples || {});
  const [name, setName] = useState("Narrator");
  const [language, setLanguage] = useState("Hindi");
  const [text, setText] = useState("");
  const [from, setFrom] = useState<"file" | "sample" | "take">("file");
  const [file, setFile] = useState<File | null>(null);
  const [sample, setSample] = useState(samples[0]?.[0] || "");
  const [take, setTake] = useState(takes[0]?.id || "");
  const [start, setStart] = useState("0");
  const [end, setEnd] = useState("8");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function add() {
    setBusy(true);
    setError("");
    try {
      let response: Response;
      if (from === "file") {
        if (!file) throw new Error("Choose a recording.");
        const form = new FormData();
        Object.entries({ name, language, text, start, end }).forEach(([key, value]) => form.append(key, value));
        form.append("file", file);
        response = await fetch("/api/narration/voices", { method: "POST", body: form });
      } else {
        const body =
          from === "sample"
            ? { name, language, text, story: story.id, sample }
            : { name, language, text, story: story.id, runId: take, start: Number(start), end: Number(end) };
        response = await fetch("/api/narration/voices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      }
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not add the voice.");
      await onAdded(data.voice.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the voice.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-line bg-background/40 px-3 py-2">
      <p className="text-muted">
        4-12 s of clear speech, no music, in the narrator&apos;s voice (any language). Only voices you may use.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${input} w-40`} value={name} onChange={(event) => setName(event.target.value)} aria-label="Voice name" />
        <input className={`${input} w-24`} value={language} onChange={(event) => setLanguage(event.target.value)} aria-label="Language of the recording" />
        <select className={input} value={from} onChange={(event) => setFrom(event.target.value as typeof from)}>
          <option value="file">From a file</option>
          <option value="sample" disabled={!samples.length}>From a voice sample</option>
          <option value="take" disabled={!takes.length}>From seconds of a take</option>
        </select>
        {from === "file" && <input type="file" accept="audio/*,video/*" onChange={(event) => setFile(event.target.files?.[0] || null)} />}
        {from === "sample" && (
          <select className={input} value={sample} onChange={(event) => setSample(event.target.value)}>
            {samples.map(([id]) => (
              <option key={id} value={id}>
                {id} {story.characters.find((character) => character.id === id)?.name || ""}
              </option>
            ))}
          </select>
        )}
        {from === "take" && (
          <select className={`${input} max-w-[20rem]`} value={take} onChange={(event) => setTake(event.target.value)}>
            {takes.map((run) => (
              <option key={run.id} value={run.id}>
                {takeName(run)}
              </option>
            ))}
          </select>
        )}
        {from !== "sample" && (
          <>
            <label className="flex items-center gap-1 text-muted">
              from <input type="number" min={0} step={0.1} className={`${input} w-16`} value={start} onChange={(event) => setStart(event.target.value)} /> s
            </label>
            <label className="flex items-center gap-1 text-muted">
              to <input type="number" min={0} step={0.1} className={`${input} w-16`} value={end} onChange={(event) => setEnd(event.target.value)} /> s
            </label>
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${input} min-w-0 flex-1`} value={text} onChange={(event) => setText(event.target.value)} placeholder="What it says (blank: Whisper writes it)" />
        <button type="button" className={button} disabled={busy} onClick={() => void add()}>
          {busy ? "Adding…" : "Add voice"}
        </button>
      </div>
      {error && <p className="text-red-300">{error}</p>}
    </div>
  );
}
