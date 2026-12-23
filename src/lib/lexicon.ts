// Your own dictionary (1.9.0): every word your vocab cards teach, so a word tapped on any German card shows the meaning
// you learned it with. Sources: Yuzu Vocab notes (Word, Plural → Meaning), and two-sided notes in language decks whose
// word side is short (a field named German/Deutsch/Wort… against English/Meaning/Bedeutung…, or Front/Back both ways).
// Built only when first needed and kept until a note changes. Words are matched without articles, case or umlaut
// differences, and a few common German endings ("Hunden" finds "Hund", "geht" finds "gehen").
import type { Note, Notetype } from "./model";
import { plainField, VOCAB_NT } from "./typed";

export interface Entry { nid: string; word: string; meaning: string; deck: string; vocab: boolean; /** 2.5: from a word list written on a card (a story page's "Neue Wörter"), not from a word card of its own */ gloss?: boolean; /** 2.5: from the very card that is open */ here?: boolean }
export type Lexicon = Map<string, Entry[]>;

const ARTICLES = /^(der|die|das|den|dem|des|ein|eine|einen|einem|einer|eines|sich|zu|to|the|a|an|le|la|les|l'|el|los|las|un|une)\s+/i;
/** The key a word is filed under: lower case, umlauts folded, no article, nothing after a comma or bracket ("der Hund, -e" → "hund"). */
export function normWord(s: string): string {
  let t = (s ?? "").replace(/[(\[,;/|].*$/s, "").trim().toLowerCase();
  for (let k = 0; k < 2; k++) t = t.replace(ARTICLES, "");
  return t.replace(/ä/g, "a").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ß/g, "ss").replace(/[^\p{L}\p{N}\s'-]/gu, "").replace(/\s+/g, " ").trim();
}
const ENDINGS = ["ten", "test", "tet", "en", "em", "er", "es", "st", "et", "te", "n", "s", "e", "t"];
/** The keys to try for a word as it appears in a sentence, most likely first. */
export function candidates(word: string): string[] {
  const n = normWord(word); if (!n) return [];
  const out = [n];
  const add = (b: string) => { if (b.length >= 3) for (const x of [b, b + "en", b + "n", b + "e"]) if (!out.includes(x)) out.push(x); };
  for (const e of ENDINGS) if (n.endsWith(e) && n.length - e.length >= 3) add(n.slice(0, -e.length));
  if (n.startsWith("ge") && n.length > 5) { const p = n.slice(2); add(p.replace(/(t|en)$/, "")); }
  // 2.5: a separable verb met in the middle of a sentence: "zurückgeholt" and "zurückzuholen" find "zurückholen"
  for (const pre of SEPARABLE) if (n.startsWith(pre) && n.length > pre.length + 4) {
    const rest = n.slice(pre.length);
    if (rest.startsWith("ge")) add(pre + rest.slice(2).replace(/(t|en)$/, ""));
    else if (rest.startsWith("zu")) add(pre + rest.slice(2).replace(/(en|n)$/, ""));
  }
  return out;
}

/** The prefixes German verbs split off ("Er holt den Schatten zurück"), umlauts folded as in `normWord`. Longest first. */
export const SEPARABLE = ["zusammen", "zuruck", "weiter", "vorbei", "herein", "heraus", "hinein", "hinaus", "nieder", "wieder", "durch", "empor", "nach", "fest", "fort", "her", "hin", "los", "weg", "vor", "aus", "auf", "ein", "mit", "bei", "ab", "an", "um", "zu"];
/**
 * 2.5: the word lists a deck writes on its own cards, e.g. under a story page:
 *   <b>der Brunnen</b> <span class="en">· fountain, well</span>
 * A bold word, then an "en" span with its meaning. Nothing else on a card is read as a meaning.
 */
const GLOSS = /<b\b[^>]*>([^<]{1,60})<\/b>\s*<span\b[^>]*\bclass\s*=\s*(?:"[^"]*\ben\b[^"]*"|'[^']*\ben\b[^']*')[^>]*>\s*·\s*([^<]{1,160})<\/span>/gi;
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const unent = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => e[0] === "#" ? (() => { const c = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : m; })() : ENT[e.toLowerCase()] ?? m).replace(/\s+/g, " ").trim();
/** A bold "Ärzte →" or "Rule 3:" before an English line is an explanation, not a word with its meaning. */
const NOT_A_WORD = /[→←=:\d<>]/;
export function glossPairs(html: string): { word: string; meaning: string }[] {
  if (!html || !html.includes("</b>") || !/class\s*=\s*["'][^"']*\ben\b/.test(html)) return [];
  const out: { word: string; meaning: string }[] = [];
  for (const m of html.matchAll(GLOSS)) { const word = unent(m[1]), meaning = unent(m[2]); if (word && meaning && /\p{L}/u.test(word) && !NOT_A_WORD.test(word.replace(/\([^)]*\)/g, ""))) out.push({ word, meaning }); }
  return out;
}
/**
 * 2.5: what the open card's own word list says about a tapped word. Looser than the dictionary, because the list was written for
 * this very text: "reist" finds "weiterreisen" when the page glosses it (the verb's stem, its prefix elsewhere in the sentence),
 * and a tapped prefix ("weiter", "zurück") finds the one glossed verb that starts with it.
 */
export function ownGloss(fields: string[], word: string, nid: string, deck: string, sentence?: string): Entry[] { return ownGlossFrom(cardGloss(fields), word, nid, deck, sentence); }
/** Every pair of the card's own word lists, each word once. */
export function cardGloss(fields: string[]): { word: string; meaning: string }[] {
  const pairs: { word: string; meaning: string }[] = []; for (const f of fields) for (const p of glossPairs(f)) if (!pairs.some((x) => x.word === p.word)) pairs.push(p);
  return pairs;
}
export function ownGlossFrom(pairs: { word: string; meaning: string }[], word: string, nid: string, deck: string, sentence?: string): Entry[] {
  // The two looser rules need the sentence the word stands in: "kommt … an" is ankommen, "kommt aus Berlin" is not, and "an"
  // is the verb's prefix only where it closes the clause ("Der Zug kommt an."), not in "an der Tür".
  const words = sentence ? sentence.split(/[^\p{L}]+/u).filter(Boolean).map((w) => normWord(w)) : [];
  const clauseEnd = (w: string) => !!sentence && new RegExp("(^|[^\\p{L}])" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*([.,;:!?…]|$)", "u").test(sentence);
  if (!pairs.length) return [];
  const cands = candidates(word); if (!cands.length) return [];
  const keyed = pairs.map((p) => ({ p, k: normWord(p.word) })).filter((x) => x.k);
  const entry = (p: { word: string; meaning: string }): Entry => ({ nid, word: p.word, meaning: p.meaning, deck, vocab: false, gloss: true, here: true });
  for (const c of cands) { const hit = keyed.filter((x) => x.k === c); if (hit.length) return hit.map((x) => entry(x.p)); }
  // the stem of a split verb: a glossed verb that is one known prefix plus a form of the tapped word
  for (const c of cands) { if (c.length < 4) continue; const hit = keyed.filter((x) => x.k.endsWith(c) && SEPARABLE.includes(x.k.slice(0, x.k.length - c.length)) && words.includes(x.k.slice(0, x.k.length - c.length))); if (hit.length) return hit.map((x) => entry(x.p)); }
  // the prefix itself, when exactly one glossed verb on the card starts with it
  const n = cands[0]; if (SEPARABLE.includes(n) && clauseEnd(word)) { const hit = keyed.filter((x) => x.k.startsWith(n) && x.k.length > n.length + 3 && /(en|ern|eln)$/.test(x.k)); if (hit.length === 1) return [entry(hit[0].p)]; }
  return [];
}

const WORD_FIELD = /^(german|deutsch|de|wort|word|vokabel|ausdruck|expression|french|français|spanish|español|target)$/i;
const MEANING_FIELD = /^(english|en|meaning|bedeutung|translation|übersetzung|ubersetzung|definition|englisch)$/i;
const short = (s: string, words = 4, chars = 40) => !!s && s.length <= chars && s.split(" ").length <= words;

/**
 * Build the dictionary. `langOf(nid)`: the language of the deck a note's cards are in (null: not a language deck), so
 * medical two-sided cards never turn into "meanings". `deckOf(nid)`: where the note lives, shown with the meaning.
 */
export function buildLexicon(notes: Iterable<Note>, notetype: (id: string) => Notetype | undefined, langOf: (nid: string) => string | null, deckOf: (nid: string) => string): Lexicon {
  const lex: Lexicon = new Map(); for (const n of notes) addToLexicon(lex, n, notetype, langOf, deckOf); return lex;
}
/** File one note's word(s) (the dictionary can be built a slice at a time, see Store.warmLexicon). */
export function addToLexicon(lex: Lexicon, n: Note, notetype: (id: string) => Notetype | undefined, langOf: (nid: string) => string | null, deckOf: (nid: string) => string): void {
  const put = (key: string, e: Entry) => {
    if (!key || key.length < 2) return; const l = lex.get(key); if (!l) { lex.set(key, [e]); return; }
    if (l.some((x) => x.nid === e.nid && !!x.gloss === !!e.gloss)) return; // (a note's word-list line and its own word are two entries)
    if (l.length < 6) { l.push(e); return; }
    // full: a word of your own still gets in, in place of the last line taken from a word list (2.5: lists never push word cards out)
    if (!e.gloss) { for (let i = l.length - 1; i >= 0; i--) if (l[i].gloss) { l[i] = e; return; } }
  };
  {
    const nt = notetype(n.ntid); if (!nt) return;
    // 2.5: the word lists written on this card (a story page's "Neue Wörter", "Im Satz"), whatever kind of card it is: each
    // meaning once, and after the word cards when a tapped word is looked up
    if (nt.id !== VOCAB_NT && langOf(n.id)) for (const f of n.fields) for (const g of glossPairs(f)) { const k = normWord(g.word); if (!k || k.length < 2 || k.includes(" ")) continue; const l = lex.get(k); if (l?.some((x) => x.meaning === g.meaning)) continue; put(k, { nid: n.id, word: g.word, meaning: g.meaning, deck: deckOf(n.id), vocab: false, gloss: true }); }
    if (nt.kind === "cloze") return;
    const fv = (i: number) => (i >= 0 ? plainField(n.fields[i] ?? "") : "");
    if (nt.id === VOCAB_NT) {
      const at = (name: string) => nt.fields.indexOf(name);
      const word = fv(at("Word")), meaning = fv(at("Meaning")), art = fv(at("Article")), pl = fv(at("Plural"));
      if (!word || !meaning) return;
      const e: Entry = { nid: n.id, word: [art, word].filter(Boolean).join(" "), meaning, deck: deckOf(n.id), vocab: true };
      put(normWord(word), e); if (pl) put(normWord(pl.replace(/^-/, word)), e);
      return;
    }
    if (n.fields.length < 2 || !langOf(n.id)) return;
    const names = nt.fields.map((x) => x.trim());
    let wi = names.findIndex((x) => WORD_FIELD.test(x)), mi = names.findIndex((x) => MEANING_FIELD.test(x));
    const named = wi >= 0 && mi >= 0 && wi !== mi;
    if (!named) { wi = 0; mi = 1; }
    const a = fv(wi), b = fv(mi); if (!a || !b) return;
    const deck = deckOf(n.id);
    if (short(a) && b.length <= 120) { const k = normWord(a); if (k.split(" ").length === 1 || named) put(k, { nid: n.id, word: a, meaning: b, deck, vocab: false }); }
    // Front/Back with no names: either side may be the foreign one, so the short back finds the front too
    if (!named && short(b) && a.length <= 120) { const k = normWord(b); if (k.split(" ").length === 1) put(k, { nid: n.id, word: b, meaning: a, deck, vocab: false }); }
  }
}

/** The best entries for a tapped word: exact before an ending taken off, vocab cards first, then cards from `near` (the deck you're in). */
export function lookup(lex: Lexicon, word: string, opts: { near?: string; not?: string } = {}): Entry[] {
  const top = (p: string) => p.split("::").slice(0, 2).join("::");
  for (const k of candidates(word)) {
    const l = (lex.get(k) ?? []).filter((e) => e.nid !== opts.not);
    if (!l.length) continue;
    return [...l].sort((x, y) => Number(y.vocab) - Number(x.vocab) || Number(!!x.gloss) - Number(!!y.gloss) || Number(!!opts.near && top(y.deck) === top(opts.near)) - Number(!!opts.near && top(x.deck) === top(opts.near)) || x.meaning.length - y.meaning.length);
  }
  return [];
}
