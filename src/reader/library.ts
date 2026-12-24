// 2.6: the reading library that comes with Yuzu. The shelf (titles, levels, chapters) is built into the app; the texts themselves are
// a few files beside it, fetched when first needed and then kept on the device in a store of their own (the app's own caches are
// cleared at every update). Opening the Read tab with a connection fetches the ones still missing, so all of it can be read offline.
import data from "./library-index.json";
import type { Chapter, RText } from "./rtext";
import { countOf } from "./rtext";

export type Kind = "everyday" | "hospital" | "mystery" | "classic" | "knowledge" | "letter" | "funny";
export interface LibBook { id: string; title: string; en?: string; level: string; kind: Kind; author?: string; year?: string; adapted?: string; by?: string; source?: string; pack: string; intro?: string; words: number; parts: [string, string | undefined, number][] }
interface RawChapter { t: string; e?: string; i?: string; p: string[][][]; w: [string, string][]; q?: [string, string[], number, string][]; n?: string }
const INDEX = data as unknown as { files: Record<string, string>; books: LibBook[] };
export const library = (): LibBook[] => INDEX.books;
export const libraryBook = (id: string) => INDEX.books.find((b) => b.id === id);
/** The place a library text is remembered under. */
export const libId = (id: string) => "l:" + id;

const STORE = "reading-library"; // (not "yuzu-…": the service worker clears caches with that name at an update)
const url = (pack: string) => `library/${INDEX.files[pack]}`;
const memory = new Map<string, Promise<Record<string, RawChapter[]>>>();
async function fetchPack(pack: string): Promise<Record<string, RawChapter[]>> {
  const u = url(pack); let box: Cache | null = null; try { box = await caches.open(STORE); const hit = await box.match(u); if (hit) return await hit.json(); } catch { /* no storage: read it from the network */ }
  const r = await fetch(u); if (!r.ok) throw new Error(`The text could not be fetched (${r.status})`); const keep = r.clone(); const out = await r.json(); try { await box?.put(u, keep); } catch { /* storage full: it is still read now */ } return out;
}
function pack(name: string) { let p = memory.get(name); if (!p) { p = fetchPack(name); memory.set(name, p); p.catch(() => memory.delete(name)); if (memory.size > 4) memory.delete(memory.keys().next().value!); } return p; }
export async function openLibraryText(id: string): Promise<RText> {
  const b = libraryBook(id); if (!b) throw new Error("This text is not in the library any more");
  let raw: RawChapter[] | undefined; try { raw = (await pack(b.pack))[id]; } catch (e) { throw new Error(typeof navigator !== "undefined" && navigator.onLine === false ? "This text is not on the device yet. Open it once with a connection." : (e as Error).message); }
  if (!raw) throw new Error("This text could not be read");
  const chapters = raw.map((c): Chapter => { const paras = c.p.map((p) => ({ s: p.map(([de, en]) => ({ de, en: en || undefined })) })); return { title: c.t, en: c.e, intro: c.i, paras, words: c.w ?? [], quiz: (c.q ?? []).map(([q, o, a, why]) => ({ q, o, a, why })), note: c.n, count: countOf(paras) }; });
  return { id: libId(id), title: b.title, en: b.en, level: b.level, lang: "de-DE", about: [b.author ? `${b.author}${b.year ? ", " + b.year : ""}` : "", b.adapted ?? "", b.by ? `Übersetzung: ${b.by}` : "", b.source ?? ""].filter(Boolean).join(" · ") || undefined, chapters };
}
/** Fetch what is not on the device yet and drop files of older versions. Quiet: a failure is simply tried again next time. Returns how many files are kept. */
export async function keepLibrary(): Promise<{ have: number; all: number }> {
  const all = Object.keys(INDEX.files); if (!all.length || typeof caches === "undefined") return { have: 0, all: all.length };
  try {
    const box = await caches.open(STORE); const want = new Set(all.map((p) => new URL(url(p), location.href).href)); let have = 0;
    for (const r of await box.keys()) if (!want.has(r.url)) await box.delete(r);
    for (const p of all) { if (await box.match(url(p))) { have++; continue; } if (navigator.onLine === false) continue; try { const r = await fetch(url(p)); if (r.ok) { await box.put(url(p), r); have++; } } catch { /* next time */ } }
    return { have, all: all.length };
  } catch { return { have: 0, all: all.length }; }
}
/** 2.17: short example sentences by base form (dictionary.ts); empty when the library has none. */
export async function loadExamples(): Promise<Record<string, [string, string][]>> { if (!(INDEX.files as Record<string, string>).examples) return {}; return (await fetchPack("examples")) as unknown as Record<string, [string, string][]>; }
/** The word forms file (dictionary.ts); empty when the library has none. */
export async function loadDictionary(): Promise<Record<string, string>> { if (!INDEX.files.words) return {}; return (await fetchPack("words")) as unknown as Record<string, string>; }
