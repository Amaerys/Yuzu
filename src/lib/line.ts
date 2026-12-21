// "The line" of a note: the sentence a card is built on, as plain text. Read aloud on the back, and shown as the previous
// line above the next card of a story. A cloze note's line is its text with every gap filled in; a vocab note's is the
// article and the word (and its example when asked); any other note's is the field named after the deck's language
// ("German", "Deutsch", "Satz"…), else its first field.
import { htmlText } from "./htmltext";
import type { Note, Notetype } from "./model";
import { plainField, VOCAB_NT } from "./typed";
import { fillClozes } from "./cloze";
import { orderAnswers } from "./games";
import { findPayloads, KNOWN } from "./engine/payload";
import { MCQ_ID, parseOptions } from "./mcq";
const GAP = /_{2,}|\[(?:\.\.\.|…)\]/g;

export { fillClozes }; // ("{{c1::Hund::animal}}" → "Hund"; lib/cloze.ts)

const LANG_FIELD: Record<string, RegExp> = {
  de: /^(german|deutsch|de|wort|satz|sentence|beispiel|example|word|expression|ausdruck)$/i,
  fr: /^(french|français|fr|mot|phrase|word|sentence|expression)$/i,
  es: /^(spanish|español|es|palabra|frase|word|sentence|expression)$/i,
};
/** A field as plain text; inline formatting goes without leaving a gap ("<b>bellt</b>." → "bellt."). */
const plainIn = (s: string, lang?: string | null) => htmlText(s ?? "", { skipLabels: true, lang }); // a card's own labels and headings aren't part of its line (2.2.1: nor its translations, when the language is known)
const plain = (s: string) => plainIn(s);
/** 2.2.1: the sentence a drill is about: what was dictated or said, the first right rewrite, the text with its mistakes put right.
 *  (The line of such a note used to be the instruction on its front: "Hören Sie zu und schreiben Sie den Satz.") */
function drillLine(note: Note): string {
  if (!note.fields.some((f) => f && f.includes("data-yuzu"))) return "";
  const p = findPayloads(note.fields).find((x) => x.v <= KNOWN[x.kind] && (x.kind === "dictate" || x.kind === "say" || x.kind === "transform" || x.kind === "hunt"));
  const x = p?.data as Record<string, unknown> | null | undefined; if (!p || !x || typeof x !== "object") return "";
  const s = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 1500) : "");
  if (p.kind === "dictate" || p.kind === "say") return s(x.text);
  if (p.kind === "transform") { const a = x.answers ?? x.answer; return s(Array.isArray(a) ? a.find((y) => typeof y === "string" && y.trim()) : a); }
  // find the mistake: each wrong word ("at", or "at#2" for its second place in the text) gives way to its first fix
  const t = s(x.text); const cuts: [number, number, string][] = [];
  for (const e of Array.isArray(x.errors) ? (x.errors as Record<string, unknown>[]).slice(0, 12) : []) {
    const [w, nth0] = s(e?.at).split("#"); const fix = Array.isArray(e?.fix) ? s(e.fix[0]) : s(e?.fix); if (!w || !fix) continue;
    const nth = Math.max(1, Number(nth0) || 1); let seen = 0;
    const re = new RegExp("(^|[^\\p{L}\\p{N}])" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\p{L}\\p{N}])", "gu"); // (no look-behind: older Safari)
    for (let m = re.exec(t); m; m = re.exec(t)) { if (++seen === nth) { const at = m.index + m[1].length; cuts.push([at, at + w.length, fix]); break; } if (m[0].length === 0) re.lastIndex++; }
  }
  let out = t; for (const [from, to, fix] of cuts.sort((p, q) => q[0] - p[0])) out = out.slice(0, from) + fix + out.slice(to); // (from the end: the places before stay where they were)
  return out;
}
const GERMAN = /[äöüßÄÖÜ]|\b(der|die|das|den|dem|des|ein|eine|einen|und|ist|nicht|ich|du|wir|sie|es|mit|auf|zu|im)\b/;
const ANY_LANG = /^(word|sentence|expression|text|phrase|line|zeile)$/i;

export function lineText(note: Note, nt: Notetype | undefined, opts: { lang?: string | null; example?: boolean } = {}): string {
  const L = opts.lang ?? null;
  const f = (name: string) => { const i = nt ? nt.fields.indexOf(name) : -1; return i >= 0 ? plainIn(note.fields[i] ?? "", L) : ""; }; // (2.2.1: a word card's example without its translation)
  const text = (s: string) => plainIn(s, L); // (a field that is all translation has no line in this language: nothing is read in the wrong voice)
  if (nt?.id === VOCAB_NT) {
    const word = [f("Article").replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim(), f("Word")].filter(Boolean).join(" "); // 2.2.1: "die (Pl.) Kenntnisse" is read "die Kenntnisse"
    const ex = opts.example ? f("Example") : "";
    return ex ? `${word}. ${ex}` : word;
  }
  if (nt?.kind === "cloze") return text(fillClozes(note.fields[0] ?? ""));
  const dl = drillLine(note); if (dl) return dl;
  // 2.1: a "build the sentence" note's line is its first accepted sentence (not every accepted order run together, and not the
  // instruction); a "match the pairs" note's is its prompt (not the list of pairs)
  // 2.2.1: a pick-one note's line is its question, never its list of options (for one question in five the "German side" guess below
  // took the Options field: "*Der Puls stolpert … || Irregular at times …" was read out and shown as the line before). With one
  // blank in it ("Im Herbst werden die ___ kürzer.") it is the sentence with the right option in the blank: a whole sentence.
  if (nt?.id === MCQ_ID) { const q = text(note.fields[0] ?? ""); const gaps = q.match(GAP) ?? []; if (gaps.length !== 1) return q;
    const right = parseOptions(note.fields[1] ?? "").filter((o) => o.correct); if (right.length !== 1 || right[0].text.length > 80) return q;
    return q.replace(GAP, /[\p{L}\p{N}]/u.test(right[0].text) ? right[0].text : "").replace(/\s+([.,;:!?])/g, "$1").replace(/\s+/g, " ").trim(); }
  if (nt?.id === "yuzu-order") return plain(orderAnswers(note.fields[1] ?? "")[0] ?? "");
  if (nt?.id === "yuzu-match") return text(note.fields[0] ?? "");
  const re = LANG_FIELD[(opts.lang ?? "").slice(0, 2).toLowerCase()];
  const names = nt?.fields ?? [];
  let i = re ? names.findIndex((n) => re.test(n.trim())) : -1;
  if (i < 0) i = names.findIndex((n) => ANY_LANG.test(n.trim()));
  // Front/Back with no names: for German, the side that reads German (an English → German card says the back)
  if (i < 0 && /^de/i.test(opts.lang ?? "") && names.length >= 2) { const g = [0, 1].map((k) => GERMAN.test(plainIn(note.fields[k] ?? "", L))); if (g[1] && !g[0]) i = 1; }
  if (i < 0 || !plain(note.fields[i] ?? "")) i = 0;
  // 2.2.1: a front that is only a heading (all of it marked "not said") no longer leaves the note without a line: the next field with text is it
  if (!plainIn(note.fields[i] ?? "", L)) { const k = note.fields.findIndex((x, j) => j !== i && j < 2 && !!plainIn(x ?? "", L)); if (k >= 0) i = k; }
  return text(fillClozes(note.fields[i] ?? ""));
}
