// A story told in cards: an ordered deck under a "Geschichte" (or "Story") shelf. This finds where the reader is in it:
// which chapter, which line, what happened last. Used by Today's doors, the story map and the reader.
import { store } from "./store";
import { lineText } from "./line";
import { deckLang, storyKind, storyRootOf } from "./deckopts";
import type { Note } from "./model";

/** Part of a story or a course (the deck option "story"; only Mephisto's Geschichte shelf is one by itself). */
export const isStoryPath = (p: string) => storyKind(store.settings.deckOpts ?? {}, p) !== null;
export const kindOf = (p: string) => storyKind(store.settings.deckOpts ?? {}, p);
/** The colours a deck's realm gives the study screen, or null. */
export const tintOf = (p: string) => store.optsFor(p).opts.tint ?? null;
export interface Chapter { deck: string; title: string; group: string; lines: number; seen: number; open: boolean }
export interface StoryNow { root: string; title: string; kind: "story" | "course"; /** when it was last studied */ at: number; chapters: Chapter[]; current: Chapter | null; line: number | null; total: number; seen: number; last: { de: string; en: string }[] }

const last = (p: string) => p.split("::").pop() ?? p;
/** Every story root: a deck set as a story or a course, or the Mephisto shelf. One root however its chapters were
 *  imported (each chapter pack brings its own order option; the story is the shelf above them). */
let rootCache: { key: string; v: string[] } | null = null;
export function storyRoots(): string[] {
  const o = store.settings.deckOpts ?? {}; const key = store.structureVersion + "|" + JSON.stringify(Object.keys(o).length) + "|" + store.getVersion();
  if (rootCache?.key === key) return rootCache.v;
  const set = new Set<string>(); for (const p of Object.keys(o)) { const r = storyRootOf(o, p); if (r) set.add(r); }
  if (!set.size) { const seen = new Set<string>(); for (const c of store.cards.values()) { if (seen.has(c.source)) continue; seen.add(c.source); const r = storyRootOf(o, c.source); if (r) set.add(r); } }
  const roots = [...set].sort(); const v = roots.filter((p) => !roots.some((q) => q !== p && p.startsWith(q + "::")));
  rootCache = { key, v }; return v;
}
const plain = (html: string) => html.replace(/\[(tts|sound):[^\]]*\]/g, "").replace(/<(small|span|div|br)[^>]*>/gi, " ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
let cache: { key: string; v: StoryNow[] } | null = null;
/** Where each story stands. Cached until the collection or a review changes. */
export function stories(): StoryNow[] {
  const key = store.structureVersion + "|" + store.getVersion(); if (cache?.key === key) return cache.v;
  const out: StoryNow[] = [];
  for (const root of storyRoots()) {
    const nids = store.lineOrder(root, true).nids; if (nids.length < 3) continue; const lang = deckLang(store.settings.deckOpts ?? {}, root);
    let at = 0; const deckOf = new Map<string, string>(); const seenNote = new Set<string>(); const freshNote = new Set<string>();
    for (const c of store.cardsIn(root, "decks")) { if (!deckOf.has(c.nid)) deckOf.set(c.nid, c.source); if (c.lastReview > at) at = c.lastReview; /* 2.1: a card set back to new (Reset keeps its old count of reviews) is not "seen" */ if (c.state !== "new") seenNote.add(c.nid); else if (!c.suspended) freshNote.add(c.nid); }
    const chapters: Chapter[] = []; const by = new Map<string, Chapter>(); let line: number | null = null; let lastSeen: Note[] = []; let seen = 0;
    nids.forEach((id, i) => {
      const deck = deckOf.get(id) ?? root; let ch = by.get(deck);
      if (!ch) { const rel = deck === root ? [] : deck.slice(root.length + 2).split("::"); ch = { deck, title: rel.length ? rel[rel.length - 1] : last(root), group: rel.length > 1 ? rel[0] : "", lines: 0, seen: 0, open: false }; by.set(deck, ch); chapters.push(ch); }
      ch.lines++; if (seenNote.has(id)) { ch.seen++; seen++; const n = store.notes.get(id); if (n) { lastSeen.push(n); if (lastSeen.length > 3) lastSeen.shift(); } } else if (line === null && freshNote.has(id)) line = i + 1;
    });
    // a chapter is open when everything before it has been started (the order new cards come in)
    let prevDone = true; for (const ch of chapters) { ch.open = prevDone || ch.seen > 0; prevDone = prevDone && ch.seen >= ch.lines; }
    const curDeck = line !== null ? deckOf.get(nids[line - 1]) ?? root : null;
    const lastLines = lastSeen.map((n) => { const nt = store.notetypes.get(n.ntid); return { de: lineText(n, nt, { lang }).replace(/\[tts:[^\]]*\]/g, "").trim().slice(0, 260), en: nt?.kind === "cloze" ? plain(n.fields[1] ?? "").slice(0, 200) : "" }; }).filter((l) => l.de && l.de.length < 260);
    out.push({ root, title: last(root), kind: kindOf(root) ?? "story", at, chapters, current: curDeck ? by.get(curDeck) ?? null : null, line, total: nids.length, seen, last: lastLines });
  }
  cache = { key, v: out }; return out;
}
/** The story to go on with: the one studied last, else the one furthest along that has lines left. */
export function currentStory(): StoryNow | null { const all = stories().filter((s) => s.line !== null); return all.sort((a, b) => b.at - a.at || b.seen - a.seen)[0] ?? null; }

/** What the reader (books and stories as text) was last showing on this device, without loading the reader itself. */
export function lastRead(): { id: string; title: string; pct: number; at: number } | null {
  try { const v = JSON.parse(localStorage.getItem("yuzu-reader") || "{}"); let best: any = null; for (const [id, p] of Object.entries<any>(v.places ?? {})) if (p?.title && (!best || p.at > best.at)) best = { id, title: p.title, pct: Math.round(p.pct ?? 0), at: p.at }; return best; } catch { return null; }
}
export function readingMinutesToday(): number { try { return Math.round((JSON.parse(localStorage.getItem("yuzu-reader-time") || "{}")[new Date().toISOString().slice(0, 10)] ?? 0) / 60); } catch { return 0; } }

/** Reading on this device: minutes today, in the last 7 and 30 days, days in a row, and books finished or under way. */
export function readingStats(): { today: number; week: number; month: number; streak: number; finished: number; open: number } {
  let t: Record<string, number> = {}; let places: Record<string, { pct: number }> = {};
  try { t = JSON.parse(localStorage.getItem("yuzu-reader-time") || "{}"); places = JSON.parse(localStorage.getItem("yuzu-reader") || "{}").places ?? {}; } catch { /* nothing read yet */ }
  const day = (back: number) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10); const min = (from: number, to: number) => { let s = 0; for (let i = from; i < to; i++) s += t[day(i)] ?? 0; return Math.round(s / 60); };
  let streak = 0; for (let i = (t[day(0)] ?? 0) >= 60 ? 0 : 1; (t[day(i)] ?? 0) >= 60; i++) streak++;
  const ps = Object.values(places); return { today: min(0, 1), week: min(0, 7), month: min(0, 30), streak, finished: ps.filter((p) => p.pct >= 97).length, open: ps.filter((p) => p.pct > 0 && p.pct < 97).length };
}
