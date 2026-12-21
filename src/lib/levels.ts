// 2.2: the A1 to C1 bar beside "line N of M" in a deck that is played in order. Each line of the sequence has a level (from a
// tag such as mephisto::stufe::A1, else from a deck called A1 in its path); a line without one belongs to the level before it.
// The whole sequence is read once and kept (82,000 cards: nothing here runs per card shown beyond two array look-ups).
import type { Note } from "./model";

export const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export type Level = (typeof LEVELS)[number];
const INDEX: Record<string, number> = { A1: 0, A2: 1, B1: 2, B2: 3, C1: 4, C2: 5 };

/** The level a note says it has: a tag whose last part is A1…C2 ("mephisto::stufe::a2", "B1"), else a deck in its path with that name. -1: none.
 *  A note can carry more than one such tag (an older "…::level::A2" beside the sequence's own "…::stufe::B1"): the stufe tag
 *  decides, then a level tag, then any other; reading the first one found put one line in ten of a real deck on the wrong level. */
export function levelIndex(tags: readonly string[] | undefined, deck: string | undefined): number {
  if (tags) {
    let lvl = -1, other = -1;
    for (const t of tags) {
      const k = t.lastIndexOf("::"); const i = INDEX[(k < 0 ? t : t.slice(k + 2)).trim().toUpperCase()]; if (i === undefined) continue;
      const kind = k < 0 ? "" : (t.slice(0, k).split("::").pop() ?? "").trim().toLowerCase();
      if (kind === "stufe") return i;
      if (kind === "level") { if (lvl < 0) lvl = i; } else if (other < 0) other = i;
    }
    if (lvl >= 0) return lvl; if (other >= 0) return other;
  }
  if (deck) for (const seg of deck.split("::")) { const i = INDEX[seg.trim().toUpperCase()]; if (i !== undefined) return i; }
  return -1;
}

export interface LevelMap {
  /** The level of each line (index into LEVELS), carried forward over lines that name none. */
  at: Int8Array;
  /** How many lines of the same level come up to and including this one. */
  rank: Uint32Array;
  /** Lines per level. */
  counts: number[];
  /** The levels present, in A1…C2 order. */
  present: number[];
  total: number;
}

/** Read a sequence once. `tagsOf` / `deckOf` are asked once per line. Null when fewer than two levels are found (no bar then). */
export function buildLevels(n: number, tagsOf: (i: number) => readonly string[] | undefined, deckOf: (i: number) => string | undefined): LevelMap | null {
  const at = new Int8Array(n).fill(-1); const counts = [0, 0, 0, 0, 0, 0]; let first = -1;
  for (let i = 0; i < n; i++) { const l = levelIndex(tagsOf(i), deckOf(i)); at[i] = l; if (l >= 0 && first < 0) first = l; }
  if (first < 0) return null;
  const rank = new Uint32Array(n); let cur = first; // lines before the first labelled one count with it
  for (let i = 0; i < n; i++) { if (at[i] >= 0) cur = at[i]; else at[i] = cur; rank[i] = ++counts[cur]; }
  const present = counts.map((c, i) => (c > 0 ? i : -1)).filter((i) => i >= 0);
  return present.length < 2 ? null : { at, rank, counts, present, total: n };
}

export interface LevelBar {
  /** The level of the current line. */
  level: Level;
  /** One part per level present: its share of the sequence and how much of it is behind you (0…1). */
  parts: { level: Level; share: number; done: number; current: boolean }[];
  /** Whole sequence: lines up to this one, in percent. */
  percent: number;
  /** For screen readers and the hover text. */
  label: string;
}

/** The bar for line `pos` (0-based) of a sequence. Levels before the current one are full, later ones empty. */
export function levelBarAt(m: LevelMap, pos: number): LevelBar | null {
  if (pos < 0 || pos >= m.total) return null;
  const cur = m.at[pos]; if (cur < 0) return null;
  const parts = m.present.map((l) => ({ level: LEVELS[l], share: m.counts[l] / m.total, done: l < cur ? 1 : l > cur ? 0 : m.rank[pos] / m.counts[l], current: l === cur }));
  const percent = Math.max(0, Math.min(100, Math.round(((pos + 1) / m.total) * 100)));
  const from = LEVELS[m.present[0]], to = LEVELS[m.present[m.present.length - 1]];
  return { level: LEVELS[cur], parts, percent, label: `Level ${LEVELS[cur]}, ${percent}% of the way through ${from} to ${to}` };
}

// One map per sequence. The store hands out the same `order` object until the deck's structure changes, so it is the key.
const cache = new WeakMap<object, LevelMap | null>();
/** The level map of a line order (store.lineOrder's result), built on first use and kept with it. */
export function levelsOf(order: { nids: string[]; deck: Map<string, string> }, noteOf: (id: string) => Note | undefined): LevelMap | null {
  if (cache.has(order)) return cache.get(order) ?? null;
  const m = buildLevels(order.nids.length, (i) => noteOf(order.nids[i])?.tags, (i) => order.deck.get(order.nids[i]));
  cache.set(order, m); return m;
}
