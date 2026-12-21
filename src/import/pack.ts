// Yuzu card packs: small JSON files written by Claude (or by hand) and imported like an Anki file.
//
// {
//   "yuzu_pack": 1,
//   "name": "Hyperkalemia in the ED",
//   "category": "Medicine::Emergency Medicine::Electrolytes",   // where the cards go (deck path)
//   "tags": ["auto::System::Renal", "auto::Specialty::Emergency Medicine"],  // applied to every card
//   "cards": [
//     { "type": "cloze", "text": "First ECG change in hyperkalemia: {{c1::peaked T waves}}", "extra": "optional explanation", "tags": ["step1"] },
//     { "type": "basic", "front": "Antidote for hyperkalemia-induced membrane instability?", "back": "IV calcium gluconate 10%, 10–30 mL", "image": "data:image/png;base64,..." }
//   ]
// }
//
// Decks built in sequence (a story, a course; 1.9.0):
//   "ordered": true            the cards are lines in order: each gets its line number (its position, from 1), new cards of
//                              the deck then come strictly in that order (suggested for the deck, once: Deck options decide)
//   "seqStart": 201            line numbers start here (part 2 of a story continues after part 1); a card's own "seq" wins
//   "prevLine": true           suggest showing the previous line above each card
//   "lang": "de-DE"            the deck's language (reading aloud, word meanings)
//   "style": { "css": "...", "fonts": { "story.woff2": "data:font/woff2;base64,..." } }
//                              the deck's own look, kept once for the whole deck instead of in every card; the CSS names the
//                              fonts by these names (url("story.woff2")). Shown when the deck's look is set to its own.
// A card with an "id" in an ordered pack is never left out as a duplicate: a story may repeat a line ("Ja.").
import { cleanAccept } from "../lib/accept";
import { cleanRead } from "../lib/readonce";
import type { Card, Note, Notetype } from "../lib/model";
import { noteTitle } from "../lib/render";
import { IO_ID, parseMasks, formatMasks, type Mask } from "../lib/occlusion";
import { MCQ_ID, optionsFromPack, formatOptions, valid } from "../lib/mcq";
import { PACK_ORDER, PACK_MATCH, pairsFromPack, pairsValid, formatPairs, formatOrderAnswers, sentenceTiles } from "../lib/games";
import { str, strTags, normCategory, dataUrlOk } from "../lib/coerce";
import { clozeNumbers, fillClozes } from "../lib/cloze";

export const PACK_CLOZE: Notetype = {
  id: "yuzu-cloze", name: "Yuzu Cloze", kind: "cloze",
  css: ".card{font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:20px;line-height:1.45;text-align:left;padding:4px} .extra{margin-top:14px;padding-top:10px;border-top:1px solid #8884;font-size:17px;opacity:.9} img{max-width:100%;border-radius:8px;display:block;margin:10px auto} .src{margin-top:12px;font-size:12px;opacity:.6}",
  fields: ["Text", "Extra", "Image", "Source"],
  templates: [{ name: "Cloze", qfmt: "{{#Image}}{{Image}}{{/Image}}{{cloze:Text}}", afmt: "{{#Image}}{{Image}}{{/Image}}{{cloze:Text}}{{#Extra}}<div class=extra>{{Extra}}</div>{{/Extra}}{{#Source}}<div class=src>{{Source}}</div>{{/Source}}" }],
};
export const PACK_BASIC: Notetype = {
  id: "yuzu-basic", name: "Yuzu Basic", kind: "standard",
  css: PACK_CLOZE.css,
  fields: ["Front", "Back", "Image", "Source"],
  templates: [{ name: "Card 1", qfmt: "{{#Image}}{{Image}}{{/Image}}{{Front}}", afmt: "{{FrontSide}}<hr id=answer>{{Back}}{{#Source}}<div class=src>{{Source}}</div>{{/Source}}" }],
};

export const PACK_MCQ: Notetype = {
  id: MCQ_ID, name: "Yuzu MCQ", kind: "standard",
  css: PACK_CLOZE.css,
  fields: ["Question", "Options", "Image", "Source", "Explanation"],
  templates: [{ name: "Choice", qfmt: "{{#Image}}{{Image}}{{/Image}}{{Question}}", afmt: "{{FrontSide}}<hr id=answer>{{#Explanation}}<div class=extra>{{Explanation}}</div>{{/Explanation}}{{#Source}}<div class=src>{{Source}}</div>{{/Source}}" }],
};

export const PACK_IO: Notetype = {
  id: IO_ID, name: "Yuzu Image Occlusion", kind: "cloze",
  css: PACK_CLOZE.css + " .io{position:relative;display:block;margin:6px auto;line-height:0} .io img{display:block;width:100%;height:auto;border-radius:8px} .io-box{position:absolute;box-sizing:border-box;border:2px dashed #8888} .io-hide{background:#f08a24;border:2px solid #b8600c;border-radius:4px} .io-open{border:3px solid #7fa34a;background:#7fa34a22;border-radius:4px} .io-ans{margin-top:10px;line-height:1.4;font-weight:600}",
  fields: ["Title", "Masks", "Image", "Source", "Extra"],
  templates: [{ name: "Occlusion", qfmt: "{{Title}}", afmt: "{{Title}}" }],
};

export const VOCAB_ID = "yuzu-vocab";
/** German (or any language) vocabulary: two cards, word → meaning and meaning → word. Audio: a recording when the pack has one, else the device says the word. */
export const PACK_VOCAB: Notetype = {
  id: VOCAB_ID, name: "Yuzu Vocab", kind: "standard",
  css: PACK_CLOZE.css + " .vw{font-size:1.5em;font-weight:700;line-height:1.3} .va{opacity:.7;font-weight:600;margin-right:.25em} .vpl{opacity:.7;font-size:.8em;margin-top:2px} .vex{margin-top:10px;font-style:italic;opacity:.85} .vm{font-size:1.25em;font-weight:600}",
  fields: ["Word", "Meaning", "Audio", "Source", "Article", "Plural", "Example", "Lang"],
  templates: [
    { name: "Word → meaning", qfmt: "<div class=vw>{{#Article}}<span class=va>{{Article}}</span>{{/Article}}{{Word}}</div>{{Audio}}", afmt: "{{FrontSide}}<hr id=answer><div class=vm>{{Meaning}}</div>{{#Plural}}<div class=vpl>Plural: {{Plural}}</div>{{/Plural}}{{#Example}}<div class=vex>{{Example}}</div>{{/Example}}{{#Source}}<div class=src>{{Source}}</div>{{/Source}}" },
    { name: "Meaning → word", qfmt: "<div class=vm>{{Meaning}}</div>", afmt: "{{FrontSide}}<hr id=answer><div class=vw>{{#Article}}<span class=va>{{Article}}</span>{{/Article}}{{Word}}</div>{{Audio}}{{#Plural}}<div class=vpl>Plural: {{Plural}}</div>{{/Plural}}{{#Example}}<div class=vex>{{Example}}</div>{{/Example}}" },
  ],
};

// Revisions: give a card a stable "id" (unique within the pack) and re-importing a later version updates
// that note in place, keeping its review history. "replaces" names an existing note id to update instead
// (used to revise cards imported before they had ids).
export interface PackCard { id?: string; /** 2.0: other right answers, and a read-once page */ accept?: unknown; read?: unknown; /** comes right after this line of a story (a note id, or a card id of this pack): a scene mid-chapter */ place?: string; /** this card's new cards wait until that card of the pack (by id) or note (by note id) has been started */ after?: string; /** other cards of this pack (by id) or notes (by note id) this card rests on: a missed case step brings them forward */ links?: string[]; /** where the fact comes from and when it was last checked: { src: "ERC 2025", checked: "2026-12", region: "UK" } */ meta?: { src?: string; checked?: string; region?: string }; seq?: number; replaces?: string; source?: string; type?: "cloze" | "basic" | "mcq" | "occlusion" | "vocab" | "order" | "match"; /** order: the right sentence (or several accepted ones) */ sentence?: string | string[]; /** order: extra tiles that do not belong */ decoys?: string[]; /** match: [["left","right"], …] */ pairs?: unknown; masks?: Mask[]; word?: string; meaning?: string; article?: string; plural?: string; example?: string; audio?: string; lang?: string; question?: string; options?: unknown; answer?: number | string; explanation?: string; text?: string; extra?: string; front?: string; back?: string; image?: string; tags?: string[]; category?: string }
export interface Pack { yuzu_pack: 1; id?: string; name?: string; source?: string; category?: string; tags?: string[]; cards: PackCard[];
  ordered?: boolean; seqStart?: number; prevLine?: boolean; lang?: string; style?: { css?: string; fonts?: Record<string, string> } }
/** What a pack says about its deck as a whole: its look, and options it suggests (applied only where the deck has none). */
export interface PackDeck { path: string; style?: { css: string }; hints: { ordered?: boolean; prevLine?: boolean; lang?: string }; /** 2.1: where the language goes when the pack names no deck of its own (the deck its cards share) */ langPath?: string }
const FONT_EXT: Record<string, string> = { "font/woff2": "woff2", "font/woff": "woff", "application/font-woff": "woff", "application/font-woff2": "woff2", "font/ttf": "ttf", "font/otf": "otf", "application/x-font-ttf": "ttf", "font/sfnt": "ttf" };
export const PACK_FONT_MAX = 2 * 1024 * 1024; const PACK_FONTS_MAX = 8; const PACK_CSS_MAX = 64 * 1024;
/** A pack font's stored name ("_" first: kept by media clean-up even though no card names it), or null when unusable. */
export function packFontName(dataUrl: unknown): string | null {
  if (typeof dataUrl !== "string") return null;
  const m = /^data:([a-z]+\/[a-z0-9.+-]+)(;[^,]*)?,/i.exec(dataUrl.slice(0, 200)); if (!m) return null;
  const ext = FONT_EXT[m[1].toLowerCase()]; if (!ext) return null;
  const body = dataUrl.length - m[0].length; if ((/;base64$/i.test(m[2] ?? "") ? body * 0.75 : body) > PACK_FONT_MAX) return null;
  return `_font-${hash(dataUrl)}.${ext}`;
}


// 2.1: a note remembers what its text was before the first time it was edited by hand in Yuzu (a short hash, set by the card
// editor). A pack that still says exactly that leaves the edit alone on a re-import; a pack whose text has moved on (a real
// revision) replaces it as before. Declared here (not in the pack file format: nothing a deck file says changes).

/** The short hash a note keeps of its fields as they were before a hand edit. */
export function fieldsBase(fields: string[]): string { return hash(fields.map((f) => f ?? "").join("\x1f")); }
export function hash(s: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const ch = s.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

export function normalizeText(s: string): string {
  return fillClozes(s).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}
function shingles(s: string): Set<string> { const w = s.split(" "); return new Set(w.length > 1 ? w.slice(1).map((x, i) => w[i] + " " + x) : w); }

const MEDIA_EXT: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpeg", "image/jpg": "jpeg", "image/pjpeg": "jpeg", "image/gif": "gif", "image/webp": "webp", "image/avif": "avif",
  "image/svg+xml": "svg", "image/bmp": "bmp", "image/heic": "heic", "image/heif": "heif",
  "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/ogg": "ogg", "audio/opus": "opus", "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav",
  "audio/webm": "webm", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac", "audio/flac": "flac",
};
/** Largest picture or recording a pack may carry, decoded (a phone photo fits; a runaway base64 blob does not). */
export const PACK_MEDIA_MAX = 10 * 1024 * 1024;
/** A pack's data: URL → a short stored file name (hash + known extension), or null when it is not a known image/sound type or too big. */
export function packMediaName(dataUrl: unknown, kind: "image" | "audio"): string | null {
  if (typeof dataUrl !== "string") return null;
  const m = /^data:([a-z]+\/[a-z0-9.+-]+)(;[^,]*)?,/i.exec(dataUrl.slice(0, 200));
  if (!m) return null;
  const mime = m[1].toLowerCase(); const ext = MEDIA_EXT[mime];
  if (!ext || !mime.startsWith(kind + "/")) return null;
  const body = dataUrl.length - m[0].length; const bytes = /;base64$/i.test(m[2] ?? "") ? body * 0.75 : body;
  if (bytes > PACK_MEDIA_MAX) return null;
  return `pack-${hash(dataUrl)}.${ext}`;
}

/** Why a card of a pack was not added (counted and worded in the result instead of being called a duplicate). */
export type InvalidReason = "notCard" | "text" | "mcqAnswer" | "mcqOpts" | "orderAnswer" | "matchPairs" | "ioMasks" | "ioImage" | "vocab" | "gap" | "dupId" | "replaces";
const REASONS: Record<InvalidReason, [string, string]> = {
  notCard: ["entry was not a card", "entries were not cards"],
  text: ["card had no text", "cards had no text"],
  mcqAnswer: ["MCQ had no correct answer", "MCQs had no correct answer"],
  mcqOpts: ["MCQ had fewer than 2 options", "MCQs had fewer than 2 options"],
  orderAnswer: ["sentence card had no sentence of two or more words", "sentence cards had no sentence of two or more words"],
  matchPairs: ["pairs card needs 2 to 8 pairs with no repeats", "pairs cards need 2 to 8 pairs with no repeats"],
  ioMasks: ["picture card had no boxes", "picture cards had no boxes"],
  ioImage: ["picture card had no readable picture", "picture cards had no readable picture"],
  vocab: ["word had no meaning", "words had no meaning"],
  gap: ["cloze had no gap like {{c1::…}}", "clozes had no gap like {{c1::…}}"],
  dupId: ["card repeated an id used earlier in the pack", "cards repeated an id used earlier in the pack"],
  replaces: ["card tried to replace a note that isn't from a pack", "cards tried to replace a note that isn't from a pack"],
};
export interface PackResult {
  notetypes: Notetype[]; notes: Note[]; cards: Card[]; media: { name: string; dataUrl: string }[];
  /** Every card not added for any reason (duplicates + deleted + invalid); kept for older callers. */
  skipped: number;
  /** Already in the collection. */ duplicates: number;
  /** The user deleted these notes (tombstone); not brought back unless asked. */ deleted: number; deletedIds: string[];
  /** Broken cards, with the reason, by position in the pack. */ invalid: { index: number; reason: InvalidReason }[];
  /** Notes already in the collection that had no cards (an interrupted import): their cards are made again. */ repaired: string[];
  /** Things dropped from cards that were still added ("1 picture could not be read"). */ warnings: string[];
  similar: number; updated: string[]; unchanged: number; mediaRejected?: number;
  /** Notes already here whose line number changed (a line was put in before them): moved, nothing else touched. */ reordered: string[];
  /** The deck's look and suggested options, when the pack has any. */ deck?: PackDeck;
}
export interface PackOptions {
  /** The collection's tombstones: notes the user deleted stay deleted. */ tombstones?: Record<string, number>;
  /** Bring deleted notes back anyway. */ restoreDeleted?: boolean;
  /** Does this existing note have any cards? (no = repair it) */ hasCards?: (nid: string) => boolean;
  /** 2.1: an index of the existing notes kept from an earlier call (`existing` is then not read). */ index?: PackIndex;
}
const TYPES = new Set(["cloze", "basic", "mcq", "occlusion", "vocab", "order", "match"]);
const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const countOf = plural;


const normCache = new WeakMap<Note, { fields: string[]; mod: number; t: string; two: string; sh: Set<string> }>();
/** 2.1: what a pack is compared against (every note's cleaned text and word groups). Building it over a large collection takes
 *  about a second, and it used to be built again for every pack of a file and for every card added in the editor; the store now
 *  keeps one and brings it up to date after each import (updatePackIndex). parsePack only reads it. */
export interface PackIndex { byId: Map<string, Note>; normOf: Map<string, string>; exact: Map<string, string>; index: Map<string, Set<string>>; texts: Map<string, Set<string>> }
function normKey(n: Note) {
  // The cleaned text of a note is kept with the note object until the note changes: a file of 47 packs otherwise
  // cleans every note of the collection 47 times (15 s for 3,000 cards; now about 2 s).
  let k = normCache.get(n); if (!k || k.fields !== n.fields || k.mod !== n.modified) { const t0 = normalizeText(n.fields.map(str).join(" ")); k = { fields: n.fields, mod: n.modified, t: t0, two: normalizeText(n.fields.slice(0, 2).map(str).join(" ")), sh: shingles(t0) }; normCache.set(n, k); }
  return k;
}
function indexAdd(x: PackIndex, n: Note) {
  const k = normKey(n);
  if (!x.exact.has(k.t)) x.exact.set(k.t, n.id); x.byId.set(n.id, n); x.normOf.set(n.id, k.two);
  x.texts.set(n.id, k.sh);
  for (const s of k.sh) (x.index.get(s) ?? x.index.set(s, new Set()).get(s)!).add(n.id);
}
export function buildPackIndex(existing: Iterable<Note>): PackIndex {
  const x: PackIndex = { byId: new Map(), normOf: new Map(), exact: new Map(), index: new Map(), texts: new Map() };
  for (const n of existing) indexAdd(x, n);
  return x;
}
/** Bring a kept index up to date with the notes an import just wrote (in the order they were written). New notes are added the
 *  way a fresh build would add them (they come last); a note whose text is the same only gets its new object. False = a note's
 *  text changed, so the index has to be built again. */
export function updatePackIndex(x: PackIndex, written: Note[]): boolean {
  for (const n of written) {
    const old = x.byId.get(n.id);
    if (!old) { indexAdd(x, n); continue; }
    const a = normKey(old).t, k = normKey(n); if (a !== k.t) return false;
    x.byId.set(n.id, n); x.normOf.set(n.id, k.two);
  }
  return true;
}
export function parsePack(json: unknown, existing: Iterable<Note>, now = Date.now(), opts: PackOptions = {}): PackResult {
  const p = json as Pack;
  if (!p || typeof p !== "object" || p.yuzu_pack !== 1 || !Array.isArray(p.cards)) throw new Error("Not a Yuzu card pack (expected { yuzu_pack: 1, cards: [...] })");
  const tomb = opts.tombstones ?? {}; const hasCards = opts.hasCards ?? (() => true);
  // 2.1: the collection's index is only read (it may be the store's kept one); what this pack adds goes in maps of its own.
  const idx = opts.index ?? buildPackIndex(existing); const byId: ReadonlyMap<string, Note> = idx.byId; const normOf: ReadonlyMap<string, string> = idx.normOf;
  const exact2 = new Map<string, string>(); const index2 = new Map<string, Set<string>>(); const texts2 = new Map<string, Set<string>>();
  const exact = { get: (t: string) => idx.exact.get(t) ?? exact2.get(t), has: (t: string) => idx.exact.has(t) || exact2.has(t), set: (t: string, id: string) => { exact2.set(t, id); } };
  const texts = { get: (id: string) => texts2.get(id) ?? idx.texts.get(id), set: (id: string, sh: Set<string>) => { texts2.set(id, sh); } };
  const notes: Note[] = []; const cards: Card[] = []; const media: PackResult["media"] = [];
  let duplicates = 0, deleted = 0, similar = 0, unchanged = 0, badImages = 0, badAudio = 0, mediaRejected = 0, keptEdits = 0;
  const updated: string[] = []; const invalid: PackResult["invalid"] = []; const repaired: string[] = []; const deletedIds: string[] = [];
  const seenIds = new Set<string>(); const madeHere = new Set<string>();
  const packKey = str(p.id) || str(p.name) || "pack";
  const base = normCategory(p.category, "Medicine::Inbox");
  const packTags = strTags(p.tags); const packLang = str((p as any).lang);
  const isDeleted = (id: string) => tomb["n:" + id] !== undefined && !byId.has(id) && !opts.restoreDeleted;
  // Ids this pack gives its own cards: a card with an id is never a "duplicate" or "similar" to another line of the same pack.
  const packIds = new Set<string>(); for (const c of p.cards) { const x = c && typeof c === "object" ? str((c as PackCard).id).trim() : ""; if (x) packIds.add("p" + hash(packKey + "#" + x)); }
  const ordered = p.ordered === true; const seqStart = typeof p.seqStart === "number" && Number.isFinite(p.seqStart) ? p.seqStart : null;
  const seqOf = (c: PackCard, i: number): number | undefined => (typeof c.seq === "number" && Number.isFinite(c.seq) ? c.seq : seqStart !== null ? seqStart + i : ordered ? i + 1 : undefined);
  const reordered: string[] = []; const placedAfter = new Map<string, number>(); const madeNotes = new Map<string, Note>();
  // 2.1: the decks this pack's cards name themselves (for the language of a pack that names no deck of its own)
  const cardCats = new Set<string>(); let uncategorised = 0;
  p.cards.forEach((raw, i) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) { invalid.push({ index: i, reason: "notCard" }); return; }
    const c = raw as PackCard;
    const text = str(c.text), extra = str(c.extra), front = str(c.front), back = str(c.back), question = str(c.question), word = str(c.word), meaning = str(c.meaning) || back;
    const cid = str(c.id).trim(), replaces = str(c.replaces).trim(), image = str(c.image), audio = str(c.audio);
    const type = TYPES.has(c.type as string) ? c.type! : (text ? "cloze" : c.options ? "mcq" : c.masks ? "occlusion" : word ? "vocab" : "basic");
    const nt = type === "order" ? PACK_ORDER : type === "match" ? PACK_MATCH : type === "cloze" ? PACK_CLOZE : type === "mcq" ? PACK_MCQ : type === "occlusion" ? PACK_IO : type === "vocab" ? PACK_VOCAB : PACK_BASIC;
    if (cid && seenIds.has(cid)) { invalid.push({ index: i, reason: "dupId" }); return; }
    let imageField = ""; let imageBad = false;
    if (/^data:/i.test(image)) {
      const name = dataUrlOk(image) ? packMediaName(image, "image") : null;
      if (name) { media.push({ name, dataUrl: image }); imageField = `<img src="${name}">`; }
      else if (dataUrlOk(image)) mediaRejected++; else imageBad = true;
    }
    const src = str(c.source ?? p.source);
    const mopts = type === "mcq" ? optionsFromPack(c.options, c.answer) : [];
    const sentences = type === "order" ? (Array.isArray(c.sentence) ? c.sentence : [c.sentence ?? back]).map((x) => str(x).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()).filter(Boolean) : [];
    const pairs = type === "match" ? pairsFromPack(c.pairs) : [];
    const masks = type === "occlusion" ? parseMasks(formatMasks(Array.isArray(c.masks) ? c.masks.filter((m) => m && typeof m === "object").map((m) => ({ x: +m.x, y: +m.y, w: +m.w, h: +m.h, label: str(m.label) })) : [])) : [];
    let audioField = ""; let audioBad = false; const lang = str(c.lang) || packLang || "de-DE";
    if (type === "vocab") { const say = lang.replace(/^de$/i, "de-DE");
      const aname = /^data:/i.test(audio) && dataUrlOk(audio) ? packMediaName(audio, "audio") : null;
      if (/^data:/i.test(audio) && dataUrlOk(audio) && !aname) mediaRejected++;
      if (aname) { media.push({ name: aname, dataUrl: audio }); audioField = `[sound:${aname}]`; }
      else if (/^[\w.-]+\.(mp3|ogg|wav|m4a|opus)$/i.test(audio)) audioField = `[sound:${audio}]`;
      else { audioBad = /^data:/.test(audio); audioField = `[tts:${say}:${[str(c.article), word].filter(Boolean).join(" ")}]`; } }
    const fields = type === "order" ? [question || front, formatOrderAnswers(sentences), imageField, src, str(c.explanation) || extra, (Array.isArray(c.decoys) ? c.decoys : []).map((w) => str(w).replace(/\|/g, " ").trim()).filter(Boolean).join(" | ")] : type === "match" ? [question || front, formatPairs(pairs), imageField, src, str(c.explanation) || extra] : type === "vocab" ? [word, meaning, audioField, src, str(c.article), str(c.plural), str(c.example), lang] : type === "occlusion" ? [front || question || "Image occlusion", formatMasks(masks), imageField, src, extra] : type === "cloze" ? [text, extra, imageField, src] : type === "mcq" ? [question || front, formatOptions(mopts), imageField, src, str(c.explanation) || extra] : [front, back, imageField, src];
    const bad: InvalidReason | null = type === "order" ? (!fields[0].trim() ? "text" : !sentences.length || sentenceTiles(sentences[0]).length < 2 ? "orderAnswer" : null) : type === "match" ? (!fields[0].trim() ? "text" : !pairsValid(pairs) ? "matchPairs" : null) : type === "mcq" ? (!fields[0].trim() ? "text" : mopts.length < 2 ? "mcqOpts" : !valid(mopts) ? "mcqAnswer" : null)
      : type === "occlusion" ? (!imageField ? "ioImage" : !masks.length ? "ioMasks" : null)
      : !fields[0].trim() ? "text"
      : type === "vocab" && !meaning.trim() ? "vocab"
      : type === "cloze" && !clozeNumbers(text).length ? "gap" : null;
    if (bad) { invalid.push({ index: i, reason: bad }); return; }
    if (cid) seenIds.add(cid);
    const warn = () => { if (imageBad) badImages++; if (audioBad) badAudio++; };
    const norm = normalizeText(fields.slice(0, 2).join(" "));
    let target: string | null = cid ? "p" + hash(packKey + "#" + cid) : null;
    if (replaces && byId.has(replaces)) {
      const old = byId.get(replaces)!;
      // Only a pack's own note (ids "p…") or a note of the same type may be rewritten: an Anki note is changed with curation "edits".
      if (!(old.id.startsWith("p") || old.ntid === nt.id)) { invalid.push({ index: i, reason: "replaces" }); return; }
      target = replaces;
    }
    const prev = target ? byId.get(target) : undefined;
    const cat = normCategory(c.category, base);
    if (str(c.category).trim() && cat !== base) cardCats.add(cat); else uncategorised++;
    // "place": "<note id or card id of this pack>" puts the card right after that line of a story (1.16): a scene in the middle
    // of a chapter instead of at its end. It takes the line's number (a little more), or its place in time when lines have none.
    const placeRaw = str(c.place).trim(); const at = placeRaw ? byId.get(byId.has(placeRaw) ? placeRaw : "p" + hash(packKey + "#" + placeRaw)) ?? madeNotes.get("p" + hash(packKey + "#" + placeRaw)) : undefined;
    const k = at ? (placedAfter.get(at.id) ?? 0) + 1 : 0; if (at) placedAfter.set(at.id, k);
    const seq = at ? (at.seq !== undefined ? at.seq + k / 64 : undefined) : seqOf(c, i); const createdAt = at && at.seq === undefined ? at.created + k : undefined;
    const links = Array.isArray(c.links) ? [...new Set(c.links.map((x) => str(x).trim()).filter(Boolean).slice(0, 12).map((x) => (byId.has(x) ? x : "p" + hash(packKey + "#" + x))))] : [];
    const mraw = c.meta && typeof c.meta === "object" && !Array.isArray(c.meta) ? (c.meta as Record<string, unknown>) : null; const meta: NonNullable<Note["meta"]> = {};
    if (mraw) { if (str(mraw.src).trim()) meta.src = str(mraw.src).trim().slice(0, 200); if (/^\d{4}-\d{2}(-\d{2})?$/.test(str(mraw.checked).trim())) meta.checked = str(mraw.checked).trim(); if (str(mraw.region).trim()) meta.region = str(mraw.region).trim().slice(0, 40); }
    const afterRaw = str(c.after).trim(); const after = afterRaw ? (byId.has(afterRaw) ? afterRaw : "p" + hash(packKey + "#" + afterRaw)) : "";
    // 2.0: other right answers ("accept": { c1: [...], word: [...], meaning: [...] }) and read-once pages ("read": "once" | "recap:30")
    const accept = cleanAccept(c.accept); const read = cleanRead(c.read);
    const withSeq = { ...(seq !== undefined ? { seq } : {}), ...(links.length ? { links } : {}), ...(Object.keys(meta).length ? { meta } : {}), ...(after ? { after } : {}), ...(accept ? { accept } : {}), ...(read ? { read } : {}) };
    const extraSame = (n: Note) => JSON.stringify(n.links ?? []) === JSON.stringify(links) && JSON.stringify(n.meta ?? {}) === JSON.stringify(meta) && (n.after ?? "") === after && JSON.stringify(n.accept ?? null) === JSON.stringify(accept ?? null) && (n.read ?? "") === (read ?? "");
    if (prev) {
      // Revision of a card already in the collection: update in place, keep scheduling.
      const tags = [...new Set([...prev.tags.filter((t) => t !== "needs-review::similar"), ...packTags, ...strTags(c.tags)])];
      // 2.1: the card was edited by hand in Yuzu and the pack still says what it said before that edit: the edit stays.
      const keepMine = prev.editBase !== undefined && prev.editBase === fieldsBase(fields) && !fields.every((f, i) => (prev.fields[i] ?? "") === (f ?? ""));
      if (keepMine) {
        keptEdits++;
        if (tags.length === prev.tags.length && extraSame(prev) && (seq === undefined || prev.seq === seq)) { unchanged++; return; }
        notes.push({ ...prev, tags, modified: Math.max(now + i, prev.modified + 1), ...withSeq }); reordered.push(prev.id); madeHere.add(prev.id); return;
      }
      if (normOf.get(prev.id) === norm && fields.every((f, i) => (prev.fields[i] ?? "") === (f ?? "")) && tags.length === prev.tags.length && extraSame(prev)) {
        if (!hasCards(prev.id) && !madeHere.has(prev.id)) { repaired.push(prev.id); madeHere.add(prev.id); if (seq !== undefined && prev.seq !== seq) notes.push({ ...prev, seq, modified: Math.max(now + i, prev.modified + 1) }); pushCards(prev.id, type, text, masks.length, cat, now + i); warn(); return; }
        if (seq !== undefined && prev.seq !== seq) { notes.push({ ...prev, seq, modified: Math.max(now + i, prev.modified + 1) }); reordered.push(prev.id); madeHere.add(prev.id); return; }
        unchanged++; return;
      }
      { const { editBase: _was, ...rest } = prev; void _was; notes.push({ ...rest, ntid: nt.id, fields, tags, modified: Math.max(now + i, prev.modified + 1), ...withSeq }); }
      updated.push(prev.id); madeHere.add(prev.id); warn();
      pushCards(prev.id, type, text, masks.length, cat, now + i);
      return;
    }
    if (target && isDeleted(target)) { deleted++; deletedIds.push(target); return; }
    const own = (x: string) => !!cid && (madeHere.has(x) || packIds.has(x)); // another line of this same pack
    const lineOfStory = !!cid && seq !== undefined; // an ordered pack's line: kept even when its words repeat elsewhere
    const same = lineOfStory ? undefined : exact.get(norm);
    if (same !== undefined && !own(same)) {
      // Already here. A note left without cards by an interrupted import gets its cards back.
      if (byId.has(same) && !madeHere.has(same) && !hasCards(same)) { repaired.push(same); madeHere.add(same); pushCards(same, type, text, masks.length, cat, now + i); warn(); return; }
      duplicates++; return;
    }
    let id = target ?? "p" + hash(norm + "|" + nt.id);
    if (!target && madeHere.has(id)) id = "p" + hash(norm + "|" + nt.id + "|" + i); // (unreachable without an id; kept safe)
    if (isDeleted(id)) { deleted++; deletedIds.push(id); return; }
    // near-duplicate check against existing notes
    const sh = shingles(norm); const cand = new Map<string, number>();
    if (!lineOfStory && packKey !== "scene-steps") for (const x of sh) { /* a missed step's own card always resembles its case: never flagged */ const ids = idx.index.get(x), ids2 = index2.get(x); const size = (ids?.size ?? 0) + (ids2?.size ?? 0); if (!size || size >= 2000) continue;
      if (ids) for (const id of ids) if (!own(id)) cand.set(id, (cand.get(id) ?? 0) + 1);
      if (ids2) for (const id of ids2) if (!ids?.has(id) && !own(id)) cand.set(id, (cand.get(id) ?? 0) + 1); }
    let isSimilar = false; let similarTo: string | undefined; // the note it resembles, so the pair can be shown side by side
    for (const [id, k] of cand) {
      const other = texts.get(id)!; const j = k / (sh.size + other.size - k); const containment = k / Math.max(1, Math.min(sh.size, other.size));
      if (j >= 0.6 || (containment >= 0.8 && Math.min(sh.size, other.size) >= 4)) { isSimilar = true; similarTo = id; break; }
    }
    const tags = [...new Set([...packTags, ...strTags(c.tags), ...(isSimilar ? ["needs-review::similar"] : [])])];
    const note: Note = { id, ntid: nt.id, guid: id, fields, tags, created: createdAt ?? now + i, modified: now + i, ...withSeq, ...(similarTo && similarTo !== id ? { similarTo } : {}) }; madeNotes.set(id, note);
    notes.push(note); if (!exact.has(norm)) exact.set(norm, id); madeHere.add(id); warn();
    texts.set(id, sh); for (const x of sh) (index2.get(x) ?? index2.set(x, new Set()).get(x)!).add(id);
    if (isSimilar) similar++;
    pushCards(id, type, text, masks.length, cat, now + i);
  });
  function pushCards(id: string, type: string, text: string, nMasks: number, source: string, t: number) {
    for (const ord of packOrds(type, text, nMasks)) {
      cards.push({ id: `${id}-${ord}`, nid: id, ord, state: "new", suspended: false, flag: 0, due: t, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: 0, step: 0, created: t, mod: t, source });
    }
  }
  // The deck's own look and the options it suggests
  let deck: PackDeck | undefined;
  const st = p.style && typeof p.style === "object" && !Array.isArray(p.style) ? p.style : null;
  let css = st && typeof st.css === "string" ? st.css : ""; let fontsBad = 0;
  if (css.length > PACK_CSS_MAX) { css = ""; fontsBad = -1; }
  if (css && st?.fonts && typeof st.fonts === "object") {
    for (const [name, url] of Object.entries(st.fonts).slice(0, PACK_FONTS_MAX)) {
      const stored = dataUrlOk(String(url)) ? packFontName(url) : null; if (!stored) { fontsBad++; continue; }
      media.push({ name: stored, dataUrl: String(url) });
      const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      css = css.replace(new RegExp(`url\\(\\s*(["']?)${esc}\\1\\s*\\)`, "g"), `url("${stored}")`);
    }
  }
  const hints: PackDeck["hints"] = {};
  if (p.ordered === true || seqStart !== null) hints.ordered = true;
  if (typeof p.prevLine === "boolean") hints.prevLine = p.prevLine;
  if (packLang && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(packLang)) hints.lang = packLang;
  // 2.1: a pack with no "category" of its own used to put its language on Medicine::Inbox (the fallback deck), where none of
  // its cards live: the Inbox was then read aloud in German. The language now goes on the deck the pack's cards share, or nowhere.
  let langPath: string | undefined;
  if (hints.lang && !str(p.category).trim()) {
    let shared: string[] | null = null;
    if (!uncategorised) for (const cat of cardCats) { const parts = cat.split("::"); if (!shared) { shared = parts; continue; } let k = 0; while (k < shared.length && k < parts.length && shared[k] === parts[k]) k++; shared = shared.slice(0, k); }
    if (shared && shared.length) langPath = shared.join("::"); else delete hints.lang;
  }
  if (css || Object.keys(hints).length) deck = { path: base, ...(css ? { style: { css } } : {}), hints, ...(langPath ? { langPath } : {}) };
  const warnings: string[] = [];
  if (keptEdits) warnings.push(`${plural(keptEdits, "card")} you edited yourself kept your version`);
  if (fontsBad > 0) warnings.push(`${plural(fontsBad, "font")} could not be read (not woff2, woff, ttf or otf, or over 2 MB)`);
  if (fontsBad < 0) warnings.push("the deck's look was left out (its CSS is over 64 KB)");
  if (badImages) warnings.push(`${plural(badImages, "picture")} could not be read and ${badImages === 1 ? "was" : "were"} left out`);
  if (badAudio) warnings.push(`${plural(badAudio, "recording")} could not be read (the device voice is used instead)`);
  if (mediaRejected) warnings.push(`${mediaRejected} picture${mediaRejected === 1 ? "" : "s"} or sound${mediaRejected === 1 ? "" : "s"} left out (not a known image or sound type, or over ${PACK_MEDIA_MAX / 1048576} MB)`);
  return { notetypes: [PACK_CLOZE, PACK_BASIC, PACK_MCQ, PACK_IO, PACK_VOCAB, PACK_ORDER, PACK_MATCH], notes, cards, media, skipped: duplicates + deleted + invalid.length, duplicates, deleted, deletedIds, invalid, repaired, warnings, similar, updated, unchanged, mediaRejected, reordered, ...(deck ? { deck } : {}) };
}

export function packOrds(type: string, text?: string, masks?: number): number[] {
  if (type === "occlusion") return Array.from({ length: Math.max(1, masks ?? 1) }, (_, i) => i);
  if (type === "vocab") return [0, 1];
  if (type !== "cloze") return [0];
  const o = clozeNumbers(text ?? "").map((n) => n - 1);
  return o.length ? o : [0];
}

/** "2 MCQs had no correct answer, 1 cloze had no gap like {{c1::…}}" */
export function describeInvalid(invalid: { reason: InvalidReason }[]): string {
  const by = new Map<InvalidReason, number>(); for (const x of invalid) by.set(x.reason, (by.get(x.reason) ?? 0) + 1);
  return [...by].map(([k, n]) => `${n.toLocaleString("en-US")} ${REASONS[k][n === 1 ? 0 : 1]}`).join(", ");
}

/** What an import did, counted for callers (the quick-add editor keeps its form when nothing was saved). */
export interface PackSummary {
  /** New notes and the cards they made. */ added: number; addedCards: number;
  updated: number; unchanged: number; repaired: number; repairedCards: number; reordered: number;
  skippedDuplicate: number; skippedDeleted: number; skippedInvalid: number; invalid: { index: number; reason: InvalidReason }[];
  similar: number; warnings: string[]; noteIds: string[]; message: string;
}
export function summarizePack(r: PackResult): PackSummary {
  const upd = new Set(r.updated); const rep = new Set(r.repaired); const moved = new Set(r.reordered ?? []);
  const fresh = r.notes.filter((n) => !upd.has(n.id) && !moved.has(n.id) && !rep.has(n.id)); const freshIds = new Set(fresh.map((n) => n.id));
  const addedCards = r.cards.filter((c) => freshIds.has(c.nid)).length; const repairedCards = r.cards.filter((c) => rep.has(c.nid)).length;
  const s: PackSummary = { added: fresh.length, addedCards, updated: r.updated.length, unchanged: r.unchanged, repaired: r.repaired.length, repairedCards, reordered: (r.reordered ?? []).length, skippedDuplicate: r.duplicates, skippedDeleted: r.deleted, skippedInvalid: r.invalid.length, invalid: r.invalid, similar: r.similar, warnings: r.warnings, noteIds: [...fresh.map((n) => n.id), ...r.updated, ...r.repaired], message: "" };
  s.message = describeSummary(s, fresh.slice(0, 3).map((n) => noteTitle(n)).join(" · "));
  return s;
}
function describeSummary(s: PackSummary, titles: string): string {
  const notesCards = (n: number, c: number) => (n === c ? plural(n, "card") : `${plural(n, "note")} (${plural(c, "card")})`);
  const parts: string[] = [];
  if (s.added) parts.push(`${notesCards(s.added, s.addedCards)} added`);
  if (s.updated) parts.push(`${s.updated.toLocaleString("en-US")} updated (review history kept)`);
  if (s.repaired) parts.push(`${s.repaired.toLocaleString("en-US")} repaired (${plural(s.repairedCards, "missing card")} made again)`);
  if (s.reordered) parts.push(`${s.reordered.toLocaleString("en-US")} moved to ${s.reordered === 1 ? "its" : "their"} new place in the order`);
  const done = parts.length;
  if (s.unchanged) parts.push(`${s.unchanged.toLocaleString("en-US")} unchanged`);
  if (s.skippedDuplicate) parts.push(`${plural(s.skippedDuplicate, "card")} already in your collection`);
  if (s.skippedDeleted) parts.push(`${plural(s.skippedDeleted, "card")} you deleted (left out)`);
  if (s.skippedInvalid) parts.push(`${plural(s.skippedInvalid, "broken card")} left out (${describeInvalid(s.invalid)})`);
  if (s.similar) parts.push(`${s.similar.toLocaleString("en-US")} tagged needs-review::similar`);
  parts.push(...s.warnings);
  if (!done) return `Nothing added — ${parts.length ? parts.join(", ") : "the pack had no cards"}`;
  return parts.join(", ") + (titles ? ` — ${titles}` : "");
}
/** One line for the user (kept for callers that only show text). */
export function describePack(r: PackResult): string { return summarizePack(r).message; }
