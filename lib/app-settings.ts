import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// App-wide switches (Settings page), in data/app-settings.json.
export type AppSettings = {
  // AI prompt caching: requests that repeat a long shared part (one per segment in Write H3 prompts) put it first and
  // the part that differs last, so providers that cache a repeated start of a request (DeepSeek, Gemini, OpenAI…)
  // charge less for it and answer sooner. Off = the order used before.
  aiCaching: boolean;
};

export const DEFAULT_APP_SETTINGS: AppSettings = { aiCaching: true };

const file = () => path.join(process.cwd(), "data", "app-settings.json");

function clean(raw: unknown, base: AppSettings): AppSettings {
  const data = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof AppSettings, unknown>>;
  return { aiCaching: typeof data.aiCaching === "boolean" ? data.aiCaching : base.aiCaching };
}

export async function readAppSettings(): Promise<AppSettings> {
  try {
    return clean(JSON.parse(await readFile(file(), "utf8")), DEFAULT_APP_SETTINGS);
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

// Changes only the switches named in `raw`.
export async function writeAppSettings(raw: unknown): Promise<AppSettings> {
  const next = clean(raw, await readAppSettings());
  await mkdir(path.dirname(file()), { recursive: true });
  await writeFile(file(), JSON.stringify(next, null, 2));
  return next;
}
