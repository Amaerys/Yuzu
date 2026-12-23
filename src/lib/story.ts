// A story told in cards: an ordered deck under a "Geschichte" (or "Story") shelf. This finds where the reader is in it:
// which chapter, which line, what happened last. Used by Today's doors, the story map and the reader.
import { store } from "./store";
import { lineText } from "./line";
import { deckLang, storyKind, storyRootOf } from "./deckopts";
import type { Note } from "./model";
import { isNarrative, lastSentences } from "./narrative";
export { isNarrative, lastSentences } from "./narrative";

/** Part of a story or a course (the deck option "story"; only Mephisto's Geschichte shelf is one by itself). */
export const isStoryPath = (p: string) => storyKind(store.settings.deckOpts ?? {}, p) !== null;
export const kindOf = (p: string) => storyKind(store.settings.deckOpts ?? {}, p);
/** The colours a deck's realm gives the study screen, or null. */
export const tintOf = (p: string) => store.optsFor(p).opts.tint ?? null;
export interface Chapter { deck: string; title: string; group: string; lines: number; seen: number; open: boolean }
export interface StoryNow { root: string; title: string; kind: "story" | "course"; /** when it was last studied */ at: number; chapters: Chapter[]; current: Chapter | null; line: number | null; total: number; seen: number; last: { de: string; en: string }[];
  /** 2.4: the story sits inside a deck that is played in order: that deck, and where its stream stands (the number the study screen shows) */
  play?: { root: string; line: number; total: number } }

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
/** The English a page carries beside its German: its translated paragraphs (`<p class="en">` / `lang="en"`). The word glosses
 *  under a page are English spans too ("· mound"); they are taken only when the page has no English paragraph or block. */
const englishOf = (html: string): string => {
  const pick = (tags: string): string => { const out: string[] = []; const re = new RegExp(`<(${tags})\\b[^>]*(?:class\\s*=\\s*["'][^"']*\\ben\\b[^"']*["']|lang\\s*=\\s*["']en["'])[^>]*>([\\s\\S]*?)<\\/\\1>`, "gi"); for (let m = re.exec(html); m && out.length < 12; m = re.exec(html)) { const t = plain(m[2]); if (t) out.push(t); } return out.join(" "); };
  return pick("p") || pick("div|blockquote|li") || pick("[a-z][a-z0-9]*");
};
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
      ch.lines++; if (seenNote.has(id)) { ch.seen++; seen++; const n = store.notes.get(id); /* (2.4: only lines of the story: a drill's instruction or a quiz question is not what happened last) */ if (n && isNarrative(n, store.notetypes.get(n.ntid))) { lastSeen.push(n); if (lastSeen.length > 3) lastSeen.shift(); } } else if (line === null && freshNote.has(id)) line = i + 1;
    });
    // a chapter is open when everything before it has been started (the order new cards come in)
    let prevDone = true; for (const ch of chapters) { ch.open = prevDone || ch.seen > 0; prevDone = prevDone && ch.seen >= ch.lines; }
    const curDeck = line !== null ? deckOf.get(nids[line - 1]) ?? root : null;
    // 2.4: a long line (one story page in three is 260+ characters) keeps its place in the recap, cut to its last sentences;
    // it used to be dropped, which left a quiz question as "what happened last". A page's English comes from its own English blocks.
    const lastLines = lastSeen.map((n) => { const nt = store.notetypes.get(n.ntid); const whole = lineText(n, nt, { lang }).replace(/\[tts:[^\]]*\]/g, "").trim(); const de = lastSentences(whole, 240);
      const enAll = nt?.kind === "cloze" ? plain(n.fields[1] ?? "") : englishOf(n.fields.join(" ")); return { de, en: de === whole ? enAll.slice(0, 240) : lastSentences(enAll, 240) }; }).filter((l) => l.de);
    // 2.4: a story inside a deck that is played in order goes on where that deck stands (story and drills together)
    let play: StoryNow["play"]; const pr = store.playRoot(root);
    if (pr && line !== null) { const next = store.queue(pr, Date.now(), "decks", "new")[0]; const at2 = next ? store.lineOf(next) : null; if (at2 && at2.root === pr) play = { root: pr, line: at2.n, total: at2.total }; else play = { root: pr, line: 0, total: 0 }; }
    out.push({ root, title: last(root), kind: kindOf(root) ?? "story", at, chapters, current: curDeck ? by.get(curDeck) ?? null : null, line, total: nids.length, seen, last: lastLines, play });
  }
  cache = { key, v: out }; return out;
}
/** The story to go on with: the one studied last, else the one furthest along that has lines left. */
export function currentStory(): StoryNow | null { const all = stories().filter((s) => s.line !== null); return all.sort((a, b) => b.at - a.at || b.seen - a.seen)[0] ?? null; }

/** What the reader (books and stories as text) was last showing on this device, without loading the reader itself. */
export function lastRead(): { id: string; title: string; pct: number; at: number } | null {
  try { const v = JSON.parse(localStorage.getItem("yuzu-reader") || "{}"); let best: any = null; for (const [id, p] of Object.entries<any>(v.places ?? {})) if (p?.title && !id.includes("#") && (!best || p.at > best.at)) best = { id, title: p.title, pct: Math.round(p.pct ?? 0), at: p.at }; return best; } catch { return null; }
}
export function readingMinutesToday(): number { try { return Math.round((JSON.parse(localStorage.getItem("yuzu-reader-time") || "{}")[new Date().toISOString().slice(0, 10)] ?? 0) / 60); } catch { return 0; } }

/** Reading on this device: minutes today, in the last 7 and 30 days, days in a row, and books finished or under way. */
export function readingStats(): { today: number; week: number; month: number; streak: number; finished: number; open: number } {
  let t: Record<string, number> = {}; let places: Record<string, { pct: number }> = {};
  try { t = JSON.parse(localStorage.getItem("yuzu-reader-time") || "{}"); places = JSON.parse(localStorage.getItem("yuzu-reader") || "{}").places ?? {}; } catch { /* nothing read yet */ }
  const day = (back: number) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10); const min = (from: number, to: number) => { let s = 0; for (let i = from; i < to; i++) s += t[day(i)] ?? 0; return Math.round(s / 60); };
  let streak = 0; for (let i = (t[day(0)] ?? 0) >= 60 ? 0 : 1; (t[day(i)] ?? 0) >= 60; i++) streak++;
  const ps = Object.entries(places).filter(([id]) => !id.includes("#")).map(([, p]) => p); /* 2.6: a finished chapter has a mark of its own ("…#3"): it is not a book */ return { today: min(0, 1), week: min(0, 7), month: min(0, 30), streak, finished: ps.filter((p) => p.pct >= 97).length, open: ps.filter((p) => p.pct > 0 && p.pct < 97).length };
}
