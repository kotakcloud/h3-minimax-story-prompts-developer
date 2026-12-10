"use client";

import { useState } from "react";
import type { LocationImage, StoryLocation } from "@/lib/types";

export const locationImageSrc = (image: LocationImage) =>
  `/api/image/view?${new URLSearchParams({ filename: image.filename, subfolder: image.subfolder, type: image.type })}`;

// Image tab: pictures of the story's places (the Cast step's main location L1 and More locations L2…). Add pictures
// to a place, name each picture's view (master, reverse…), or make a new place from pictures. They are stored in the
// story's ComfyUI folder and offered in the Prompts tab's picture picker; the AI steps never see them.
export function LocationPictures({
  location,
  moreLocations,
  upload,
  onChange,
  onView,
}: {
  location: StoryLocation;
  moreLocations: StoryLocation[];
  upload: (file: File) => Promise<LocationImage>;
  onChange: (next: { location?: StoryLocation; moreLocations?: StoryLocation[] }) => void;
  onView: (src: string, title: string) => void;
}) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [newName, setNewName] = useState("");

  // key: "L1" = the main location, "L2"… = moreLocations[n - 2], "new" = a new place named newName.
  async function add(key: string, files: FileList | null) {
    const list = Array.from(files ?? []).filter((file) => file.type.startsWith("image/"));
    if (!list.length) return;
    if (key === "new" && !newName.trim()) {
      setError("Name the new location first.");
      return;
    }
    setBusy(key);
    setError("");
    try {
      const images: LocationImage[] = [];
      for (const file of list) {
        const image = await upload(file);
        const view = file.name.replace(/\.[^.]+$/, "").toLowerCase().replace(/\s+/g, "-");
        images.push({ ...image, originalName: file.name, ...(/^(master|reverse|left45|right45|left|right|high|low|close)$/.test(view) ? { view } : {}) });
      }
      if (key === "L1") {
        const first = !(location.images ?? []).length;
        onChange({ location: { ...location, images: [...(location.images ?? []), ...images.map((image, at) => (first && at === 0 && !image.view ? { ...image, view: "master" } : image))] } });
      } else if (key === "new") {
        const fresh: StoryLocation = {
          id: `L${moreLocations.length + 2}`,
          name: newName.trim(),
          description: "",
          generated: false,
          images: images.map((image, at) => (at === 0 && !image.view ? { ...image, view: "master" } : image)),
        };
        onChange({ moreLocations: [...moreLocations, fresh] });
        setNewName("");
      } else {
        const index = Number(key.slice(1)) - 2;
        onChange({
          moreLocations: moreLocations.map((item, at) => {
            if (at !== index) return item;
            const first = !(item.images ?? []).length;
            return { ...item, images: [...(item.images ?? []), ...images.map((image, i) => (first && i === 0 && !image.view ? { ...image, view: "master" } : image))] };
          }),
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setBusy("");
    }
  }

  function edit(key: string, images: LocationImage[]) {
    if (key === "L1") onChange({ location: { ...location, images: images.length ? images : undefined } });
    else {
      const index = Number(key.slice(1)) - 2;
      onChange({ moreLocations: moreLocations.map((item, at) => (at === index ? { ...item, images: images.length ? images : undefined } : item)) });
    }
  }

  const rows = [
    { key: "L1", label: location.name || "Main location", item: location },
    ...moreLocations.map((item, index) => ({ key: `L${index + 2}`, label: item.name || "unnamed", item })),
  ];

  return (
    <div className="mt-8 rounded-2xl border border-line bg-card p-4">
      <h3 className="text-sm font-medium uppercase tracking-wider text-muted">Location pictures</h3>
      <p className="mt-1 text-xs text-muted">
        Pictures of the story&apos;s places (from the Cast step). Name each picture&apos;s view (master, reverse, left45…). On the
        Prompts tab, the picture picker on each segment offers them, so a segment can start from its place.
      </p>
      <div className="mt-3 space-y-3">
        {rows.map(({ key, label, item }) => (
          <div key={key} className="rounded-xl border border-line p-3">
            <div className="mb-2 flex items-center gap-2 text-sm">
              <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted">{key}</span>
              <span className="font-medium">{label}</span>
            </div>
            <div className="flex flex-wrap items-start gap-3">
              {(item.images ?? []).map((image, at) => (
                <div key={`${image.filename}-${at}`} className="w-36">
                  <button
                    type="button"
                    onClick={() => onView(locationImageSrc(image), `${key} · ${label}${image.view ? ` · ${image.view}` : ""}`)}
                    className="block overflow-hidden rounded-md border border-line hover:border-accent"
                    title="Click to enlarge"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={locationImageSrc(image)} alt={image.view || label} loading="lazy" className="h-20 w-36 object-cover" />
                  </button>
                  <div className="mt-1 flex items-center gap-1">
                    <input
                      value={image.view ?? ""}
                      placeholder="view, e.g. reverse"
                      onChange={(event) =>
                        edit(
                          key,
                          (item.images ?? []).map((other, i) => (i === at ? { ...other, view: event.target.value.trim() ? event.target.value : undefined } : other)),
                        )
                      }
                      className="w-full rounded border border-line bg-transparent px-1.5 py-0.5 text-xs outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => edit(key, (item.images ?? []).filter((_, i) => i !== at))}
                      title="Remove this picture from the place"
                      className="text-xs text-muted hover:text-red-300"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
              <label
                className={`flex h-20 w-36 cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-line text-xs text-muted hover:border-accent hover:text-foreground ${
                  busy === key ? "animate-pulse" : ""
                }`}
              >
                {busy === key ? "Uploading…" : "+ Add pictures"}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  disabled={Boolean(busy)}
                  onChange={(event) => {
                    void add(key, event.target.files);
                    event.target.value = "";
                  }}
                />
              </label>
            </div>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-line p-3 text-sm">
          <span className="text-xs text-muted">New location (L{moreLocations.length + 2}):</span>
          <input
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            placeholder="Name, e.g. Village school"
            className="rounded-full border border-line bg-transparent px-3 py-1 text-sm outline-none"
          />
          <label
            className={`cursor-pointer rounded-full border border-line px-3 py-1 text-xs ${newName.trim() ? "text-foreground hover:border-accent" : "text-muted opacity-60"} ${
              busy === "new" ? "animate-pulse" : ""
            }`}
          >
            {busy === "new" ? "Uploading…" : "Add with pictures"}
            <input
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              disabled={Boolean(busy) || !newName.trim()}
              onChange={(event) => {
                void add("new", event.target.files);
                event.target.value = "";
              }}
            />
          </label>
          <span className="text-xs text-muted">Describe it on the Cast step so the frames and prompts know it.</span>
        </div>
      </div>
      {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
    </div>
  );
}
