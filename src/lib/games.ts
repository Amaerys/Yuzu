// Game cards (1.14): "build the sentence" and "match the pairs". Both are ordinary notes with a plain front and back,
// so an older Yuzu, a sync partner or an Anki export still shows a readable card; this app plays them instead.
import type { Notetype } from "./model";
import { MCQ_ID } from "./mcq";

export const ORDER_ID = "yuzu-order";
export const MATCH_ID = "yuzu-match";
const CSS = ".card{font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:20px;line-height:1.45;text-align:left;padding:4px} .extra{margin-top:14px;padding-top:10px;border-top:1px solid #8884;font-size:17px;opacity:.9} img{max-width:100%;border-radius:8px;display:block;margin:10px auto} .src{margin-top:12px;font-size:12px;opacity:.6} .ans{font-weight:700}";
/** Build the sentence: Answer holds the right sentence (more accepted sentences on further lines); Decoys holds extra tiles, " | " between them. */
export const PACK_ORDER: Notetype = {
  id: ORDER_ID, name: "Yuzu Build the sentence", kind: "standard", css: CSS,
  fields: ["Prompt", "Answer", "Image", "Source", "Explanation", "Decoys"],
  templates: [{ name: "Build", qfmt: "{{#Image}}{{Image}}{{/Image}}{{Prompt}}", afmt: "{{FrontSide}}<hr id=answer><div class=ans>{{Answer}}</div>{{#Explanation}}<div class=extra>{{Explanation}}</div>{{/Explanation}}{{#Source}}<div class=src>{{Source}}</div>{{/Source}}" }],
};
/** Match the pairs: Pairs holds one pair per line, "left || right". */
export const PACK_MATCH: Notetype = {
  id: MATCH_ID, name: "Yuzu Match pairs", kind: "standard", css: CSS,
  fields: ["Prompt", "Pairs", "Image", "Source", "Explanation"],
  templates: [{ name: "Match", qfmt: "{{#Image}}{{Image}}{{/Image}}{{Prompt}}", afmt: "{{FrontSide}}<hr id=answer><div class=ans>{{Pairs}}</div>{{#Explanation}}<div class=extra>{{Explanation}}</div>{{/Explanation}}{{#Source}}<div class=src>{{Source}}</div>{{/Source}}" }],
};
/** The cards the app plays rather than flips: pick-one, build, match. They grade themselves when the setting is on. */
export const isGameType = (ntid: string | undefined) => ntid === MCQ_ID || ntid === ORDER_ID || ntid === MATCH_ID;

const lines = (field: string) => field.split(/\r?\n|<br\s*\/?>/i).map((l) => l.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim()).filter(Boolean);
export const orderAnswers = (field: string): string[] => lines(field);
/** A sentence as tiles: one per word; the closing . ! ? is not a tile (it would give the last word away). */
export function sentenceTiles(sentence: string): string[] { return sentence.replace(/[.!?…]+$/, "").split(" ").filter(Boolean); }
export const orderDecoys = (field: string): string[] => field.split("|").map((w) => w.replace(/<[^>]+>/g, "").trim()).filter(Boolean);
const keyOf = (tiles: string[]) => tiles.join(" ").toLocaleLowerCase().replace(/\s+/g, " ").trim();
/** Is this row of tiles one of the accepted sentences? Capitals do not count (the first tile is shown as written). */
export function orderRight(built: string[], answers: string[]): boolean { const k = keyOf(built); return answers.some((a) => keyOf(sentenceTiles(a)) === k); }
export function formatOrderAnswers(a: string[]): string { return a.join("<br>"); }

export interface Pair { left: string; right: string }
export function parsePairs(field: string): Pair[] {
  return lines(field).map((l) => { const [a, ...b] = l.split(/\s*\|\|\s*/); return { left: (a ?? "").trim(), right: b.join(" || ").trim() }; }).filter((p) => p.left && p.right);
}
export const formatPairs = (p: Pair[]) => p.map((x) => `${x.left} || ${x.right}`).join("<br>");
/** A pack's pairs: [["a","b"], …] or [{ left, right }, …]. */
export function pairsFromPack(v: unknown): Pair[] {
  if (!Array.isArray(v)) return [];
  const clean = (s: unknown) => String(s ?? "").replace(/\|\|/g, "|").replace(/\s+/g, " ").trim();
  return v.map((x) => (Array.isArray(x) ? { left: clean(x[0]), right: clean(x[1]) } : x && typeof x === "object" ? { left: clean((x as any).left), right: clean((x as any).right) } : { left: "", right: "" })).filter((p) => p.left && p.right);
}
/** Pairs are playable when there are 2 to 8 and no text appears twice on a side (a tile must have one partner). */
export function pairsValid(p: Pair[]): boolean { return p.length >= 2 && p.length <= 8 && new Set(p.map((x) => x.left)).size === p.length && new Set(p.map((x) => x.right)).size === p.length; }

/** Pick-one cards with two options are a swipe: the "yes" side goes right, the "no" side left. */
const YES = /^(wahr|richtig|ja|stimmt|true|yes|right|correct)\b/i;
export function duelOrder<T extends { text: string }>(opts: T[], original: T[]): T[] {
  if (opts.length !== 2) return opts; const yes = original.find((o) => YES.test(o.text.trim()));
  return yes ? [original.find((o) => o !== yes)!, yes] : [original[0], original[1]];
}
/** der / die / das as an option's whole text: the three doors get their colours. */
export const genderOf = (text: string): "der" | "die" | "das" | null => { const t = text.trim().toLowerCase(); return t === "der" || t === "die" || t === "das" ? t : null; };

/** One deck's run of right answers on game cards (Settings.gameStats). */
export interface GameStat { run: number; best: number; right: number; seen: number }
export function bumpStat(s: GameStat | undefined, right: boolean): GameStat {
  const o = s ?? { run: 0, best: 0, right: 0, seen: 0 }; const run = right ? o.run + 1 : 0;
  return { run, best: Math.max(o.best, run), right: o.right + (right ? 1 : 0), seen: o.seen + 1 };
}
