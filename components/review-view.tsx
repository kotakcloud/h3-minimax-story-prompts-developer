"use client";

import { parseDialogue } from "@/lib/dialogue";
import { REVIEW_CAST } from "@/lib/review-cast";
import { frameFor, segmentTitle } from "@/lib/segment-ids";
import type { ReferenceImage, Story } from "@/lib/types";

// Review step: a read-only, human-readable page of the whole story before any video is made. Each segment shows its
// picture (its storyboard panel when the reference is a grid), its title, its length, the frame's action and its
// spoken lines. Nothing here edits the story; changes are made on the Prompts step.

function imageUrl(image: { filename: string; subfolder: string; type: string }) {
  const query = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder, type: image.type });
  return `/api/image/view?${query}`;
}

function clock(value: number) {
  return `${Math.floor(value / 60)}:${(value % 60).toFixed(1).padStart(4, "0")}`;
}

export function ReviewView({
  story,
  onBack,
  onContinue,
}: {
  story: Story;
  onBack: () => void;
  onContinue: () => void;
}) {
  const refImage: ReferenceImage | undefined = story.referenceImages.find((item) => item.id === story.selectedImageId);
  const nameOf = (id: string) => story.characters.find((character) => character.id === id)?.name || id;
  const totalSeconds = story.segments.reduce((sum, segment) => sum + segment.duration, 0);

  // The picture a segment plays: its own picture, else its panel of the storyboard grid, else the whole reference.
  const pictureFor = (segmentId: string, panel: number | undefined) => {
    if (story.noReference?.includes(segmentId)) return { src: "", label: "No reference image" };
    const chosen = story.segmentImages?.[segmentId];
    if (chosen) return { src: imageUrl(chosen), label: `Own picture${chosen.originalName ? ` (${chosen.originalName})` : ""}` };
    if (!refImage) return null;
    const cut = refImage.grid && panel && panel >= 1 ? refImage.grid.panels[panel - 1] : undefined;
    if (cut) return { src: imageUrl({ ...refImage, ...cut }), label: `Panel ${panel}` };
    return { src: imageUrl(refImage), label: refImage.grid ? "Whole storyboard" : "Reference image" };
  };

  return (
    <section className="mx-auto max-w-5xl space-y-6">
      <header className="space-y-2">
        <h2 className="text-xl font-semibold">Review before video</h2>
        <p className="text-sm text-muted">
          {story.segments.length} segments, {totalSeconds} s in all. Read through the pictures and the words. Nothing on this page is a
          video, and nothing here can be edited: to change a line or a picture, go back to Prompts.
        </p>
        {story.characters.length > 0 && (
          <div className="flex gap-3 overflow-x-auto pt-2">
            {story.characters.map((character) => (
              <figure key={character.id} className="m-0 w-20 shrink-0 text-center text-xs text-muted">
                {REVIEW_CAST[character.name] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`/api/review/cast?name=${encodeURIComponent(character.name)}`}
                    alt={character.name}
                    className="h-20 w-20 rounded-xl bg-black object-cover"
                  />
                ) : (
                  <div className="flex h-20 w-20 items-center justify-center rounded-xl bg-black/40 text-lg text-muted">
                    {character.name.charAt(0)}
                  </div>
                )}
                <figcaption className="mt-1 leading-tight">
                  {character.name} <span className="opacity-60">({character.id})</span>
                </figcaption>
              </figure>
            ))}
          </div>
        )}
        <nav className="flex flex-wrap gap-2 text-xs">
          {story.segments.map((segment) => (
            <a key={segment.id} href={`#review-${segment.id}`} className="rounded-full border border-line px-2 py-0.5 text-muted hover:text-foreground">
              {segment.id}
            </a>
          ))}
        </nav>
      </header>

      {story.segments.length === 0 && (
        <p className="rounded-xl border border-line px-4 py-3 text-sm text-muted">No prompts yet. Write the H3 prompts first.</p>
      )}

      {story.segments.map((segment) => {
        const frame = frameFor(story.frames, segment.id);
        const picture = pictureFor(segment.id, segment.panel ?? frame?.panel);
        const lines = parseDialogue(segment.prompt);
        return (
          <article
            key={segment.id}
            id={`review-${segment.id}`}
            className="grid gap-4 rounded-2xl border border-line bg-card p-4 md:grid-cols-[minmax(240px,42%)_1fr]"
          >
            <div>
              {picture?.src ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={picture.src} alt={segment.id} className="w-full rounded-xl bg-black" />
              ) : (
                <div className="flex aspect-video items-center justify-center rounded-xl bg-black/40 text-xs text-muted">
                  {picture?.label || "No picture for this segment"}
                </div>
              )}
              <p className="mt-1 text-xs text-muted">{picture ? picture.label : ""}</p>
            </div>
            <div className="space-y-2">
              <p className="text-xs font-semibold tracking-wide text-muted">
                {segment.id} · {segment.duration} s
                {segment.join === "continuous" ? " · continues the previous shot" : ""}
              </p>
              <h3 className="text-lg font-semibold">{segmentTitle(story.frames, segment.id)}</h3>
              {frame?.summary && <p className="text-sm text-muted">{frame.summary}</p>}
              {lines.length === 0 ? (
                <p className="text-xs text-muted">No spoken lines in this segment.</p>
              ) : (
                <div className="space-y-1">
                  {lines.map((line, index) => {
                    const who = line.speakers.length ? line.speakers.map(nameOf).join(" & ") : "";
                    return (
                      <p key={`${segment.id}-${index}`} className="text-sm">
                        {line.start !== undefined && line.end !== undefined && (
                          <span className="mr-2 font-mono text-[11px] text-muted">
                            {clock(line.start)}–{clock(line.end)}
                          </span>
                        )}
                        {who && <b className="text-amber-300">{who}</b>}
                        {line.offScreen && <span className="ml-1 text-[11px] text-muted">(off screen)</span>}
                        {who ? ": " : ""}
                        <span>“{line.text}”</span>
                      </p>
                    );
                  })}
                </div>
              )}
            </div>
          </article>
        );
      })}

      <div className="flex flex-wrap gap-3 border-t border-line pt-4">
        <button type="button" onClick={onBack} className="rounded-full border border-line px-4 py-1.5 text-sm text-muted">
          Back to Prompts
        </button>
        <button
          type="button"
          onClick={onContinue}
          disabled={story.segments.length === 0}
          className="rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background disabled:opacity-40"
        >
          Looks right: go to Video
        </button>
      </div>
    </section>
  );
}
