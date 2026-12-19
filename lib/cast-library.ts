import { readFile } from "node:fs/promises";
import path from "node:path";

// The channel's cast library (FableYatra HQ cast/cast.json): canonical look, sheet and voice per character, files under
// castRoot (Google Drive). Projects import cards from it (app/api/projects/[id]/cast-library).

export const CAST_LIBRARY_FILE = process.env.CAST_LIBRARY_JSON || "C:\\myfiles\\projects\\my\\fableyatra-hq\\cast\\cast.json";

export type LibraryCharacter = { id: string; name: string; look: string; voice?: string; sheet?: string; voiceRef?: string };

export async function readCastLibrary(): Promise<{ root: string; characters: LibraryCharacter[] }> {
  const raw = JSON.parse(await readFile(CAST_LIBRARY_FILE, "utf8")) as { castRoot?: string; characters?: LibraryCharacter[] };
  const root = String(raw.castRoot || path.dirname(CAST_LIBRARY_FILE));
  const characters = (Array.isArray(raw.characters) ? raw.characters : []).filter((item) => item && typeof item.id === "string" && typeof item.name === "string");
  return { root, characters };
}

// A library file (sheet or voice) as an absolute path inside castRoot, or null.
export function libraryPath(root: string, relative: string | undefined): string | null {
  if (!relative) return null;
  const full = path.resolve(root, relative.replace(/[\\/]+/g, path.sep));
  return full.startsWith(path.resolve(root)) ? full : null;
}
