// 2.6: the small German-English dictionary that comes with the library: every word form met in its texts, each with its base form and
// meaning. One file, kept on the device like the texts. Without it (first start offline) words are still found in the text's own list
// and in your cards.
import { loadDictionary } from "./library";
let dict: Record<string, string> | null = null; let going: Promise<void> | null = null;
export function warmDictionary(): Promise<void> { if (dict) return Promise.resolve(); going ??= loadDictionary().then((d) => { dict = d; }).catch(() => undefined).finally(() => { if (!dict) going = null; }); return going; }
/** "ging" → ["gehen", "to go"]. The file holds `form: "base|meaning"`, or `form: "|meaning"` when the form is its own base. */
export function dictionaryEntry(key: string): [string, string] | null { const v = dict && Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : undefined; if (!v) return null; const i = v.indexOf("|"); return i < 0 ? [key, v] : [v.slice(0, i) || key, v.slice(i + 1)]; }
/** For tests. */
export const setDictionary = (d: Record<string, string> | null) => { dict = d; };
