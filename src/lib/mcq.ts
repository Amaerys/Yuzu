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
export function parseOptions(field: string): McqOption[] {
  return field.split(/\r?\n|<br\s*\/?>/i).map((l) => l.trim()).filter(Boolean).map((l) => {
    const correct = l.startsWith("*"); const body = correct ? l.slice(1).trim() : l; const [text, ...why] = body.split(/\s*\|\|\s*/);
    const set: Record<string, string> = {}; const t = text.includes("data-yuzu-set") ? takeSets(text, set) : text.trim(); const w = why.join(" || "); const y = w.includes("data-yuzu-set") ? takeSets(w, set) : w.trim();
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
export const valid = (opts: McqOption[]) => opts.length >= 2 && opts.filter((o) => o.correct).length >= 1;
/** The same card always shows the options in the same order within a sitting, but a different order the next time (seeded shuffle). */
export function shuffled<T>(items: T[], seed: string): T[] {
  let h = 2166136261; for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const a = [...items]; const rnd = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 100000) / 100000; };
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a;
}
