"use client";

import { useState } from "react";
import { isFastOrV2 } from "@/lib/video-run";
import type { Story } from "@/lib/types";

// Voice samples (Video step): one short recording per character, given to H3 on every segment as a voice-timbre
// reference so cut segments keep one voice per character. Made from a spoken line in the Segment studio (🎙) or from
// an uploaded file.

export function voiceSampleUrl(sample: { filename: string; subfolder: string; type: string }) {
  return `/api/image/view?${new URLSearchParams({ filename: sample.filename, subfolder: sample.subfolder, type: sample.type })}`;
}

export function VoiceSamples({
  story,
  separate,
  onSeparate,
  onUpload,
  onRemove,
  onToggle,
  working,
}: {
  story: Story;
  separate: boolean;
  onSeparate: (on: boolean) => void;
  onUpload: (characterId: string, file: File) => Promise<void>;
  onRemove: (characterId: string) => void;
  onToggle: (on: boolean) => void;
  // Character id a sample is being made for.
  working: string | null;
}) {
  const [open, setOpen] = useState(false);
  const speaking = story.characters.filter((character) => /^S\d+$/i.test(character.id));
  const samples = story.voiceSamples || {};
  const count = speaking.filter((character) => samples[character.id]).length;
  const on = Boolean(story.videoSettings.useVoiceSamples);
  const supported = isFastOrV2(story.videoSettings.engine);

  return (
    <div className="mb-6 rounded-2xl border border-line bg-card px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="flex items-center gap-2 text-left text-xs uppercase tracking-wider text-muted hover:text-foreground"
        >
          <span className={`inline-block transition-transform ${open ? "rotate-90" : ""}`}>▸</span>
          Voice samples
        </button>
        <span className="text-xs text-muted">
          {count} of {speaking.length} character{speaking.length === 1 ? "" : "s"}
        </span>
        <label className={`ml-auto flex items-center gap-1.5 text-xs ${supported ? "text-foreground" : "text-muted"}`}>
          <input type="checkbox" checked={on} disabled={!supported || count === 0} onChange={(event) => onToggle(event.target.checked)} />
          Use in new videos
          {!supported && <span className="text-muted">(not with the long take)</span>}
        </label>
      </div>
      {open && (
        <div className="mt-3 space-y-3 pb-2">
          <p className="text-xs text-muted">
            Each segment is rendered on its own, so H3 invents the voices again in every cut. A few seconds of each
            character&apos;s voice, given to every segment, keeps one voice per character. Make one from a good line with{" "}
            <span className="text-foreground">🎙</span> in the Segment studio, or upload a recording. Up to 15 s are used.
          </p>
          <label className="flex items-center gap-1.5 text-xs text-muted">
            <input type="checkbox" checked={separate} onChange={(event) => onSeparate(event.target.checked)} />
            Remove the music (Mel-Band RoFormer in ComfyUI; waits if a video is rendering)
          </label>
          <ul className="space-y-2">
            {speaking.map((character) => {
              const sample = samples[character.id];
              return (
                <li key={character.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-background/40 px-3 py-2 text-xs">
                  <span className="w-40 shrink-0">
                    <span className="font-medium text-accent">{character.id}</span> <span className="text-foreground">{character.name}</span>
                  </span>
                  {sample ? (
                    <>
                      <audio controls preload="none" src={voiceSampleUrl(sample)} className="h-8 max-w-[18rem]" />
                      <span className="min-w-0 flex-1 truncate text-muted" title={sample.source}>
                        {sample.seconds} s · {sample.source}
                      </span>
                    </>
                  ) : (
                    <span className="min-w-0 flex-1 text-muted">No sample: H3 picks this voice per segment</span>
                  )}
                  {working === character.id ? (
                    <span className="text-amber-300">Making the sample…</span>
                  ) : (
                    <label className="cursor-pointer rounded-full border border-line px-3 py-1 text-muted hover:text-foreground">
                      Upload
                      <input
                        type="file"
                        accept="audio/*,video/*"
                        className="hidden"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (file) void onUpload(character.id, file);
                        }}
                      />
                    </label>
                  )}
                  {sample && (
                    <button
                      type="button"
                      onClick={() => onRemove(character.id)}
                      className="rounded-full border border-line px-3 py-1 text-muted hover:text-red-300"
                    >
                      Remove
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
