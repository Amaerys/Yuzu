// A tiny speed log (2.0): how long start-up and the step from one card to the next take on this device, kept in memory
// (the newest 200 of each), so a problem report and Settings › Problems can say whether the app feels slow, with numbers.
// No card text, nothing sent anywhere.
const KEEP = 200;
const logs = new Map<string, number[]>();

export function markTime(name: string, ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return;
  const l = logs.get(name) ?? logs.set(name, []).get(name)!; l.push(Math.round(ms)); if (l.length > KEEP) l.splice(0, l.length - KEEP);
}

export interface TimeSum { n: number; median: number; p95: number; max: number }
export function timeSummary(name: string): TimeSum | null {
  const l = logs.get(name); if (!l || !l.length) return null; const s = [...l].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))];
  return { n: s.length, median: at(0.5), p95: at(0.95), max: s[s.length - 1] };
}

/** One line for people: "start-up 770 ms · card to card 31 ms (most under 46 ms, 40 cards)". */
export function speedLine(): string {
  const parts: string[] = []; const load = timeSummary("load"); const step = timeSummary("card");
  if (load) parts.push(`start-up ${load.max} ms`);
  if (step) parts.push(`card to card ${step.median} ms (95% under ${step.p95} ms, ${step.n} card${step.n === 1 ? "" : "s"})`);
  return parts.join(" · ");
}

/** Measures from now until the browser has painted the next frame (two animation frames: the commit, then the paint). */
export function timeToPaint(name: string, from = performance.now()) {
  if (typeof requestAnimationFrame !== "function") { markTime(name, performance.now() - from); return; }
  requestAnimationFrame(() => requestAnimationFrame(() => markTime(name, performance.now() - from)));
}
