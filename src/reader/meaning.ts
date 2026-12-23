// 2.6: what a word in a text means, looked up in the nearest place first: the word list written for this chapter, the other chapters
// of the same text, your own word cards, the small dictionary that comes with the library; a long word that none of them knows is
// taken apart ("Gerichtsdiener" = Gericht + Diener). Nothing here needs a connection.
import { candidates, normWord, ownGlossFrom, SEPARABLE, type Entry } from "../lib/lexicon";
import { wordsIn, type RText } from "./rtext";

export interface Meaning { word: string; meaning: string; from: "text" | "cards" | "dictionary" | "parts"; /** a word taken apart */ parts?: { word: string; meaning: string }[] }
export type Pair = [string, string];
interface Key { pair: Pair; /** the words of each form, folded: ["steigt","aus"] */ forms: string[][] }
const fold = (s: string) => wordsIn(s).map((w) => normWord(w)).filter(Boolean);
const SMALL = new Set(["der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "sich", "etwas", "jemanden", "jemandem", "jmdn", "jmdm", "zu"]);
/** "aussteigen (steigt aus)" | "der Zug, Züge" | "rufen (rief, gerufen)" | "zu Hause" → every form it may stand in. */
export function formsOf(entry: string): string[][] {
  const out: string[][] = []; const put = (s: string) => { const f = fold(s).filter((w, _i, a) => a.length === 1 || !SMALL.has(w)); if (f.length && !out.some((x) => x.join(" ") === f.join(" "))) out.push(f); };
  const inside = [...entry.matchAll(/\(([^)]*)\)/g)].flatMap((m) => m[1].split(/[,;/]/)); const base = entry.replace(/\([^)]*\)/g, " ");
  const noun = /^\s*(der|die|das)\s+/i.test(base); const pieces = base.split(/[,;]/); put(pieces[0]);
  for (const p of noun ? pieces.slice(1) : pieces.slice(1)) { const t = p.trim(); if (!t || /^(kein|nur|ohne|Pl|Sg|Singular|Plural)/i.test(t)) continue; if (t.startsWith("-")) { const b = fold(pieces[0]).pop() ?? ""; const e = normWord(t.slice(1)); if (b) out.push([b + e]); } else put(t); }
  for (const x of inside) if (!/^(kein|nur|ohne|Pl|Sg|Singular|Plural|here|hier)/i.test(x.trim())) put(x);
  return out;
}
const cache = new WeakMap<Pair[], Key[]>();
function keys(list: Pair[]): Key[] { let k = cache.get(list); if (!k) { k = list.map((pair) => ({ pair, forms: formsOf(pair[0]) })); cache.set(list, k); } return k; }
/** The entries of a word list that a tapped word belongs to; a phrase or a split verb counts when all of it stands in the sentence. */
export function inList(list: Pair[], word: string, sentence: string): Pair[] {
  const w = normWord(word); if (!w) return []; const here = new Set(fold(sentence)); const ks = keys(list);
  const whole = ks.filter((k) => k.forms.some((f) => f.length > 1 && f.includes(w) && f.every((x) => here.has(x)))); const exact = ks.filter((k) => k.forms.some((f) => f.length === 1 && f[0] === w));
  if (whole.length || exact.length) { const small = SEPARABLE.includes(w) || SMALL.has(w); return [...new Set([...(small ? exact : []), ...whole, ...(small ? [] : exact)])].map((k) => k.pair).slice(0, 3); }
  for (const c of candidates(word).slice(1)) { const hit = ks.filter((k) => k.forms.some((f) => f.length === 1 && f[0] === c)); if (hit.length) return hit.map((k) => k.pair).slice(0, 3); }
  const own = ownGlossFrom(list.map(([a, b]) => ({ word: a.replace(/\([^)]*\)/g, "").replace(/,.*$/, "").trim(), meaning: b })), word, "", "", sentence); return own.map((e) => [e.word, e.meaning] as Pair).slice(0, 3);
}
/** Join sounds between the parts of a German compound. */
const JOIN = ["", "s", "es", "n", "en", "e", "er", "ens"];
export function takeApart(word: string, known: (w: string) => { word: string; meaning: string } | null): { word: string; meaning: string }[] | null {
  const w = normWord(word); if (w.length < 7) return null; let best: { parts: { word: string; meaning: string }[]; score: number } | null = null;
  for (let i = w.length - 3; i >= 3; i--) { const right = known(w.slice(i)); if (!right) continue; const l = w.slice(0, i);
    for (const j of JOIN) { if (j && !l.endsWith(j)) continue; const b = l.slice(0, l.length - j.length); if (b.length < 3) continue; const left = known(b) ?? (b.length > 6 ? null : null); const more = left ? [left] : b.length >= 7 && i > 7 ? takeApart(b, known) : null; if (!more) continue;
      const score = Math.min(b.length, w.length - i) * 10 - more.length * 4 - j.length; if (!best || score > best.score) best = { parts: [...more, right], score }; } }
  return best?.parts ?? null;
}
export interface Sources { cards: (word: string) => Entry[]; dictionary: (key: string) => Pair | null }
export function meanings(text: RText, ch: number, word: string, sentence: string, src: Sources): Meaning[] {
  const as = (from: Meaning["from"]) => ([w, m]: Pair): Meaning => ({ word: w, meaning: m, from });
  const mine = inList(text.chapters[ch]?.words ?? [], word, sentence); if (mine.length) return mine.map(as("text"));
  for (let d = 1; d < Math.min(text.chapters.length, 40); d++) for (const k of [ch - d, ch + d]) { const l = text.chapters[k]?.words; if (!l) continue; const hit = inList(l, word, sentence); if (hit.length) return hit.map(as("text")); }
  const exact = src.dictionary(normWord(word)); if (exact) return [as("dictionary")(exact)];
  const cards = src.cards(word); if (cards.length) { const seen = new Set<string>(); return cards.filter((e) => !seen.has(e.meaning) && seen.add(e.meaning)).slice(0, 3).map((e) => ({ word: e.word, meaning: e.meaning, from: "cards" as const })); }
  for (const c of candidates(word).slice(1)) { const d = src.dictionary(c); if (d) return [as("dictionary")(d)]; }
  const known = (w: string) => { const l = text.chapters[ch]?.words ?? []; const a = keys(l).find((k) => k.forms.some((f) => f.length === 1 && f[0] === w)); if (a) return { word: a.pair[0].replace(/\([^)]*\)|,.*$/g, "").trim(), meaning: a.pair[1] }; const d = src.dictionary(w); if (d) return { word: d[0], meaning: d[1] }; const c = src.cards(w).find((e) => normWord(e.word) === w); return c ? { word: c.word, meaning: c.meaning } : null; };
  const parts = /^\p{Lu}|.{9,}/u.test(word) ? takeApart(word, known) : null; if (parts) return [{ word, meaning: parts.map((p) => p.meaning.split(/[;,(]/)[0].trim()).join(" + "), from: "parts", parts }];
  return [];
}
