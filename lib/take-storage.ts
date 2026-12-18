import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { localOutputFile } from "./comfyui";
import { readAllStories } from "./story-store";
import { isKeptProject, projectDir } from "./take-projects";
import type { VideoRun } from "./types";

// What deleting an archived take would free: its kept segment folder (only when no other take uses it, as the delete
// removes it) and the take's own output video (which Delete leaves in ComfyUI's output folder).

export type TakeStorage = {
  runId: string;
  // Bytes in the kept segment folder that Delete removes; 0 when the take has none or another take still uses it.
  segmentBytes: number;
  // Bytes of the take's output video, which Delete does NOT remove; null when the file is not on this machine.
  videoBytes: number | null;
};

async function dirBytes(dir: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await dirBytes(full);
    else if (entry.isFile()) total += (await stat(full).catch(() => null))?.size ?? 0;
  }
  return total;
}

export async function archivedStorage(storyId: string, runs: VideoRun[]): Promise<TakeStorage[]> {
  const everyone = await readAllStories();
  const result: TakeStorage[] = [];
  for (const run of runs) {
    let segmentBytes = 0;
    if (run.keptSegments && run.project && isKeptProject(run.project)) {
      const used = everyone.some((story) =>
        story.videos.some((item) => item.project === run.project && !(story.id === storyId && item.id === run.id)),
      );
      if (!used) {
        try {
          segmentBytes = await dirBytes(projectDir(run.project));
        } catch {
          segmentBytes = 0;
        }
      }
    }
    const file = run.video ? await localOutputFile(run.video) : null;
    const videoBytes = file ? ((await stat(file).catch(() => null))?.size ?? null) : null;
    result.push({ runId: run.id, segmentBytes, videoBytes });
  }
  return result;
}
