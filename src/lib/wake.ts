// Keep the screen on during long jobs (media import, big syncs). Re-acquired when the tab becomes visible again.
let sentinel: any = null; let wanted = 0; let asking: Promise<void> | null = null;
// 2.1: one request at a time. Two jobs starting together (or a job starting as the tab comes back) used to ask twice; the first
// lock was then forgotten, never released, and the screen stayed on after the work had ended.
function grab(): Promise<void> {
  if (asking) return asking;
  try { if (!(wanted > 0 && !sentinel && document.visibilityState === "visible")) return Promise.resolve(); } catch { return Promise.resolve(); }
  asking = (async () => {
    try {
      const s = await (navigator as any).wakeLock?.request("screen"); if (!s) return;
      if (wanted > 0) { sentinel = s; s.addEventListener?.("release", () => { if (sentinel === s) sentinel = null; }); }
      else { try { await s.release(); } catch { /* gone */ } }
    } catch { /* not allowed right now */ } finally { asking = null; }
  })();
  return asking;
}
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { void grab(); });
export async function holdAwake<T>(job: () => Promise<T>): Promise<T> {
  wanted++; await grab();
  try { return await job(); }
  finally { wanted--; if (wanted === 0 && sentinel) { const s = sentinel; sentinel = null; try { await s.release(); } catch { /* gone */ } } }
}
