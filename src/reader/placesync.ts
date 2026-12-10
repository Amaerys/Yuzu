// The reader's places travel with the settings sync (1.13): one small entry per book, each with its own change time, so
// a page turned on the phone and another book read on the tablet both survive. Books themselves stay on each device
// (the same file added on two devices has the same id, so its place matches up). Highlights and saved words stay local.
import { store } from "../lib/store";
import { loadLocal, saveLocal, type Place } from "./books";

const KEEP = 80; // the most recently read books

/** Take newer places from the other devices. True when something changed here. */
export function pullPlaces(): boolean {
  const remote = store.settings.reader ?? {}; const local = loadLocal(); let changed = false; const places = { ...local.places };
  for (const [id, r] of Object.entries(remote)) { if (!r || typeof r.at !== "number") continue; const l = places[id]; if (!l || r.at > l.at + 1000) { places[id] = r as Place; changed = true; } }
  if (changed) saveLocal({ places });
  return changed;
}
/** Hand this device's newer places to the sync (called when a book closes and when the app goes to the background). */
export async function pushPlaces(): Promise<void> {
  if (!store.loaded) return; const remote = store.settings.reader ?? {}; const local = loadLocal().places; const next: Record<string, Place | null> = { ...(remote as Record<string, Place | null>) }; let changed = false;
  for (const [id, l] of Object.entries(local)) { const r = remote[id]; if (!r || l.at > r.at + 1000) { next[id] = { sec: l.sec, frac: Math.round(l.frac * 1000) / 1000, pct: Math.round(l.pct * 10) / 10, at: l.at, title: l.title?.slice(0, 120) }; changed = true; } }
  if (!changed) return;
  const live = Object.entries(next).filter(([, v]) => v).sort((a, b) => b[1]!.at - a[1]!.at); for (const [id] of live.slice(KEEP)) next[id] = null;
  await store.saveSettings({ reader: next });
}
