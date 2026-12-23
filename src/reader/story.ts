import { storyKind } from "../lib/deckopts";
import { storyRoots } from "../lib/story";
// A deck built in sequence (a story, a Kafka text) as a document: one paragraph per line, in line order. Tapping a line
// in the reader opens that card's answer side (its translation and notes). Lines you have not studied yet can stay closed.
import { store } from "../lib/store";
import { lineText } from "../lib/line";
import { deckLang } from "../lib/deckopts";
import { escapeHtml } from "../lib/render";
import { MCQ_ID } from "../lib/mcq";
import { inRoom } from "./deckdoc";
import { IO_ID } from "../lib/occlusion";
import type { Doc, Section } from "./docs";
import type { Card } from "../lib/model";

export interface StoryInfo { root: string; title: string; group: string; lines: number; seen: number }
const last = (p: string) => p.split("::").pop() ?? p;
const parent = (p: string) => p.split("::").slice(0, -1).join("::");

let cardCache: { v: number; map: Map<string, Card[]> } | null = null;
/** note id → its cards (built once per collection change; cardsOfNote would scan every card for every line). */
export function cardsByNote(): Map<string, Card[]> {
  if (cardCache && cardCache.v === store.structureVersion) return cardCache.map;
  const map = new Map<string, Card[]>(); for (const c of store.cards.values()) { const a = map.get(c.nid); if (a) a.push(c); else map.set(c.nid, [c]); }
  cardCache = { v: store.structureVersion, map }; return map;
}
const studied = (cs: Card[] | undefined) => !!cs && cs.some((c) => c.state !== "new"); // 2.1: a card that was reset is new again

/** 2.6: the stories of the shelf. A deck set as a story that holds a whole course ("German", with its grammar and word decks) is not
 *  one text: the story shelf inside it is ("…::Geschichte"), and a course that holds reading texts but no story shelf is no story at all. Reading texts (deckdoc.ts) are listed on their own. */
function shelfStories(): string[] {
  const out = new Set<string>(); const under = new Map<string, Set<string>>(); const course = new Set<string>(); for (const r of storyRoots()) under.set(r, new Set());
  const seen = new Set<string>(); for (const c of store.cards.values()) { if (seen.has(c.source)) continue; seen.add(c.source); for (const [r, inner] of under) if (c.source.startsWith(r + "::")) { const m = /^(.*?::(?:Geschichte|Story))(?:::|$)/i.exec(c.source.slice(r.length)); if (m) inner.add(r + m[1]); else if (inRoom(c.source)) course.add(r); } }
  for (const [r, inner] of under) { if (inner.size && !/(^|::)(Geschichte|Story)$/i.test(r)) for (const i of inner) out.add(i); else if (!course.has(r)) out.add(r); }
  return [...out].filter((r) => !inRoom(r));
}
/** The shelf's texts: every story or course (one entry each, however many chapter packs it came in), then every other
 *  ordered deck that is not inside another one. */
export function listStories(): StoryInfo[] {
  const opts = store.settings.deckOpts ?? {}; const stories = shelfStories(); const declared = storyRoots(); const inStory = (p: string) => declared.some((r) => p === r || p.startsWith(r + "::"));
  const roots = Object.keys(opts).filter((p) => opts[p]?.ordered && !inStory(p) && !inRoom(p)).sort();
  const top = roots.filter((p) => !roots.some((q) => q !== p && p.startsWith(q + "::")));
  const byNote = cardsByNote(); const out: StoryInfo[] = [];
  for (const root of [...stories, ...top]) {
    const nids = store.lineOrder(root, stories.includes(root)).nids; if (nids.length < 3) continue;
    let seen = 0; for (const id of nids) if (studied(byNote.get(id))) seen++;
    out.push({ root, title: stories.includes(root) && /^(Geschichte|Story)$/i.test(last(root)) ? `${last(parent(root)) || last(root)} · ${last(root)}` : last(root), group: stories.includes(root) ? "Stories" : last(parent(root)) || "Texts", lines: nids.length, seen });
  }
  return out;
}
/** Stories are told once: by default a story under "Geschichte" shows only the lines already studied. */
export const spoilerSafe = (root: string) => storyKind(store.settings.deckOpts ?? {}, root) === "story";

export function storyDoc(root: string, all: boolean): Doc & { hidden: number } {
  const nids = store.lineOrder(root, storyRoots().includes(root) || storyKind(store.settings.deckOpts ?? {}, root) !== null).nids; const byNote = cardsByNote(); const lang = deckLang(store.settings.deckOpts ?? {}, root);
  const sections: Section[] = []; let cur: Section | null = null; let curDeck = ""; let hidden = 0;
  for (const id of nids) {
    const n = store.notes.get(id); if (!n) continue; const nt = store.notetypes.get(n.ntid); const cs = byNote.get(id);
    if (nt?.id === MCQ_ID || nt?.id === IO_ID || nt?.id === "yuzu-order" || nt?.id === "yuzu-match") continue;   // questions and picture cards are not part of the text (the 2.3.1 rule stays here: places and highlights are kept by section number, and a stricter rule would move them all)
    const deck = cs?.[0]?.source ?? root;
    if (!cur || deck !== curDeck) { cur = { title: deck === root ? last(root) : deck.slice(root.length + 2).split("::").join(" · "), html: "", nids: [] }; sections.push(cur); curDeck = deck; }
    if (!all && !studied(cs)) { hidden++; continue; }
    const text = lineText(n, nt, { lang }).replace(/\[tts:[^\]]*\]/g, "").trim(); if (!text || text.length > 900) continue;   // a title plate or a whole-text card is not a line
    const cls = nt?.kind === "cloze" ? "rd-line" : "rd-line rd-aside";
    cur.html += `<p class="${cls}" data-nid="${escapeHtml(id)}">${escapeHtml(text)}</p>`; cur.nids!.push(id);
  }
  return { id: "s:" + root, title: last(root), kind: "story", sections: sections.filter((s) => s.html), lang, urls: [], hidden };
}
/** The answer side of a line: the card's extra (cloze) or back, with read-aloud markers taken out. */
export function lineBack(nid: string): string {
  const n = store.notes.get(nid); if (!n) return ""; const nt = store.notetypes.get(n.ntid);
  const raw = nt?.kind === "cloze" ? (n.fields[1] ?? "") : (n.fields[1] ?? "");
  return raw.replace(/\[tts:[^\]]*\]/g, "").replace(/\[sound:[^\]]*\]/g, "").trim();
}
