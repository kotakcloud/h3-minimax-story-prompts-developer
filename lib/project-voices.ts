import { setProjectVoice } from "./project-store";
import { readAllStories, updateStory } from "./story-store";
import { relayedCharacters, sameName } from "./project-cast";
import type { Character, Project, VoiceSample } from "./types";

// A project's voice per character card (Characters of the project) is relayed to the project's stories: a story's
// character with the same S number and the same name gets the sample as its voice sample (so the Video step and the
// video request use it). Removing the project's voice removes only the samples it put there (their source says so).

const LABEL = "project cast: ";

export type VoiceRelay = { project: Project | null; updated: number; skipped: string[] };

export async function relayProjectVoice(projectId: string, cardId: string, sample: VoiceSample | null): Promise<VoiceRelay> {
  const project = await setProjectVoice(projectId, cardId, sample);
  if (!project) return { project: null, updated: 0, skipped: [] };
  const name = (project.characters || []).find((card) => card.id === cardId)?.name || "";
  let updated = 0;
  const skipped: string[] = [];
  const stories = (await readAllStories()).filter((story) => story.projectId === projectId);
  for (const story of stories) {
    const character = story.characters.find((item) => item.id === cardId);
    if (!character) continue;
    const before = Object.keys(story.voiceSamples || {}).length;
    const samples: Record<string, VoiceSample> = { ...(story.voiceSamples || {}) };
    if (sample) {
      if (!sameName(character.name, name)) {
        skipped.push(`#${story.code} ${character.id} ${character.name} (name differs)`);
        continue;
      }
      // A sample the story made itself (a line in the Segment studio, its own upload) is kept.
      if (samples[cardId] && !samples[cardId].source.startsWith(LABEL)) {
        skipped.push(`#${story.code} ${character.id} (keeps its own sample)`);
        continue;
      }
      samples[cardId] = { ...sample, source: `${LABEL}${name} · ${sample.source}`.slice(0, 240) };
    } else {
      if (!samples[cardId]?.source.startsWith(LABEL)) continue;
      delete samples[cardId];
    }
    const count = Object.keys(samples).length;
    await updateStory(story.id, {
      voiceSamples: count ? samples : undefined,
      videoSettings: {
        ...story.videoSettings,
        useVoiceSamples: count ? story.videoSettings.useVoiceSamples || before === 0 : false,
      },
    });
    updated += 1;
  }
  return { project, updated, skipped };
}

// After the project's cards were saved: each story character that still has its card's old look gets the new one
// (lib/project-cast.ts relayedCharacters). Returns how many stories changed.
export async function relayProjectLooks(projectId: string, before: Character[], after: Character[]): Promise<number> {
  let updated = 0;
  for (const story of (await readAllStories()).filter((item) => item.projectId === projectId)) {
    const characters = relayedCharacters(story.characters || [], before, after);
    if (!characters) continue;
    await updateStory(story.id, { characters });
    updated += 1;
  }
  return updated;
}
