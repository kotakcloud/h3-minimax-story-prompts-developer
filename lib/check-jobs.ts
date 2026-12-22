// Post-render checks that are running now, one per take, so POST /api/video/check/cancel can stop one.
// Kept in memory: a server restart ends every check anyway.
const running = new Map<string, AbortController>();

export class CheckCancelled extends Error {
  constructor() {
    super("The check was cancelled.");
    this.name = "CheckCancelled";
  }
}

export function startCheckJob(runId: string): AbortController {
  running.get(runId)?.abort();
  const controller = new AbortController();
  running.set(runId, controller);
  return controller;
}

export function endCheckJob(runId: string, controller: AbortController) {
  if (running.get(runId) === controller) running.delete(runId);
}

export function cancelCheckJob(runId: string): boolean {
  const controller = running.get(runId);
  if (!controller) return false;
  controller.abort();
  running.delete(runId);
  return true;
}

export function throwIfCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new CheckCancelled();
}
