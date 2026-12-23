// The reader's own shelf: books (EPUB, PDF, text, web pages) kept on this device in a small database of their own, so the
// card database and its sync are never touched by a 60 MB textbook. Only the place, highlights and notes travel (settings).
export type BookKind = "epub" | "pdf" | "text" | "html";
export interface Book { id: string; name: string; title: string; kind: BookKind; size: number; added: number; opened: number; blob: Blob }
export type BookInfo = Omit<Book, "blob">;

const DB = "yuzu-reader"; const STORE = "books";
function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: "id" }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then((db) => new Promise<T>((res, rej) => { const t = db.transaction(STORE, mode); const q = fn(t.objectStore(STORE)); t.oncomplete = () => { db.close(); res(q.result); }; t.onerror = () => { db.close(); rej(t.error); };
    /* 2.1: a stopped transaction (storage full, the tab losing the database) used to leave the caller waiting for ever */
    t.onabort = () => { db.close(); rej(t.error ?? new Error("The book could not be saved on this device")); }; }));
}
/** FNV-1a, enough to tell two files apart by name and size. */
export function hashId(s: string): string { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36); }

export function kindOf(name: string, type = ""): BookKind | null {
  const n = name.toLowerCase();
  if (n.endsWith(".epub") || type === "application/epub+zip") return "epub";
  if (n.endsWith(".pdf") || type === "application/pdf") return "pdf";
  if (/\.(html?|xhtml)$/.test(n) || type === "text/html") return "html";
  if (/\.(txt|md|text)$/.test(n) || type.startsWith("text/")) return "text";
  return null;
}
export async function listBooks(): Promise<BookInfo[]> {
  const all = await tx<Book[]>("readonly", (s) => s.getAll());
  return all.map(({ blob: _b, ...info }) => info).sort((a, b) => (b.opened || b.added) - (a.opened || a.added));
}
export const getBook = (id: string) => tx<Book | undefined>("readonly", (s) => s.get(id));
export const removeBook = (id: string) => tx("readwrite", (s) => s.delete(id));
/** 2.5 (restoring a backup): put a whole book on the shelf as it was. */
export const putBook = (book: Book) => tx("readwrite", (s) => s.put(book));
export const BOOK_MIME: Record<BookKind, string> = { epub: "application/epub+zip", pdf: "application/pdf", html: "text/html", text: "text/plain" };
export async function touchBook(id: string, patch: Partial<BookInfo> = {}) { const b = await getBook(id); if (b) await tx("readwrite", (s) => s.put({ ...b, ...patch, opened: Date.now() })); }
/** Add files to the shelf. Returns what was added and the names it could not read. */
export async function addFiles(files: Iterable<File>): Promise<{ added: BookInfo[]; skipped: string[] }> {
  const added: BookInfo[] = [], skipped: string[] = [];
  for (const f of files) {
    const kind = kindOf(f.name, f.type); if (!kind) { skipped.push(f.name); continue; }
    const book: Book = { id: "b" + hashId(f.name + "|" + f.size), name: f.name, title: f.name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " "), kind, size: f.size, added: Date.now(), opened: 0, blob: f };
    await tx("readwrite", (s) => s.put(book)); const { blob: _b, ...info } = book; added.push(info);
  }
  return { added, skipped };
}

// ---- what the reader remembers on this device: places, look, saved words -----------------------------------------------
export interface Place { sec: number; frac: number; pct: number; at: number; title?: string }
export interface Mark { id: string; sec: number; text: string; note?: string; at: number }
export interface Prefs { size: number; lead: number; width: number; font: "serif" | "sans" | "mono" | "card"; paper: "theme" | "sepia" | "white" | "night"; fg?: string; bg?: string; hi?: string; mode: "scroll" | "pages"; tapTurn: boolean; pdfFit: "width" | "page"; pdfInvert: boolean; /** two pages side by side on a wide screen, like an open book */ pdfTwo?: boolean; rate: number; /** 2.6, texts with English: the page, the page with its English, or one line at a time */ view: "page" | "both" | "line"; /** line by line: say each line as it comes */ voice: boolean; /** listening: wait after each sentence so it can be said again */ pause: boolean; /** a tapped word's sentence shows its English at once */ tapEn: boolean }
export const DEFAULT_PREFS: Prefs = { size: 19, lead: 1.6, width: 680, font: "serif", paper: "theme", mode: "scroll", tapTurn: true, pdfFit: "width", pdfInvert: false, pdfTwo: false, rate: 1, view: "page", voice: false, pause: false, tapEn: false };
export interface Local { places: Record<string, Place>; marks: Record<string, Mark[]>; words: { w: string; s: string; from: string; at: number }[]; prefs: Prefs; /** highlights and words removed here, until the other devices know (key → when) */ gone: Record<string, number> }
const KEY = "yuzu-reader";
/** What is in storage, kept only in the shapes the reader can use: a damaged or foreign entry is dropped, never trusted
 *  (another tab, a half-written save, a sync from an older version). */
export function loadLocal(): Local {
  const empty = (): Local => ({ places: {}, marks: {}, words: [], prefs: { ...DEFAULT_PREFS }, gone: {} });
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}"); if (!v || typeof v !== "object" || Array.isArray(v)) return empty();
    const obj = (x: unknown): Record<string, any> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, any>) : {}); const num = (x: unknown) => typeof x === "number" && Number.isFinite(x);
    const out = empty();
    for (const [id, p] of Object.entries(obj(v.places))) if (p && typeof p === "object" && num(p.sec) && num(p.frac) && num(p.pct) && num(p.at)) out.places[id] = { sec: Math.max(0, Math.floor(p.sec)), frac: Math.min(1, Math.max(0, p.frac)), pct: Math.min(100, Math.max(0, p.pct)), at: p.at, title: typeof p.title === "string" ? p.title : undefined };
    for (const [id, list] of Object.entries(obj(v.marks))) if (Array.isArray(list)) { const good = list.filter((m) => m && typeof m === "object" && typeof m.id === "string" && num(m.sec) && typeof m.text === "string" && num(m.at)).map((m) => ({ id: m.id, sec: m.sec, text: m.text, note: typeof m.note === "string" ? m.note : undefined, at: m.at })); if (good.length) out.marks[id] = good; }
    if (Array.isArray(v.words)) out.words = v.words.filter((w: any) => w && typeof w === "object" && typeof w.w === "string" && w.w).map((w: any) => ({ w: w.w, s: typeof w.s === "string" ? w.s : "", from: typeof w.from === "string" ? w.from : "", at: num(w.at) ? w.at : 0 }));
    for (const [k, t] of Object.entries(obj(v.gone))) if (num(t)) out.gone[k] = t as number;
    const pr = obj(v.prefs); out.prefs = prefsFromText(Object.entries(pr).map(([k, x]) => `${k} = ${x}`).join("\n"), { ...DEFAULT_PREFS });
    return out;
  } catch { return empty(); }
}
export function saveLocal(patch: Partial<Local>) { const cur = loadLocal(); try { localStorage.setItem(KEY, JSON.stringify({ ...cur, ...patch })); } catch { /* storage full: the place is simply not remembered */ } }
/** Save a book's highlights; the ones taken away are remembered so the other devices drop them too. */
export function saveMarksFor(id: string, next: Mark[]) { const l = loadLocal(); const gone = { ...l.gone }; const keep = new Set(next.map((m) => m.id)); for (const m of l.marks[id] ?? []) if (!keep.has(m.id)) gone[id + "|" + m.id] = Date.now(); saveLocal({ marks: { ...l.marks, [id]: next }, gone }); }
/** 2.1: add ONE highlight to what is stored now. The reader used to write back the list it had loaded when the book was opened,
 *  so highlights that arrived from another device in the meantime were taken for removed and deleted everywhere. Returns the book's list. */
export function addMarkFor(id: string, mark: Mark): Mark[] { const l = loadLocal(); const next = [...(l.marks[id] ?? []).filter((m) => m.id !== mark.id), mark]; saveLocal({ marks: { ...l.marks, [id]: next } }); return next; }
/** 2.1: take ONE highlight away (remembered, so the other devices drop it too). Returns the book's list. */
export function removeMarkFor(id: string, markId: string): Mark[] { const l = loadLocal(); const next = (l.marks[id] ?? []).filter((m) => m.id !== markId); saveLocal({ marks: { ...l.marks, [id]: next }, gone: { ...l.gone, [id + "|" + markId]: Date.now() } }); return next; }
/** 2.1: save a word. One that was cleared earlier is no longer held back by its old "removed" note. */
export function addWord(w: string, s: string, from: string): void { const l = loadLocal(); const gone = { ...l.gone }; delete gone["w|" + w]; saveLocal({ words: l.words.some((x) => x.w === w) ? l.words : [...l.words, { w, s: s.slice(0, 240), from, at: Date.now() }], gone }); }
export function saveWords(next: Local["words"]) { const l = loadLocal(); const gone = { ...l.gone }; const keep = new Set(next.map((w) => w.w)); for (const w of l.words) if (!keep.has(w.w)) gone["w|" + w.w] = Date.now(); saveLocal({ words: next, gone }); }
/** Reader settings as plain text (Sumatra's "advanced settings" idea): one `name = value` per line, # for comments. */
export function prefsToText(p: Prefs): string {
  const help: Record<string, string> = { size: "text size in px (12-40)", lead: "line spacing (1.2-2.4)", width: "widest text column in px (360-1200)", font: "serif | sans | mono | card", paper: "theme | sepia | white | night", fg: "text colour, e.g. #222222 (empty = from paper)", bg: "page colour", hi: "highlight colour", mode: "scroll | pages", tapTurn: "true: tapping the left or right edge turns the page", pdfFit: "width | page", pdfInvert: "true: PDF pages in dark colours", rate: "listening speed (0.5-1.5)", pdfTwo: "true: two pages side by side on a wide screen (PDF)", view: "page | both | line (German, German with English, one line at a time)", voice: "true: line by line, each line is read aloud", pause: "true: listening waits after each sentence", tapEn: "true: tapping a word also shows its sentence in English" };
  return Object.keys(help).map((k) => `# ${help[k]}\n${k} = ${(p as any)[k] ?? ""}`).join("\n\n") + "\n";
}
export function prefsFromText(text: string, base: Prefs): Prefs {
  const p: any = { ...base };
  for (const line of text.split("\n")) {
    const m = /^\s*([a-zA-Z]+)\s*=\s*(.*?)\s*$/.exec(line); if (!m || line.trim().startsWith("#")) continue; const [, k, v] = m;
    if (k === "size") p.size = clamp(+v, 12, 40, base.size); else if (k === "lead") p.lead = clamp(+v, 1.2, 2.4, base.lead); else if (k === "width") p.width = clamp(+v, 360, 1200, base.width); else if (k === "rate") p.rate = clamp(+v, 0.5, 1.5, base.rate);
    else if (k === "font" && /^(serif|sans|mono|card)$/.test(v)) p.font = v; else if (k === "paper" && /^(theme|sepia|white|night)$/.test(v)) p.paper = v; else if (k === "mode" && /^(scroll|pages)$/.test(v)) p.mode = v; else if (k === "pdfFit" && /^(width|page)$/.test(v)) p.pdfFit = v;
    else if (k === "view" && /^(page|both|line)$/.test(v)) p.view = v;
    else if (k === "tapTurn" || k === "pdfInvert" || k === "pdfTwo" || k === "voice" || k === "pause" || k === "tapEn") p[k] = v === "true"; else if (k === "fg" || k === "bg" || k === "hi") p[k] = /^#[0-9a-fA-F]{3,8}$/.test(v) ? v : undefined;
  }
  return p;
}
const clamp = (v: number, lo: number, hi: number, d: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
