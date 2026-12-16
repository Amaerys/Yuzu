// Ending tracker (1.16): the articles and endings you get wrong in typed answers and dictation ("dem" for "den",
// "kleinen" for "kleinem"), kept on this device, so Today can offer a short drill of just those cards.
import { normAnswer } from "./typed";

export interface Slip { want: string; got: string; cid: string; at: number }
const KEY = "yuzu-endings", MAX = 400;
const DET = /^(d(er|ie|as|en|em|es)|(k?ein|mein|dein|sein|ihr|unser|euer|dies|jen|welch|jed|manch)(e|en|em|er|es)?)$/;
/** The article or ending a slip is about: "dem → den", or "-em → -en" for a word that differs only at its end. */
export function slipLabel(want: string, got: string): string {
  if (DET.test(want) && DET.test(got)) return `${got} → ${want}`;
  let i = 0; while (i < want.length && i < got.length && want[i] === got[i]) i++;
  if (i > 0 && Math.max(want.length, got.length) - i < 2 && /[aeiouäöü]/.test(want[i - 1])) i--; // "-en → -em", not "-n → -m"
  return `-${got.slice(i) || "∅"} → -${want.slice(i) || "∅"}`;
}
/** The slips in one typed answer: word for word where the counts match, only articles and endings. */
export function findSlips(typed: string, expected: string): { want: string; got: string }[] {
  const a = normAnswer(expected).split(" ").filter(Boolean), b = normAnswer(typed).split(" ").filter(Boolean);
  if (!a.length || a.length !== b.length) return [];
  const out: { want: string; got: string }[] = [];
  for (let k = 0; k < a.length; k++) {
    const w = a[k], g = b[k]; if (w === g) continue;
    if (DET.test(w) && DET.test(g)) { out.push({ want: w, got: g }); continue; }
    let i = 0; while (i < w.length && i < g.length && w[i] === g[i]) i++;
    // same word, a different ending of at most two letters ("kleinen" / "kleinem", "schönes" / "schöner")
    if (i >= 3 && w.length - i <= 2 && g.length - i <= 2 && Math.abs(w.length - g.length) <= 2) out.push({ want: w, got: g });
  }
  return out;
}
export function slips(): Slip[] { try { const v = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } }
export function recordSlips(found: { want: string; got: string }[], cid: string, at = Date.now()) {
  if (!found.length) return; const list = [...slips(), ...found.map((f) => ({ ...f, cid, at }))].slice(-MAX);
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* fine */ }
}
export function clearSlips() { try { localStorage.removeItem(KEY); } catch { /* fine */ } }
/** The last `days` of slips: the most frequent kinds first, and the cards they came from. */
export function slipSummary(days = 14, now = Date.now()): { total: number; top: { label: string; n: number }[]; cards: string[] } {
  const from = now - days * 86400000; const recent = slips().filter((s) => s.at >= from);
  const by = new Map<string, number>(); for (const s of recent) { const l = slipLabel(s.want, s.got); by.set(l, (by.get(l) ?? 0) + 1); }
  const top = [...by].map(([label, n]) => ({ label, n })).sort((x, y) => y.n - x.n);
  const cards = [...new Set(recent.slice().reverse().map((s) => s.cid))];
  return { total: recent.length, top, cards };
}
