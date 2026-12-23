// What the reader remembers travels with the settings sync (1.13): where each book was left, its highlights and notes,
// and the saved words. Every entry has its own change time, so a page turned on the phone and a highlight made on the
// tablet both survive; something removed on one device is removed on the others. Book files stay on each device (the
// same file added on two devices has the same id, so everything matches up).
import { store } from "../lib/store";
import { stampOf } from "../lib/settingsync";
import { loadLocal, saveLocal, type Mark, type Place } from "./books";

const KEEP_PLACES = 600, /* 2.6: was 80; a library of texts and finished chapters needs more, and each is about 100 characters */ KEEP_MARKS = 400, KEEP_WORDS = 400;
type MarkEntry = { sec: number; text: string; note?: string; at: number };
type WordEntry = { s: string; from: string; at: number };

/** Take what is newer on the other devices. True when something changed here. */
export function pullPlaces(): boolean {
  const st = store.settings; const local = loadLocal(); let changed = false;
  const places = { ...local.places };
  for (const [id, r] of Object.entries(st.reader ?? {})) { if (!r || typeof r !== "object" || typeof r.at !== "number" || typeof r.sec !== "number" || typeof r.frac !== "number" || typeof r.pct !== "number") continue; const l = places[id]; if (!l || r.at > l.at + 1000) { places[id] = r as Place; changed = true; } }
  const marks: Record<string, Mark[]> = {}; for (const [b, list] of Object.entries(local.marks)) marks[b] = [...list];
  for (const [key, r0] of Object.entries(st.readerMarks ?? {})) {
    const i = key.lastIndexOf("|"); if (i < 1) continue; const book = key.slice(0, i), id = key.slice(i + 1); const list = marks[book] ?? (marks[book] = []); const at = list.findIndex((m) => m.id === id); const r = r0 as MarkEntry | null;
    if (r === null) { if (at >= 0) { list.splice(at, 1); changed = true; } continue; }
    if (!r || typeof r !== "object" || typeof r.text !== "string" || typeof r.sec !== "number" || typeof r.at !== "number") continue; // not a highlight
    if ((local.gone[key] ?? 0) >= r.at) continue; // taken away here after that
    if (at < 0) { list.push({ id, sec: r.sec, text: r.text, note: r.note, at: r.at }); changed = true; }
    else if (r.at > list[at].at) { list[at] = { id, sec: r.sec, text: r.text, note: r.note, at: r.at }; changed = true; }
  }
  let words = [...local.words];
  for (const [w, r0] of Object.entries(st.readerWords ?? {})) { const r = r0 as WordEntry | null; const at = words.findIndex((x) => x.w === w);
    // 2.1: a word saved here AFTER it was cleared stays (it used to be taken away again at the next sync, for good)
    if (r === null) { if (at >= 0 && words[at].at <= stampOf(st, "readerWords." + w)) { words.splice(at, 1); changed = true; } continue; }
    if (!r || typeof r !== "object" || typeof r.at !== "number") continue;
    if ((local.gone["w|" + w] ?? 0) >= r.at) continue;
    if (at < 0) { words.push({ w, s: String(r.s ?? ""), from: String(r.from ?? ""), at: r.at }); changed = true; } }
  if (changed) { for (const list of Object.values(marks)) list.sort((a, b) => a.sec - b.sec || a.at - b.at); words = words.sort((a, b) => a.at - b.at); saveLocal({ places, marks, words }); }
  return changed;
}
/** Hand this device's newer entries to the sync (when a book closes and when the app goes to the background). */
export async function pushPlaces(): Promise<void> {
  if (!store.loaded) return; const st = store.settings; const local = loadLocal(); const patch: Record<string, unknown> = {};
  { const remote = st.reader ?? {}; const next: Record<string, Place | null> = { ...(remote as Record<string, Place | null>) }; let ch = false;
    for (const [id, l] of Object.entries(local.places)) { const r = remote[id]; if (!r || l.at > r.at + 1000) { next[id] = { sec: l.sec, frac: Math.round(l.frac * 1000) / 1000, pct: Math.round(l.pct * 10) / 10, at: l.at, title: l.title?.slice(0, 120) }; ch = true; } }
    if (ch) { const live = Object.entries(next).filter(([, v]) => v).sort((a, b) => b[1]!.at - a[1]!.at); for (const [id] of live.slice(KEEP_PLACES)) next[id] = null; patch.reader = next; } }
  { const remote = (st.readerMarks ?? {}) as Record<string, MarkEntry | null>; const next = { ...remote }; let ch = false;
    for (const [book, list] of Object.entries(local.marks)) for (const m of list) { const key = book + "|" + m.id; const r = remote[key]; if (r === null) continue; if (!r || m.at > r.at || (m.note ?? "") !== (r.note ?? "")) { next[key] = { sec: m.sec, text: m.text.slice(0, 600), ...(m.note ? { note: m.note.slice(0, 300) } : {}), at: Math.max(m.at, r?.at ?? 0) + (r ? 1 : 0) }; ch = true; } }
    for (const key of Object.keys(local.gone)) if (!key.startsWith("w|") && remote[key]) { next[key] = null; ch = true; }
    if (ch) { const live = Object.entries(next).filter(([, v]) => v).sort((a, b) => b[1]!.at - a[1]!.at); for (const [k] of live.slice(KEEP_MARKS)) delete next[k]; patch.readerMarks = next; } }
  { const remote = (st.readerWords ?? {}) as Record<string, WordEntry | null>; const next = { ...remote }; let ch = false;
    // 2.1: a word saved again after it was cleared goes out over the old removal; a word that is saved now is never sent as removed
    const have = new Set(local.words.map((w) => w.w));
    for (const w of local.words) { const r = remote[w.w]; if (r === undefined || (r === null && w.at > stampOf(st, "readerWords." + w.w))) { next[w.w] = { s: w.s.slice(0, 300), from: w.from.slice(0, 120), at: w.at }; ch = true; } }
    for (const key of Object.keys(local.gone)) if (key.startsWith("w|") && remote[key.slice(2)] && !have.has(key.slice(2))) { next[key.slice(2)] = null; ch = true; }
    if (ch) { const live = Object.entries(next).filter(([, v]) => v).sort((a, b) => b[1]!.at - a[1]!.at); for (const [k] of live.slice(KEEP_WORDS)) delete next[k]; patch.readerWords = next; } }
  if (Object.keys(patch).length) await store.saveSettings(patch as any);
}
