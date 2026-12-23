// 2.5: "Back up everything": one zip that holds all of Yuzu, and the way back in.
//
// The file (store-only zip, so any unzip tool opens it):
//   backup.json      what this file is: { app: "yuzu", kind: "backup", contract: 1, ... } (the same first fields in every
//                    Citrus app's backup, so the suite's one backup can list and check them without knowing the app)
//   README.txt       how to put it back, in plain words
//   collection.json  the full backup as before (cards, notes, note types, reviews, settings, hooks…), unchanged
//   extras.json      what the full backup never held: the pack log, captures, the reader's places, this device's look
//   books/index.json and books/<id>   the Read shelf
//   yuzu-media.json  the media mark (so each part is also a Yuzu media file) and m/<name> for every picture and sound
//
// More than ~1.8 GB goes on into "…-part-2.zip" and so on; every part starts with backup.json and can be restored by itself.
import type { ZipInput } from "./zipwrite";

export const EVERYTHING_MANIFEST = "backup.json";
export const EVERYTHING_CONTRACT = 1;
export const PART_BYTES = 1800 * 1048576;
export const PART_FILES = 60000;

export interface EverythingCounts { notes: number; cards: number; reviews: number; media: number; books: number }
export interface EverythingManifest {
  app: "yuzu"; kind: "backup"; contract: number; appVersion: string; format: number; at: number; device: string;
  counts: EverythingCounts; part: number; parts: number;
  files: { collection: string; extras: string; media: string; books: string };
  restore: string;
}

export const RESTORE_STEPS = [
  "Open Yuzu on the device (yuzu.citrusgrove.dev).",
  "Go to Settings, then Sync & backups, then Backups and data.",
  "Press Restore backup and pick the yuzu-everything file (all its parts, if there are several).",
  "Wait for the line that starts with Restored. Your cards, history, settings, pictures, sounds and books are back.",
  "Sign in to Google again in Settings if you sync: the sign-in is never in a backup file.",
];

export function readmeText(m: EverythingManifest): string {
  const d = new Date(m.at);
  return [
    "Yuzu: everything in one file",
    "",
    `Made on ${d.toISOString().slice(0, 10)} by Yuzu ${m.appVersion}${m.device ? ` on ${m.device}` : ""}.`,
    `Inside: ${m.counts.notes} notes, ${m.counts.cards} cards, ${m.counts.reviews} reviews, ${m.counts.media} pictures and sounds, ${m.counts.books} books.`,
    m.parts > 1 ? `This is part ${m.part} of ${m.parts}. Keep all the parts together.` : "",
    "",
    "To put it back:",
    ...RESTORE_STEPS.map((s, i) => `${i + 1}. ${s}`),
    "",
    "Restoring merges: nothing on the device is deleted, and the later change of each card wins.",
    "No password, sign-in or key is in this file.",
    "",
    "What is what: collection.json = cards, history and settings · m/ = pictures and sounds · books/ = the Read shelf · extras.json = small things (imported packs, captures, reading places).",
    "",
  ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
}

export interface Entry extends ZipInput { size: number }

/** Split the entries into parts under the size and file limits. `head` (the manifest, the readme, the media mark) opens every part. */
export function planParts(body: Entry[], headSize: number, headFiles: number, limit = PART_BYTES, maxFiles = PART_FILES): Entry[][] {
  const parts: Entry[][] = []; let cur: Entry[] = [], size = headSize;
  for (const e of body) {
    if (cur.length && (size + e.size + 512 > limit || cur.length + headFiles >= maxFiles)) { parts.push(cur); cur = []; size = headSize; }
    cur.push(e); size += e.size + 160;
  }
  if (cur.length || !parts.length) parts.push(cur);
  return parts;
}

/** Read and check backup.json. Throws with words for the screen. */
export function parseManifest(text: string): EverythingManifest {
  let m: any; try { m = JSON.parse(text); } catch { throw new Error("This file's backup.json can't be read"); }
  if (!m || typeof m !== "object" || m.app !== "yuzu" || m.kind !== "backup") throw new Error("This is not a Yuzu backup file");
  if (!(Number(m.contract) >= 1)) throw new Error("This is not a Yuzu backup file");
  if (Number(m.contract) > EVERYTHING_CONTRACT) throw new Error("This backup was made by a newer Yuzu. Update Yuzu on this device first, then restore it.");
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0); const c = m.counts && typeof m.counts === "object" ? m.counts : {};
  const s = (v: unknown, d: string) => (typeof v === "string" && v && v.length < 200 ? v : d); const f = m.files && typeof m.files === "object" ? m.files : {};
  return {
    app: "yuzu", kind: "backup", contract: n(m.contract), appVersion: s(m.appVersion, "?"), format: n(m.format), at: n(m.at), device: s(m.device, ""),
    counts: { notes: n(c.notes), cards: n(c.cards), reviews: n(c.reviews), media: n(c.media), books: n(c.books) }, part: Math.max(1, n(m.part)), parts: Math.max(1, n(m.parts)),
    files: { collection: s(f.collection, "collection.json"), extras: s(f.extras, "extras.json"), media: s(f.media, "m/"), books: s(f.books, "books/") },
    restore: s(m.restore, ""),
  };
}

/** A name from the zip that is safe to use as a media or book name (no folders, no dots-only, not huge). */
export function safeName(name: string): string | null {
  if (!name || name.length > 240 || name.includes("/") || name.includes("\\") || name === "." || name === ".." || name.includes("\0")) return null;
  return name;
}
