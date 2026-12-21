// 2.2.1: a seeded fuzz of sync between two and three devices. Each device is a real Store with its own database, its own
// clock (one runs minutes behind, one ahead) and its own copy of the app's modules; they sync through store.sync() and the
// in-memory GitHub of the other sync tests (the GitHub path: the pull, the merges, the safety stop and the push are the
// store's own; only the network is faked). After random study, edits, imports, undos and syncs in random order, every
// device must hold the same collection and nothing answered, deleted or undone may be lost or come back.
//
// More seeds:  FUZZ_FROM=1 FUZZ_SEEDS=2000 node --import tsx --test test/v221-syncfuzz.test.ts
//   FUZZ_OPS=150 makes every scenario that long, FUZZ_THREE=1 gives every scenario a third device (it joins from a backup file).
// One seed, with its steps printed:  FUZZ_ONLY=123 FUZZ_LOG=1 node --import tsx --test test/v221-syncfuzz.test.ts
// FUZZ_STRICT=1 also fails on what is known and waits for a change in store.ts (the skipped tests at the end; FUZZ_KNOWN=1 runs those).
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { AsyncLocalStorage } from "node:async_hooks";
import { fakeGitHub } from "./fake-github.ts";
import type { Card, Note, Review } from "../src/lib/model.ts";
import { GitHubSync, mergeCard, mergeNote, cardParts, putBackCard, h32, type ShardCache } from "../src/lib/sync.ts";
import { mergeSettings, shareable, stampChanges } from "../src/lib/settingsync.ts";
import { mergeInto } from "../src/lib/dupes.ts";

const env = process.env; /** FUZZ_STRICT=1: also fail on what is known and waits for a change in store.ts */ const STRICT = env.FUZZ_STRICT !== "0";
type StoreMod = typeof import("../src/lib/store.ts"); type DbMod = typeof import("../src/lib/db.ts");
type Store = InstanceType<StoreMod["Store"]>;

// ---- one copy of the app per device ------------------------------------------------------------------------------------
// A file under src/ imported from a module whose address ends in ?dev=A gets the same ending, so device A's store, clock
// and database connection are its own (in the app each device is a separate browser).
const hook = `export async function resolve(spec, ctx, next) { const r = await next(spec, ctx); const m = /[?&]dev=(\\w+)/.exec(ctx.parentURL ?? ""); if (m && r.url.startsWith("file:") && /\\/src\\//.test(r.url) && !r.url.includes("dev=")) return { ...r, url: r.url + (r.url.includes("?") ? "&" : "?") + "dev=" + m[1] }; return r; }`;
register("data:text/javascript," + encodeURIComponent(hook));
const load = (file: string, dev: string) => import(new URL(file, import.meta.url).href + "?dev=" + dev);

// ---- what a browser gives each device: the time, storage, the network ---------------------------------------------------
interface Dev { name: string; i: number; offset: number; store: StoreMod; db: DbMod; idb: unknown; mem: Record<string, string>; s: Store; world: World; online: boolean; lastAt: number }
const als = new AsyncLocalStorage<Dev>();
const RealDate = Date; const realSetTimeout = setTimeout; const realRandom = Math.random;
const DAY = 86_400_000, MIN = 60_000;
const nowOf = (d: Dev) => d.world.T + d.offset;
class FakeDate extends RealDate {
  constructor(...a: any[]) { const d = als.getStore(); if (a.length === 0 && d) super(nowOf(d)); else super(...(a as [])); }
  static now() { const d = als.getStore(); return d ? nowOf(d) : RealDate.now(); }
}
const g = globalThis as any;
g.Date = FakeDate;
Object.defineProperty(g, "localStorage", { configurable: true, get: () => { const mem = als.getStore()?.mem ?? {}; return { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = String(v); }, removeItem: (k: string) => { delete mem[k]; } }; } });
Object.defineProperty(g, "indexedDB", { configurable: true, get: () => als.getStore()?.idb });
g.IDBKeyRange = { bound: (lower: any, upper: any) => ({ lower, upper }) };
Object.defineProperty(g, "navigator", { configurable: true, get: () => ({ onLine: als.getStore()?.online ?? true }) });
g.fetch = (url: string, init?: RequestInit) => { const d = als.getStore(); if (!d) throw new Error("fetch outside a device"); if (!d.online) return Promise.reject(new TypeError("Failed to fetch")); const m = init?.method ?? "GET"; if (m !== "GET") d.world.writes++; d.world.T += 15; /* a request takes time: two pushes never carry the same millisecond */ return d.world.gh.fetchImpl(String(url), init); };
// Timers a device sets for later (a sync in 8 s, tidying in 2 s) never fire: the fuzz decides when a device syncs.
g.setTimeout = (fn: (...a: any[]) => void, ms = 0, ...a: any[]) => (als.getStore() && ms >= 200 ? { unref() {}, ref() {}, hasRef: () => false } : realSetTimeout(fn, ms, ...a));
g.setInterval = () => ({ unref() {}, ref() {} });
{ const quiet = console.error; console.error = (...a: unknown[]) => { if (/save failed|load failed/.test(String(a[0]))) quiet(...a); }; console.warn = () => {}; }

/** A small IndexedDB kept in memory (the one from v210.test.ts). */
function fakeIdb() {
  const stores = new Map<string, { keyPath: string; rows: Map<any, any> }>();
  const mkReq = (t: any, run: () => any) => { const r: any = { result: undefined, error: null, onsuccess: null, onerror: null }; t.pending++; queueMicrotask(() => { try { r.result = run(); } catch (e) { r.error = e; } t.pending--; if (r.error) r.onerror?.({ target: r }); else r.onsuccess?.({ target: r }); t.check(); }); return r; };
  const os = (t: any, name: string) => { const s = stores.get(name)!; const inRange = (k: any, q: any) => !q || (k >= q.lower && k <= q.upper); return {
    put: (v: any) => mkReq(t, () => { s.rows.set(v[s.keyPath], structuredClone(v)); return v[s.keyPath]; }), get: (k: any) => mkReq(t, () => structuredClone(s.rows.get(k))), delete: (k: any) => mkReq(t, () => { s.rows.delete(k); }), clear: () => mkReq(t, () => { s.rows.clear(); }),
    getAll: (q?: any) => mkReq(t, () => [...s.rows.entries()].filter(([k]) => inRange(k, q)).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, v]) => structuredClone(v))), getAllKeys: (q?: any) => mkReq(t, () => [...s.rows.keys()].filter((k) => inRange(k, q)).sort()), count: () => mkReq(t, () => s.rows.size), createIndex() {} }; };
  const db: any = { objectStoreNames: { contains: (n: string) => stores.has(n) }, createObjectStore: (n: string, o: { keyPath: string }) => { stores.set(n, { keyPath: o.keyPath, rows: new Map() }); return { createIndex() {} }; }, close() {},
    transaction: (_names: string | string[], _mode?: string) => { const t: any = { pending: 0, oncomplete: null, onerror: null, onabort: null, error: null, finished: false, objectStore: (n: string) => os(t, n), abort() { t.finished = true; t.onabort?.(); }, check() { realSetTimeout(() => { if (!t.finished && t.pending === 0) { t.finished = true; t.oncomplete?.(); } }, 0); } }; t.check(); return t; } };
  return { open: () => { const r: any = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null, readyState: "pending" }; realSetTimeout(() => { if (!stores.size) r.onupgradeneeded?.(); r.readyState = "done"; r.onsuccess?.(); }, 0); return r; } };
}

/** Seeded random numbers (mulberry32). */
function rng(seed: number) { let a = seed >>> 0; const f = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; return f; }

// ---- the world: devices, the repository, and what was done on purpose -----------------------------------------------------
type Op = { d: number; k: string; dt: number; [arg: string]: any };
interface World {
  gh: ReturnType<typeof fakeGitHub>; devs: Dev[]; T: number; writes: number; log: string[];
  /** every answer given: its review, the card as the answering device left it, whether it was taken back */
  answers: Map<string, { cid: string; ts: number; undone: boolean; dev: string }>;
  /** per card: the latest change to its scheduling made on purpose on any device (an answer, an undo, a reset, a date), by stamp */
  sched: Map<string, { at: number; key: string; why: string; tie: boolean }>;
  /** notes deleted on purpose (stamp), and the stamp of the latest deliberate change to each note */
  gone: Map<string, number>; touched: Map<string, number>; /** notes an "Undo import" took away */ unimported: Set<string>; /** cards removed on purpose (with their note, or merged away), and when */ cardGone: Map<string, number>; /** cards that came back on purpose (a delete or a merge undone), by the time they came back with */ back: Map<string, Set<number>>; /** when each device last imported */ importAt: Map<string, number>;
  backups: { name: string; data: any }[]; stats: Record<string, number>; /** also fail on what is known and waits for a change in store.ts */ strict: boolean;
}
const mods = new Map<string, { store: StoreMod; db: DbMod }>();
async function device(w: World, i: number, offset: number): Promise<Dev> {
  const name = "ABC"[i]; let m = mods.get(name); if (!m) { m = { store: await load("../src/lib/store.ts", name), db: await load("../src/lib/db.ts", name) }; mods.set(name, m); }
  const d = { name, i, offset, store: m.store, db: m.db, idb: fakeIdb(), mem: {}, world: w, online: true, lastAt: 0 } as unknown as Dev;
  m.db.dropConnection();
  await boot(d);
  await on(d, () => d.s.saveSettings({ deviceName: name === "A" ? "Phone" : name === "B" ? "Steam Deck" : "Tablet", sync: { ...d.s.settings.sync, backend: "github", owner: "o", repo: "r", token: "t", auto: false } as any }));
  return d;
}
/** Start (or restart) the app on a device: a new Store that reads the device's database. */
async function boot(d: Dev) { d.db.dropConnection(); d.s = new d.store.Store(); (d as any).unNoLimits = null; (d as any).saveBefore = undefined; /* (what the screen offered to undo is gone with the screen) */ await on(d, () => d.s.load()); }
function on<T>(d: Dev, f: () => Promise<T> | T): Promise<T> { return als.run(d, async () => f()); }

const sortKeys = (v: any): any => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
const J = (v: unknown) => JSON.stringify(sortKeys(v));
const schedKey = (c: Card) => `${c.state}|${c.due}|${c.stability}|${c.difficulty}|${c.reps}|${c.lapses}|${c.lastReview}|${c.step}`;
/** Everything a device holds that the others must hold too. */
function state(d: Dev) {
  const s = d.s; const st = shareable(s.settings as any);
  if (new Set(s.reviews.map((r) => r.id)).size !== s.reviews.length) throw new Broken("review-twice", `${d.name} holds an answer twice`);
  return {
    notes: Object.fromEntries([...s.notes.values()].map((n) => [n.id, n])), cards: Object.fromEntries([...s.cards.values()].map((c) => [c.id, c])),
    notetypes: Object.fromEntries([...s.notetypes.values()].map((n) => [n.id, n])), tombstones: { ...s.tombstones }, reviews: Object.fromEntries(s.reviews.map((r) => [r.id, r])), settings: st,
  };
}
type State = ReturnType<typeof state>;
function diffStates(a: State, b: State, an: string, bn: string): string[] {
  const out: string[] = [];
  for (const part of ["notes", "cards", "notetypes", "tombstones", "reviews"] as const) {
    const x = a[part] as Record<string, unknown>, y = b[part] as Record<string, unknown>;
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) { if (J(x[k]) !== J(y[k])) out.push(`${part} ${k}: ${an}=${J(x[k])}  ${bn}=${J(y[k])}`); }
  }
  const sa = a.settings as any, sb = b.settings as any;
  for (const k of new Set([...Object.keys(sa), ...Object.keys(sb)])) {
    if (J(sa[k]) === J(sb[k])) continue;
    if (sa[k] && sb[k] && typeof sa[k] === "object" && typeof sb[k] === "object" && !Array.isArray(sa[k])) { for (const f of new Set([...Object.keys(sa[k]), ...Object.keys(sb[k])])) if (J(sa[k][f]) !== J(sb[k][f])) out.push(`settings ${k}.${f}: ${an}=${J(sa[k][f])}  ${bn}=${J(sb[k][f])}`); }
    else out.push(`settings ${k}: ${an}=${J(sa[k])}  ${bn}=${J(sb[k])}`);
  }
  return out;
}

class Broken extends Error { constructor(public rule: string, msg: string) { super(`[${rule}] ${msg}`); } }

// ---- the packs a device can import ----------------------------------------------------------------------------------------
const packOf = (o: Record<string, unknown>, cards: Record<string, unknown>[]) => ({ yuzu_pack: 1, ...o, cards });
const WORDS = ["Baum", "Blume", "Gras", "Haus", "Hund", "Katze", "Milch", "Brot", "Tisch", "Stuhl", "Fenster", "Buch"];
const basePack = (v = 1) => packOf({ id: "fz", category: "G::M::Neu", lang: "de-DE", name: "Fuzz" }, WORDS.slice(0, 8).map((x, i) => ({ id: "n" + i, front: v > 1 && i % 3 === 0 ? `das ${x} (v${v})` : `das ${x}`, back: `the ${x.toLowerCase()}` })));
const extraPack = (k: number) => packOf({ id: "fx" + k, category: k % 2 ? "G::Extra" : "G::M::Alt", name: "Extra " + k }, [0, 1, 2].map((i) => ({ id: "e" + i, front: `Wort ${k}-${i}`, back: `word ${k}-${i}` })));
/** A pack large enough that its last cards are stamped well ahead of the clock (an import stamps its cards 1 ms apart). */
const bigPack = () => packOf({ id: "fb", category: "G::Gross", name: "Gross" }, Array.from({ length: 1500 }, (_, i) => ({ id: "b" + i, front: `Satz ${i}`, back: `sentence ${i}` })));
/** The same card as n0 and n1 of the base pack, so there are duplicates to merge. */
const dupPack = () => packOf({ id: "fd", category: "G::M::Neu", name: "Dupes" }, [0, 1].map((i) => ({ id: "d" + i, front: `das ${WORDS[i]}`, back: `the ${WORDS[i].toLowerCase()}` })));

// ---- one step ----------------------------------------------------------------------------------------------------------
const DECKS = ["G::M::Neu", "G::M::Alt", "G::Extra", "G::Zwei"];
const pick = <T,>(r: () => number, l: T[]): T | undefined => (l.length ? l[Math.floor(r() * l.length)] : undefined);
/** Choose the next step from what the device holds now. Every argument is written down, so a list of steps replays without the dice. */
function choose(w: World, r: () => number, long: boolean): Op {
  const d = pick(r, w.devs)!; const s = d.s; const cards = [...s.cards.values()].sort((a, b) => (a.id < b.id ? -1 : 1)); const notes = [...s.notes.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  const dt = r() < 0.12 ? 0 : r() < 0.6 ? Math.floor(r() * 90_000) : r() < 0.9 ? Math.floor(r() * 3 * 3600_000) : Math.floor(r() * (long ? 9 : 3) * DAY);
  const op = (k: string, a: Record<string, unknown> = {}): Op => ({ d: d.i, k, dt, ...a });
  const c = pick(r, cards), n = pick(r, notes); const x = r();
  // a card the other device touched too is where sync can go wrong: half the time, aim at a recently changed card
  const hot = r() < 0.5 ? pick(r, cards.filter((y) => (y.mod ?? 0) > w.T - 2 * 3600_000)) ?? c : c;
  if (x < 0.03 && w.devs.length > 1) { const o = pick(r, w.devs.filter((y) => y !== d))!; return op("race", { with: o.i }); }
  if (x < 0.22) return op("sync");
  if (x < 0.42) return hot ? op("answer", { cid: hot.id, g: 1 + Math.floor(r() * 4) }) : op("sync");
  if (x < 0.47) return op("undo");
  if (x < 0.50) return hot ? op("reset", { cid: hot.id }) : op("sync");
  if (x < 0.53) return hot ? op("due", { cid: hot.id, days: Math.floor(r() * 5) }) : op("sync");
  if (x < 0.545) return op("postpone", { days: 1 + Math.floor(r() * 3) });
  if (x < 0.56) return n ? op("pullfwd", { nid: n.id }) : op("sync");
  if (x < 0.60) return hot ? op("pause", { cid: hot.id, on: r() < 0.6 }) : op("sync");
  if (x < 0.63) return hot ? op("flag", { cid: hot.id, flag: Math.floor(r() * 4) }) : op("sync");
  if (x < 0.67) return n ? op("tag", { nid: n.id, tag: pick(r, ["rot", "blau", "wichtig"])!, on: r() < 0.65 }) : op("sync");
  if (x < 0.72) return n ? op("edit", { nid: n.id, f: Math.floor(r() * 2), text: `${pick(r, WORDS)} ${Math.floor(r() * 1000)}` }) : op("sync");
  if (x < 0.745) return c ? op("move", { cid: c.id, deck: pick(r, DECKS)! }) : op("sync");
  if (x < 0.76) return op("rename", { from: pick(r, DECKS)!, to: pick(r, [...DECKS, "G::Neu2", "H::Neu"])! });
  if (x < 0.77) return op("unrename");
  if (x < 0.795) return n ? op("del", { nid: n.id }) : op("sync");
  if (x < 0.815) return op("undel");
  if (x < 0.83) { const a = pick(r, notes), b = pick(r, notes); return a && b && a.id !== b.id ? op("dupmerge", { keep: a.id, drop: b.id }) : op("sync"); }
  if (x < 0.84) return op("unmerge");
  if (x < 0.86) return op("deckopts", { path: pick(r, DECKS)!, patch: pick(r, [{ newPerDay: Math.floor(r() * 30) }, { playInOrder: r() < 0.5 }, { newPerDay: null }, { reviewsPerDay: Math.floor(r() * 99) }])! });
  if (x < 0.875) return op("set", { patch: pick(r, [{ newPerDay: 1 + Math.floor(r() * 40) }, { maxReviewsPerDay: Math.floor(r() * 300) }, { dailyGoal: 10 + Math.floor(r() * 90) }, { burySiblings: r() < 0.5 }])! });
  if (x < 0.89) return op("nolimits", { on: r() < 0.6 });
  if (x < 0.895) return op("unnolimits");
  if (x < 0.915) return op("storyflag", { deck: pick(r, DECKS)!, key: pick(r, ["mut", "pakt", "licht"])!, val: String(Math.floor(r() * 3)) });
  if (x < 0.925) return op("storyrestart", { deck: pick(r, DECKS)! });
  if (x < 0.935) return op("unchoice");
  if (x < 0.94) return n ? op("said", { nid: n.id, ok: r() < 0.5 }) : op("sync");
  if (x < 0.945) return op("later");
  if (x < 0.96) return op("import", { pack: pick(r, ["base", "base2", "extra1", "extra2", "dup", "curation"])!, salt: Math.floor(r() * 1000) });
  if (x < 0.972) return op("unimport");
  if (x < 0.98) return op("rebuild");
  if (x < 0.987) return op("restart");
  if (x < 0.992) return op("backup");
  if (x < 0.996) return op("restore", { which: Math.floor(r() * 4) });
  return op("offline", { on: r() < 0.5 });
}

const userTags = (n: Note) => n.tags.filter((t) => !t.startsWith("auto::"));
/** Do one step on its device; returns what happened in a few words (or "" when there was nothing to do). */
async function act(w: World, op: Op): Promise<string> {
  const d = w.devs[op.d]; if (!d) return ""; const s = d.s; w.T += op.dt;
  // a device never does two things in the same millisecond (two devices can)
  if (nowOf(d) <= d.lastAt) w.T = d.lastAt - d.offset + 1; d.lastAt = nowOf(d);
  // ("Undo import" syncs first by itself; done here beforehand so that what the sync brings is not booked as the undo's doing)
  if (op.k === "unimport" && s.importUndo && d.online) await on(d, () => s.sync("manual"));
  if (op.k === "import") w.importAt.set(d.name, nowOf(d));
  const before = { cards: new Map(s.cards), notes: new Map(s.notes.entries()), revs: new Set(s.reviews.map((r) => r.id)), tombs: { ...s.tombstones }, settings: s.settings };
  let said = ""; const k = op.k;
  await on(d, async () => {
    if (k === "sync") { await s.sync("manual"); said = s.syncStatus.state === "ok" ? s.syncStatus.message : `(${s.syncStatus.state}: ${s.syncStatus.message})`; if (s.syncStatus.state === "error" && d.online) throw new Broken("sync-error", `${d.name}: ${s.syncStatus.message}`); }
    else if (k === "race") { /* two devices sync at the same moment: one waits for the lock or loses the push and goes again */ }
    else if (k === "answer") { if (!s.cards.has(op.cid)) return; await s.answer(op.cid, op.g, 1200); said = `grade ${op.g}`; }
    else if (k === "undo") { const c = await s.undoLast(); said = c ? `undid ${c.id}` : ""; }
    else if (k === "reset") { said = (await s.resetCards([op.cid])) ? "reset" : ""; }
    else if (k === "due") { const res = await s.setDueDays([op.cid], op.days); said = res.changed ? `due in ${op.days}` : ""; }
    else if (k === "postpone") { const res = await s.postponeOverdue(op.days); said = res ? "postponed" : ""; }
    else if (k === "pullfwd") { said = (await s.pullForward([op.nid])) ? "pulled forward" : ""; }
    else if (k === "pause") { if (!s.cards.has(op.cid)) return; await s.setSuspended(op.cid, op.on); said = op.on ? "paused" : "unpaused"; }
    else if (k === "flag") { if (!s.cards.has(op.cid)) return; await s.setFlag(op.cid, op.flag); said = `flag ${op.flag}`; }
    else if (k === "tag") { const n = s.notes.get(op.nid); if (!n) return; const t = new Set(userTags(n)); if (op.on) t.add(op.tag); else t.delete(op.tag); await s.updateNote(n.id, n.fields.slice(), [...t]); said = (op.on ? "+" : "-") + op.tag; }
    else if (k === "edit") { const n = s.notes.get(op.nid); if (!n) return; const f = n.fields.slice(); f[op.f % f.length] = op.text; await s.updateNote(n.id, f, userTags(n)); said = `field ${op.f % f.length}`; }
    else if (k === "move") { if (!s.cards.has(op.cid)) return; await s.bulk([op.cid], { source: op.deck }); said = `to ${op.deck}`; }
    else if (k === "rename") { said = (await s.renamePath(op.from, op.to)) ? `${op.from} → ${op.to}` : ""; }
    else if (k === "unrename") { said = (await s.undoRename()) ? "rename undone" : ""; }
    else if (k === "del") { said = (await s.deleteNotes([op.nid])) ? "deleted" : ""; }
    else if (k === "delmany") { const ids = [...s.notes.keys()].sort(); said = `deleted ${await s.deleteNotes(ids.slice(0, Math.ceil(ids.length * op.frac)))}`; }
    else if (k === "undel") { said = (await s.undoDelete()) ? "delete undone" : ""; }
    else if (k === "dupmerge") { if (!s.notes.has(op.keep) || !s.notes.has(op.drop)) return; await s.mergeNotes(op.keep, op.drop); said = "merged"; }
    else if (k === "unmerge") { const e = s.mergeLog[0]; if (!e) return; await s.undoMerge(e.at); said = "merge undone"; }
    else if (k === "deckopts") { await s.setDeckOpts(op.path, op.patch); said = J(op.patch); }
    else if (k === "set") { await s.saveSettings(op.patch); said = J(op.patch); }
    else if (k === "nolimits") { (d as any).unNoLimits = await s.setNoLimits(op.on); said = op.on ? "on" : "off"; }
    else if (k === "unnolimits") { const u = (d as any).unNoLimits; if (!u) return; (d as any).unNoLimits = null; await u(); said = "undone"; }
    else if (k === "storyflag") { (d as any).saveBefore = s.settings.deckSave ?? {}; await s.setDeckFlags(op.deck, { [op.key]: op.val }); said = `${op.key}=${op.val}`; }
    else if (k === "storyrestart") { const root = (s as any).saveRoot(op.deck); if (!s.settings.deckSave?.[root]) return; await s.saveSettings({ deckSave: { ...(s.settings.deckSave ?? {}), [root]: null } }); said = `restart ${root}`; }
    else if (k === "unchoice") { const sv = (d as any).saveBefore; if (sv === undefined || J(sv) === J(s.settings.deckSave ?? {})) return; (d as any).saveBefore = undefined; await s.saveSettings({ deckSave: sv }); said = "choice undone"; }
    else if (k === "said") { if (!s.notes.has(op.nid) || s.settings.storySaid?.[op.nid]) return; await s.saveSettings({ storySaid: { ...(s.settings.storySaid ?? {}), [op.nid]: { t: "x", ok: !!op.ok, at: Date.now() } } }); said = "said"; }
    else if (k === "later") { said = ""; /* "Later" puts the card at the end of the session: nothing is stored */ }
    else if (k === "import") {
      said = await doImport(d, op);
      // known, in store.ts (see the skipped test at the end): an import stamps its cards 1 ms apart from the time of the import without
      // telling the clock, so the last cards of a file carry a time ahead of it. Here the clock simply moves past them.
      if (!w.strict) w.T += 20;
    }
    else if (k === "unimport") { if (!s.importUndo) return; try { said = await s.undoImport(); } catch (e: any) { if (!d.online && /Sync first/.test(e.message)) { said = ""; return; } throw e; } }
    else if (k === "rebuild") { said = `re-tuned ${await s.rebuildMemory()}`; }
    else if (k === "restart") { const a = state(d); await boot(d); const b = state(d); const diff = diffStates(a, b, "memory", "disk"); if (diff.length) throw new Broken("disk", `${d.name} after a restart: ${diff.slice(0, 4).join("\n")}`); said = "restarted"; }
    else if (k === "backup") { w.backups.push({ name: d.name, data: JSON.parse(JSON.stringify(s.backup())) }); said = `backup ${w.backups.length - 1}`; }
    else if (k === "restore") {
      // known, in store.ts (see the skipped tests at the end): a backup merged into a device that already holds cards. Only run with FUZZ_STRICT.
      if (!w.strict) return;
      const b = w.backups[op.which % Math.max(1, w.backups.length)]; if (!b) return; await s.restore(JSON.parse(JSON.stringify(b.data))); said = `restored ${b.name}'s backup`; }
    else if (k === "offline") { d.online = !op.on; said = op.on ? "offline" : "online"; }
    else if (k === "join") { /* a third device that starts from an old backup file */ const b = w.backups[op.which % Math.max(1, w.backups.length)]; if (w.devs.length > 2) return; const c = await device(w, 2, op.offset ?? 0); w.devs.push(c); if (b) await on(c, () => c.s.restore(JSON.parse(JSON.stringify(b.data)))); said = b ? `joined from ${b.name}'s backup` : "joined empty"; }
  });
  if (k === "race") {
    const o = w.devs[op.with]; if (!o || o === d) return "";
    await Promise.all([on(d, () => d.s.sync("manual")), on(o, () => o.s.sync("manual"))]);
    for (const x of [d, o]) if (x.s.syncStatus.state === "error" && x.online) throw new Broken("sync-error", `${x.name} (two at once): ${x.s.syncStatus.message}`);
    return `${d.name}: ${d.s.syncStatus.message} | ${o.name}: ${o.s.syncStatus.message}`;
  }
  if (k !== "sync" && k !== "restart" && k !== "restore" && k !== "join") record(w, d, before, k);
  else if (k === "restore" || k === "join") recordRestore(w, w.devs[k === "join" ? w.devs.length - 1 : op.d]);
  checkStamps(w, d, before, k);
  return said;
}
async function doImport(d: Dev, op: Op): Promise<string> {
  const s = d.s; const p = op.pack as string;
  if (p === "curation") {
    const ids = [...s.notes.keys()].sort(); if (!ids.length) return ""; const a = ids[op.salt % ids.length], b = ids[(op.salt * 7 + 3) % ids.length];
    const c2 = ids[(op.salt * 13 + 5) % ids.length]; const merge = op.salt % 2 === 0 && a !== c2; // (every other one also merges two notes, which can hand one card the other's progress)
    const file = { yuzu_curation: 1, name: "Fuzz curation " + op.salt, suspend: [a], tags: { ["kur" + (op.salt % 3)]: [a, b] }, edits: [{ id: b, fields: { Back: "kuratiert " + op.salt } }], deckopts: { "G::M": { newPerDay: op.salt % 25 } }, ...(merge ? { merges: [{ keep: a, drop: [c2] }] } : {}) };
    return s.recordImport(file.name, () => s.importCuration(file));
  }
  const pack = p === "big" ? bigPack() : p === "base" ? basePack() : p === "base2" ? basePack(2 + (op.salt % 2)) : p === "dup" ? dupPack() : extraPack(p === "extra1" ? 1 : 2);
  return s.recordImport(String((pack as any).name), () => s.importPack(pack));
}

/** Write down what a step changed on purpose (the device's own changes; what a sync brings is never "on purpose"). */
function record(w: World, d: Dev, before: { cards: Map<string, Card>; notes: Map<string, Note>; revs: Set<string>; tombs: Record<string, number> }, why: string) {
  const s = d.s;
  for (const r of s.reviews) if (!before.revs.has(r.id) && !w.answers.has(r.id)) w.answers.set(r.id, { cid: r.cid, ts: r.ts, undone: false, dev: d.name }); /* (an "Undo import" syncs first: what that brings is not new) */
  for (const [k, t] of Object.entries(s.tombstones)) { if (before.tombs[k] === t) continue; if (k.startsWith("r:")) { const a = w.answers.get(k.slice(2)); if (a) a.undone = true; } if (k.startsWith("n:")) w.gone.set(k.slice(2), Math.max(w.gone.get(k.slice(2)) ?? 0, t)); if (k.startsWith("u:n:")) w.unimported.add(k.slice(4)); }
  for (const c of s.cards.values()) {
    const b = before.cards.get(c.id); if (b === c) continue;
    if (!b || schedKey(b) !== schedKey(c)) noteSched(w, c, `${why} on ${d.name}`);
    if (!b && w.cardGone.has(c.id)) (w.back.get(c.id) ?? w.back.set(c.id, new Set()).get(c.id)!).add(cardParts(c).s);
  }
  for (const c of before.cards.values()) if (!s.cards.has(c.id)) w.cardGone.set(c.id, Math.max(w.cardGone.get(c.id) ?? 0, s.tombstones["n:" + c.nid] ?? s.tombstones["c:" + c.id] ?? 0));
  if (why === "unmerge") for (const c of s.cards.values()) { const b = before.cards.get(c.id); if (b && b !== c) (w.back.get(c.id) ?? w.back.set(c.id, new Set()).get(c.id)!).add(cardParts(c).s); }
  for (const n of s.notes.values()) { const b = before.notes.get(n.id); if (b !== n) w.touched.set(n.id, Math.max(w.touched.get(n.id) ?? 0, n.modified)); }
}
function noteSched(w: World, c: Card, why: string) {
  const at = cardParts(c).s; const cur = w.sched.get(c.id); const key = schedKey(c);
  if (!cur || at > cur.at) w.sched.set(c.id, { at, key, why, tie: false }); else if (at === cur.at && key !== cur.key) cur.tie = true;
}
/** A backup merged in is a deliberate change too: whatever the device holds afterwards counts as done on purpose now. */
function recordRestore(w: World, d: Dev) {
  for (const c of d.s.cards.values()) noteSched(w, c, `restore on ${d.name}`);
  for (const n of d.s.notes.values()) w.touched.set(n.id, Math.max(w.touched.get(n.id) ?? 0, n.modified));
  for (const r of d.s.reviews) if (!w.answers.has(r.id)) w.answers.set(r.id, { cid: r.cid, ts: r.ts, undone: false, dev: d.name });
  w.stats.restores = (w.stats.restores ?? 0) + 1;
}
/** Stamps never go backwards on a device: whatever a step changed carries a time later than the copy it replaced. */
function checkStamps(w: World, d: Dev, before: { cards: Map<string, Card>; notes: Map<string, Note>; settings: any }, k: string) {
  const s = d.s; const local = k !== "sync" && k !== "restore" && k !== "join" && k !== "restart" && k !== "unimport";
  if (k === "unmerge" && !w.strict) return; // known, in store.ts (see the skipped test at the end): undoing a merge puts the kept card's pause back with its old time
  for (const c of s.cards.values()) {
    const b = before.cards.get(c.id); if (!b || b === c) continue; const mb = b.mod ?? b.lastReview, mc = c.mod ?? c.lastReview;
    if (mc < mb) throw new Broken("stamp-back", `${d.name} ${k}: card ${c.id} went from ${mb} to ${mc}`);
    const mg = mergeCard(b, c);
    if (local && mc <= mb && (schedKey(mg) !== schedKey(c) || mg.suspended !== c.suspended || mg.flag !== c.flag || mg.source !== c.source)) throw new Broken("stamp-same", `${d.name} ${k}: card ${c.id} changed without a stamp that beats the copy it replaced (${mb}): ${J(b)} → ${J(c)}`);
    const pb = cardParts(b), pc = cardParts(c); for (const part of ["s", "u", "d"] as const) if (pc[part] < pb[part]) throw new Broken("stamp-back", `${d.name} ${k}: card ${c.id} part ${part} went from ${pb[part]} to ${pc[part]}`);
  }
  for (const n of s.notes.values()) {
    const b = before.notes.get(n.id); if (!b || b === n) continue;
    if (n.modified < b.modified) throw new Broken("stamp-back", `${d.name} ${k}: note ${n.id} went from ${b.modified} to ${n.modified}`);
    if (local && n.modified <= b.modified && J(mergeNote(b, n)) !== J(n)) throw new Broken("stamp-same", `${d.name} ${k}: note ${n.id} changed without a stamp that beats the copy it replaced: ${J(b)} → ${J(n)}`);
  }
  const sa = (before.settings as any).stamps ?? {}, sb = (s.settings as any).stamps ?? {};
  for (const key of Object.keys(sa)) if ((sb[key] ?? 0) < sa[key]) throw new Broken("stamp-back", `${d.name} ${k}: settings stamp ${key} went from ${sa[key]} to ${sb[key]}`);
}

/** merge(a, b) must equal merge(b, a) for the copies two devices hold right now (cards, notes, settings). */
function checkCommute(w: World) {
  for (let i = 0; i < w.devs.length; i++) for (let j = i + 1; j < w.devs.length; j++) {
    const a = w.devs[i].s, b = w.devs[j].s;
    for (const ca of a.cards.values()) { const cb = b.cards.get(ca.id); if (!cb || cb === ca) continue; const x = mergeCard(ca, cb), y = mergeCard(cb, ca); if (J(x) !== J(y)) throw new Broken("commute-card", `card ${ca.id}: ${J(ca)} + ${J(cb)} gives ${J(x)} one way and ${J(y)} the other`); }
    for (const na of a.notes.values()) { const nb = b.notes.get(na.id); if (!nb) continue; const x = mergeNote(na, nb), y = mergeNote(nb, na); if (J(x) !== J(y)) throw new Broken("commute-note", `note ${na.id}: ${J(na)} + ${J(nb)} gives ${J(x)} one way and ${J(y)} the other`); }
    const sa = shareable(a.settings as any), sb = shareable(b.settings as any); const x = shareable(mergeSettings(sa, sb).settings), y = shareable(mergeSettings(sb, sa).settings);
    if (J(x) !== J(y)) { const diff = diffStates({ notes: {}, cards: {}, notetypes: {}, tombstones: {}, reviews: {}, settings: x } as State, { notes: {}, cards: {}, notetypes: {}, tombstones: {}, reviews: {}, settings: y } as State, "a+b", "b+a"); throw new Broken("commute-settings", diff.slice(0, 4).join("\n")); }
  }
}

/** Sync round-robin until nothing moves, then check that all devices agree and that nothing was lost or came back. */
async function settle(w: World, say: (m: string) => void) {
  for (const d of w.devs) d.online = true;
  let quiet = 0; let rounds = 0;
  while (quiet < 1) {
    // two devices answered the same card in the same millisecond (their clocks' readings, to the millisecond): the two answers share
    // an id and each device keeps its own. Out of reach by hand; counted, and the scenario ends here.
    if (rounds >= 3 && sameMsAnswers(w)) { w.stats.sameMsAnswers = (w.stats.sameMsAnswers ?? 0) + 1; return; }
    if (++rounds > 12) { const diff = w.devs.slice(1).flatMap((d) => diffStates(state(w.devs[0]), state(d), w.devs[0].name, d.name)); throw new Broken("no-fixpoint", `the devices were still exchanging changes after 12 rounds of syncing${diff.length ? ":\n" + diff.slice(0, 6).join("\n") : " (they hold the same data)"}`); }
    const was = w.devs.map((d) => J(state(d))); const head = J(w.gh.files());
    for (const d of w.devs) { w.T += 1000; const f0 = w.gh.files(); const m = await act(w, { d: d.i, k: "sync", dt: 0 }); const f1 = w.gh.files(); say(`  settle ${d.name}: ${m}${rounds > 3 ? "  [" + Object.keys(f1).filter((p) => f1[p] !== f0[p]).join(", ") + "]" : ""}`); }
    if (w.devs.every((d, i) => J(state(d)) === was[i]) && J(w.gh.files()) === head && w.devs.every((d) => !d.s.hasUnsynced())) quiet++; else quiet = 0;
  }
  w.stats.rounds = Math.max(w.stats.rounds ?? 0, rounds);
  // fixpoint: one more sync each uploads nothing
  { const n = w.writes; const commits = w.gh.commits(); for (const d of w.devs) await act(w, { d: d.i, k: "sync", dt: 1000 }); if (w.gh.commits() !== commits || w.writes !== n) throw new Broken("fixpoint", `a sync with nothing to do wrote to the repository (${w.writes - n} requests, ${w.gh.commits() - commits} commits)`); }
  const A = w.devs[0]; const sa = state(A);
  for (const d of w.devs.slice(1)) { const diff = diffStates(sa, state(d), A.name, d.name); if (diff.length) throw new Broken("diverged", `${diff.length} differences after syncing until quiet:\n${diff.slice(0, 6).join("\n")}`); }
  checkOutcome(w);
  // what each device has on disk is what it has in memory (a restart changes nothing, and still nothing to upload)
  for (const d of w.devs) { const a = J(state(d)); await boot(d); if (J(state(d)) !== a) throw new Broken("disk", `${d.name} holds something else after a restart: ${diffStates(JSON.parse(a), state(d), "memory", "disk").slice(0, 4).join("\n")}`); }
  { const n = w.writes; for (const d of w.devs) await act(w, { d: d.i, k: "sync", dt: 1000 }); if (w.writes !== n) throw new Broken("fixpoint", `after a restart, a sync with nothing to do wrote to the repository (${w.writes - n} requests)`); }
}
function sameMsAnswers(w: World): boolean {
  const seen = new Map<string, string>();
  for (const d of w.devs) for (const r of d.s.reviews) { const j = J(r); const was = seen.get(r.id); if (was !== undefined && was !== j) return true; seen.set(r.id, j); }
  return false;
}
/** With all devices equal: nothing answered is missing, nothing deleted or undone is back, no card is older than its answers. */
function checkOutcome(w: World) {
  const s = w.devs[0].s; const revs = new Map<string, Review[]>(); const seen = new Set<string>();
  for (const r of s.reviews) { if (seen.has(r.id)) throw new Broken("review-twice", `review ${r.id} is there twice`); seen.add(r.id); (revs.get(r.cid) ?? revs.set(r.cid, []).get(r.cid)!).push(r); }
  for (const [id, a] of w.answers) {
    if (a.undone) { if (seen.has(id)) throw new Broken("undone-back", `the answer ${id} (card ${a.cid}, on ${a.dev}) was undone and is back`); continue; }
    if (!seen.has(id) && s.cards.has(a.cid)) throw new Broken("answer-lost", `the answer ${id} to card ${a.cid} given on ${a.dev} is on no device, and the card is still there`);
    if (!seen.has(id)) w.stats.answersOfDeleted = (w.stats.answersOfDeleted ?? 0) + 1;
  }
  const answered = new Set<string>(); for (const a of w.answers.values()) if (!a.undone) answered.add(s.cards.get(a.cid)?.nid ?? "");
  for (const [nid, t] of w.gone) { const n = s.notes.get(nid); if (!n || (w.touched.get(nid) ?? 0) > t) continue;
    // by design (2.2): a card studied on a device that had not yet heard of an "Undo import" elsewhere keeps its note
    if (w.unimported.has(nid) && (answered.has(nid) || [...s.cards.values()].some((c) => c.nid === nid && (c.state !== "new" || c.reps > 0)))) { w.stats.keptAfterUndoImport = (w.stats.keptAfterUndoImport ?? 0) + 1; continue; }
    throw new Broken("deleted-back", `note ${nid} was deleted at ${t}, nothing was done to it after that, and it is back (modified ${n.modified})`); }
  void 0;
  for (const n of s.notes.values()) if ((s.tombstones["n:" + n.id] ?? -1) >= n.modified) throw new Broken("deleted-back", `note ${n.id} is here although its deletion (${s.tombstones["n:" + n.id]}) is not older than it (${n.modified})`);
  for (const c of s.cards.values()) {
    if (!s.notes.has(c.nid)) throw new Broken("orphan", `card ${c.id} has no note`);
    const last = w.sched.get(c.id); if (!last) continue;
    w.stats.cardsChecked = (w.stats.cardsChecked ?? 0) + 1;
    if (last.tie) { w.stats.schedTies = (w.stats.schedTies ?? 0) + 1; continue; }
    // a card that was deleted (or merged away) after its last answer and came back because its note was edited elsewhere: it
    // comes back as the copy the other device had, which is the rule for a note edited after its deletion
    if ((w.cardGone.get(c.id) ?? 0) > last.at) { w.stats.backAfterDelete = (w.stats.backAfterDelete ?? 0) + 1; continue; }
    // known, in store.ts (see the skipped test at the end): a note deleted on one device, synced, then put back there by Undo, while
    // another device answered its card in between: the card comes back as the copy from before the deletion
    if (!w.strict && schedKey(c) !== last.key && w.back.get(c.id)?.has(cardParts(c).s)) { w.stats.answerLostToUndelete = (w.stats.answerLostToUndelete ?? 0) + 1; continue; }
    // the scheduling every device ends with is the one from the latest deliberate change (by its stamp), whole
    if (schedKey(c) !== last.key) throw new Broken("sched-lost", `card ${c.id}: the latest change to its scheduling was "${last.why}" at ${last.at} (${last.key}), but the devices ended with ${schedKey(c)} (stamp ${cardParts(c).s})`);
    const rs = (revs.get(c.id) ?? []); const newest = rs.reduce((m, r) => Math.max(m, r.ts), 0);
    if (c.state === "new" && c.reps === 0 && newest > last.at) throw new Broken("new-after-answer", `card ${c.id} is new although it was answered at ${newest}, after the latest reset (${last.at})`);
    // accepted (earlier reviews): two devices answered the same card between syncs; the later scheduling stands whole, both answers are kept
    // accepted: an "Undo import" put a card's pause or progress back while another device, not yet synced, had answered that card
    if (/^unimport/.test(last.why)) { const by = last.why.slice(-1); const since = w.importAt.get(by) ?? 0; if (rs.some((r) => w.answers.get(r.id)?.dev !== by && r.ts > since && r.ts !== c.lastReview)) w.stats.undoImportOverAnswer = (w.stats.undoImportOverAnswer ?? 0) + 1; }
    if (rs.length > 1) { const devs = new Set(rs.map((r) => w.answers.get(r.id)?.dev)); if (devs.size > 1 && c.reps < rs.length && c.state !== "new") w.stats.bothAnswered = (w.stats.bothAnswered ?? 0) + 1; }
  }
}

/** One scenario from one seed. Throws Broken with the steps taken so far. */
async function scenario(seed: number, opts: { ops?: number; steps?: Op[]; log?: boolean; three?: boolean; inspect?: (w: World) => void; offsets?: number[]; strict?: boolean } = {}): Promise<{ steps: Op[]; stats: Record<string, number> }> {
  const r = rng(seed); const base = RealDate.UTC(2026, 11, 21, 9) + (worlds++ % 5000) * 406 * DAY;
  let rr = rng(seed ^ 0x9e3779b9); Math.random = () => rr();
  const w: World = { gh: fakeGitHub(), devs: [], T: base, writes: 0, log: [], answers: new Map(), sched: new Map(), gone: new Map(), touched: new Map(), unimported: new Set(), cardGone: new Map(), back: new Map(), importAt: new Map(), backups: [], stats: {}, strict: opts.strict ?? STRICT };
  const dice = [0, pick(r, [-7 * MIN, -3 * MIN, 0, 2 * MIN, -40_000])!, pick(r, [5 * MIN, -11 * MIN, 0])!]; const offs = opts.offsets ?? dice;
  const say = (m: string) => { w.log.push(m); if (opts.log) console.log(m); };
  const steps: Op[] = [];
  try {
    w.devs.push(await device(w, 0, offs[0]), await device(w, 1, offs[1]));
    const run = async (op: Op) => { steps.push(op); const m = await act(w, op); say(`${String(steps.length).padStart(3)} +${op.dt}ms ${w.devs[op.d]?.name ?? "?"} ${op.k} ${J(Object.fromEntries(Object.entries(op).filter(([key]) => !["d", "k", "dt"].includes(key))))}${m ? "  → " + m : ""}`); if (op.k !== "sync") checkCommute(w); };
    if (opts.steps) { for (const op of opts.steps) await run({ ...op }); }
    else {
      const n = opts.ops ?? 30; const long = n > 45; const three = opts.three ?? r() < 0.35; const joinAt = three ? Math.floor(n * (0.3 + r() * 0.4)) : -1;
      // the usual start: one device imports the deck and syncs, the other syncs. Sometimes both import before they first sync.
      await run({ d: 0, k: "import", dt: 0, pack: "base", salt: 0 }); if (r() < 0.25) await run({ d: 1, k: "import", dt: 5000, pack: "base", salt: 0 });
      await run({ d: 0, k: "sync", dt: 1000 }); await run({ d: 1, k: "sync", dt: 1000 }); if (r() < 0.5) await run({ d: 0, k: "backup", dt: 0 });
      for (let i = 0; i < n; i++) {
        if (i === joinAt) { await run({ d: 0, k: "backup", dt: 0 }); await run({ d: 2, k: "join", dt: 60_000, which: Math.floor(r() * 9), offset: offs[2] }); continue; }
        await run(choose(w, r, long));
      }
    }
    await settle(w, say);
    return { steps, stats: w.stats };
  } catch (e: any) {
    e.steps = steps; e.seed = seed; e.log = w.log; throw e;
  } finally { Math.random = realRandom; opts.inspect?.(w); }
}
let worlds = 0;

// ---- the tests -----------------------------------------------------------------------------------------------------------
const FROM = Number(env.FUZZ_FROM ?? 1), SEEDS = Number(env.FUZZ_SEEDS ?? 0), OPS = Number(env.FUZZ_OPS ?? 0), ONLY = env.FUZZ_ONLY ? Number(env.FUZZ_ONLY) : 0;
export { scenario, Broken, type Op };

if (env.FUZZ_LIB) { /* used as a library by the scratch scripts (the minimiser) */ }
else if (ONLY) {
  test(`seed ${ONLY}`, async () => { await scenario(ONLY, { ops: OPS || (ONLY % 5 === 0 ? 70 : 28), log: !!env.FUZZ_LOG, three: env.FUZZ_THREE ? true : undefined }); }); /* (the same length as in a FUZZ_SEEDS run) */
} else if (SEEDS) {
  test(`fuzz: seeds ${FROM}…${FROM + SEEDS - 1}`, async () => {
    const fails: string[] = []; const stats: Record<string, number> = {}; const seedsWith: Record<string, number> = {}; let ran = 0; const rules: Record<string, number[]> = {};
    for (let seed = FROM; seed < FROM + SEEDS; seed++) {
      try { const res = await scenario(seed, { ops: OPS || (seed % 5 === 0 ? 70 : 28), three: env.FUZZ_THREE ? true : undefined }); ran++; for (const [k, v] of Object.entries(res.stats)) { stats[k] = k === "rounds" ? Math.max(stats[k] ?? 0, v) : (stats[k] ?? 0) + v; if (v > 0) seedsWith[k] = (seedsWith[k] ?? 0) + 1; } }
      catch (e: any) { const rule = e instanceof Broken ? e.rule : "crash"; (rules[rule] ??= []).push(seed); if (fails.length < 12) fails.push(`seed ${seed}: ${String(e.message).slice(0, 700)}`); }
    }
    console.log("stats", JSON.stringify(stats)); console.log("scenarios", ran, "with", JSON.stringify(seedsWith)); console.log("failing seeds by rule", JSON.stringify(Object.fromEntries(Object.entries(rules).map(([k, v]) => [k, { n: v.length, first: v.slice(0, 8) }]))));
    assert.equal(fails.length, 0, fails.join("\n\n"));
  });
} else {
  test("two and three devices end up the same, and nothing answered, deleted or undone is lost or comes back (70 seeds)", async () => {
    for (let seed = 1; seed <= 70; seed++) await scenario(seed, { ops: seed % 6 === 0 ? 60 : 26 });
  });

  // ---- what the fuzz found, each as its smallest case ------------------------------------------------------------------
  const S = (d: number, k: string, a: Record<string, unknown> = {}, dt = 1000): Op => ({ d, k, dt, ...a });
  const START: Op[] = [S(0, "import", { pack: "base", salt: 0 }, 0), S(0, "sync"), S(1, "sync")];
  const same = { offsets: [0, 0, 0], strict: false };
  let ids: string[] = []; const N = async (i: number) => { if (!ids.length) { const m: StoreMod = await load("../src/lib/store.ts", "A"); ids = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => m.Store.packNoteId("fz", "n" + k)); } return ids[i]; };
  const hashOf = async (snap: Record<string, unknown>, cache?: ShardCache) => (await GitHubSync.shard({ notetypes: [], notes: [], cards: [], reviews: [], settings: {}, ...snap } as any, cache)).hashes;
  const CARD = (o: Partial<Card> = {}): Card => ({ id: "c1", nid: "n1", ord: 0, state: "review", suspended: false, flag: 0, due: 5000, stability: 3, difficulty: 5, reps: 2, lapses: 0, lastReview: 900, step: 0, created: 1, mod: 1000, source: "G", ...o } as Card);

  test("seed 1: two devices that each deleted a note and changed a setting stop uploading once they agree", async () => {
    // (the settle step fails with "no-fixpoint" when a sync with nothing to do still uploads: tombstones.json and settings.json were
    // written in each device's own key order)
    await scenario(1, { ...same, steps: [...START, S(0, "del", { nid: await N(1) }), S(1, "del", { nid: await N(2) }), S(0, "set", { patch: { newPerDay: 7 } }), S(1, "set", { patch: { dailyGoal: 33 } })] });
  });
  test("seed 3: after a restart the note types are still written the same way", async () => {
    await scenario(3, { ...same, steps: [S(0, "import", { pack: "base", salt: 0 }, 0), S(1, "import", { pack: "base", salt: 0 }, 0), S(0, "restart", {}, 0)] });
  });
  test("seed 9: merging duplicates on one device leaves an answer given to the kept card on the other", async () => {
    // (the merge stamped the kept card as rescheduled "now" although it left it as it was; that copy then beat the answer)
    await scenario(9, { ...same, steps: [...START, S(0, "answer", { cid: (await N(0)) + "-0", g: 1 }), S(1, "dupmerge", { keep: await N(0), drop: await N(3) })] });
    const kc = CARD({ pm: { s: [1000, h32("x")] } }); const m = mergeInto({ id: "a", ntid: "t", guid: "a", fields: ["x"], tags: [], created: 0, modified: 1 } as Note, [kc], { id: "b", ntid: "t", guid: "b", fields: ["x"], tags: ["neu"], created: 0, modified: 1 } as Note, [CARD({ id: "c2", nid: "b", reps: 0, lastReview: 0, state: "new" })], 2000);
    assert.equal(m.cards[0], kc, "a kept card the merge does not change is not touched at all");
    assert.equal(m.note.pm?.t?.neu, 2000, "a tag the merge adds is stamped like one added by hand");
    const paused = mergeInto({ id: "a", ntid: "t", guid: "a", fields: ["x"], tags: [], created: 0, modified: 1 } as Note, [CARD({ suspended: true })], { id: "b", ntid: "t", guid: "b", fields: ["x"], tags: [], created: 0, modified: 1 } as Note, [CARD({ id: "c2", nid: "b", reps: 0, lastReview: 0, state: "new" })], 2000).cards[0];
    assert.equal(paused.suspended, false); assert.deepEqual(cardParts(paused), { s: 1000, u: 2000, d: 0 }, "un-pausing stamps the pause, not the scheduling");
  });
  test("seed 6: undoing a story's first choice takes it back on the other device too", async () => {
    await scenario(6, { ...same, steps: [...START, S(0, "storyflag", { deck: "G::M::Neu", key: "mut", val: "1" }), S(0, "sync"), S(1, "sync"), S(0, "unchoice")],
      inspect: (w) => { for (const d of w.devs) assert.ok(Object.values(d.s.settings.deckSave ?? {}).every((v) => v === null), `${d.name} still has the flag: ${J(d.s.settings.deckSave)}`); } });
  });
  test("seed 45: an entry dropped from the deck options (an undo puts an earlier map back) is dropped on the other device too", () => {
    const a0 = stampChanges({ deckOpts: {} } as any, { deckOpts: { "G::Zwei": { newPerDay: 5 } } } as any, 100);
    const b = mergeSettings({ deckOpts: {} } as any, a0).settings;
    assert.deepEqual((b as any).deckOpts["G::Zwei"], { newPerDay: 5 });
    const a1 = stampChanges(a0, { ...a0, deckOpts: {} }, 200); // the earlier map, without the entry
    assert.equal((a1 as any).deckOpts["G::Zwei"], null, "written as null, which is how a removal travels");
    assert.equal((mergeSettings(b, a1).settings as any).deckOpts["G::Zwei"], null);
    assert.equal(J(shareable(mergeSettings(b, a1).settings)), J(shareable(mergeSettings(a1, b).settings)), "the same from both sides");
  });
  test("seed 76: a later change time for a setting with the same value is kept, so the devices stop uploading", async () => {
    const m = mergeSettings({ dailyGoal: 20, newPerDay: 5, stamps: { dailyGoal: 4, newPerDay: 9 }, updatedAt: 9 } as any, { dailyGoal: 20, newPerDay: 5, stamps: { dailyGoal: 9, newPerDay: 9 }, updatedAt: 9 } as any);
    assert.equal((m.settings as any).stamps.dailyGoal, 9); assert.deepEqual(m.changed, ["dailyGoal"], "reported, so the store saves the merge (it saves only when something is listed)");
    // both import the deck before they first sync (each stamps the deck's language at its own time), then one changes a setting
    await scenario(76, { ...same, steps: [S(1, "import", { pack: "base", salt: 0 }, 0), S(0, "import", { pack: "base", salt: 0 }, 5000), S(1, "set", { patch: { dailyGoal: 44 } }, 10_000), S(1, "sync"), S(0, "sync"), S(1, "sync")] });
  });
  test("seed 191: a story restarted on one device ends with the same change time on both, whichever one pulls", () => {
    const a = { deckSave: { G: { mut: "1" } }, stamps: { "deckSave.G": 10, "deckSaveCut.G": 5 }, updatedAt: 10 } as any;
    const b = { deckSave: { G: null }, stamps: { "deckSave.G": 7, "deckSaveCut.G": 7 }, updatedAt: 7 } as any;
    const ab = mergeSettings(a, b).settings, ba = mergeSettings(b, a).settings;
    assert.equal(ab.deckSave.G, null); assert.equal(J(shareable(ab)), J(shareable(ba)));
  });
  test("seed 485: two different copies with the same time go one fixed way round (cards without part times, settings, story flags)", () => {
    const x = CARD({ difficulty: 5.1, due: 6000 }), y = CARD({ difficulty: 2.1, due: 7000 });
    assert.equal(J(mergeCard(x, y)), J(mergeCard(y, x)));
    const a = { dailyGoal: 20, deckSave: { G: { mut: "1" } }, stamps: { dailyGoal: 4, "deckSave.G": 4 }, updatedAt: 4 } as any, b = { dailyGoal: 30, deckSave: { G: { mut: "2" } }, stamps: { dailyGoal: 4, "deckSave.G": 4 }, updatedAt: 4 } as any;
    assert.equal(J(shareable(mergeSettings(a, b).settings)), J(shareable(mergeSettings(b, a).settings)));
  });
  test("seeds 1, 3, 190: the same data gives the same sync files whatever order a device holds it in", async () => {
    const r1 = { id: "r1", cid: "c1", ts: 1700000000000, g: 3 }, r2 = { id: "r2", cid: "c2", ts: 1700000000000, g: 2 };
    const one = await hashOf({ settings: { a: 1, stamps: { a: 1, b: 2 }, b: 2 }, tombstones: { "n:x": 1, "n:y": 2 }, reviews: [r1, r2], notetypes: [{ id: "a", name: "A" }, { id: "b", name: "B" }], mastery: { log: [{ id: "c1", at: 1 }, { id: "c2", at: 1 }], kept: { a: 1, b: 2 } }, improve: { a: { m: 1 }, b: { m: 2 } } });
    const two = await hashOf({ settings: { b: 2, stamps: { b: 2, a: 1 }, a: 1 }, tombstones: { "n:y": 2, "n:x": 1 }, reviews: [r2, r1], notetypes: [{ id: "b", name: "B" }, { id: "a", name: "A" }], mastery: { log: [{ id: "c2", at: 1 }, { id: "c1", at: 1 }], kept: { b: 2, a: 1 } }, improve: { b: { m: 2 }, a: { m: 1 } } });
    assert.deepEqual(one, two);
  });
  test("seed 455: a card whose pause time and scheduling time changed places gets a new file hash", async () => {
    // (same times, same sum: the old fingerprint did not move, the file kept its old hash on this device and was uploaded at every sync)
    const cache: ShardCache = new Map(); const before = CARD({ pm: { s: [1000, h32("a")] } }), after = CARD({ pm: { u: [1000, h32("a")] } });
    const h1 = await hashOf({ cards: [before] }, cache), h2 = await hashOf({ cards: [after] }, cache);
    const path = Object.keys(h1).find((k) => k.startsWith("cards/"))!; assert.notEqual(h1[path], h2[path]);
    assert.equal(h2[path], (await hashOf({ cards: [after] }))[path], "and it is the hash of what is written");
  });
  test("seed 462: a tag taken off on one device after it was added on the other: both write the note the same way", async () => {
    await scenario(462, { ...same, steps: [...START, S(1, "tag", { nid: await N(4), tag: "blau", on: true }), S(1, "sync"), S(0, "sync"), S(0, "tag", { nid: await N(4), tag: "blau", on: false }), S(0, "tag", { nid: await N(4), tag: "wichtig", on: true })] });
    const mk = (tags: string[], t: Record<string, number>, modified: number): Note => ({ id: "n", ntid: "t", guid: "n", fields: ["x"], tags, created: 0, modified, pm: { f: [[1, h32("x")]], t } } as Note);
    const l = mk(["a"], { z: -5, a: 3 }, 9), r = mk(["b"], { b: 4, y: -6 }, 8);
    assert.equal(JSON.stringify(mergeNote(l, r)), JSON.stringify(mergeNote(r, l)), "the same text from both sides, key order included");
  });
  test("the safety stop: most of a large collection deleted on one device still syncs, and a new device joining it downloads first", async () => {
    // (over 1,000 cards in the repository: a device holding less than half of that must not upload, unless it deleted them on purpose)
    await scenario(0, { ...same, steps: [S(0, "import", { pack: "big", salt: 0 }, 0), S(0, "sync"), S(1, "sync"), S(1, "delmany", { frac: 0.7 }), S(1, "sync"), S(0, "backup"), S(2, "join", { which: 99, offset: 0 }), S(2, "sync"), S(0, "sync")],
      inspect: (w) => { for (const d of w.devs) assert.equal(d.s.notes.size, 450, `${d.name} holds ${d.s.notes.size} notes`); } });
  });
  test("an earlier copy of a card put back by an undo: only what differs gets the new time", () => {
    const cur = CARD({ suspended: false, mod: 3000, pm: { s: [1000, h32("review|5000|3|5|2|0|900|0")], u: [3000, h32("0|0")] } });
    const prev = CARD({ suspended: true, mod: 2000, pm: { s: [1000, h32("review|5000|3|5|2|0|900|0")], u: [2000, h32("1|0")] } });
    const back = putBackCard(cur, prev, 4000);
    assert.equal(back.suspended, true); assert.deepEqual(cardParts(back), { s: 1000, u: 4000, d: 0 }, "the pause is put back now; the scheduling keeps its time");
    assert.equal(putBackCard(cur, cur, 4000), cur);
    const resched = putBackCard(CARD({ due: 9000, mod: 3000 }), CARD({ mod: 1000 }), 4000); assert.equal(resched.due, 5000); assert.equal(cardParts(resched).s, 4000);
  });

  // ---- known, and waiting for a change in store.ts (the exact edits are in the 2.2.1 sync report) -----------------------------
  // FUZZ_KNOWN=1 runs them: they fail on store.ts as it is and pass with the proposed edits.
  const known = (_why: string) => ({ skip: env.FUZZ_KNOWN === "0" });
  const strict = { offsets: [0, 0, 0], strict: true };
  test("store.ts: a card answered right after a large import keeps that answer's scheduling", known("importPackDetailed passes Date.now() to parsePack, which stamps card i at now + i without telling the clock: the last cards of a 66,000-card file carry a time 66 s ahead. An answer inside that time is stamped earlier than the imported copy, which wins at the next sync (the answer stays in the history, its scheduling is gone). Fix: observe() the newest stamp after parsePack."), async () => {
    const big: StoreMod = await load("../src/lib/store.ts", "A"); const last = big.Store.packNoteId("fb", "b1499") + "-0";
    await scenario(0, { ...strict, steps: [S(0, "import", { pack: "big", salt: 0 }, 0), S(0, "sync", {}, 0), S(0, "answer", { cid: last, g: 3 }, 0), S(1, "sync", {}, 0)] });
  });
  test("store.ts, seeds 525, 545: undoing a merge of duplicates puts the kept card's pause back without overruling an answer given elsewhere", known("undoMerge writes the kept card back with { ...c, mod: now }: the pause keeps its old time (so the merged state wins again at the next sync) and the scheduling counts as changed now (so an answer given on the other device meanwhile loses its scheduling). Fix: putBackCard(cur, c, now) from sync.ts."), async () => {
    await scenario(525, { ...strict, steps: [...START, S(1, "pause", { cid: (await N(5)) + "-0", on: true }), S(1, "dupmerge", { keep: await N(5), drop: await N(6) }), S(1, "unmerge")] });
    await scenario(545, { ...strict, steps: [...START, S(0, "answer", { cid: (await N(5)) + "-0", g: 2 }), S(1, "pause", { cid: (await N(5)) + "-0", on: true }), S(1, "dupmerge", { keep: await N(5), drop: await N(6) }), S(1, "unmerge", {}, 60_000)] });
  });
  test("store.ts, seed 425: a note deleted and synced, then put back with Undo, while the other device answered its card in between: the answer's scheduling survives", known("the device that answered deletes its card when the deletion arrives (takePulledDeletions) and gets the pre-deletion copy back when the note returns; the answer is kept, its scheduling is not. Fix: keep the cards changed after the deletion until the note comes back, and merge them in then."), async () => {
    await scenario(425, { ...strict, steps: [...START, S(1, "del", { nid: await N(2) }), S(1, "sync"), S(1, "undel"), S(0, "answer", { cid: (await N(2)) + "-0", g: 4 })] });
  });
  test("store.ts, seed 1390: a backup merged into a device is on its disk afterwards (the merged notes and cards too)", known("restore() saves only the records taken whole from the file (this.notes.get(x.id) === x); a note or card merged from both sides exists in memory only and is the old copy again after a restart. Fix: save the `changed` lists of mergeNotes / mergeCards."), async () => {
    await scenario(1390, { ...strict, steps: [S(0, "import", { pack: "base", salt: 0 }, 0), S(0, "backup"), S(0, "tag", { nid: await N(0), tag: "blau", on: false }), S(0, "import", { pack: "base2", salt: 69 }), S(0, "restore", { which: 0 })] });
  });
  test("store.ts, seeds 1950, 2058: a backup that knows of a deletion takes the deleted note away here too, and brings no card without its note", known("restore() merges the file's deletions into the list but leaves the deleted notes (and undone answers) on this device, and takes cards whose note is not here (mergeCards without { notes }). The device then differs from the others for good and uploads at every sync. Fix: apply the deletions as a pull does (takePulledDeletions), pass { notes: this.notes }."), async () => {
    await scenario(1950, { ...strict, steps: [...START, S(1, "dupmerge", { keep: await N(0), drop: await N(5) }), S(1, "backup"), S(0, "restore", { which: 0 })] });
    await scenario(2058, { ...strict, steps: [...START, S(0, "answer", { cid: (await N(0)) + "-0", g: 4 }), S(1, "del", { nid: await N(0) }), S(0, "backup"), S(1, "restore", { which: 0 })] });
  });
}
