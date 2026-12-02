"use client";

import { useEffect, useMemo, useState } from "react";
import type { Character, Project, ReferenceImage, Story, StorySummary } from "@/lib/types";

const plain = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

type FileRef = { filename: string; subfolder: string; type: string };

const viewUrl = (file: FileRef) =>
  `/api/image/view?${new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type })}`;

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

// A character as a project-list block: "### 2. SUNITA" + its look (the heading number is its S number).
function cardText(character: Character): string {
  const number = /^S(\d{1,2})$/.exec(character.id)?.[1];
  return `### ${number ? `${number}. ` : ""}${character.name}\n${character.look}`;
}

export function charactersText(characters: Character[]): string {
  return characters.map(cardText).join("\n\n");
}

// The picked source: a story (its characters and pictures) or another project's own list.
type Source = { kind: "story"; id: string } | { kind: "project"; id: string };

// Copy characters into a project's list from any story (of any project) or another project's list. Stories show
// their picture (selected reference image / storyboard), last update and character count; the picked story shows its
// characters as cards to tick, next to its pictures.
export function CopyCharactersDialog({
  project,
  projects,
  stories,
  existing,
  onCopy,
  onClose,
}: {
  project: Project;
  projects: Project[];
  stories: StorySummary[];
  // The project's current cards (to flag names already in the list).
  existing: Character[];
  onCopy: (text: string, mode: "add" | "replace") => void;
  onClose: () => void;
}) {
  const [projectId, setProjectId] = useState(project.id);
  const [showArchived, setShowArchived] = useState(false);
  const [source, setSource] = useState<Source | null>(null);
  const [loaded, setLoaded] = useState<{ id: string; story: Story } | null>(null);
  const [error, setError] = useState("");
  const [picture, setPicture] = useState(0);
  // Unticked character ids of the current source (everything else is ticked).
  const [unticked, setUnticked] = useState<string[]>([]);

  const list = useMemo(
    () =>
      stories
        .filter((story) => story.projectId === projectId && (showArchived || !story.archived))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [stories, projectId, showArchived],
  );
  const listProject = projects.find((item) => item.id === projectId);
  const projectCards = listProject && listProject.id !== project.id ? listProject.characters || [] : [];

  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  // The picked story, read in full (characters + pictures).
  const storyId = source?.kind === "story" ? source.id : "";
  useEffect(() => {
    if (!storyId) return;
    let stopped = false;
    fetch(`/api/stories/${encodeURIComponent(storyId)}`)
      .then((response) => response.json())
      .then((data: { story?: Story; error?: string }) => {
        if (stopped) return;
        if (data.story) setLoaded({ id: storyId, story: data.story });
        else setError(data.error || "Could not load that story.");
      })
      .catch(() => !stopped && setError("Could not load that story."));
    return () => {
      stopped = true;
    };
  }, [storyId]);

  const story = loaded && loaded.id === storyId ? loaded.story : null;
  const characters: Character[] = source?.kind === "project" ? projectCards : story?.characters || [];
  const pictures: ReferenceImage[] = story
    ? [...story.referenceImages].sort((a, b) => Number(b.id === story.selectedImageId) - Number(a.id === story.selectedImageId))
    : [];
  const shown = pictures[Math.min(picture, pictures.length - 1)];
  // Same name (or one of a card's " / " names), ignoring case and punctuation.
  const already = (character: Character) => {
    const mine = plain(character.name);
    return mine ? existing.find((card) => plain(card.name) === mine || card.name.split("/").map(plain).includes(mine)) : undefined;
  };
  const ticked = characters.filter((character) => !unticked.includes(character.id));
  const takenNumber = (character: Character) => {
    const holder = existing.find((card) => card.id === character.id);
    return holder && !already(character) ? holder : undefined;
  };

  function choose(next: Source) {
    setSource(next);
    setError("");
    setPicture(0);
    // Characters already in the list start unticked (for Add).
    const cards = next.kind === "project" ? projectCards : [];
    setUnticked(cards.filter((card) => already(card)).map((card) => card.id));
  }

  // When a story loads, untick the characters the list already has.
  const loadedKey = story ? story.id : "";
  useEffect(() => {
    if (!story) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset the ticks once per loaded story
    setUnticked(story.characters.filter((character) => already(character)).map((character) => character.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedKey]);

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label={`Copy characters into ${project.name}`}
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-line bg-card text-sm"
      >
        <div className="border-b border-line p-4">
          <h2 className="text-base font-medium">Copy characters into {project.name}</h2>
          <p className="mt-1 text-xs text-muted">
            Pick a story (or another project&apos;s list), tick the characters, then Add or Replace. It fills the box; check
            it and Save. A heading number is the S number; a number already used here moves to the next free one.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted">
            <label className="flex items-center gap-2">
              Project
              <select
                value={projectId}
                onChange={(event) => {
                  setProjectId(event.target.value);
                  setSource(null);
                }}
                className="rounded-md border border-line bg-background px-2 py-1 text-foreground"
              >
                {projects.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                    {item.id === project.id ? " (this project)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />
              Show archived stories
            </label>
          </div>
        </div>

        <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <ul className="min-h-0 overflow-y-auto border-b border-line p-2 md:border-b-0 md:border-r" aria-label="Stories">
            {projectCards.length > 0 && (
              <li>
                <button
                  type="button"
                  onClick={() => choose({ kind: "project", id: projectId })}
                  className={`mb-1 flex w-full items-center gap-3 rounded-lg border p-2 text-left text-xs ${
                    source?.kind === "project" ? "border-accent" : "border-transparent hover:border-line"
                  }`}
                >
                  <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded bg-background font-mono text-accent">S#</span>
                  <span className="min-w-0">
                    <span className="block truncate text-foreground">Project list of {listProject?.name}</span>
                    <span className="text-muted">{projectCards.length} characters</span>
                  </span>
                </button>
              </li>
            )}
            {list.length === 0 && <li className="p-3 text-xs text-muted">No stories in this project.</li>}
            {list.map((item) => {
              const count = item.characterCount ?? 0;
              const active = source?.kind === "story" && source.id === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    disabled={count === 0}
                    onClick={() => choose({ kind: "story", id: item.id })}
                    title={count === 0 ? "This story has no characters yet" : `Show the characters of #${item.code}`}
                    className={`mb-1 flex w-full items-center gap-3 rounded-lg border p-2 text-left text-xs disabled:opacity-40 ${
                      active ? "border-accent" : "border-transparent hover:border-line"
                    }`}
                  >
                    {item.picture ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={viewUrl(item.picture)} alt="" loading="lazy" className="h-14 w-14 shrink-0 rounded bg-background object-cover" />
                    ) : (
                      <span className="h-14 w-14 shrink-0 rounded bg-background" />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-foreground">
                        #{item.code} {item.title || "Untitled"}
                        {item.archived ? " · archived" : ""}
                      </span>
                      <span className="block text-muted">Updated {when(item.updatedAt)}</span>
                      <span className="text-muted">
                        {count} {count === 1 ? "character" : "characters"}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="min-h-0 overflow-y-auto p-4">
            {!source && <p className="text-xs text-muted">Pick a story on the left to see its characters.</p>}
            {error && <p className="text-xs text-red-300">{error}</p>}
            {source?.kind === "story" && !story && !error && <p className="text-xs text-muted">Loading…</p>}
            {source && (source.kind === "project" || story) && (
              <>
                {story && (
                  <div className="mb-3">
                    <p className="mb-2 text-xs text-muted">
                      #{story.code} {story.title} · updated {when(story.updatedAt)}
                    </p>
                    {shown ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={viewUrl(shown)}
                          alt={`Picture of #${story.code}`}
                          className="max-h-72 w-full rounded-lg border border-line bg-background object-contain"
                        />
                        {pictures.length > 1 && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {pictures.map((image, index) => (
                              <button
                                key={image.id}
                                type="button"
                                onClick={() => setPicture(index)}
                                title={image.originalName || image.filename}
                                className={`overflow-hidden rounded border-2 ${shown?.id === image.id ? "border-accent" : "border-line hover:border-accent"}`}
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={viewUrl(image)} alt="" loading="lazy" className="h-12 w-12 bg-background object-cover" />
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="text-xs text-muted">This story has no picture yet.</p>
                    )}
                  </div>
                )}
                <ul className="grid gap-2 sm:grid-cols-2">
                  {characters.map((character) => {
                    const on = !unticked.includes(character.id);
                    const inList = already(character);
                    const taken = takenNumber(character);
                    return (
                      <li key={character.id}>
                        <label
                          className={`flex h-full cursor-pointer gap-2 rounded-xl border p-3 text-xs ${on ? "border-accent" : "border-line opacity-70"}`}
                        >
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() =>
                              setUnticked((ids) => (on ? [...ids, character.id] : ids.filter((id) => id !== character.id)))
                            }
                            className="mt-0.5"
                          />
                          <span className="min-w-0">
                            <span className="block text-foreground">
                              <span className="mr-2 font-mono text-accent">{character.id}</span>
                              {character.name}
                              {character.voiceOnly ? <span className="ml-2 text-muted">(voice only)</span> : null}
                            </span>
                            <span className="mt-1 line-clamp-4 block text-muted" title={character.look}>
                              {character.look}
                            </span>
                            {inList && <span className="mt-1 block text-amber-300">Already in this list as {inList.id}</span>}
                            {taken && (
                              <span className="mt-1 block text-amber-300">
                                {character.id} is {taken.name} here: Add gives it the next free number
                              </span>
                            )}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line p-3">
          <span className="mr-auto text-xs text-muted">
            {source ? `${ticked.length} of ${characters.length} ticked` : ""}
            {existing.length ? ` · ${existing.length} in the list now` : ""}
          </span>
          <button
            type="button"
            disabled={!ticked.length}
            onClick={() => onCopy(charactersText(ticked), "add")}
            className="rounded-full bg-accent px-4 py-1.5 text-xs font-medium text-accent-ink disabled:opacity-40"
          >
            Add {ticked.length || ""} to the list
          </button>
          <button
            type="button"
            disabled={!ticked.length}
            onClick={() => onCopy(charactersText(ticked), "replace")}
            className="rounded-full border border-line px-4 py-1.5 text-xs hover:border-accent disabled:opacity-40"
          >
            Replace the list
          </button>
          <button type="button" onClick={onClose} className="px-2 py-1.5 text-xs text-muted hover:text-foreground">
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
