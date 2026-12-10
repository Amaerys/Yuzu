// Library search (WP16): every field of a note, stripped of HTML and cloze markup, digits made Latin, ranked.
// A note's text is kept as one lowercased string: front ␁ other fields ␁ topic tags. Plain
// String.indexOf over that is fast enough for 100k notes when the scan is cut into slices (see Store.searchNotes).
import { latinDigits } from "./num";
import type { Note } from "./model";
import { IO_ID } from "./occlusion";
import { CLOZE_RE } from "./cloze";

/** Tags that are bookkeeping, not topics: AnKing's #/!/~ trees, Yuzu's auto:: and manual:: labels, AnkiHub
 *  markers, anki::/needs-review:: queues, bare numbers and "…". Search skips them unless the query asks for them. */
export function isHousekeepingTag(t: string): boolean {
  return /^[#!~]/.test(t) || /^(auto|manual|anki|needs[-_]review|ankihub)(::|_|$)/i.test(t) || /^ankihub/i.test(t) || /^\d+$/.test(t) || /^(…|\.{2,})$/.test(t);
}

const SEP = "\u0001";
const ENT: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", shy: "" };
/** Visible text of a field: no styles/scripts, no tags, no cloze braces (the answer stays, the hint goes), no [sound:], entities decoded. */
export function stripForSearch(html: string): string {
  if (!html) return "";
  return html
    .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(CLOZE_RE, "$2")
    .replace(/\[sound:[^\]]*\]/g, " ")
    .replace(/<br\s*\/?>|<\/?(div|p|li|ul|ol|tr|td|th|h\d|table|hr)\b[^>]*>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)); try { return n === 160 ? " " : String.fromCodePoint(n); } catch { return m; } }
      return ENT[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, " ")
    .trim();
}
/** Lowercase, Latin digits, and accents folded away (ä → a, é → e, ß → ss), so "schon" finds "schön" and "strasse" finds "Straße". */
const norm = (s: string) => { const t = latinDigits(s).toLowerCase(); return /[^\x00-\x7f]/.test(t) ? t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss") : t; };

/** The note as one searchable string: front ␁ other fields ␁ topic tags. The front is the first non-empty field, as in the list's
 *  titles. Housekeeping tags are left out (AnKing's long #AK_… paths would double the index); see housekeepingText. */
export function buildSearchDoc(n: Note): string {
  const parts = n.fields.map((f, i) => (n.ntid === IO_ID && i === 1 ? "" : stripForSearch(f))); // an occlusion's mask list is coordinates, not text
  const fi = parts.findIndex((p) => p.length > 0);
  const front = fi >= 0 ? parts[fi] : "";
  const rest = parts.filter((p, i) => i !== fi && p).join("\n");
  return norm(front) + SEP + norm(rest) + SEP + norm(n.tags.filter((t) => !isHousekeepingTag(t)).join(" "));
}
/** The note's housekeeping tags, searched only when the query asks for them (built on demand, not kept). */
export function housekeepingText(n: Note): string { return norm(n.tags.filter(isHousekeepingTag).join(" ")); }

export interface SearchQuery { phrase: string; tokens: string[]; not: string[]; tagsOnly: boolean; housekeeping: boolean; key: string }
/** "tag:x" searches tags only; housekeeping tags are searched only when the query looks like one (#…, auto::…, a :: path). */
export function parseQuery(input: string): SearchQuery | null {
  let s = norm(input).replace(/\s+/g, " ").trim(); let tagsOnly = false;
  if (s.startsWith("tag:")) { tagsOnly = true; s = s.slice(4).trim(); }
  // "-word" leaves out every note that has the word ("herz -kreislauf").
  const not = s.split(" ").filter((w) => w.length > 1 && w[0] === "-").map((w) => w.slice(1));
  if (not.length) s = s.split(" ").filter((w) => !(w.length > 1 && w[0] === "-")).join(" ");
  if (!s) return null;
  const housekeeping = tagsOnly && /^[#!~]|::/.test(s) || isHousekeepingTag(s) || s.includes("::");
  const tokens = [...new Set(s.split(" "))].sort((a, b) => b.length - a.length); // longest first: fails fastest
  return { phrase: s, tokens, not, tagsOnly, housekeeping, key: `${tagsOnly ? 1 : 0}${housekeeping ? 1 : 0}${not.join(" ")}` };
}

const isWordChar = (ch: string | undefined) => !!ch && /[\p{L}\p{N}]/u.test(ch);
/** Does `needle` occur at the start of a word inside doc[from, to)? */
function wordStartIn(doc: string, needle: string, from: number, to: number): boolean {
  for (let i = doc.indexOf(needle, from), k = 0; i >= 0 && i < to && k < 8; i = doc.indexOf(needle, i + 1), k++) if (i === from || !isWordChar(doc[i - 1]) || doc[i - 1] === SEP) return true;
  return false;
}

/** 0 when the note doesn't match (every word must appear); otherwise a rank, higher is better:
 *  the phrase starting the front > as a word in the front > anywhere in the front > in the other fields > words spread out > tags only.
 *  A shorter front wins a tie (a card titled exactly "Pneumothorax" beats a long sentence that mentions it).
 *  `hk` is the note's housekeeping-tag text, passed only for queries that ask for it. */
export function scoreDoc(doc: string, q: SearchQuery, hk?: string): number {
  // Fast rejection first: most notes miss a word, and indexOf over the whole string is the cheapest test there is.
  for (const t of q.tokens) if (doc.indexOf(t) < 0 && !(hk && hk.indexOf(t) >= 0)) return 0;
  for (const t of q.not) if (doc.indexOf(t) >= 0) return 0;
  const full = hk ? doc + " " + hk : doc; // housekeeping tags extend the tags part
  const a = full.indexOf(SEP), b = full.indexOf(SEP, a + 1);
  const from = q.tagsOnly ? b + 1 : 0;
  if (from) for (const t of q.tokens) if (full.indexOf(t, from) < 0) return 0;
  const tie = 1 - Math.min(a, 999) / 1000;
  const p = full.indexOf(q.phrase, from);
  if (p >= 0) {
    if (p < a) return (p === 0 ? 1000 : wordStartIn(full, q.phrase, 0, a) ? 800 : 600) + tie;
    if (p < b) return (wordStartIn(full, q.phrase, a + 1, b) ? 400 : 300) + tie;
    return 100 + tie;
  }
  let front = 0, body = 0;
  for (const t of q.tokens) { const i = full.indexOf(t, from); if (i < a) front++; else if (i < b) body++; }
  if (front === q.tokens.length) return 500 + tie;
  if (front + body === q.tokens.length) return 200 + (front / q.tokens.length) * 50 + tie;
  return 50 + tie;
}
