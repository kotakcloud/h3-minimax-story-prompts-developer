import type { Frame, LocationImage, StoryLocation, StoryProp } from "./types";

// A story's places and props as the AI steps get them. L1 is always the main location (Story.location, the place of
// the reference image); L2, L3… are Story.moreLocations. A frame names its place with Frame.location (missing = L1).
// Stories with one place and no props send exactly what they sent before this existed.

export type Places = { location?: StoryLocation; moreLocations?: StoryLocation[]; props?: StoryProp[] };
export type IdLocation = StoryLocation & { id: string };

export function allLocations(places: Places): IdLocation[] {
  const main = places.location?.description?.trim() || places.location?.name?.trim() ? [{ ...places.location!, id: "L1" }] : [];
  // Ids follow the list position (as the Cast step shows them), also when a blank entry sits in between.
  const more = (places.moreLocations ?? [])
    .map((location, index) => ({ ...location, id: `L${index + 2}` }))
    .filter((location) => location.name?.trim() || location.description?.trim());
  return [...main, ...more];
}

export const hasManyLocations = (places: Places) => allLocations(places).length > 1;

// What the AI-step requests carry besides `location` (undefined fields drop out of the JSON).
export const placesOf = (places: Places) => ({ moreLocations: places.moreLocations, props: places.props });

// The location id a frame plays in, checked against the story's places (anything unknown = L1).
export function frameLocationId(places: Places, value: unknown): string {
  const id = typeof value === "string" ? value.trim().toUpperCase() : "";
  return allLocations(places).some((location) => location.id === id) ? id : "L1";
}

export function frameLocation(places: Places, frame: Pick<Frame, "location">): IdLocation | undefined {
  const id = frameLocationId(places, frame.location);
  return allLocations(places).find((location) => location.id === id);
}

// A take cannot walk from one place into another: a frame whose place differs from the previous frame's starts a new
// shot (join "cut", so its prompt opens fresh and the video starts it from the reference, lib/comfyui.ts).
export function withPlaceCuts<F extends Pick<Frame, "location" | "join">>(places: Places, frames: F[]): F[] {
  if (!hasManyLocations(places)) return frames;
  return frames.map((frame, index) =>
    index > 0 && frameLocationId(places, frame.location) !== frameLocationId(places, frames[index - 1].location)
      ? { ...frame, join: "cut" as const }
      : frame,
  );
}

// The LOCATIONS context block for frame-writing steps, or "" when the story has only its main location.
export function locationsBlock(places: Places): string {
  const list = allLocations(places);
  if (list.length < 2) return "";
  return [
    `LOCATIONS (L1 is the main location; give every frame the id of the place it plays in as "location"):`,
    JSON.stringify(list.map(({ id, name, description }) => ({ id, name, description })), null, 2),
  ].join("\n");
}

// The PROPS context block, or "" when the story has none.
export function propsBlock(places: Places): string {
  const props = (places.props ?? []).filter((prop) => prop.name?.trim());
  if (!props.length) return "";
  return [
    "PROPS (recurring objects: whenever one is visible, describe it with its look word for word, and say who holds or wears it):",
    JSON.stringify(props.map(({ id, name, look }) => ({ id, name, look })), null, 2),
  ].join("\n");
}

// Cleans the extra locations and props an AI step (or a saved story) has. keepBlank: a saved story keeps a blank entry
// the owner is still filling in, so the ids after it (and the frames that use them) do not shift.
export function cleanMoreLocations(value: unknown, keepBlank = false): StoryLocation[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (item && typeof item === "object" ? (item as Record<string, unknown>) : {}))
    .map((row, index) => ({
      id: `L${index + 2}`,
      name: typeof row.name === "string" ? row.name.trim() : "",
      description: typeof row.description === "string" ? row.description.trim() : "",
      generated: row.generated === true,
      ...(cleanImages(row.images).length ? { images: cleanImages(row.images) } : {}),
    }))
    .filter((location) => keepBlank || location.name || location.description || location.images?.length);
}

export function cleanImages(value: unknown): LocationImage[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (item && typeof item === "object" ? (item as Record<string, unknown>) : {}))
    .filter((row) => typeof row.filename === "string" && row.filename && typeof row.subfolder === "string")
    .map((row) => ({
      filename: row.filename as string,
      subfolder: row.subfolder as string,
      type: typeof row.type === "string" ? row.type : "input",
      ...(typeof row.view === "string" && row.view.trim() ? { view: row.view.trim() } : {}),
      ...(typeof row.originalName === "string" ? { originalName: row.originalName } : {}),
    }));
}

// A location as the AI steps see it: words only, never its pictures.
export const locationForAi = (location: StoryLocation | undefined) =>
  location ? { name: location.name, description: location.description, generated: location.generated } : {};

// A new Cast result keeps the pictures the places already had (Image tab): the main location's own, and each other
// place's by name (else by position).
export function keepPictures(before: Places, main: StoryLocation, more: StoryLocation[]): { location: StoryLocation; moreLocations: StoryLocation[] } {
  const old = before.moreLocations ?? [];
  const byName = (name: string) => old.find((item) => item.name.trim().toLowerCase() === name.trim().toLowerCase());
  return {
    location: before.location?.images?.length ? { ...main, images: before.location.images } : main,
    moreLocations: more.map((item, index) => {
      const images = (byName(item.name) ?? old[index])?.images;
      return images?.length ? { ...item, images } : item;
    }),
  };
}

export function cleanProps(value: unknown): StoryProp[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (item && typeof item === "object" ? (item as Record<string, unknown>) : {}))
    .map((row, index) => ({
      id: `P${index + 1}`,
      name: typeof row.name === "string" ? row.name.trim() : "",
      look: typeof row.look === "string" ? row.look.trim() : "",
    }))
    .filter((prop) => prop.name);
}
