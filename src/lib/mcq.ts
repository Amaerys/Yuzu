// Multiple-choice cards ("Yuzu MCQ" notes). The Options field holds one option per line; the right one starts with "*",
// and an explanation for that option may follow " || ":   *IV calcium gluconate || Stabilises the membrane
export interface McqOption { text: string; correct: boolean; why: string; /** story flags this option sets when it is the one picked (1.16) */ set?: Record<string, string> }
export const MCQ_ID = "yuzu-mcq";
// A story choice can mark each option with what it sets in the deck's save file, so a question with several right answers
// still branches:   *Mephisto trägt sie <span hidden data-yuzu-set="lantern=mephisto"></span> || Er hebt sie auf …
const SET_TAG = /<[a-z]+\b[^>]*\sdata-yuzu-set=(?:"([^"]*)"|'([^']*)')[^>]*>\s*(?:<\/[a-z]+>)?/gi;
function takeSets(s: string, into: Record<string, string>): string {
  return s.replace(SET_TAG, (_m, a, b) => { const [k, ...v] = String(a ?? b ?? "").split("="); const key = k.trim(); if (/^[\w.-]{1,40}$/.test(key)) into[key] = v.join("=").trim().slice(0, 80) || "1"; return ""; }).replace(/\s{2,}/g, " ").trim();
}
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => e[0] === "#" ? (() => { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; })() : ENT[e.toLowerCase()] ?? m);
const BLOCK = /<(div|p|section|aside|table|ul|ol|details|blockquote|figure)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
const TAG = /<\/?[a-z][a-z0-9-]*\b[^>]*>/gi;
const BREAK = /<\/?(br|div|p|li|ul|ol|tr|td|th|table|section|aside|h[1-6]|blockquote|figure|details|summary|hr)\b[^>]*>/gi;
const plain = (s: string) => decode(s.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(BREAK, " ").replace(TAG, "")).replace(/\s+/g, " ").trim();
/** Options are shown as plain text (2.0.4): a stray tag in a deck's data never shows as code. A block that sits inside
 *  an option (a rule box, a note) is moved under it, to the explanation, so the option itself stays just the answer. */
export function cleanOption(text: string, why: string): { text: string; why: string } {
  if (!/[<&]/.test(text + why)) return { text: text.trim(), why: why.trim() };
  const moved: string[] = []; const t = text.replace(BLOCK, (_m, _tag, inner: string) => { const x = plain(inner); if (x) moved.push(x); return " "; });
  const w = plain(why); const extra = moved.filter((m) => !w.includes(m)).join(" ");
  return { text: plain(t) || plain(text), why: [w, extra].filter(Boolean).join(" ") };
}
export function parseOptions(field: string): McqOption[] {
  return field.split(/\r?\n|<br\s*\/?>/i).map((l) => l.trim()).filter(Boolean).map((l) => {
    const correct = l.startsWith("*"); const body = correct ? l.slice(1).trim() : l; const [text, ...why] = body.split(/\s*\|\|\s*/);
    const set: Record<string, string> = {}; const t0 = text.includes("data-yuzu-set") ? takeSets(text, set) : text.trim(); const w = why.join(" || "); const y0 = w.includes("data-yuzu-set") ? takeSets(w, set) : w.trim();
    const { text: t, why: y } = cleanOption(t0, y0);
    return Object.keys(set).length ? { text: t, correct, why: y, set } : { text: t, correct, why: y };
  }).filter((o) => o.text);
}
const setTags = (o: McqOption) => Object.entries(o.set ?? {}).map(([k, v]) => ` <span hidden data-yuzu-set="${k}=${v.replace(/"/g, "&quot;")}"></span>`).join("");
export function formatOptions(opts: McqOption[]): string { return opts.map((o) => `${o.correct ? "*" : ""}${o.text}${setTags(o)}${o.why ? " || " + o.why : ""}`).join("\n"); }
/** A pack card's options: strings plus `answer` (0-based index or letter), or objects { text, correct?, why? }. */
export function optionsFromPack(options: unknown, answer: unknown): McqOption[] {
  if (!Array.isArray(options)) return [];
  const idx = typeof answer === "number" ? answer : typeof answer === "string" && /^[A-Za-z]$/.test(answer.trim()) ? answer.trim().toUpperCase().charCodeAt(0) - 65 : -1;
  return options.map((o, i) => typeof o === "string" ? { text: o.trim(), correct: i === idx, why: "" } : packOption(o, i === idx)).filter((o) => o.text);
}
function packOption(o: any, isAnswer: boolean): McqOption {
  const set: Record<string, string> = {}; const text = takeSets(String(o?.text ?? ""), set); const why = takeSets(String(o?.why ?? ""), set);
  if (o?.set && typeof o.set === "object" && !Array.isArray(o.set)) for (const [k, v] of Object.entries(o.set).slice(0, 8)) if (/^[\w.-]{1,40}$/.test(k.trim())) set[k.trim()] = String(v ?? "").trim().slice(0, 80) || "1";
  return { text, correct: !!o?.correct || isAnswer, why, ...(Object.keys(set).length ? { set } : {}) };
}
/**
 * 2.5 "Harder as you learn": a question that only asks which of the options is true ("Was stimmt?", "Which sentence is
 * correct?") can't be answered before the options are seen, so its options are never held back. Read from the question's text.
 */
const NEEDS_OPTIONS = /\b(was stimmt|was ist (richtig|korrekt|wahr)|was passt( nicht)?\s*\?|welche[rs]? (aussage|satz|antwort|option|variante|form|lösung)\b[^?]{0,60}(stimmt|richtig|korrekt|passt|falsch)|which (statement|sentence|option|answer|one|of (these|the following))\b[^?]{0,60}(true|correct|right|wrong|false|fits?)|what is (true|correct)|which is (true|correct|right))/i;
/** A label over the question (a chapter line, "Question 3 of 15") and its English help are not the question. Simple, unnested tags only. */
const OPEN_TAG = /<(\w+)\b([^<>]*)>/g; const LABEL_ATTR = /data-yuzu-nosay|\bclass\s*=\s*(?:"[^"]*\b(?:en|eyebrow)\b[^"]*"|'[^']*\b(?:en|eyebrow)\b[^']*')/i;
function withoutLabels(html: string): string {
  let out = "", from = 0; OPEN_TAG.lastIndex = 0; let m: RegExpExecArray | null; let low = ""; const unclosed = new Set<string>();
  while ((m = OPEN_TAG.exec(html))) {
    if (!LABEL_ATTR.test(m[2])) continue;
    const tag = m[1].toLowerCase(); if (unclosed.has(tag)) continue; low ||= html.toLowerCase();
    const end = low.indexOf("</" + tag, OPEN_TAG.lastIndex); if (end < 0) { unclosed.add(tag); continue; } // (no closing tag from here on: none further on either)
    const inner = low.slice(OPEN_TAG.lastIndex, end); if (new RegExp("<" + tag + "\\b").test(inner)) continue; // nested: left as it is
    const close = html.indexOf(">", end); if (close < 0) continue;
    out += html.slice(from, m.index) + " "; from = close + 1; OPEN_TAG.lastIndex = from;
  }
  return out + html.slice(from);
}
export function needsOptions(questionHtml: string): boolean {
  // (a question's own words sit in its first few thousand characters; the cut keeps broken markup, which the tag patterns read slowly, cheap)
  const html = (questionHtml ?? "").slice(0, 24000); if (!NEEDS_OPTIONS.test(plain(html))) return false; // most cards: one pass and out
  const text = plain(withoutLabels(html)); const m = NEEDS_OPTIONS.exec(text); if (!m) return false;
  // "Was stimmt?" over a real question ("Was stimmt? Wohin geht Gretels Bruder?") is only a label: the question can be answered
  // from memory. The options are needed where that phrase is all there is to go on.
  const rest = (text.slice(0, m.index) + " " + text.slice(m.index + m[0].length)).replace(/[^\p{L}]+/gu, "");
  return rest.length < 14;
}
/**
 * The run of right answers a card ends on, per card, from the review log in time order (Again breaks it; Hard, Good and Easy
 * count). "Harder as you learn" holds a pick-one card's options back from a run of two.
 */
export function rightRuns(reviews: Iterable<{ cid: string; rating: number }>): Map<string, number> {
  const m = new Map<string, number>(); for (const r of reviews) m.set(r.cid, r.rating > 1 ? (m.get(r.cid) ?? 0) + 1 : 0); return m;
}
export const LADDER_RUN = 2;
export const valid = (opts: McqOption[]) => opts.length >= 2 && opts.filter((o) => o.correct).length >= 1;
/** The same card always shows the options in the same order within a sitting, but a different order the next time (seeded shuffle). */
export function shuffled<T>(items: T[], seed: string): T[] {
  let h = 2166136261; for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const a = [...items]; const rnd = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 100000) / 100000; };
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a;
}
