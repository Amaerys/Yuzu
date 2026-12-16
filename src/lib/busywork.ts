// Long jobs that must not be cut off (an import, adding media): while one runs, nothing reloads this tab. An update
// someone pressed (here or in another tab), another tab asking to take over, and closing the tab all wait for it.
let running = 0; let waiting: (() => void)[] = [];
const listeners = new Set<() => void>();

/** True while a job that must finish is running in this tab. */
export function isBusy(): boolean { return running > 0; }

/** Call when such a job starts; call the returned function once when it ends (it is safe to call twice). */
export function busyStart(): () => void {
  running++; tell(); let done = false;
  return () => { if (done) return; done = true; running = Math.max(0, running - 1); tell(); if (!running) { const w = waiting; waiting = []; for (const f of w) { try { f(); } catch { /* next */ } } } };
}

/** Run a job with the guard on. */
export async function holdReloads<T>(job: () => Promise<T>): Promise<T> { const end = busyStart(); try { return await job(); } finally { end(); } }

/** Run now when nothing is busy, otherwise as soon as the running jobs end. */
export function whenIdle(f: () => void): void { if (!running) f(); else waiting.push(f); }

/** For the UI: told whenever a job starts or ends. */
export function onBusyChange(f: () => void): () => void { listeners.add(f); return () => { listeners.delete(f); }; }
function tell() { for (const f of listeners) { try { f(); } catch { /* fine */ } } }

if (typeof window !== "undefined") {
  // Closing the tab or reloading by hand mid-import: the browser asks first.
  window.addEventListener("beforeunload", (e) => { if (running) { e.preventDefault(); e.returnValue = ""; } });
}
