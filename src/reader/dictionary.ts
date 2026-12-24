// 2.6: the small German-English dictionary that comes with the library: every word form met in its texts, each with its base form and
// meaning. One file, kept on the device like the texts. Without it (first start offline) words are still found in the text's own list
// and in your cards.
import { loadDictionary, loadExamples } from "./library";
let dict: Record<string, string> | null = null; let going: Promise<void> | null = null;
export function warmDictionary(): Promise<void> { if (dict) return Promise.resolve(); going ??= Promise.all([loadDictionary().then((d) => { dict = d; }), loadExamples().then((e) => { examples = e; }).catch(() => undefined)]).then(() => undefined).catch(() => undefined).finally(() => { if (!dict) going = null; }); return going; }
// 2.17: one short sentence of real use for a base form, taken from the easy texts of the library, with its English
let examples: Record<string, [string, string][]> | null = null;
/** `head` is a dictionary entry ("das Haus, Häuser"); the key keeps its umlauts, so «schon» and «schön» stay apart. */
export const exampleKey = (head: string) => head.replace(/\([^)]*\)/g, " ").split(/[,;/]/)[0].trim().replace(/^(der|die|das|sich) /i, "").toLowerCase();
export function exampleFor(key: string, not: string): [string, string] | null { const l = examples && Object.prototype.hasOwnProperty.call(examples, key) ? examples[key] : undefined; return l?.find((x) => x[0] !== not.trim().replace(/^„|“$/g, "") && !not.includes(x[0])) ?? null; }
export const setExamples = (e: Record<string, [string, string][]> | null) => { examples = e; };
/** "ging" → ["gehen", "to go"]. The file holds `form: "base|meaning"`, or `form: "|meaning"` when the form is its own base. */
export function dictionaryEntry(key: string): [string, string] | null { const v = dict && Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : undefined; if (!v) return null; const i = v.indexOf("|"); return i < 0 ? [key, v] : [v.slice(0, i) || key, v.slice(i + 1)]; }
/** For tests. */
export const setDictionary = (d: Record<string, string> | null) => { dict = d; };
