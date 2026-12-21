// Deck health check (2.0): exact duplicates, cards that would show nothing, and media the cards use that isn't on this device.
// It only reads; every fix is the store's own undoable operation (merge, pause), offered on the screen with a count first.
import type { Card, Note, Notetype } from "./model";
import { hasCloze } from "./cloze";

export interface Health {
  notes: number; cards: number;
  /** groups of notes with the same note type and the same text in every field: [keep, ...drop], strongest history first */
  dupes: string[][];
  /** notes whose cards would show a blank front: an empty first field, or a cloze note with no gap */
  empty: { nid: string; why: string }[];
  /** media files used by these notes that this device doesn't have (file name → notes using it) */
  media: { name: string; notes: string[] }[];
}

const text = (h: string) => (h ?? "").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const hasMedia = (h: string) => /<(img|audio|video|svg)\b|\[sound:/i.test(h ?? "");
const MEDIA_RE = /<img[^>]+src=["']([^"']+)["']|\[sound:([^\]]+)\]/gi;
export const strengthOf = (cards: Card[]) => cards.reduce((a, c) => a + c.reps * 1e6 + (c.suspended ? 0 : 1), 0);

export function checkHealth(notes: Iterable<Note>, cardsOf: (nid: string) => Card[], ntOf: (n: Note) => Notetype | undefined, haveMedia: (name: string) => boolean): Health {
  const byKey = new Map<string, string[]>(); const empty: Health["empty"] = []; const media = new Map<string, string[]>();
  let nn = 0, nc = 0; const cards = new Map<string, Card[]>();
  for (const n of notes) {
    nn++; const cs = cardsOf(n.id); cards.set(n.id, cs); nc += cs.length; const nt = ntOf(n);
    const first = n.fields[0] ?? "";
    if (nt?.kind === "cloze" ? !hasCloze(first) && !n.fields.some(hasCloze) : !text(first) && !hasMedia(first)) empty.push({ nid: n.id, why: nt?.kind === "cloze" ? "a fill-in-the-gap card with no gap" : "nothing on the front" });
    const all = n.fields.map((f) => text(f).toLowerCase()).join("\u0001");
    if (all.replace(/\u0001/g, "").length >= 2) { const k = n.ntid + "\u0002" + all; const l = byKey.get(k); if (l) l.push(n.id); else byKey.set(k, [n.id]); }
    for (const f of n.fields) for (const m of (f ?? "").matchAll(MEDIA_RE)) {
      let name = m[1] ?? m[2] ?? ""; try { name = decodeURIComponent(name); } catch { /* keep as written */ }
      if (!name || /^(https?:|data:|blob:)/i.test(name) || haveMedia(name)) continue;
      const l = media.get(name); if (!l) media.set(name, [n.id]); else if (l[l.length - 1] !== n.id) l.push(n.id);
    }
  }
  // 2.1: the copy that is kept is one you can still study (a card that isn't paused), then the one with the most history. Before, a
  // paused copy with more old reviews won, and the copy in your study order was the one removed.
  const live = (id: string) => ((cards.get(id) ?? []).some((c) => !c.suspended) ? 1 : 0);
  const dupes = [...byKey.values()].filter((g) => g.length > 1).map((g) => [...g].sort((a, b) => live(b) - live(a) || strengthOf(cards.get(b) ?? []) - strengthOf(cards.get(a) ?? [])));
  return { notes: nn, cards: nc, dupes, empty, media: [...media].map(([name, ns]) => ({ name, notes: ns })).sort((a, b) => b.notes.length - a.notes.length) };
}
