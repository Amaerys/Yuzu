// Send a deck to Claude (1.12.0): the deck's notes as readable JSON, in the same shape as "Cards to improve", so Claude
// can add diagrams, fix or split cards and send back one curation file. On Drive the deck is cut into parts small enough
// for Claude's Drive connection to read one at a time; as a download it is one file. Pure functions; test/deckexport.test.ts.

export const PART_NOTES = 150, PART_BYTES = 120_000;
/** Cut the notes into parts: at most `maxNotes` each and about `maxBytes` of JSON each (one big note still gets its own part). */
export function splitParts<T>(cards: T[], maxNotes = PART_NOTES, maxBytes = PART_BYTES): T[][] {
  const out: T[][] = []; let cur: T[] = [], size = 0;
  for (const c of cards) { const b = JSON.stringify(c).length; if (cur.length && (cur.length >= maxNotes || size + b > maxBytes)) { out.push(cur); cur = []; size = 0; } cur.push(c); size += b; }
  if (cur.length) out.push(cur); return out;
}
const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40) || "deck";
/** yuzu-deck-<deck>-dd-mm-yyyy[-pNN].json; the deck's own name (last part of the path), with a short hash of the whole path so two decks called "Physics" don't overwrite each other. */
export function deckFileName(path: string, d: Date, part = 0, parts = 1): string {
  let h = 5381; for (const ch of path) h = (Math.imul(h, 33) ^ ch.charCodeAt(0)) >>> 0;
  const date = `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`;
  return `yuzu-deck-${slug(path.split("::").pop() ?? path)}-${(h % 1296).toString(36).padStart(2, "0")}-${date}${parts > 1 ? `-p${String(part + 1).padStart(2, "0")}` : ""}.json`;
}
