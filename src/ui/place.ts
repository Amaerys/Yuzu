// 2.8: where you were, kept across a reload. The tab, how far each tab was scrolled, and the Library's deck, search, filter
// and order. A reload (the app's own update does one), a refresh on the Deck or the phone taking the app out of memory used
// to land on Today at the top every time. Kept for six hours, like an unfinished session: after a night away Yuzu opens on
// Today as before. Nothing here is synced; it is about this device's screen.
const KEY = "yuzu-place"; const MAX_AGE = 6 * 3600e3;
export const TABS = ["today", "library", "read", "progress", "settings"] as const;
export type PlaceTab = (typeof TABS)[number];
export interface LibPlace { view: string; path: string; query?: string; only?: string | null; sort?: string; showCards?: boolean }
export interface Place { at: number; tab?: PlaceTab; scroll?: Partial<Record<PlaceTab, number>>; lib?: LibPlace }

let mem: Place | null = null;
const fresh = (): Place => ({ at: Date.now() });
function clean(x: unknown, now: number): Place {
  if (!x || typeof x !== "object") return fresh(); const p = x as Record<string, unknown>;
  if (typeof p.at !== "number" || !(now - p.at < MAX_AGE) || p.at > now + 60000) return fresh();
  const out: Place = { at: p.at };
  if (typeof p.tab === "string" && (TABS as readonly string[]).includes(p.tab)) out.tab = p.tab as PlaceTab;
  if (p.scroll && typeof p.scroll === "object") { const s: Partial<Record<PlaceTab, number>> = {}; for (const t of TABS) { const y = (p.scroll as Record<string, unknown>)[t]; if (typeof y === "number" && Number.isFinite(y) && y > 0 && y < 5e6) s[t] = Math.round(y); } out.scroll = s; }
  const l = p.lib as Record<string, unknown> | undefined;
  if (l && typeof l === "object" && typeof l.view === "string" && typeof l.path === "string" && l.path.length < 2000) out.lib = { view: l.view, path: l.path, query: typeof l.query === "string" ? l.query.slice(0, 200) : undefined, only: typeof l.only === "string" ? l.only : null, sort: typeof l.sort === "string" ? l.sort : undefined, showCards: l.showCards === true };
  return out;
}
/** The place kept on this device (an empty one when there is none, it is too old or it cannot be read). */
export function loadPlace(now = Date.now()): Place {
  if (mem) return mem;
  try { const raw = localStorage.getItem(KEY); mem = raw ? clean(JSON.parse(raw), now) : fresh(); } catch { mem = fresh(); }
  return mem;
}
let writeTimer: ReturnType<typeof setTimeout> | null = null;
function write() { writeTimer = null; if (!mem) return; try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch { /* a full or closed storage: the place is a nicety */ } }
/** Change part of the place. Written a moment later (scrolling calls this often); `now` writes at once (the page is going away). */
export function savePlace(patch: Partial<Omit<Place, "at">>, now = false) {
  mem = { ...loadPlace(), ...patch, at: Date.now() };
  if (now) { if (writeTimer) clearTimeout(writeTimer); write(); } else if (!writeTimer) writeTimer = setTimeout(write, 400);
}
export function keepScroll(tab: PlaceTab, y: number, now = false) { const p = loadPlace(); const s = { ...(p.scroll ?? {}) }; if (y > 0) s[tab] = Math.round(y); else delete s[tab]; savePlace({ scroll: s }, now); }
/** Forget it (a crash on a restored screen must not come back on every reload; a deep link starts clean). */
export function clearPlace() { mem = fresh(); if (writeTimer) { clearTimeout(writeTimer); writeTimer = null; } try { localStorage.removeItem(KEY); } catch { /* fine */ } }
/** For tests. */
export function _resetPlace() { mem = null; if (writeTimer) { clearTimeout(writeTimer); writeTimer = null; } }

let busy = 0, busyUntil = 0; let running = 0;
/** True while a tab is being put back where it was: the scroll events of that are not the user's. */
export function scrollBusy(): boolean { return running > 0 || Date.now() < busyUntil; }
/** Scroll the window to where this tab was. The lists fill in a moment after the tab shows, so it tries again until the page is
 *  long enough (or two seconds have passed), and gives up as soon as the user scrolls or touches the page themselves. */
export function restoreScroll(tab: PlaceTab): () => void {
  const y = loadPlace().scroll?.[tab] ?? 0; if (typeof window === "undefined") return () => {};
  if (!y) { busyUntil = Date.now() + 150; try { window.scrollTo(0, 0); } catch { /* fine */ } return () => {}; }
  let dead = false; const t0 = Date.now(); let timer: ReturnType<typeof setTimeout> | null = null; const me = ++busy; running++;
  const stop = () => { if (dead) return; dead = true; running--; if (busy === me) busyUntil = Date.now() + 150; /* (the scroll event of the last jump is still to come) */ if (timer) clearTimeout(timer); window.removeEventListener("wheel", stop); window.removeEventListener("touchstart", stop); window.removeEventListener("keydown", stop); window.removeEventListener("pointerdown", stop); };
  const go = () => {
    if (dead) return; const max = Math.max(0, (document.documentElement?.scrollHeight ?? 0) - window.innerHeight);
    try { window.scrollTo(0, Math.min(y, max)); } catch { /* fine */ }
    if (max >= y || Date.now() - t0 > 2000) { stop(); return; }
    timer = setTimeout(go, 120);
  };
  window.addEventListener("wheel", stop, { passive: true }); window.addEventListener("touchstart", stop, { passive: true }); window.addEventListener("keydown", stop); window.addEventListener("pointerdown", stop, { passive: true }); // (a drag on the scroll bar or a tap is the user's too)
  timer = setTimeout(go, 0);
  return stop;
}
