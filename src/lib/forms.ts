// Verb forms on hold (1.16.0): the forms of a verb that your own cards already teach. From the vocab card's "Formen:" line
// (nimmt ab · nahm ab · hat abgenommen) and from drill cards that ask for the verb, like "Er ___ (nehmen)" → nimmt.
import type { Note } from "./model";
import type { Entry } from "./lexicon";

const VERB = /^(sich\s+)?\p{Ll}[\p{Ll}]*(en|ern|eln)$/u;
const strip = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
/** The infinitive, when the card's word (or the word itself) is a verb. */
export function infinitiveOf(entry: Entry | undefined, word: string): string | null {
  const w = (entry?.word ?? "").split(/[,(;/]/)[0].trim();
  if (VERB.test(w)) return w.replace(/^sich\s+/, "");
  return entry ? null : VERB.test(word) ? word : null;
}
/** What the card's own "Formen:" line says, cut before notes like "Gegenteil:". */
export function formsLine(note: Note | undefined): string[] {
  if (!note) return [];
  for (const f of note.fields) {
    const m = /(?:Formen|Forms):\s*([^<\n]+)/.exec(f); if (!m) continue;
    return strip(m[1]).split(/\s*[·,]\s*/).filter((p) => p && !/:|=|\(|\)/.test(p) && !/^(trennbar|untrennbar|reflexiv|unregelmäßig|regelmäßig|stark|schwach)$/i.test(p)).slice(0, 6);
  }
  return [];
}
/** Forms that drill cards ask for: "(nehmen)" next to a cloze → the cloze's answer. */
export function drilledForms(notes: Iterable<Note>, inf: string, max = 8): string[] {
  const tag = `(${inf})`; const out = new Set<string>();
  for (const n of notes) {
    const f0 = n.fields[0] ?? ""; if (!f0.includes(tag)) continue;
    for (const m of f0.matchAll(/\{\{c\d+::([^}:]+?)(?:::[^}]*)?\}\}/g)) { const a = strip(m[1]); if (a && a.length < 30 && !/\s{2,}/.test(a)) out.add(a); }
    if (out.size >= max) break;
  }
  return [...out].slice(0, max);
}
export function verbForms(entry: Entry | undefined, word: string, notes: () => Iterable<Note>, noteOf: (nid: string) => Note | undefined): { inf: string; forms: string[] } | null {
  const inf = infinitiveOf(entry, word); if (!inf) return null;
  const own = formsLine(entry ? noteOf(entry.nid) : undefined);
  const forms = [...new Set([...own, ...(own.length >= 3 ? [] : drilledForms(notes(), inf))])].filter((f) => f.toLowerCase() !== inf);
  return { inf, forms };
}
