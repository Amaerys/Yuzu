// 2.6: the reading texts that live in decks. Anything under a "Lesesaal" (reading room) shelf is a text: told line by line in gap
// cards, or a whole page on one card. listDeckTexts() finds them by their deck names alone, so they show whatever the deck options
// above them say. (Until 2.5 the Read tab only listed decks marked "ordered" and hid everything inside a deck set as a story: with
// the whole language deck set as one story, every short story in it disappeared behind a single tile.)
import { store } from "../lib/store";
import { lineText, fillClozes } from "../lib/line";
import { deckLang, comparePaths, compareLines } from "../lib/deckopts";
import { htmlText } from "../lib/htmltext";
import { MCQ_ID, parseOptions } from "../lib/mcq";
import { VOCAB_NT, plainField } from "../lib/typed";
import type { Note } from "../lib/model";
import { countOf, intoParas, pairUp, sentences, type Chapter, type Quiz, type RText, type Sent } from "./rtext";

export interface DeckText { root: string; title: string; group: string; level?: string; /** about how many words it has */ words: number; chapters: { deck: string; title: string }[] }
export const ROOM = /^(Lesesaal|Leseraum|Reading room)$/i;
/** Folders beside a story that hold its drills, not its text. */
const NOT_TEXT = /(^|\s)(Wörter|Wortschatz|Vokabeln|Wendungen|Grammatik|Fragen|Übungen|Diktate?|Hinweise)(\s|$|:)/i;
const seg = (p: string) => p.split("::");
/** "05 · Vor dem Gesetz" → "Vor dem Gesetz"; "17 Wohnungsanzeigen" → "Wohnungsanzeigen". */
export const cleanTitle = (s: string) => s.replace(/^\d{1,3}\s*[·.:–-]?\s+/, "").trim() || s;

/** The level the cards themselves carry (a tag like "…::stufe::B1"): the one most of a text's cards have. */
function levelIn(ids: string[]): string | undefined {
  const n = new Map<string, number>(); for (const id of ids) for (const t of store.notes.get(id)?.tags ?? []) { const m = /::(?:stufe|level)::([ABC][12])$/.exec(t); if (m) n.set(m[1], (n.get(m[1]) ?? 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
}
let cache: { v: number; list: DeckText[]; notes: Map<string, string[]> } | null = null;
function scan() {
  if (cache && cache.v === store.structureVersion) return cache;
  const notes = new Map<string, string[]>(); const seen = new Map<string, boolean>(); const had = new Set<string>();
  for (const c of store.cards.values()) {
    let ok = seen.get(c.source); if (ok === undefined) { ok = seg(c.source).slice(0, -1).some((s) => ROOM.test(s)); seen.set(c.source, ok); } if (!ok) continue;
    const k = c.source + "|" + c.nid; if (had.has(k)) continue; had.add(k);
    const a = notes.get(c.source); if (a) a.push(c.nid); else notes.set(c.source, [c.nid]);
  }
  const lines = [...notes.keys()].filter((d) => !NOT_TEXT.test(" " + seg(d).pop()!) && notes.get(d)!.some((id) => readable(store.notes.get(id)))).sort(comparePaths);
  // a text = the folder its pieces share: "Kafka · Betrachtung (1912)" with 18 pieces is one book; a deck of its own is a book of one
  const books = new Map<string, DeckText>();
  for (const deck of lines) {
    const s = seg(deck); const room = s.findIndex((x) => ROOM.test(x)); const rel = s.slice(room + 1); if (!rel.length) continue;
    // Lesesaal::Erzählungen::<book>[::<piece>[::<part>]] or Lesesaal::<collection>::<piece>
    const shelfed = /^(Erzählungen|Stories|Geschichten|Romane|Bücher)$/i.test(rel[0]) && rel.length > 1; const at = room + 1 + (shelfed ? 1 : 0);
    const root = s.slice(0, at + 1).join("::"); const piece = s.slice(at + 1);
    let b = books.get(root); if (!b) { b = { root, title: cleanTitle(s[at]), group: shelfed ? rel[0] : "", level: /\b([ABC][12])\b/.exec(s[at])?.[1] ?? levelIn(notes.get(deck)!), words: 0, chapters: [] }; books.set(root, b); }
    for (const id of notes.get(deck)!) { const n = store.notes.get(id); if (readable(n)) b.words += Math.round(bare(n!.fields[gapAt(n!)].replace(/^\s*<div\b[^>]*>[\s\S]*?<\/div>/i, "")).replace(/\s+/g, " ").length / 6.2); }
    b.chapters.push({ deck, title: piece.length ? cleanTitle(piece[0]) : b.title });
  }
  for (const b of books.values()) b.chapters.forEach((c, i) => { const twin = b.chapters.filter((x) => x.title === c.title); if (twin.length > 1) c.title += ` (${twin.indexOf(b.chapters[i]) + 1})`; });
  return (cache = { v: store.structureVersion, list: [...books.values()], notes });
}
export const listDeckTexts = (): DeckText[] => scan().list;
/** The decks whose cards are shown as reading texts here (the old story list leaves them out). */
export const inRoom = (deck: string) => seg(deck).slice(0, -1).some((s) => ROOM.test(s)) || ROOM.test(seg(deck).pop()!);

const COUNTED = /(Zeile|Blatt|Vers|Seite|Line|Page)\s+\d+\s*\/\s*\d+/; // the running head of a line of a text ("Zeile 3/15"); grammar cards beside it have none
const drill = (n: Note) => n.fields.slice(0, 2).some((f) => f.includes("data-yuzu=")) || /Bilden Sie|Hören Sie zu|Sprechen Sie|Schreiben Sie/.test(n.fields[0]);
const bare = (html: string) => html.replace(/<[^>]+>|\[(?:tts|sound):[^\]]*\]/g, " ");
/** The field with the gap: the first one on our own cards; a later one on cards from elsewhere ("id | sentence | English | sound"). */
const gapAt = (n: Note) => Math.max(0, n.fields.findIndex((f) => /\{\{c\d/.test(f)));
/** A gap card as a line of the text, with its English. */
function lineOf(n: Note, lang: string): Sent {
  const g = gapAt(n); const nt = store.notetypes.get(n.ntid); if (!g) return { de: lineText(n, nt, { lang }).replace(/\s+/g, " ").trim(), en: lineEnglish(n.fields[1] ?? "") || undefined, nid: n.id };
  return { de: de(fillClozes(n.fields[g])).replace(/\s+/g, " ").trim(), en: text(n.fields[g + 1] ?? "") || undefined, nid: n.id };
}
/** A note that can be a line or a page of a text (looked at without parsing: this runs over a whole shelf). */
function readable(n: Note | undefined): boolean {
  if (!n) return false; const nt = store.notetypes.get(n.ntid); if (!nt || nt.id === MCQ_ID || nt.id === VOCAB_NT) return false;
  if (nt.kind === "cloze") return !drill(n); return !drill(n) && ((bare(n.fields[0]).match(/[.!?…]["“”»)]*\s/g)?.length ?? 0) > 5 || /<p\b[^>]*>[^<]{4,}<\/p>\s*<p\b/.test(n.fields[0])) && !/<svg/i.test(n.fields[0]);
}
const de = (html: string) => htmlText(html.replace(/\[(tts|sound):[^\]]*\]/g, ""), { skipLabels: true, lang: "de" });
const text = (html: string) => htmlText(html.replace(/\[(tts|sound):[^\]]*\]/g, "")).replace(/\s+/g, " ").trim();
/** The English of a line's card: the first block of its back, before "Aus deinem Wortschatz", grammar remarks and the like. */
export function lineEnglish(back: string): string {
  const b = back.replace(/\[(tts|sound):[^\]]*\]/g, "").trim(); const m = /^<(span|p|div)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(b);
  return text(m ? m[2] : b.split(/<(?:br|div|p|span|small|hr)\b/i)[0] || b);
}
/** "<b>das Gesetz</b> <small>law</small>" and "<b>…</b> <span class=en>· …</span>": the word lists written on the cards. */
export function cardWords(html: string): [string, string][] {
  const out: [string, string][] = []; for (const m of html.matchAll(/<b\b[^>]*>([^<]{2,60})<\/b>\s*(?:<small\b[^>]*>|<span\b[^>]*class\s*=\s*["'][^"']*\ben\b[^>]*>\s*·)\s*([^<]{2,160})<\//gi)) { const w = plainField(m[1]).trim(), e = plainField(m[2]).trim(); if (w && e && /\p{L}/u.test(w)) out.push([w, e]); }
  return out;
}
/** A whole text on one card: its paragraphs, each with its English. */
function page(n: Note): Chapter["paras"] {
  const front = n.fields[0]; const back = n.fields[1] ?? "";
  const blocks = [...front.matchAll(/<div\b[^>]*>\s*((?:<p\b[^>]*>[\s\S]*?<\/p>\s*)+)<\/div>/gi)].map((m) => m[1]).filter((b) => !/class\s*=\s*["'][^"']*\ben\b/.test(b));
  const paras: Sent[][] = blocks.length ? blocks.map((b) => [...b.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => ({ de: de(m[1]).replace(/\s+/g, " ").trim(), nid: n.id })).filter((s) => s.de)) : [];
  if (!paras.length) { const body = front.replace(/^\s*<div\b[^>]*>[\s\S]*?<\/div>/i, ""); paras.push(sentences(de(body)).map((x) => ({ de: x, nid: n.id }))); }
  const enPs = [...back.matchAll(/<p\b[^>]*(?:class\s*=\s*["'][^"']*\ben\b[^"']*["']|lang\s*=\s*["']en["'])[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => text(m[1]));
  if (paras.length === enPs.length) return paras.map((p, i) => pairUp(p, enPs[i]));
  const en = enPs.length ? enPs.join(" ") : lineEnglish(back) || text(back); const one = pairUp(paras.flat(), en);
  if (!one.en) { const flatS = one.s; let i = 0; return paras.length > 1 ? paras.map((p) => ({ s: p.map(() => flatS[i++]) })) : intoParas(flatS, 360); }
  return paras.length > 1 ? paras.map((p, i) => ({ s: p, ...(i === paras.length - 1 ? { en: one.en } : {}) })) : [one];
}
function quizOf(n: Note): Quiz | null {
  const opts = parseOptions(n.fields[1] ?? ""); const right = opts.map((o, i) => (o.correct ? i : -1)).filter((i) => i >= 0); if (opts.length < 2 || opts.length > 6 || right.length !== 1) return null;
  const q = de(n.fields[0]).replace(/\s+/g, " ").trim() || text(n.fields[0]); if (!q || q.length > 240) return null;
  // the options in an order of their own (packs often write the right one first), the same each time
  const order = opts.map((_, i) => i).sort((a, b) => mix(n.id, a) - mix(n.id, b));
  return { q, o: order.map((i) => text(opts[i].text)), a: order.indexOf(right[0]), why: text((opts[right[0]] as { why?: string }).why || n.fields[4] || "").slice(0, 400) };
}
const mix = (s: string, k: number) => { let h = 2166136261 ^ (k * 7919); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h ^ (h >>> 13)) >>> 0; };

/** One deck's text as a chapter. */
export function deckChapter(deck: string, title: string): Chapter {
  const s = scan(); const all = (s.notes.get(deck) ?? []).map((id) => store.notes.get(id)).filter((n): n is Note => !!n).sort(compareLines);
  // the word list and the questions may stand in folders beside the text ("1 · Die Wörter", "4 · Fragen zum Text")
  const up = seg(deck).slice(0, -1).join("::"); const beside = [...s.notes].filter(([d]) => d !== deck && seg(d).slice(0, -1).join("::") === up && NOT_TEXT.test(" " + seg(d).pop()!)).flatMap(([, ids]) => ids.map((id) => store.notes.get(id)).filter((n): n is Note => !!n)).sort(compareLines);
  const lang = deckLang(store.settings.deckOpts ?? {}, deck) ?? "de-DE"; const type = (n: Note) => store.notetypes.get(n.ntid);
  const words: [string, string][] = []; const put = (w: string, e: string) => { if (w && e && !words.some(([x]) => x === w)) words.push([w, e]); };
  const quiz: Quiz[] = []; let intro = "";
  for (const n of [...all, ...beside]) { const nt = type(n);
    if (nt?.id === MCQ_ID) { if (quiz.length < 6) { const q = quizOf(n); if (q) quiz.push(q); } }
    else if (nt?.id === VOCAB_NT) { const f = (k: string) => plainField(n.fields[nt.fields.indexOf(k)] ?? ""); put([f("Article"), f("Word")].filter(Boolean).join(" "), f("Meaning")); }
    else for (const [w, e] of cardWords(n.fields[1] ?? "")) put(w, e); }
  const pages = all.filter((n) => type(n)?.kind !== "cloze" && readable(n)); let paras: Chapter["paras"] = [];
  const gaps = all.filter((n) => type(n)?.kind === "cloze" && !drill(n)); const counted = gaps.filter((n) => COUNTED.test(n.fields[0]));
  if (gaps.length >= 3 && counted.length + gaps.length > pages.length * 3 && (counted.length || !pages.length)) {
    const lines = (counted.length ? counted : gaps).map((n) => lineOf(n, lang)).filter((x) => x.de);
    paras = intoParas(lines);
  } else for (const n of pages) paras.push(...page(n));
  if (!paras.length) paras = intoParas(gaps.map((n) => lineOf(n, lang)).filter((x) => x.de));
  const plate = all.find((n) => type(n)?.kind !== "cloze" && /<svg/i.test(n.fields[0])); if (plate) { const m = /<small\b[^>]*>([^<]{8,240})<\/small>/i.exec(plate.fields[1] ?? ""); if (m) intro = plainField(m[1]).replace(/,? Doctor\b/g, ""); }
  return { title, paras, words, quiz, intro: intro || undefined, count: countOf(paras) };
}
export function deckText(t: DeckText): RText {
  const chapters = t.chapters.map((c) => deckChapter(c.deck, t.chapters.length > 1 ? c.title : t.title)).filter((c) => c.count > 0);
  return { id: "s:" + t.root, title: t.title, level: t.level, lang: deckLang(store.settings.deckOpts ?? {}, t.root) ?? "de-DE", chapters, root: t.root };
}
