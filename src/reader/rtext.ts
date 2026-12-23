// 2.6: a text the reader can work with sentence by sentence. Two sources make one: the decks (a story or a reading text told in
// cards, deckdoc.ts) and the reading library that comes with the app (library.ts). Every sentence can carry its English, so it can be
// shown on demand, read aloud alone, or walked through one at a time.
export interface Sent { de: string; en?: string; /** the card this line comes from */ nid?: string }
export interface Para { s: Sent[]; /** English of the whole paragraph, when it is not known sentence by sentence */ en?: string }
export interface Quiz { q: string; o: string[]; a: number; why: string }
export interface Chapter { title: string; en?: string; intro?: string; paras: Para[]; words: [string, string][]; quiz: Quiz[]; note?: string; count: number }
export interface RText { id: string; title: string; en?: string; level?: string; lang: string; about?: string; chapters: Chapter[]; /** the deck it comes from (a story in cards) */ root?: string }

const ABBR = /(?:^|[\s(„"])(?:z\. ?B|d\. ?h|u\. ?a|o\. ?ä|bzw|ca|Dr|Prof|Hr|Fr|Nr|St|Str|usw|etc|Mr|Mrs|vgl|evtl|geb|Tel|Std|Min|Mio|Mrd|\p{L}|\d{1,2})\.$/u;
/** Split running text into sentences. Closing quotes stay with their sentence; "Dr.", "z. B.", "3." do not end one. */
export function sentences(text: string): string[] {
  const t = text.replace(/\s+/g, " ").trim(); if (!t) return [];
  const out: string[] = []; let from = 0; const re = /[.!?…]+["'“”’»«)\]]*\s+(?=["'„“‚‘»«(\[]?[\p{Lu}\d„"'‚])/gu;
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const end = m.index + m[0].length; const cut = t.slice(from, end).trim();
    if (/^\.\s/.test(m[0]) && ABBR.test(cut)) continue;
    // „Halt!“ rief er → one sentence: a closing quote followed by a small letter never gets here (the next letter is a capital)
    out.push(cut); from = end;
  }
  const rest = t.slice(from).trim(); if (rest) out.push(rest);
  return out;
}
/** Give each German sentence its English when both sides split into the same number; otherwise the English belongs to the whole paragraph. */
export function pairUp(de: Sent[], en: string): Para {
  const e = sentences(en); if (!en.trim()) return { s: de };
  if (de.length === 1) return { s: [{ ...de[0], en: en.trim() }] };
  if (e.length === de.length) return { s: de.map((x, i) => ({ ...x, en: e[i] })) };
  return { s: de, en: en.trim() };
}
/** Lines that came without paragraph marks, joined into paragraphs of a readable size: a new speaker starts a new one. */
export function intoParas(lines: Sent[], max = 420): Para[] {
  const out: Para[] = []; let cur: Sent[] = []; let len = 0; const open = (s: string) => (s.match(/„/g)?.length ?? 0) - (s.match(/“/g)?.length ?? 0); let depth = 0;
  const flush = () => { if (cur.length) out.push({ s: cur }); cur = []; len = 0; };
  for (const l of lines) {
    const speech = /^„/.test(l.de); const mid = /[,;:]$/.test(cur[cur.length - 1]?.de ?? ""); // (a long sentence cut over two cards stays together)
    if (cur.length && depth <= 0 && !mid && (len + l.de.length > max || (speech && len > 60))) flush();
    cur.push(l); len += l.de.length; depth = Math.max(0, depth + open(l.de));
  }
  flush(); return out;
}
export const countOf = (paras: Para[]) => paras.reduce((n, p) => n + p.s.length, 0);
export const wordsIn = (s: string) => s.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu) ?? [];
export const words = (c: Chapter) => c.paras.reduce((n, p) => n + p.s.reduce((k, x) => k + wordsIn(x.de).length, 0), 0);
/** Every sentence of a chapter in order. */
export const flat = (c: Chapter): Sent[] => c.paras.flatMap((p) => p.s);

// ---- where the reader stands: a chapter and a sentence, kept in the same place record every book uses (sec, frac, pct) ----------
export interface Spot { ch: number; at: number }
/** The place record of a spot. `frac` is the sentence's share of its chapter, so it survives a text that gains a sentence. */
export function placeOf(t: RText, spot: Spot): { sec: number; frac: number; pct: number } {
  const total = t.chapters.reduce((n, c) => n + c.count, 0) || 1; let before = 0; for (let i = 0; i < spot.ch; i++) before += t.chapters[i]?.count ?? 0;
  const n = t.chapters[spot.ch]?.count ?? 1; const last = spot.ch >= t.chapters.length - 1 && spot.at >= n - 1;
  return { sec: spot.ch, frac: Math.min(0.999, Math.round(((spot.at + 0.5) / n) * 1000) / 1000), pct: last ? 100 : Math.round(((before + spot.at) / total) * 1000) / 10 };
}
export function spotOf(t: RText, p: { sec: number; frac: number } | undefined): Spot {
  if (!p || !t.chapters.length) return { ch: 0, at: 0 }; const ch = Math.min(t.chapters.length - 1, Math.max(0, p.sec)); const n = t.chapters[ch].count;
  return { ch, at: Math.min(Math.max(0, n - 1), Math.max(0, Math.floor(p.frac * n))) };
}
