// 2.2.1, the speed pass: every faster path gives exactly what the released code gave. The 2.2.0 bodies are kept below as the
// oracles (the functions named old…), and each thing a faster path relies on is checked after an answer, a pause, an import, a
// sync pull, a rename, a delete and the clock passing a due time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, interleaveBySystem } from "../src/lib/store.ts";
import type { Card, Note, Review } from "../src/lib/model.ts";
import { retrievability, replay, DEFAULT_W, toFsrs6, DAY } from "../src/scheduler/fsrs.ts";
import { fit, logLoss, samplesFrom, flattenSamples, lossPart, type FitResult, type Sample } from "../src/scheduler/optimize.ts";
import { compareLines, comparePaths } from "../src/lib/deckopts.ts";
import { handScheduled, stampSchedule, stampCard, mergeCards } from "../src/lib/sync.ts";
import { buildPackIndex } from "../src/import/pack.ts";

const mem = {} as Record<string, string>;
(globalThis as any).localStorage ??= { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; } };
// A small IndexedDB kept in memory, so imports and answers save as they do in the app.
function fakeIdb() {
  const stores = new Map<string, { keyPath: string; rows: Map<any, any> }>();
  const mkReq = (t: any, run: () => any) => { const r: any = { result: undefined, error: null, onsuccess: null, onerror: null }; t.pending++; queueMicrotask(() => { try { r.result = run(); } catch (e) { r.error = e; } t.pending--; if (r.error) r.onerror?.({ target: r }); else r.onsuccess?.({ target: r }); t.check(); }); return r; };
  const os = (t: any, name: string) => { const s = stores.get(name)!; const inRange = (k: any, q: any) => !q || (k >= q.lower && k <= q.upper); return {
    put: (v: any) => mkReq(t, () => { s.rows.set(v[s.keyPath], v); return v[s.keyPath]; }), get: (k: any) => mkReq(t, () => s.rows.get(k)), delete: (k: any) => mkReq(t, () => { s.rows.delete(k); }), clear: () => mkReq(t, () => { s.rows.clear(); }),
    getAll: (q?: any) => mkReq(t, () => [...s.rows.entries()].filter(([k]) => inRange(k, q)).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, v]) => v)), getAllKeys: (q?: any) => mkReq(t, () => [...s.rows.keys()].filter((k) => inRange(k, q)).sort()), count: () => mkReq(t, () => s.rows.size), createIndex() {} }; };
  const db: any = { objectStoreNames: { contains: (n: string) => stores.has(n) }, createObjectStore: (n: string, o: { keyPath: string }) => { stores.set(n, { keyPath: o.keyPath, rows: new Map() }); return { createIndex() {} }; }, close() {},
    transaction: () => { const t: any = { pending: 0, oncomplete: null, onerror: null, onabort: null, error: null, finished: false, objectStore: (n: string) => os(t, n), abort() { t.finished = true; t.onabort?.(); }, check() { setTimeout(() => { if (!t.finished && t.pending === 0) { t.finished = true; t.oncomplete?.(); } }, 0); } }; t.check(); return t; } };
  return { open: () => { const r: any = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null, readyState: "pending" }; setTimeout(() => { if (!stores.size) r.onupgradeneeded?.(); r.readyState = "done"; r.onsuccess?.(); }, 0); return r; } };
}
(globalThis as any).indexedDB ??= fakeIdb(); (globalThis as any).IDBKeyRange ??= { bound: (lower: any, upper: any) => ({ lower, upper }) };

type View = any; type ShapeJob = any;

// ------------------------------------------------------------------------------------------------ the 2.2.0 bodies (oracles)
function oldCardsIn(this: any, path: string, view: View = "decks"): Card[] {
    if (view === "smart") { const sd = this.settings.smart.find((x) => x.id === path); return sd ? this.cardsMatching(sd) : []; }
    if (!path) return [...this.cards.values()];
    // From the tree's shape: the node's members are found once per structure, then only looked up (current card objects).
    const sh = this.treeShape(view); const j = sh.index.get(path); if (j === undefined) return [];
    let ids = sh.members.get(j);
    if (!ids) { ids = []; for (let i = 0; i < sh.ids.length; i++) { const l = sh.lists[i]; for (let k = 0; k < l.length; k++) if (l[k] === j) { ids.push(sh.ids[i]); break; } } sh.members.set(j, ids); }
    const out: Card[] = []; for (const id of ids) { const c = this.cards.get(id); if (c) out.push(c); }
    return out;
}
function oldInterleave<T>(list: T[], groupOf: (x: T) => string): T[] {
  if (list.length < 3) return list;
  // 2.1: the same picks as before (the first of the next six from another group), from a six-card window: taking each card out
  // of the middle of the whole list made a large backlog of due reviews slow to queue (the work grew with its square)
  const out: T[] = []; const win: T[] = []; let p = 0; let last = "";
  const fill = () => { while (win.length < 6 && p < list.length) win.push(list[p++]); };
  fill();
  while (win.length) {
    let idx = win.findIndex((x) => groupOf(x) !== last);
    if (idx < 0) idx = 0;
    const x = win.splice(idx, 1)[0]; out.push(x); last = groupOf(x); fill();
  }
  return out;
}
function oldQueue(this: any, path: string, now = Date.now(), view: View = "decks", only: "all" | "due" | "new" = "all"): Card[] {
    // One pass over the scope (the whole collection for "", without copying it): due learning, due reviews, new cards by category.
    // 2.0.3: no limit (the setting at "no limit", or Keep going today) takes new cards a batch at a time, past every cap;
    // a deck set to "no limit" does the same for its own cards and they don't use up the other decks' share.
    const allFree = this.newUnlimited(now); const freePaths = allFree ? [] : this.freeDecks();
    const budget = only === "due" ? 0 : allFree ? Store.NEW_BATCH : Math.max(0, this.settings.newPerDay - this.newCountedToday(now, freePaths));
    const canNew = only !== "due" && (budget > 0 || freePaths.length > 0);
    const learning: Card[] = []; let review: Card[] = []; const byCat = new Map<string, Card[]>(); const play = new Map<string, Card[]>();
    // A deck set to strict order is one stream of its own (its subdecks don't take turns); a deck's new-card cap holds
    // for it and everything under it, inside the overall budget.
    const caps = canNew && !allFree ? this.capsLeft(now) : null;
    for (const c of path || view === "smart" ? oldCardsIn.call(this, path, view) : this.cards.values()) {
      if (c.suspended) continue;
      if (c.state === "new") { const pr = only !== "due" ? this.playRoot(c.source) : null; if (pr) (play.get(pr) ?? play.set(pr, []).get(pr)!).push(c); else if (canNew && !this.lockedDeck(c.source) && !this.waitsFor(c)) { const o = this.optsFor(c.source); const side = o.opts.side === true ? o.at.side : undefined; const sr = side ? null : this.storyRoot(c.source); const k = side ? "§~" + side : sr ? "§§" + sr : o.opts.ordered ? "§" + o.at.ordered : this.catOf(c.source); (byCat.get(k) ?? byCat.set(k, []).get(k)!).push(c); } }
      else if (only === "new" || c.due > now) continue;
      else if (c.state === "review") review.push(c);
      else learning.push(c);
    }
    learning.sort((a, b) => a.due - b.due);
    const order = this.settings.dueOrder;
    if (order === "forgotten") review.sort((a, b) => retrievability((now - a.lastReview) / DAY, a.stability) - retrievability((now - b.lastReview) / DAY, b.stability));
    else if (order === "rescue") review.sort((a, b) => retrievability((now - b.lastReview) / DAY, b.stability) - retrievability((now - a.lastReview) / DAY, a.stability)); // backlog: save the most memory per minute
    else if (order === "shuffle") { for (let i = review.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [review[i], review[j]] = [review[j], review[i]]; } }
    else review.sort((a, b) => a.due - b.due);
    if (this.settings.maxReviewsPerDay > 0) review = review.slice(0, Math.max(0, this.settings.maxReviewsPerDay - this.reviewedToday(now).reviews));
    review = oldInterleave(review, (c) => this.notes.get(c.nid)?.tags.find((t) => t.startsWith("auto::System::")) ?? this.catOf(c.source));
    // New cards: oldest first within each category, categories taken in turns so one deck can't hog the daily budget.
    // Only the first few of each category are ever taken, so they are picked in order rather than sorting 100k new cards.
    const lists = [...byCat].map(([k, l]) => { const side = k.startsWith("§~"); const story = side || k.startsWith("§§"); const root = story ? k.slice(2) : k.startsWith("§") ? k.slice(1) : null;
      let cmp = (a: Card, b: Card) => a.due - b.due || a.created - b.created;
      if (root !== null) { const nc = this.noteOrder(root); const sub = story || this.optsFor(root).opts.orderBy === "subdeck"; cmp = (a, b) => (sub ? comparePaths(a.source, b.source) : 0) || nc(this.notes.get(a.nid), this.notes.get(b.nid)) || a.ord - b.ord || a.created - b.created; }
      const key = root ?? k; const mayFree = freePaths.some((p) => p === key || p.startsWith(key + "::") || key.startsWith(p + "::"));
      return Object.assign(Store.orderedTaker(l, cmp), { key, mayFree, side, dead: false, first: !side && (this.optsFor(root ?? k).opts.priority ?? this.storyKindOf(root ?? k) === "story") }); });   // a story leads the day's new cards unless its deck says otherwise
    lists.sort((a, b) => Number(b.first) - Number(a.first)); // priority decks first (their turn comes before the others' in every round)
    // Bury siblings: one card per note a day (notes seen today and learning cards count). Reviews are filtered; new cards are
    // picked around it, so a buried sibling's place goes to the next new card and the day's new-card count stays full.
    const seenNotes = new Set<string>(); const bury = this.settings.burySiblings;
    if (bury) {
      const start = this.dayStart(now);
      for (let i = this.reviews.length - 1; i >= 0 && this.reviews[i].ts >= start; i--) { const c = this.cards.get(this.reviews[i].cid); if (c) seenNotes.add(c.nid); }
      for (const c of learning) seenNotes.add(c.nid);
      review = review.filter((c) => { if (seenNotes.has(c.nid)) return false; seenNotes.add(c.nid); return true; });
    }
    // 2.0.7 Play in order: a deck's whole stream, note by note in its sequence, a batch at a time (Study asks for the next
    // batch when one runs out). No cap, no waits, no turns; siblings come one after the other in card order.
    const playFresh: Card[] = [];
    for (const l of play.values()) { const t = Store.orderedTaker(l, (a, b) => compareLines(this.notes.get(a.nid), this.notes.get(b.nid)) || a.ord - b.ord || a.created - b.created, Store.NEW_BATCH); // 2.1: the picker keeps a whole batch (with its default of 32, the 33rd card sorted every new card left in the deck, on every queue)
      for (let k = 0; k < Store.NEW_BATCH && t.left() > 0; k++) { const c = t.take(); playFresh.push(c); seenNotes.add(c.nid); } }
    let fresh: Card[] = [];
    const firstN = lists.filter((l) => l.first).length;
    let freeTaken = 0;
    for (let i = 0; lists.some((l) => !l.dead && l.left() > 0); i++) {
      const room = fresh.length - freeTaken < budget, freeRoom = freePaths.length > 0 && freeTaken < Store.NEW_BATCH;
      if (!room && !freeRoom) break;
      // a priority deck is drained (to its cap) before the round robin of the rest begins
      const live = firstN ? lists.slice(0, firstN).find((l) => !l.dead && l.left() > 0) : undefined;
      const l = live ?? lists[i % lists.length]; if (l.dead || !l.left()) continue;
      if (!room && !l.mayFree) { l.dead = true; continue; } // the day's share is used and nothing here is set to no limit
      const c = l.take();
      const free = freePaths.length > 0 && this.noLimitDeck(c.source);
      if (free ? !freeRoom : !room) continue;
      if (free) { if (bury) { if (seenNotes.has(c.nid)) continue; seenNotes.add(c.nid); } fresh.push(c); freeTaken++; continue; }
      const capped = caps ? this.capPaths(c.source).find((p) => Store.capStart(caps, p) <= 0) : undefined;
      if (capped !== undefined) { if (l.key === capped || l.key.startsWith(capped + "::")) l.dead = true; continue; } // this deck's day is full (the whole list, when the cap covers it)
      if (bury) { if (seenNotes.has(c.nid)) continue; seenNotes.add(c.nid); }
      if (caps) for (const p of this.capPaths(c.source)) caps.set(p, Store.capStart(caps, p) - 1);
      fresh.push(c);
    }
    // A story opens the session (1.15): today's new story lines come before anything else, so the day starts with the story and
    // not with whichever word happens to be due. Settings → "Stories open the session" turns it off.
    let lead: Card[] = [];
    if (this.settings.storyFirst !== false && fresh.length) { const isStory = (c: Card) => { if (this.optsFor(c.source).opts.side === true) return false; const r = this.storyRoot(c.source); return !!r && this.storyKindOf(r) === "story"; }; lead = fresh.filter(isStory); if (lead.length) fresh = fresh.filter((c) => !isStory(c)); }
    if (playFresh.length) fresh = [...playFresh, ...fresh];
    // Interleave new cards among reviews so a session isn't all-new at the end.
    const out: Card[] = [...lead, ...learning];
    const step = fresh.length ? Math.max(1, Math.floor((review.length + fresh.length) / fresh.length)) : Infinity;
    let fi = 0;
    for (let i = 0; i < review.length; i++) {
      out.push(review[i]);
      if ((i + 1) % step === 0 && fi < fresh.length) out.push(fresh[fi++]);
    }
    while (fi < fresh.length) out.push(fresh[fi++]);
    return out;
}
function oldLineOrder(this: any, root: string, bySubdeck = false): { nids: string[]; pos: Map<string, number>; deck: Map<string, string> } {
  const noCache = new Map<string, any>();
    const o = this.optsFor(root).opts; const playing = o.playInOrder === true && !bySubdeck; const by = playing ? "play" : `${bySubdeck ? "subdeck" : o.orderBy ?? "line"}|${o.orderField ?? ""}`;
    const hit = noCache.get(root); if (hit && hit.sv === this.structureVersion && hit.by === by) return hit;
    const deck = new Map<string, string>(); const stream = playing && this.playRoot(root) === root; // (the deck that is played in order itself, not a story under it that only inherits the option)
    for (const c of oldCardsIn.call(this, root, "decks")) { if (stream && (c.suspended || this.playRoot(c.source) !== root)) continue; // 2.1: "line N of M" counts what the stream really plays (not paused notes, not a deck that opted out)
      const d = deck.get(c.nid); if (d === undefined || comparePaths(c.source, d) < 0) deck.set(c.nid, c.source); }
    const nc = playing ? compareLines : this.noteOrder(root);
    const nids = [...deck.keys()].sort((a, b) => (!playing && (bySubdeck || o.orderBy === "subdeck") ? comparePaths(deck.get(a)!, deck.get(b)!) : 0) || nc(this.notes.get(a), this.notes.get(b)));
    const pos = new Map<string, number>(); nids.forEach((id, i) => pos.set(id, i));
    const out = { sv: this.structureVersion, by, nids, pos, deck }; if (noCache.size > 12 && !noCache.has(root)) { const oldest = noCache.keys().next().value; if (oldest !== undefined) noCache.delete(oldest); } // 2.1: the oldest one goes, not all of them (the 66k-line play order was rebuilt each time)
    noCache.delete(root); noCache.set(root, out); return out;
}
function oldMasteryRaw(this: any, now: number, sum = new Map<string, { ms: number; n: number }>()) {
    const out = new Map<string, { unseen: number; learning: number; developing: number; mastered: number; durable: number; total: number; secs: number | null }>();
    const get = (k: string) => out.get(k) ?? out.set(k, { unseen: 0, learning: 0, developing: 0, mastered: 0, durable: 0, total: 0, secs: null }).get(k)!;
    for (const c of this.cards.values()) {
      if (c.suspended) continue;
      const n = this.notes.get(c.nid); if (!n) continue;
      const m = this.masteryOf(c, now);
      for (const t of n.tags) if (t.startsWith("auto::System::")) { const e = get(t.slice(14)); e[m]++; e.total++; }
    }
    for (const r of this.reviews) {
      if (r.ts < now - 30 * DAY || !r.durationMs || r.durationMs > 120000) continue;
      const n = this.notes.get(this.cards.get(r.cid)?.nid ?? ""); if (!n) continue;
      for (const t of n.tags) if (t.startsWith("auto::System::")) { const e = sum.get(t.slice(14)) ?? sum.set(t.slice(14), { ms: 0, n: 0 }).get(t.slice(14))!; e.ms += r.durationMs; e.n++; }
    }
    for (const [k, v] of sum) if (out.has(k) && v.n >= 5) out.get(k)!.secs = v.ms / v.n / 1000;
    return out;
}
function oldDrillQueue(this: any, n = 30, now = Date.now()): Card[] {
    const sysOf = (c: Card) => this.notes.get(c.nid)?.tags.find((t) => t.startsWith("auto::System::")) ?? c.source.split("::").slice(0, 3).join("::");
    const live = [...this.cards.values()].filter((c) => !c.suspended && c.state !== "new" && c.lastReview);
    const score = (c: Card) => retrievability((now - c.lastReview) / DAY, c.stability) - (c.due <= now ? 1 : 0); // due cards first, then the shakiest
    live.sort((a, b) => score(a) - score(b)); const seenNotes = new Set<string>(); const pool: Card[] = [];
    for (const c of live) { if (seenNotes.has(c.nid)) continue; seenNotes.add(c.nid); pool.push(c); if (pool.length >= n * 6) break; }
    const groups = new Map<string, Card[]>(); for (const c of pool) (groups.get(sysOf(c)) ?? groups.set(sysOf(c), []).get(sysOf(c))!).push(c);
    const lists = [...groups.values()]; const out: Card[] = [];
    for (let i = 0; out.length < n && lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length && out.length < n) out.push(l[i]);
    return out;
}
/** What 2.2.0's rebuildMemory would write (everything before it writes). */
function oldRebuildOut(this: any, now: number): Card[] {
    const by = new Map<string, Review[]>();
    for (const r of this.reviews) (by.get(r.cid) ?? by.set(r.cid, []).get(r.cid)!).push(r);
    const out: Card[] = [];
    for (const [cid, list] of by) {
      const c = this.cards.get(cid); if (!c || c.state === "new") continue;
      // 2.1: the log alone doesn't describe every card. A page that was read is parked on purpose (readonce.ts), so it stays parked.
      if (this.notes.get(c.nid)?.read) continue;
      if (c.reps > list.length) continue; // (2.4's one new rule, added to this 2.2.0 body: a card with more repetitions than its log holds had its memory handed over, and stays as it is)
      list.sort((a, b) => a.ts - b.ts);
      // A Reset shows in the log as a later review made from "new": what came before it no longer describes this card.
      let from = 0; for (let i = list.length - 1; i > 0; i--) if (list[i].state === "new") { from = i; break; }
      const r = replay(c, from ? list.slice(from) : list, this.settings.scheduler.w, this.settings.scheduler.desiredRetention);
      if ((c.mod ?? 0) > (r.lastReview ?? 0) && c.lastReview > r.lastReview) continue; // has a review this replay doesn't know yet
      // The memory (stability, difficulty) always follows the new weights. The date follows only for a card that is in review on
      // both sides and wasn't given its date by hand (Set due date, postpone, bring forward): a card still in its learning steps
      // keeps its step and its minutes, and a hand-set date stays where it was put.
      const keepDate = c.state !== "review" || r.state !== "review" || handScheduled(c);
      const next: Card = keepDate ? { ...c, stability: r.stability, difficulty: r.difficulty } : { ...c, stability: r.stability, difficulty: r.difficulty, due: r.due };
      // Only cards whose schedule really moved get a new edit time (so a re-tune never overrides another device's newer reviews).
      if (Math.abs(next.due - c.due) < 3600000 && Math.abs(next.stability - c.stability) < 1e-3 && Math.abs(next.difficulty - c.difficulty) < 1e-3) continue;
      out.push(handScheduled(c) ? stampSchedule(c, next, now) : { ...next, mod: now });
    }
    return out;
}
function oldRunShapeJob(this: any, job: ShapeJob, budget: number): boolean {
    if (job.done) return true;
    if (job.sv !== this.structureVersion) { job = this.shapeJob(job.view); }
    const t0 = performance.now(); const { view, paths, names, index, parent, ids, lists, byKey } = job;
    const nodeOf = (p: string): number => {
      let j = index.get(p); if (j !== undefined) return j;
      const parts = p.split("::"); const par = parts.length < 2 ? 0 : nodeOf(parts.slice(0, -1).join("::"));
      j = paths.length; paths.push(p); names.push(parts[parts.length - 1]); parent.push(par); index.set(p, j); return j;
    };
    const chainKey = (ps: string[]): Int32Array => {
      const out: number[] = [];
      for (const p of ps) { let j = nodeOf(p); const from = out.length; while (j > 0) { out.push(j); j = parent[j]; } if (ps.length > 1) { /* drop nodes already counted through another path */ const seen = new Set(out.slice(0, from)); let w = from; for (let r = from; r < out.length; r++) if (!seen.has(out[r])) out[w++] = out[r]; out.length = w; } }
      return Int32Array.from(out);
    };
    const empty = new Int32Array(0);
    for (let n = 0; ; n++) {
      if ((n & 1023) === 0 && n && performance.now() - t0 > budget) return false;
      const r = job.it.next(); if (r.done) break; const c = r.value;
      const key = view === "decks" ? "d" + c.source : c.nid; let l = byKey.get(key);
      if (!l) { const ps = this.paths(c, view); l = ps.length ? chainKey(ps) : empty; byKey.set(key, l); }
      ids.push(c.id); lists.push(l);
    }
    const order = paths.map((_, i) => i).slice(1).sort((a, b) => names[a].localeCompare(names[b]));
    job.done = true; this.shapeJobs.delete(view);
    if (job.sv === this.structureVersion) this.shapes.set(view, { sv: job.sv, paths, names, index, parent: Int32Array.from(parent), order, ids, lists, members: new Map() });
    return true;
}
function oldShapeOf(s: any, view: string) {
  const fake: any = { structureVersion: s.structureVersion, paths: (c: Card, v: any) => s.paths(c, v), shapes: new Map(), shapeJobs: new Map(), shapeJob() { throw new Error("the structure did not change"); } };
  const job = { view, sv: s.structureVersion, it: s.cards.values(), paths: [""], names: ["All"], index: new Map([["", 0]]), parent: [-1], ids: [], lists: [], byKey: new Map(), done: false };
  oldRunShapeJob.call(fake, job, Infinity); return fake.shapes.get(view);
}
const LO = [0.001, 0.001, 0.001, 0.001, 1, 0.001, 0.001, 0.001, 0, 0, 0.001, 0.001, 0.001, 0.001, 0, 0, 1, 0, 0, 0.01, 0.1];
const HI = [100, 100, 100, 100, 10, 4, 4, 0.75, 4.5, 0.8, 3.5, 5, 0.25, 0.9, 4, 1, 6, 2, 2, 0.8, 0.8];
const FIT = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 20];
async function oldFit(reviews: Review[], start0: number[] = DEFAULT_W, opts: { iterations?: number; minSamples?: number; onProgress?: (i: number, loss: number) => void; yieldEvery?: number; maxCards?: number } = {}): Promise<FitResult> {
  // At most ~6,000 cards' histories (picked evenly, so the fit stays representative): enough for stable weights and
  // keeps every pass short, so a phone with a million reviews never freezes. The loop yields to the UI often.
  let samples = samplesFrom(reviews); const MAX = opts.maxCards ?? 6000;
  if (samples.length > MAX) { const step = samples.length / MAX; samples = Array.from({ length: MAX }, (_, i) => samples[Math.floor(i * step)]); }
  const start = toFsrs6(start0);
  const base = logLoss(start, samples);
  const iterations = opts.iterations ?? 120, minSamples = opts.minSamples ?? 400;
  if (base.n < minSamples) return { w: start, before: base.loss, after: base.loss, n: base.n, iterations: 0 };
  let w = start.slice(); let best = base.loss; let bestW = w.slice();
  // Adam on the day-scale parameters (FIT), numerical gradients.
  const m = new Array(21).fill(0), v = new Array(21).fill(0); const b1 = 0.9, b2 = 0.999, eps = 1e-8;
  let lr = 0.05;
  for (let it = 1; it <= iterations; it++) {
    const f0 = logLoss(w, samples).loss;
    const g = new Array(21).fill(0);
    for (const k of FIT) {
      const h = Math.max(1e-3, Math.abs(w[k]) * 1e-2);
      const wp = w.slice(); wp[k] = Math.min(HI[k], w[k] + h);
      if (wp[k] === w[k]) { wp[k] = Math.max(LO[k], w[k] - h); }
      const fp = logLoss(wp, samples).loss;
      g[k] = wp[k] !== w[k] ? (fp - f0) / (wp[k] - w[k]) : 0;
      if (opts.yieldEvery) await new Promise((r) => setTimeout(r, 0)); // one short pass at a time: the UI never waits long
    }
    for (const k of FIT) {
      m[k] = b1 * m[k] + (1 - b1) * g[k]; v[k] = b2 * v[k] + (1 - b2) * g[k] * g[k];
      const mh = m[k] / (1 - Math.pow(b1, it)), vh = v[k] / (1 - Math.pow(b2, it));
      // scale the step with the parameter's range so big parameters (w3 ≈ 8) can move
      const scale = Math.max(0.05, Math.abs(w[k]));
      w[k] = Math.min(HI[k], Math.max(LO[k], w[k] - lr * scale * mh / (Math.sqrt(vh) + eps)));
    }
    const f1 = logLoss(w, samples).loss;
    if (f1 < best) { best = f1; bestW = w.slice(); } else lr *= 0.9;
    opts.onProgress?.(it, f1);
    if (opts.yieldEvery && it % opts.yieldEvery === 0) await new Promise((r) => setTimeout(r, 0)); // keep the UI responsive
  }
  return { w: bestW, before: base.loss, after: best, n: base.n, iterations };
}


// ------------------------------------------------------------------------------------------------------------ a collection
const CLOZE = { id: "yuzu-cloze", name: "Yuzu Cloze", kind: "cloze", fields: ["Text", "Extra", "Image", "Source"], templates: [{ name: "Cloze", qfmt: "{{cloze:Text}}", afmt: "{{cloze:Text}}<br>{{Extra}}" }], css: "" } as any;
const BASIC = { id: "yuzu-basic", name: "Yuzu Basic", kind: "basic", fields: ["Front", "Back", "Image", "Source"], templates: [{ name: "Card 1", qfmt: "{{Front}}", afmt: "{{Back}}" }, { name: "Card 2", qfmt: "{{Back}}", afmt: "{{Front}}" }], css: "" } as any;
const rng = (seed: number) => { let x = seed; return () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); };
const T0 = Date.now();
const PLAY = "German::Mephisto";
const SYSTEMS = ["Cardiology", "Pulmonology", "Neurology", "Renal", "Endocrine"];
/** About 3,600 notes and 5,000 cards: a deck played in order (most of the collection, with a sequence, ties, paused cards and
 *  a subdeck that opted out), an ordered deck, a deck ordered by subdeck, capped and uncapped decks, cards in every state
 *  with a review log behind them, a few dates set by hand. */
function world(seed = 11): Store {
  const r = rng(seed); const s = new Store(); (s as any).touch = () => {}; (s as any).scheduleSync = () => {}; s.loaded = true;
  s.notetypes.set(CLOZE.id, CLOZE); s.notetypes.set(BASIC.id, BASIC);
  s.settings = { ...s.settings, newPerDay: 20, rollover: 4, burySiblings: true, maxReviewsPerDay: 0, storyFirst: true, dueOrder: "forgotten", sync: { ...s.settings.sync, auto: false },
    deckOpts: { [PLAY]: { playInOrder: true, spaceCards: false /* 2.3: these checks compare with 2.2.0's order; the spaced order has its own in v230-spacing */ }, [PLAY + "::Frei"]: { playInOrder: false }, "Medizin::Fälle": { ordered: true }, "Medizin::Kurs": { ordered: true, orderBy: "subdeck" }, "Medizin::Knapp": { newPerDay: 3 }, "Medizin::Offen": { newPerDay: 9999 } } as any };
  const reviews: Review[] = []; const late: Card[] = []; let k = 0;
  const decks: [string, number, "cloze" | "basic"][] = [];
  for (let c = 1; c <= 12; c++) decks.push([`${PLAY}::A1::Kapitel ${c}`, 110, "cloze"]);
  decks.push([`${PLAY}::A2::Drills`, 500, "basic"], [`${PLAY}::Archiv::Alt`, 300, "basic"], [`${PLAY}::Frei`, 120, "basic"],
    ["Medizin::Fälle::Kapitel 2", 180, "cloze"], ["Medizin::Fälle::Kapitel 10", 180, "cloze"], ["Medizin::Kurs::Teil 1", 90, "basic"], ["Medizin::Kurs::Teil 2", 90, "basic"], ["Medizin::Knapp", 120, "basic"], ["Medizin::Offen", 150, "basic"], ["Medizin::Kardio::EKG", 200, "basic"], ["Sonstiges", 60, "basic"]);
  const seqs = Array.from({ length: 2400 }, (_, i) => i + 1); for (let i = seqs.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [seqs[i], seqs[j]] = [seqs[j], seqs[i]]; }
  for (const [deck, n, kind] of decks) for (let i = 0; i < n; i++) {
    const nid = "n" + String(++k).padStart(5, "0"); const inPlay = deck.startsWith(PLAY);
    const tags: string[] = []; if (r() < 0.6) tags.push("auto::System::" + SYSTEMS[Math.floor(r() * SYSTEMS.length)]); if (r() < 0.15) tags.push("auto::System::" + SYSTEMS[Math.floor(r() * SYSTEMS.length)]); if (r() < 0.3) tags.push("thema::" + (k % 9));
    const seq = inPlay && r() < 0.85 ? (r() < 0.03 ? 7 : seqs[k % seqs.length]) : undefined; // (a few lines share a number)
    s.notes.set(nid, { id: nid, ntid: kind === "cloze" ? CLOZE.id : BASIC.id, guid: nid, fields: kind === "cloze" ? [`Zeile ${k} hat eine {{c1::Lücke ${k % 97}}} im Satz`, "", "", ""] : [`Wort ${k} der Liste`, `Bedeutung ${k % 211} und mehr`, "", ""], tags, created: Math.floor(k / 3), modified: 1, ...(seq !== undefined ? { seq } : {}) } as Note);
    const sibs = kind === "basic" && r() < 0.7 ? 2 : 1;
    for (let ord = 0; ord < sibs; ord++) {
      const u = r(); let c: Card = { id: `${nid}-${ord}`, nid, ord, state: "new", suspended: r() < 0.08 || (deck.endsWith("Alt") && i % 5 === 0), flag: 0, due: k, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: 0, step: 0, created: Math.floor(k / 2), mod: 1, source: deck } as Card;
      if (u >= 0.55) { // studied: a log of one to six reviews, some on the same day, some forgotten
        const n2 = 1 + Math.floor(r() * 6); let t = T0 - (20 + r() * 60) * DAY; let st = "new"; let last = 0;
        for (let q = 0; q < n2 && t < T0 - 60000; q++) { const rating = (r() < 0.18 ? 1 : r() < 0.2 ? 2 : r() < 0.85 ? 3 : 4) as 1 | 2 | 3 | 4; reviews.push({ id: `${c.id}-${Math.floor(t)}`, cid: c.id, ts: Math.floor(t), rating, state: st as any, elapsedDays: 0, scheduledDays: 0, durationMs: 2000 + Math.floor(r() * 9000) }); last = Math.floor(t); st = rating === 1 ? "relearning" : "review"; t += (r() < 0.3 ? 0.01 + r() * 0.5 : 1 + r() * 12) * DAY; }
        const learning = u >= 0.9; const stability = 1 + r() * 60;
        c = { ...c, state: learning ? (r() < 0.5 ? "learning" : "relearning") : "review", reps: n2, lapses: Math.floor(r() * 3), stability, difficulty: 3 + r() * 5, lastReview: last, mod: last, due: learning ? T0 + (r() * 4 - 1) * 3600000 : Math.floor(T0 + (r() * 30 - 10) * DAY) };
        if (!learning && r() < 0.03) c = stampSchedule(c, { ...c, due: Math.floor(T0 + r() * 40 * DAY) }, last + 5000); // a date set by hand
      }
      if (ord === 1 && r() < 0.25) late.push(c); else s.cards.set(c.id, c); // (some second cards sit far from their first)
    }
  }
  for (const c of late) s.cards.set(c.id, c);
  reviews.sort((a, b) => a.ts - b.ts); s.reviews = reviews;
  return s;
}
const PATHS = ["", "German", PLAY, PLAY + "::A1", PLAY + "::A1::Kapitel 3", PLAY + "::A2::Drills", PLAY + "::Archiv", PLAY + "::Frei", "Medizin", "Medizin::Fälle", "Medizin::Kurs", "Medizin::Knapp", "Medizin::Offen", "Sonstiges", "nowhere"];
function sameCards(got: Card[], want: Card[], what: string) {
  assert.equal(got.length, want.length, `${what}: ${got.length} cards, expected ${want.length}`);
  for (let i = 0; i < want.length; i++) if (got[i] !== want[i]) assert.fail(`${what}: place ${i} holds ${got[i]?.id}, expected ${want[i]?.id}`);
}
function allPaths(s: Store): string[] { const out: string[] = []; const walk = (n: any) => { out.push(n.path); n.children.forEach(walk); }; walk(s.tree("decks")); return out; }
function checkCardsIn(s: Store, what: string) {
  for (const p of [...new Set([...PATHS, ...allPaths(s)])]) sameCards(s.cardsIn(p), oldCardsIn.call(s, p), `${what}: cardsIn("${p}")`);
  for (const p of ["Cardiology", "Renal", "Unclassified"]) sameCards(s.cardsIn(p, "systems"), oldCardsIn.call(s, p, "systems"), `${what}: cardsIn("${p}", systems)`);
}
function seeded<T>(f: () => T): T { const real = Math.random; const r = rng(99); Math.random = r; try { return f(); } finally { Math.random = real; } }
function checkQueues(s: Store, now: number, what: string, paths = PATHS) {
  const was = s.settings.dueOrder;
  for (const order of ["forgotten", "rescue", "due", "shuffle"] as const) {
    s.settings = { ...s.settings, dueOrder: order as any };
    for (const p of paths) for (const only of ["all", "due", "new"] as const) {
      const want = seeded(() => oldQueue.call(s, p, now, "decks", only)); const got = seeded(() => s.queue(p, now, "decks", only));
      sameCards(got, want, `${what}: queue("${p}", ${order}, ${only})`);
    }
  }
  s.settings = { ...s.settings, dueOrder: "forgotten" as any };
  for (const p of ["Cardiology", "Unclassified"]) sameCards(s.queue(p, now, "systems"), oldQueue.call(s, p, now, "systems"), `${what}: queue("${p}", systems)`);
  s.settings = { ...s.settings, dueOrder: was };
}
function checkLines(s: Store, what: string) {
  for (const root of [PLAY, PLAY + "::A1", PLAY + "::Frei", "Medizin::Fälle", "Medizin::Kurs", "Sonstiges"]) for (const sub of [false, true]) {
    (s as any).lineCache.clear(); const got = s.lineOrder(root, sub); const want = oldLineOrder.call(s, root, sub);
    assert.deepEqual(got.nids, want.nids, `${what}: lineOrder("${root}", ${sub})`); assert.deepEqual([...got.pos], [...want.pos]); assert.deepEqual([...got.deck], [...want.deck]);
  }
}
const flatShape = (sh: any) => ({ paths: sh.paths, names: sh.names, index: [...sh.index], parent: Array.from(sh.parent), order: sh.order, ids: sh.ids, lists: sh.lists.map((l: Int32Array) => Array.from(l)) });
function checkShapes(s: Store, what: string) {
  for (const v of ["decks", "systems", "tags"]) { (s as any).shapes.clear(); assert.deepEqual(flatShape((s as any).treeShape(v)), flatShape(oldShapeOf(s, v)), `${what}: the ${v} tree's shape`); }
}
/** performance.now() that jumps 20 ms on every look, so every sliced job takes a breath whenever it may. */
async function fastClock<T>(f: () => Promise<T>): Promise<T> { const real = performance.now; let t = 1000; (performance as any).now = () => (t += 20); try { return await f(); } finally { (performance as any).now = real; } }

// ----------------------------------------------------------------------------------------------------------------- tests
test("the collection the checks run on is not a toy", () => {
  const s = world(); const play = s.cardsIn(PLAY);
  assert.ok(s.cards.size > 4000 && s.notes.size > 3000 && s.reviews.length > 6000, `${s.cards.size} cards, ${s.notes.size} notes, ${s.reviews.length} reviews`);
  assert.ok(play.length >= 512 && play.length * 8 >= s.cards.size, "the played deck is large enough for the one-walk path");
  assert.ok((s as any).treeShape("decks").spots.has((s as any).treeShape("decks").index.get(PLAY)), "and that path was taken");
  assert.ok(!(s as any).treeShape("decks").spots.has((s as any).treeShape("decks").index.get("Sonstiges")), "a small deck is still looked up card by card");
  const q = s.queue("", T0); assert.ok(q.filter((c) => c.state === "new").length >= 100 && q.filter((c) => c.state === "review").length > 200 && q.some((c) => c.state === "learning"));
});

test("cardsIn: a large deck read in one walk gives the same cards, in the same order, as looking each one up", () => {
  const s = world(); checkCardsIn(s, "fresh");
  sameCards(s.cardsIn(PLAY), s.cardsIn(PLAY), "asked twice"); assert.notEqual(s.cardsIn(PLAY), s.cardsIn(PLAY), "each caller gets a list of its own");
});

test("queue: the same cards in the same order as 2.2.0, for every deck, order and kind", () => {
  const s = world(); checkQueues(s, T0, "now");
  const s2 = world(23); checkQueues(s2, T0, "another collection");
});

test("queue, cardsIn, line order and tree shape stay right after answers, pauses, the clock, an import, a pull, a rename and a delete", async () => {
  const s = world(); let now = T0;
  // answers (Again, Hard, Good, Easy) down the played deck and the whole collection
  const some = [...s.queue(PLAY, now).slice(0, 30), ...s.queue("Medizin", now).slice(0, 30)];
  for (let i = 0; i < some.length; i++) { now += 7000; await s.answer(some[i].id, ((i % 4) + 1) as any, 3000, now); }
  for (const c of s.cardsIn(PLAY)) assert.equal(c, s.cards.get(c.id), "an answered card is the card as it now is");
  assert.ok(some.some((c) => s.cards.get(c.id) !== c)); checkCardsIn(s, "after answers"); checkQueues(s, now + 1000, "after answers");
  // the clock: learning steps and reviews fall due
  checkQueues(s, now + 20 * 60000, "twenty minutes on", [PLAY, "", "Medizin"]); checkQueues(s, now + 3 * DAY, "three days on", [PLAY, "", "Medizin"]); checkQueues(s, now + 40 * DAY, "forty days on", [PLAY, ""]);
  // pauses
  const paused = s.queue(PLAY, now).filter((_, i) => i % 9 === 0).slice(0, 25); for (const c of paused) await s.setSuspended(c.id, true);
  assert.ok(paused.length >= 20 && paused.every((c) => s.cards.get(c.id)!.suspended)); checkCardsIn(s, "after pauses"); checkQueues(s, now + 2000, "after pauses"); checkLines(s, "after pauses");
  // an import: new cards in the played deck and outside it
  const pack = (cat: string, id: string) => ({ yuzu_pack: 1, id, name: id, category: cat, cards: Array.from({ length: 30 }, (_, i) => ({ id: "c" + i, type: "basic", front: `Neue Frage ${id} ${i} zur Probe`, back: `Neue Antwort ${i}` })) });
  const before = s.cards.size; await s.importPack(pack(PLAY + "::A1::Kapitel 3", "speed-a")); await s.importPack(pack("Medizin::Neu", "speed-b")); assert.equal(s.cards.size, before + 60);
  checkCardsIn(s, "after an import"); checkQueues(s, now + 3000, "after an import"); checkLines(s, "after an import"); checkShapes(s, "after an import");
  // a pull from another device: cards moved to another deck, new cards for notes that are here, one card gone
  const t = now + 4000; const mine = s.cardsIn(PLAY + "::A2::Drills").slice(0, 12); const remote: Card[] = mine.map((c) => stampCard(c, { ...c, source: PLAY + "::A1::Kapitel 1" }, t, ["d"]));
  for (const c of s.cardsIn("Medizin::Knapp").slice(0, 8)) remote.push({ ...c, id: c.id + "-x", ord: 7, state: "new", due: 5, reps: 0, lastReview: 0, mod: t } as Card);
  const pulled = mergeCards(s.cards, remote, s.tombstones, { notes: s.notes, changed: [] }); assert.ok(pulled >= 20, `${pulled} cards came in`);
  s.cards.delete(s.cardsIn("Sonstiges")[3].id); (s as any).bump();
  assert.equal(s.cards.get(mine[0].id)!.source, PLAY + "::A1::Kapitel 1"); checkCardsIn(s, "after a pull"); checkQueues(s, now + 5000, "after a pull"); checkLines(s, "after a pull"); checkShapes(s, "after a pull");
  // a rename
  assert.ok((await s.renamePath(PLAY + "::A2", PLAY + "::Stufe A2")) > 400); assert.equal(s.cardsIn(PLAY + "::A2").length, 0); assert.ok(s.cardsIn(PLAY + "::Stufe A2").length > 400);
  checkCardsIn(s, "after a rename"); checkQueues(s, now + 6000, "after a rename", [...PATHS, PLAY + "::Stufe A2"]); checkLines(s, "after a rename");
  // a delete
  await s.deleteNotes([...s.notes.keys()].filter((_, i) => i % 41 === 0)); checkCardsIn(s, "after a delete"); checkQueues(s, now + 7000, "after a delete"); checkLines(s, "after a delete"); checkShapes(s, "after a delete");
});

test("cardsIn: a change that slipped past the watch still gets the old answer (the walk checks every card it passes)", () => {
  const s = world(); checkCardsIn(s, "fresh"); const victim = s.cardsIn(PLAY)[700];
  Map.prototype.delete.call(s.cards, victim.id); // gone, and nothing was told
  checkCardsIn(s, "a card removed behind the store's back"); assert.ok(!s.cardsIn(PLAY).includes(victim));
  Map.prototype.set.call(s.cards, victim.id, victim); // back, but now last in the map: the count fits and the places don't
  checkCardsIn(s, "a card moved behind the store's back"); assert.ok(s.cardsIn(PLAY).includes(victim));
});

test("interleaveBySystem: the same order as 2.2.0", () => {
  const r = rng(5);
  for (let round = 0; round < 300; round++) {
    const n = round < 40 ? round : Math.floor(r() * 400); const groups = 1 + Math.floor(r() * 6);
    const list = Array.from({ length: n }, (_, i) => ({ i, g: "g" + Math.floor(r() * r() * groups) })); let asked = 0;
    const got = interleaveBySystem(list, (x) => { asked++; return x.g; }); const want = oldInterleave(list, (x) => x.g);
    assert.deepEqual(got.map((x) => x.i), want.map((x) => x.i)); if (n >= 3) assert.equal(asked, n, "each card's group is asked for once"); else assert.equal(got, list);
  }
});

test("firstInLine: the first cards in play order, as the 2.2.0 picker gave them (ties, missing notes, odd numbers)", () => {
  const r = rng(8); const notes = new Map<string, Note>();
  for (let i = 0; i < 300; i++) notes.set("n" + i, { id: "n" + i, ntid: "x", guid: "", fields: [], tags: [], created: Math.floor(r() * 20), modified: 1, ...(r() < 0.7 ? { seq: Math.floor(r() * 40) } : {}) } as any);
  for (let round = 0; round < 120; round++) {
    const len = Math.floor(r() * 500); const list: Card[] = Array.from({ length: len }, (_, i) => ({ id: "c" + i, nid: "n" + Math.floor(r() * 330), ord: r() < 0.05 ? (undefined as any) : Math.floor(r() * 3), created: Math.floor(r() * 5) } as Card));
    const cmp = (a: Card, b: Card) => compareLines(notes.get(a.nid), notes.get(b.nid)) || a.ord - b.ord || a.created - b.created;
    for (const n of [1, 7, 100]) {
      const t = Store.orderedTaker(list, cmp, n); const want: Card[] = []; for (let k = 0; k < n && t.left() > 0; k++) want.push(t.take());
      let asked = 0; const got = Store.firstInLine(list, (c) => { asked++; return notes.get(c.nid); }, n);
      sameCards(got, want, `round ${round}, first ${n}`); assert.equal(asked, len, "one note look-up per card");
    }
  }
  assert.deepEqual(Store.firstInLine([], () => undefined, 100), []); assert.deepEqual(Store.firstInLine([{ id: "a" } as Card], () => undefined, 0), []);
});

test("lineOrder: the same lines in the same order as 2.2.0 (played, by line, by subdeck)", () => {
  const s = world(); checkLines(s, "fresh"); assert.ok(s.lineOrder(PLAY).nids.length > 1500);
  const o = s.lineOrder(PLAY); assert.equal(s.lineOrder(PLAY), o, "kept while the structure stands");
  const first = s.notes.get(o.nids[0])!; s.notes.set(first.id, { ...first, seq: 99999 } as Note); // a line moved far down
  const o2 = s.lineOrder(PLAY); assert.notEqual(o2, o); assert.ok(o2.pos.get(first.id)! > 1000 && o2.nids[0] === o.nids[1], "the line is where its new number puts it"); checkLines(s, "after a line moved");
});

test("tree shape: the same nodes and the same list per card as 2.2.0, built at once or in slices", () => {
  const s = world(); checkShapes(s, "fresh");
  (s as any).shapes.clear(); const job = (s as any).shapeJob("decks"); let turns = 0; while (!(s as any).runShapeJob(job, -1)) turns++;
  assert.ok(turns >= 3, "built over several slices"); assert.deepEqual(flatShape((s as any).shapes.get("decks")), flatShape(oldShapeOf(s, "decks")));
  const count = (n: any): number => n.children.reduce((a: number, c: any) => a + count(c), 1); assert.ok(count(s.tree("decks")) > 25);
});

test("masteryBySystem: the same numbers as 2.2.0", () => {
  const s = world(); for (const now of [T0, T0 + 9 * DAY]) {
    const sumA = new Map(), sumB = new Map(); const got = (s as any).masteryBySystemRaw(now, sumA); const want = oldMasteryRaw.call(s, now, sumB);
    assert.deepEqual([...got], [...want]); assert.deepEqual([...sumA], [...sumB]); assert.equal(got.size, SYSTEMS.length); assert.ok([...got.values()].some((e: any) => e.mastered + e.durable > 0));
  }
});

test("drillQueue: the same cards in the same order as 2.2.0, also after answers and later", async () => {
  const s = world(); let now = T0;
  for (const n of [5, 30, 200]) for (const at of [T0, T0 + 5 * DAY]) sameCards(s.drillQueue(n, at), oldDrillQueue.call(s, n, at), `drill of ${n}`);
  assert.equal(s.drillQueue(30, T0).length, 30);
  for (const c of s.drillQueue(30, now)) { now += 6000; await s.answer(c.id, c.ord ? 1 : 3, 2000, now); }
  for (const at of [now + 1000, now + DAY, now + 30 * DAY]) sameCards(s.drillQueue(30, at), oldDrillQueue.call(s, 30, at), "after answers");
});

// ---------------------------------------------------------------------------------------------------------- the scheduler fit
const randomW = (r: () => number) => DEFAULT_W.map((_, i) => LO[i] + r() * r() * (HI[i] - LO[i]));
const lossBoth = (w: number[], samples: Sample[]) => { const a = logLoss(w, samples); const F = flattenSamples(samples); const acc = { loss: 0, n: 0 }; lossPart(w, F, 0, F.count, acc); return { a, b: { loss: acc.n ? acc.loss / acc.n : 0, n: acc.n }, F }; };
test("the fit's loss: bit for bit the number logLoss gives, whole or in parts", () => {
  const s = world(); const samples = samplesFrom(s.reviews); const r = rng(3); assert.ok(samples.length > 1200);
  const F = flattenSamples(samples); assert.ok(F.plain && F.count > 800 && F.count < samples.length, "histories with nothing to score are left out");
  for (let k = 0; k < 150; k++) {
    const w = k === 0 ? DEFAULT_W : k % 3 ? randomW(r) : DEFAULT_W.map((x) => x * (0.6 + r() * 0.8)); const { a, b } = lossBoth(w, samples);
    assert.ok(Object.is(a.loss, b.loss) && a.n === b.n, `weights ${k}: ${a.loss} (${a.n}) against ${b.loss} (${b.n})`);
    const acc = { loss: 0, n: 0 }; for (let from = 0; from < F.count; from += 97) lossPart(w, F, from, Math.min(F.count, from + 97), acc);
    assert.ok(Object.is(a.loss, acc.loss / acc.n), "in parts");
  }
  assert.ok(lossBoth(DEFAULT_W, samples).a.n > 1500);
});
test("the fit's loss: odd histories (same-day steps, a gap of exactly a day, huge gaps, gaps that are not numbers, weights at their limits)", () => {
  const r = rng(4); const gaps = [0, 0, 0.001, 0.4, 0.999, 1, 1, 1.5, 7, 30, 400, 36500, 1e9, NaN, -3];
  const samples: Sample[] = Array.from({ length: 600 }, () => ({ seq: Array.from({ length: 1 + Math.floor(r() * 9) }, (_, i) => ({ rating: (1 + Math.floor(r() * 4)) as 1 | 2 | 3 | 4, elapsedDays: i === 0 ? 0 : gaps[Math.floor(r() * gaps.length)] })) }));
  samples.push({ seq: [] }, { seq: [{ rating: 3, elapsedDays: 0 }] }, { seq: [{ rating: 1, elapsedDays: 5 }, { rating: 1, elapsedDays: 0.2 }] });
  for (const w of [DEFAULT_W, LO, HI, toFsrs6([0.4, 1.2, 3.2, 15.7, 7.2, 0.53, 1.46, 0.005, 1.55, 0.12, 1.02, 1.94, 0.11, 0.3, 2.27, 0.23, 2.99, 0.52, 0.66, 0.1, 0.5]), ...Array.from({ length: 80 }, () => randomW(r))]) {
    const { a, b } = lossBoth(w, samples); assert.ok(Object.is(a.loss, b.loss) && a.n === b.n, `${a.loss} (${a.n}) against ${b.loss} (${b.n})`);
  }
  const odd = [...samples, { seq: [{ rating: 3, elapsedDays: 0 }, { rating: 0 as any, elapsedDays: 3 }, { rating: 3, elapsedDays: 4 }] }];
  assert.equal(flattenSamples(odd).plain, false, "a rating that is not 1 to 4 sends the fit back to logLoss");
});
test("fit: the same weights, losses and counts as 2.2.0, at once and in slices", async () => {
  const s = world(); const opts = { iterations: 9, minSamples: 200 };
  const want = await oldFit(s.reviews, DEFAULT_W, opts); assert.equal(want.iterations, 9); assert.ok(want.after < want.before);
  assert.deepEqual(await fit(s.reviews, DEFAULT_W, opts), want);
  let steps = 0; const sliced = await fastClock(() => fit(s.reviews, DEFAULT_W, { ...opts, yieldEvery: 1, onProgress: () => { steps++; } }));
  assert.deepEqual(sliced, want); assert.equal(steps, 9);
  const start = DEFAULT_W.map((x, i) => (i < 4 ? x * 1.4 : x)); assert.deepEqual(await fit(s.reviews, start, { ...opts, yieldEvery: 1 }), await oldFit(s.reviews, start, opts));
  // a log with a rating that is not 1 to 4: logLoss itself does the sums
  const odd = [...s.reviews, ...s.reviews.slice(0, 40).map((r, i) => ({ ...r, id: r.id + "x", ts: r.ts + (i + 2) * DAY, rating: 0 as any }))].sort((a, b) => a.ts - b.ts);
  assert.equal(flattenSamples(samplesFrom(odd)).plain, false); const a = await fit(odd, DEFAULT_W, { iterations: 3, minSamples: 200 }), b = await oldFit(odd, DEFAULT_W, { iterations: 3, minSamples: 200 });
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal((await fit(s.reviews.slice(0, 50), DEFAULT_W)).iterations, 0, "too little history: nothing is fitted");
});

// ------------------------------------------------------------------------------------------------------- re-tuned memories
const sched = (c: Card) => ({ id: c.id, state: c.state, due: c.due, stability: c.stability, difficulty: c.difficulty, step: c.step, reps: c.reps, lastReview: c.lastReview, hand: handScheduled(c) });
const retuned = (s: Store) => { s.settings = { ...s.settings, scheduler: { ...s.settings.scheduler, w: s.settings.scheduler.w.map((x: number, i: number) => (i < 4 ? x * 1.5 : i === 8 ? x * 1.1 : x)) } }; };
test("rebuildMemory in slices: the same cards rescheduled to the same values as 2.2.0", async () => {
  const s = world(); retuned(s); const want = oldRebuildOut.call(s, Date.now()); const untouched = new Map(s.cards);
  assert.ok(want.length > 800 && want.filter((c) => handScheduled(c)).length > 20 && want.some((c) => c.state === "learning"));
  const n = await fastClock(() => s.rebuildMemory()); assert.equal(n, want.length);
  for (const c of want) assert.deepEqual(sched(s.cards.get(c.id)!), sched(c)); const ids = new Set(want.map((c) => c.id));
  for (const [id, c] of untouched) if (!ids.has(id)) assert.equal(s.cards.get(id), c, "every other card is left as it was");
  assert.equal(await s.rebuildMemory(), 0, "a second run finds nothing to move");
  // another weight (the one for Hard) changed, from memories that now fit their logs: only cards once answered Hard move
  s.settings = { ...s.settings, scheduler: { ...s.settings.scheduler, w: s.settings.scheduler.w.map((x: number, i: number) => (i === 15 ? x * 0.7 : x)) } }; const want2 = oldRebuildOut.call(s, Date.now()); const studied = [...s.cards.values()].filter((c) => c.state !== "new").length;
  assert.ok(want2.length > 50 && want2.length < studied / 2, `${want2.length} of ${studied} studied cards move`); assert.equal(await s.rebuildMemory(), want2.length); for (const c of want2) assert.deepEqual(sched(s.cards.get(c.id)!), sched(c));
});
test("rebuildMemory in slices: answers given while the job takes a breath stand, and the result is 2.2.0's for the collection as it then is", async () => {
  const a = world(), b = world(); retuned(a); retuned(b); const order = [...new Set(a.reviews.map((r) => r.cid))]; const first = oldRebuildOut.call(a, Date.now());
  const early = first.find((c) => order.indexOf(c.id) < 60 && a.cards.get(c.id)!.state === "review")!; const later = first.find((c) => order.indexOf(c.id) > 500 && a.cards.get(c.id)!.state === "review")!; assert.ok(early && later);
  const t = Date.now() + 5000; let n = -1;
  await fastClock(async () => {
    const job = a.rebuildMemory(); // runs to its first breath: `early` is worked out by then, `later` not yet
    const a1 = a.answer(early.id, 3, 2000, t), a2 = a.answer(later.id, 1, 2000, t + 1);
    await a1; await a2; n = await job;
  });
  // the same two answers given before the job, then 2.2.0's own sums
  await b.answer(early.id, 3, 2000, t); await b.answer(later.id, 1, 2000, t + 1); const want = oldRebuildOut.call(b, Date.now()); const ids = new Set(want.map((c) => c.id));
  assert.equal(n, want.length); assert.ok(want.length > 800);
  for (const c of want) assert.deepEqual(sched(a.cards.get(c.id)!), sched(c)); for (const [id, c] of b.cards) if (!ids.has(id)) assert.deepEqual(sched(a.cards.get(id)!), sched(c));
  for (const [id, at] of [[early.id, t], [later.id, t + 1]] as const) { const c = a.cards.get(id)!; assert.equal(c.lastReview, at, "the answer stands"); assert.ok(a.reviews.some((r) => r.cid === id && r.ts === at)); assert.ok((c.mod ?? 0) >= at, "and its card is not stamped older than the answer"); }
  assert.equal(a.cards.get(later.id)!.state, "relearning");
  // an undo during a breath: the review that was taken back is not counted
  const c2 = world(), d2 = world(); retuned(c2); retuned(d2); const victim = c2.queue("", T0).find((c) => c.state === "review")!; const t2 = Date.now() + 9000;
  await c2.answer(victim.id, 3, 1500, t2); await d2.answer(victim.id, 3, 1500, t2); await d2.undoLast();
  await fastClock(async () => { const job = c2.rebuildMemory(); const u = c2.undoLast(); await u; await job; });
  const want2 = oldRebuildOut.call(d2, Date.now()); const ids2 = new Set(want2.map((c) => c.id));
  for (const c of want2) assert.deepEqual(sched(c2.cards.get(c.id)!), sched(c)); for (const [id, c] of d2.cards) if (!ids2.has(id)) assert.deepEqual(sched(c2.cards.get(id)!), sched(c));
  assert.ok(!c2.reviews.some((r) => r.cid === victim.id && r.ts === t2));
});

// ------------------------------------------------------------------------------------------------- the import's note index
const flatIndex = (x: any) => ({ byId: [...x.byId], normOf: [...x.normOf], exact: [...x.exact], index: [...x.index].map(([k, v]: any) => [k, [...v]]), texts: [...x.texts].map(([k, v]: any) => [k, [...v]]) });
const notesKey = (s: Store) => () => (s.notes as any).id + ":" + (s.notes as any).rev;
test("the import's index built in slices is the index built at once", async () => {
  const s = world(); assert.ok(s.notes.size >= 2000);
  const sliced = await fastClock(() => (s as any).packIndexInSlices(notesKey(s))); assert.ok(sliced);
  assert.deepEqual(flatIndex(sliced), flatIndex(buildPackIndex(s.notes.values()))); assert.ok(sliced.index.size > 300 && sliced.byId.size === s.notes.size);
  // notes changed during a breath: the slices are thrown away (the caller builds at once)
  const job = fastClock(() => (s as any).packIndexInSlices(notesKey(s))); const n = s.notes.values().next().value!; s.notes.set(n.id, { ...n, fields: ["anders", "", "", ""] }); assert.equal(await job, null);
  // a small collection is built at once, as before
  const small = new Store(); small.notes.set("a", { id: "a", ntid: "x", guid: "a", fields: ["eins"], tags: [], created: 1, modified: 1 } as Note); assert.equal(await (small as any).packIndexInSlices(notesKey(small)), null);
});
test("an import into a large collection: the same result with the index built in slices or at once", async () => {
  const a = world(), b = world(); (b as any).packIndexInSlices = async () => null; // b: built at once, as 2.2.0 did
  const dup = [...a.notes.values()].filter((n) => n.ntid === BASIC.id).slice(10, 16);
  const pack = { yuzu_pack: 1, id: "speed-idx", name: "Index", category: "Medizin::Neu", cards: [
    ...Array.from({ length: 25 }, (_, i) => ({ id: "c" + i, type: "basic", front: `Ganz neue Frage ${i} über etwas`, back: `Antwort ${i}` })),
    ...dup.map((n, i) => ({ id: "d" + i, type: "basic", front: n.fields[0], back: n.fields[1] })), // cards that are here already, word for word
    { id: "c3", type: "basic", front: "Ganz neue Frage 3 über etwas", back: "Antwort 3" }, // and one twice in the file
  ] };
  const ra = await fastClock(() => a.importPackDetailed(pack)), rb = await b.importPackDetailed(pack);
  assert.equal(JSON.stringify(ra), JSON.stringify(rb)); assert.equal(a.notes.size, b.notes.size); assert.ok(a.notes.size >= world().notes.size + 25 && a.notes.size < world().notes.size + 32, "the copies were recognised");
  assert.deepEqual([...a.notes.values()].map((n) => [n.id, n.fields, n.tags]), [...b.notes.values()].map((n) => [n.id, n.fields, n.tags]));
  assert.deepEqual([...a.cards.values()].map((c) => [c.id, c.nid, c.source, c.state]), [...b.cards.values()].map((c) => [c.id, c.nid, c.source, c.state]));
  const again = await a.importPackDetailed(pack), againB = await b.importPackDetailed(pack); assert.equal(JSON.stringify(again), JSON.stringify(againB)); // (the kept index, then)
});
