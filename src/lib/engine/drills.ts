// Drills (2.0): small learning games carried by a card, each a general kind that works for any subject.
//   dictate   hear it, type it; marked word by word            (language, medical dictation, numbers and units)
//   transform rewrite it (tense, register, active → passive, units, a refactor)
//   hunt      find the mistake(s), then fix them (a wrong dose, a bug, a false statement)
//   grid      fill the table (conjugations, declensions, drug × dose × route, criteria tables)
//   sequence  put the pieces in order (steps of a procedure, events of a story, execution order)
//   pairs     which did you hear? (minimal pairs, similar drug names, heart sounds by name)
//   produce   write it yourself, then check it against a model and a checklist (SBAR, ECG write-up, a short essay)
//   say       read it aloud; the browser's speech recognition compares it, or you judge it yourself
// Every kind grades from what happened: no misses → Easy, one → Good, more → Hard, more wrong than right or given up → Again.
// This file has no UI and no DOM: it is the part tests can run.
import type { Rating } from "../model";
import { checkTyped, normAnswer, lev, type Expected } from "../typed";

const str = (v: unknown, max = 2000) => (typeof v === "string" ? v.slice(0, max) : "");
const strs = (v: unknown, n = 30, max = 600) => (Array.isArray(v) ? v : typeof v === "string" ? [v] : []).filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.slice(0, max)).slice(0, n);
const lang = (v: unknown) => (typeof v === "string" && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(v) ? v : undefined);

export interface Dictate { text: string; lang?: string; speed?: number; focus: string[]; accept: string[]; en?: string; sound?: string }
export interface Transform { src: string; task: string; answers: string[]; hint?: string; why?: string; lang?: string }
export interface HuntError { at: string; fix: string[]; why?: string }
export interface Hunt { text: string; errors: HuntError[]; en?: string; lang?: string }
export interface Grid { title?: string; cols: string[]; rows: string[]; cells: string[][]; ask: "all" | string[] | { random: number }; accept: Record<string, string[]>; lang?: string; why?: string }
export interface Sequence { task?: string; items: string[]; decoys: string[]; why?: string; lang?: string }
export interface Pairs { sets: string[][]; lang?: string; rounds: number }
export interface Produce { task: string; model: string; check: string[]; lang?: string; send: boolean }
export interface Say { text: string; lang?: string; accept: string[]; en?: string }
export type Drill = { kind: "dictate"; d: Dictate } | { kind: "transform"; d: Transform } | { kind: "hunt"; d: Hunt } | { kind: "grid"; d: Grid } | { kind: "sequence"; d: Sequence } | { kind: "pairs"; d: Pairs } | { kind: "produce"; d: Produce } | { kind: "say"; d: Say };

/** A card's data read into a drill, or null when it can't be played (the card then shows as an ordinary card). */
export function toDrill(kind: string, raw: unknown): Drill | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null; const x = raw as Record<string, unknown>;
  switch (kind) {
    case "dictate": { const text = str(x.text, 600).trim(); if (!text) return null; const sp = Number(x.speed);
      return { kind, d: { text, lang: lang(x.lang), speed: Number.isFinite(sp) && sp > 0 ? Math.max(0.5, Math.min(1.5, sp)) : undefined, focus: strs(x.focus, 20, 80), accept: strs(x.accept, 10), en: str(x.en, 600) || undefined, sound: str(x.sound, 300) || undefined } }; }
    case "transform": { const src = str(x.src, 1000).trim(); const answers = strs(x.answers ?? x.answer, 12); if (!src || !answers.length) return null;
      return { kind, d: { src, task: str(x.task, 200) || "Rewrite it", answers, hint: str(x.hint, 300) || undefined, why: str(x.why, 1500) || undefined, lang: lang(x.lang) } }; }
    case "hunt": { const text = str(x.text, 1500).trim(); if (!text) return null;
      const errors = (Array.isArray(x.errors) ? x.errors : []).filter((e): e is Record<string, unknown> => !!e && typeof e === "object").map((e) => ({ at: str(e.at, 80).trim(), fix: strs(e.fix, 10, 200), why: str(e.why, 800) || undefined })).filter((e) => e.at).slice(0, 12);
      const h: Hunt = { text, errors, en: str(x.en, 800) || undefined, lang: lang(x.lang) }; return huntTargets(h).every((t) => t >= 0) ? { kind, d: h } : null; }
    case "grid": { const cols = strs(x.cols, 8, 60), rows = strs(x.rows, 16, 60); const cells = (Array.isArray(x.cells) ? x.cells : []).slice(0, rows.length).map((r) => (Array.isArray(r) ? r : []).slice(0, cols.length).map((c) => (typeof c === "string" ? c.slice(0, 120) : "")));
      if (!cols.length || !rows.length || cells.length !== rows.length || cells.some((r) => r.length !== cols.length)) return null;
      const a = x.ask; const ask: Grid["ask"] = a === "all" ? "all" : typeof a === "string" && /^random:\d{1,3}$/.test(a) ? { random: Math.max(1, Number(a.slice(7))) } : Array.isArray(a) ? strs(a, 128, 8).filter((k) => /^\d{1,2},\d{1,2}$/.test(k)) : "all";
      const accept: Record<string, string[]> = {}; if (x.accept && typeof x.accept === "object") for (const [k, v] of Object.entries(x.accept as Record<string, unknown>)) if (/^\d{1,2},\d{1,2}$/.test(k)) accept[k] = strs(v, 10, 120);
      return { kind, d: { title: str(x.title, 160) || undefined, cols, rows, cells, ask, accept, lang: lang(x.lang), why: str(x.why, 1500) || undefined } }; }
    case "sequence": { const items = strs(x.items, 12, 400); if (items.length < 2) return null; return { kind, d: { task: str(x.task, 300) || undefined, items, decoys: strs(x.decoys, 6, 400), why: str(x.why, 1500) || undefined, lang: lang(x.lang) } }; }
    case "pairs": { const sets = (Array.isArray(x.sets) ? x.sets : []).map((s) => strs(s, 4, 60)).filter((s) => s.length >= 2).slice(0, 30); if (!sets.length) return null; const r = Number(x.rounds);
      return { kind, d: { sets, lang: lang(x.lang), rounds: Number.isFinite(r) ? Math.max(1, Math.min(10, Math.round(r))) : 4 } }; }
    case "produce": { const task = str(x.task, 800).trim(); if (!task) return null; return { kind, d: { task, model: str(x.model, 3000), check: strs(x.check, 10, 200), lang: lang(x.lang), send: x.send === true } }; }
    case "say": { const text = str(x.text, 400).trim(); if (!text) return null; return { kind, d: { text, lang: lang(x.lang), accept: strs(x.accept, 10, 400), en: str(x.en, 600) || undefined } }; }
  }
  return null;
}

// ------------------------------------------------------------------ the grade
/** No misses → Easy, one → Good, more → Hard; more wrong than right (or given up) → Again. Misses can be halves (a capital letter). */
export function gradeFrom(misses: number, parts = 1): Rating {
  // 2.1: "more wrong than right" is tested before "one slip": the only word of a one-word answer typed wrong used to earn Good
  if (misses <= 0) return 4; if (parts > 0 && misses / parts > 0.5) return 1; if (misses <= 1) return 3; return 2;
}

// ------------------------------------------------------------------ words and the word-by-word check
export interface Tok { text: string; word: boolean }
/** Words and the marks between them, in order (so the text can be shown again with marks). */
export function tokens(text: string): Tok[] {
  const out: Tok[] = []; for (const m of text.normalize("NFC").matchAll(/([\p{L}\p{N}][\p{L}\p{N}'’ʼ´`\-.,]*[\p{L}\p{N}]|[\p{L}\p{N}])|(\s+)|([^\s\p{L}\p{N}]+)/gu)) { // 2.1: an ö typed as o + ¨ is one letter; ´ and ` count as an apostrophe
    if (m[1]) out.push({ text: m[1], word: true }); else if (m[2]) out.push({ text: " ", word: false }); else out.push({ text: m[3], word: false });
  }
  return out;
}
const words = (text: string) => tokens(text).filter((t) => t.word).map((t) => t.text);
const fold = (w: string) => w.toLowerCase().normalize("NFC").replace(/ä/g, "a").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ß/g, "ss").normalize("NFD").replace(/\p{M}/gu, "");
const asc = (w: string) => w.replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/Ä/g, "Ae").replace(/Ö/g, "Oe").replace(/Ü/g, "Ue").replace(/ß/g, "ss");
/** How a typed word stands to the word wanted. */
export type WordMark = "ok" | "case" | "umlaut" | "typo" | "wrong" | "missing" | "extra";
const MISS: Record<WordMark, number> = { ok: 0, case: 0.5, umlaut: 1, typo: 1, wrong: 1, missing: 1, extra: 1 };
function compare(got: string, want: string): WordMark {
  const g = got.normalize("NFC").replace(/[’ʼ´`]/g, "'"), w = want.normalize("NFC").replace(/[’ʼ´`]/g, "'");
  // ae / oe / ue / ss typed for ä / ö / ü / ß is right. 2.1: only that way round. "daß" for "dass", "muß" for "muss" or "Feür" for
  // "Feuer" used to pass as right with nothing marked.
  if (g === w || g === asc(w)) return "ok";
  if (g.toLowerCase() === w.toLowerCase() || g.toLowerCase() === asc(w).toLowerCase()) return "case";
  if (fold(g) === fold(w)) return "umlaut";
  if (w.length >= 4 && lev(fold(g), fold(w)) === 1) return "typo";
  if (/^\d/.test(g) || /^\d/.test(w)) return numberWord(g) === numberWord(w) ? "ok" : "wrong";
  return "wrong";
}
const NUM: Record<string, string> = { null: "0", eins: "1", ein: "1", eine: "1", zwei: "2", drei: "3", vier: "4", "fünf": "5", sechs: "6", sieben: "7", acht: "8", neun: "9", zehn: "10",
  elf: "11", "zwölf": "12", dreizehn: "13", vierzehn: "14", "fünfzehn": "15", sechzehn: "16", siebzehn: "17", achtzehn: "18", neunzehn: "19", zwanzig: "20", "dreißig": "30", vierzig: "40", "fünfzig": "50", sechzig: "60", siebzig: "70", achtzig: "80", neunzig: "90", hundert: "100", tausend: "1000", zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10" };
const numberWord = (w: string) => NUM[w.toLowerCase()] ?? w.replace(",", ".");
export interface DiffPart { mark: WordMark; want?: string; got?: string; focus?: boolean }
export interface WordDiff { parts: DiffPart[]; misses: number; /** words of the target */ total: number }
const COST: Record<WordMark, number> = { ok: 0, case: 0.3, umlaut: 0.4, typo: 0.6, wrong: 1.2, missing: 1, extra: 1 };
/** Lines the typed words up with the wanted ones (a word left out, a word too many, a word misspelt) and marks each. */
export function wordDiff(typed: string, target: string, focus: string[] = []): WordDiff {
  // 2.2.1: a focus entry of several words ("seit wann") marks each of its words (as one string it matched no word and counted for nothing)
  const a = words(typed), b = words(target); const n = a.length, m = b.length; const isFocus = new Set(focus.flatMap((f) => [f, ...words(f)]).map((f) => normAnswer(f)));
  const d: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0)); const how: string[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(""));
  for (let i = 1; i <= n; i++) { d[i][0] = i; how[i][0] = "x"; } for (let j = 1; j <= m; j++) { d[0][j] = j; how[0][j] = "m"; }
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    const sub = d[i - 1][j - 1] + COST[compare(a[i - 1], b[j - 1])], del = d[i - 1][j] + 1, ins = d[i][j - 1] + 1;
    if (sub <= del && sub <= ins) { d[i][j] = sub; how[i][j] = "s"; } else if (ins <= del) { d[i][j] = ins; how[i][j] = "m"; } else { d[i][j] = del; how[i][j] = "x"; }
  }
  const parts: DiffPart[] = []; let i = n, j = m;
  while (i > 0 || j > 0) { const h = how[i][j];
    if (h === "s") { const mark = compare(a[i - 1], b[j - 1]); parts.push({ mark, want: b[j - 1], got: a[i - 1], focus: isFocus.has(normAnswer(b[j - 1])) }); i--; j--; }
    else if (h === "m") { parts.push({ mark: "missing", want: b[j - 1], focus: isFocus.has(normAnswer(b[j - 1])) }); j--; }
    else { parts.push({ mark: "extra", got: a[i - 1] }); i--; } }
  parts.reverse();
  // a small first letter at the start of the sentence is no slip
  const first = parts.find((p) => p.want !== undefined); if (first && first.mark === "case" && first.want === b[0] && first.got && first.got.slice(1) === first.want.slice(1)) first.mark = "ok";
  const misses = parts.reduce((s, p) => s + MISS[p.mark] * (p.focus && p.mark !== "ok" ? 2 : 1), 0);
  return { parts, misses, total: m };
}
/** The closest of several right answers. */
export function bestDiff(typed: string, answers: string[], focus: string[] = []): WordDiff & { answer: string } {
  let best: (WordDiff & { answer: string }) | null = null;
  for (const ans of answers) { const w = wordDiff(typed, ans, focus); if (!best || w.misses < best.misses) best = { ...w, answer: ans }; }
  return best ?? { parts: [], misses: 1, total: 1, answer: "" };
}
// 2.2.1: a rewrite whose whole point is something the word-by-word check forgives: the commas ("Setzen Sie die Kommas"), capital
// letters, ß and umlauts, a number written out. There the sentence typed back unchanged used to be marked right.
const noEnd = (t: string[]) => { const x = [...t]; while (x.length && /^[.!?…]+$/.test(x[x.length - 1])) x.pop(); return x; };
const exactWords = (text: string) => words(text).map((w) => w.replace(/[’ʼ´`]/g, "'"));
const marks = (text: string) => noEnd(tokens(text).filter((t) => !t.word && t.text.trim()).map((t) => t.text.replace(/[“”„«»]/g, '"').replace(/[‚‘’]/g, "'").replace(/[–—]/g, "-")));
function edits(a: string[], b: string[], eq: (x: string, y: string) => boolean = (x, y) => x === y): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (eq(a[i - 1], b[j - 1]) ? 0 : 1));
  return d[a.length][b.length];
}
/** What a rewrite asks for that the word check lets through, or null when the words themselves change (the usual rewrite). */
export function strictAsk(src: string, answers: string[]): { words: boolean; marks: boolean } | null {
  if (!answers.length || !src.trim()) return null; const b = bestDiff(src, answers); if (b.parts.some((p) => p.mark !== "ok" && p.mark !== "case")) return null;
  const w = edits(exactWords(src), exactWords(b.answer)) > 0, m = edits(marks(src), marks(b.answer)) > 0; return w || m ? { words: w, marks: m } : null;
}
export type RewriteDiff = WordDiff & { answer: string; /** a commas / capitals / spelling task: slips on what was asked, out of how many changes it wanted */ strict?: { misses: number; asked: number }; /** the sentence came back as it was given */ same?: boolean };
/** A rewrite's result. The usual rewrite is marked word by word (bestDiff); for a commas / capitals / spelling task what was asked
 *  for is also compared exactly. The sentence typed back unchanged is never right. */
export function rewriteDiff(typed: string, src: string, answers: string[]): RewriteDiff {
  const r: RewriteDiff = bestDiff(typed, answers); const ask = strictAsk(src, answers);
  // (capitals count for "unchanged" only where they are what the task is about)
  const flat = (x: string) => noEnd(tokens(x).filter((t) => t.text.trim()).map((t) => (ask?.words ? t.text : t.text.toLowerCase()))).join(" ");
  if (flat(typed) === flat(src) && !answers.some((a) => flat(a) === flat(src))) return { ...r, misses: Math.max(r.misses, 1), same: true };
  if (!ask) return r;
  if (r.misses === 0 && wordDiff(src, r.answer).parts.some((p) => p.mark !== "ok" && p.mark !== "case")) return r; // (a right answer that does change the words)
  // (what the task did not ask for is left to the word-by-word check: ae / ss for a word the source already spelt right, and a small first letter where the source's first word already had its capital)
  const sw = exactWords(src), had = new Set(sw.map((w) => w.toLowerCase())); const eqW = (t: string, w: string) => t === w || (t === asc(w) && had.has(w.toLowerCase()));
  const tw = (ans: string) => { const t = exactWords(typed), a0 = exactWords(ans)[0]; if (t.length && a0 !== undefined && sw[0] === a0 && t[0] !== a0 && t[0].toLowerCase() === a0.toLowerCase()) t[0] = a0; return t; };
  let best: { misses: number; asked: number; answer: string } | null = null;
  for (const ans of answers) { if (wordDiff(src, ans).parts.some((p) => p.mark !== "ok" && p.mark !== "case")) continue;
    const misses = (ask.words ? edits(tw(ans), exactWords(ans), eqW) : 0) + (ask.marks ? edits(marks(typed), marks(ans)) : 0);
    const asked = Math.max(1, (ask.words ? edits(exactWords(src), exactWords(ans)) : 0) + (ask.marks ? edits(marks(src), marks(ans)) : 0));
    if (!best || misses < best.misses) best = { misses, asked, answer: ans }; }
  if (!best) return r; const d = wordDiff(typed, best.answer);
  return { ...d, answer: best.answer, misses: Math.max(d.misses, best.misses), strict: { misses: best.misses, asked: best.asked } };
}
/** The grade a rewrite earns: Again when it came back unchanged; on a commas / capitals / spelling task the lower of the word grade
 *  and the grade for what was asked. */
export function rewriteGrade(r: RewriteDiff): Rating {
  if (r.same) return 1; const w = gradeFrom(r.parts.reduce((n, p) => n + MISS[p.mark], 0), r.total);
  return r.strict ? (Math.min(w, gradeFrom(r.strict.misses, r.strict.asked)) as Rating) : gradeFrom(r.misses, r.total);
}
/** Short words for what a mark means, for the line under a marked word. */
export const MARK_WORD: Record<WordMark, string> = { ok: "", case: "capital letter", umlaut: "umlaut or accent", typo: "one letter off", wrong: "different word", missing: "left out", extra: "not in the sentence" };

// ------------------------------------------------------------------ hunt
/** The word index (among all tokens) each error points at; -1 when the card names a word the text doesn't have. */
export function huntTargets(h: Hunt): number[] {
  const toks = tokens(h.text);
  return h.errors.map((e) => { const [w, nth0] = e.at.split("#"); const nth = Math.max(1, Number(nth0) || 1); let seen = 0;
    for (let i = 0; i < toks.length; i++) if (toks[i].word && toks[i].text === w && ++seen === nth) return i; return -1; });
}
/** A typed fix against the card's fixes (the same checker as typed answers: ae for ä, one letter off). */
export function fixOk(typed: string, fixes: string[], at?: string): boolean {
  if (!fixes.length || !checkTyped(typed, { shown: fixes[0], accept: fixes }).ok) return false;
  // 2.2.1: when the mistake is one the typed-answer check forgives (a capital letter: sie → Sie; ss for ß; ae for ä), the fix has to be
  // typed as written. The wrong word typed again used to pass as its own fix.
  if (at === undefined) return true; const exact = (x: string) => x.normalize("NFC").replace(/[’ʼ´`]/g, "'").replace(/\s+/g, " ").replace(/^[\s.,;:!?"„“”]+|[\s.,;:!?"„“”]+$/g, ""); const t = exact(typed), wrong = exact(at.split("#")[0]);
  if (t === wrong) return false;
  return checkTyped(wrong, { shown: fixes[0], accept: fixes }).ok ? fixes.some((f) => exact(f) === t || (asc(exact(f)) === t && wrong.toLowerCase() === exact(f).toLowerCase())) : true;
}

// ------------------------------------------------------------------ grid
/** A small seeded random so a review's blanks stay the same while it is open, and differ the next time. */
export function rng(seed: string): () => number { let h = 1779033703 ^ seed.length; for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; }; }
/** Which cells to blank: all, a fixed list, or N at random (two more once the card is well known). */
export function gridAsk(g: Grid, seed: string, mature = false): string[] {
  const all: string[] = []; g.cells.forEach((r, i) => r.forEach((c, j) => { if (c.trim()) all.push(i + "," + j); }));
  const byPlace = (x: string, y: string) => { const [a1, a2] = x.split(",").map(Number), [b1, b2] = y.split(",").map(Number); return a1 - b1 || a2 - b2; };
  // 2.1: a list comes back in table order whatever order the deck wrote it in (Enter moves box to box in that order; a list
  // written out of order made Enter stay in the same box, or check the whole table from the first box)
  if (g.ask === "all") return all; if (Array.isArray(g.ask)) { const ok = [...new Set(g.ask.filter((k) => all.includes(k)))].sort(byPlace); return ok.length ? ok : all; }
  const n = Math.min(all.length, g.ask.random + (mature ? 2 : 0)); const r = rng(seed); const pool = [...all];
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  return pool.slice(0, n).sort((x, y) => { const [a1, a2] = x.split(",").map(Number), [b1, b2] = y.split(",").map(Number); return a1 - b1 || a2 - b2; });
}
export function gridExpected(g: Grid, key: string): Expected { const [r, c] = key.split(",").map(Number); const want = g.cells[r]?.[c] ?? ""; return { shown: want, accept: [want, ...(g.accept[key] ?? [])] }; }

// ------------------------------------------------------------------ sequence
/** How far an order is from the right one: the pieces that would have to move (length minus the longest run kept in order), plus decoys used. */
export function sequenceMisses(picked: string[], s: Sequence): number {
  // 2.7: a piece can be there twice ("die … die"): its first use counts as the first of them, its second as the second.
  const decoysUsed = picked.filter((p) => !s.items.includes(p)).length; const used = new Map<string, number>();
  const pos = picked.filter((p) => s.items.includes(p)).map((p) => { const from = (used.get(p) ?? -1) + 1; const at = s.items.indexOf(p, from); const i = at < 0 ? s.items.lastIndexOf(p) : at; used.set(p, i); return i; });
  const tails: number[] = []; for (const x of pos) { let lo = 0, hi = tails.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] < x) lo = mid + 1; else hi = mid; } tails[lo] = x; }
  return s.items.length - tails.length + decoysUsed;
}

// ------------------------------------------------------------------ pairs
/** The words to play this review, each with the set it belongs to. */
export function pairRounds(p: Pairs, seed: string): { set: string[]; word: string }[] {
  const r = rng(seed); const out: { set: string[]; word: string }[] = [];
  for (let i = 0; i < p.rounds; i++) { const set = p.sets[Math.floor(r() * p.sets.length)]; out.push({ set, word: set[Math.floor(r() * set.length)] }); }
  return out;
}

// ------------------------------------------------------------------ said aloud (2.1)
/** What a speech recogniser heard, against the sentence: the best of its alternatives, with what speech can't get wrong left
 *  out of the count (capital letters, and a hyphen heard as a space: "58 jährigen" for "58-jährigen"). */
export function spokenDiff(heard: string[], answers: string[]): WordDiff & { answer: string; said: string } {
  const flat = (s: string) => s.replace(/[-‐‑–]/g, " "); let best: (WordDiff & { answer: string; said: string }) | null = null;
  for (const said of heard.filter((h) => h && h.trim()).slice(0, 5)) for (const ans of answers) {
    const d = wordDiff(flat(said), flat(ans)); const parts = d.parts.map((p) => (p.mark === "case" ? { ...p, mark: "ok" as WordMark } : p));
    const misses = parts.reduce((n, p) => n + (p.mark === "ok" ? 0 : 1), 0);
    if (!best || misses < best.misses) best = { parts, misses, total: d.total, answer: ans, said };
  }
  return best ?? { parts: [], misses: 1, total: 1, answer: answers[0] ?? "", said: heard[0] ?? "" };
}
