// 2.2.1: what two independent reviews of the second pass found, each as a test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/lib/store.ts";
import type { Card, Note } from "../src/lib/model.ts";
import * as dbm from "../src/lib/db.ts";
import { mergeNote, mergeNotes, mergeCards, mergeTombstones } from "../src/lib/sync.ts";
import { mergeSettings, shareable } from "../src/lib/settingsync.ts";

const mem = {} as Record<string, string>;
(globalThis as any).localStorage ??= { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; } };

const DAY = 86_400_000;
const CLOZE = { id: "yuzu-cloze", name: "Yuzu Cloze", kind: "cloze", fields: ["Text", "Extra", "Image", "Source"], templates: [{ name: "Cloze", qfmt: "{{cloze:Text}}", afmt: "{{cloze:Text}}<br>{{Extra}}" }], css: "" } as any;

/** A small IndexedDB kept in memory (the one from v210.test.ts), with its rows open to the test. */
let rowsNow: Map<string, { keyPath: string; rows: Map<any, any> }> = new Map();
/** The next so many writes to the fake disk fail (a full or broken storage). */
let failPuts = 0;
function fakeIdb() {
  const stores = new Map<string, { keyPath: string; rows: Map<any, any> }>(); rowsNow = stores;
  const mkReq = (t: any, run: () => any) => { const r: any = { result: undefined, error: null, onsuccess: null, onerror: null }; t.pending++; queueMicrotask(() => { try { r.result = run(); } catch (e) { r.error = e; } t.pending--; if (r.error) { r.onerror?.({ target: r }); if (!t.finished) { t.error = r.error; t.finished = true; t.onerror?.({ target: r }); t.onabort?.(); } /* (a failed write ends its transaction, as in the real one) */ } else r.onsuccess?.({ target: r }); t.check(); }); return r; };
  const os = (t: any, name: string) => { const s = stores.get(name)!; const inRange = (k: any, q: any) => !q || (k >= q.lower && k <= q.upper); return {
    put: (v: any) => mkReq(t, () => { if (failPuts > 0) { failPuts--; throw new Error("QuotaExceededError: the disk is full"); } s.rows.set(v[s.keyPath], structuredClone(v)); return v[s.keyPath]; }), get: (k: any) => mkReq(t, () => structuredClone(s.rows.get(k))), delete: (k: any) => mkReq(t, () => { s.rows.delete(k); }), clear: () => mkReq(t, () => { s.rows.clear(); }),
    getAll: (q?: any) => mkReq(t, () => [...s.rows.entries()].filter(([k]) => inRange(k, q)).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, v]) => structuredClone(v))), getAllKeys: (q?: any) => mkReq(t, () => [...s.rows.keys()].filter((k) => inRange(k, q)).sort()), count: () => mkReq(t, () => s.rows.size), createIndex() {} }; };
  const db: any = { objectStoreNames: { contains: (n: string) => stores.has(n) }, createObjectStore: (n: string, o: { keyPath: string }) => { stores.set(n, { keyPath: o.keyPath, rows: new Map() }); return { createIndex() {} }; }, close() {},
    transaction: (_names: string | string[], _mode?: string) => { const t: any = { pending: 0, oncomplete: null, onerror: null, onabort: null, error: null, finished: false, objectStore: (n: string) => os(t, n), abort() { t.finished = true; t.onabort?.(); }, check() { setTimeout(() => { if (!t.finished && t.pending === 0) { t.finished = true; t.oncomplete?.(); } }, 0); } }; t.check(); return t; } };
  return { open: () => { const r: any = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null, readyState: "pending" }; setTimeout(() => { if (!stores.size) r.onupgradeneeded?.(); r.readyState = "done"; r.onsuccess?.(); }, 0); return r; } };
}
async function withDb<T>(f: () => Promise<T>): Promise<T> {
  const g = globalThis as any; const had = g.indexedDB, hadR = g.IDBKeyRange; g.indexedDB = fakeIdb(); g.IDBKeyRange = { bound: (lower: any, upper: any) => ({ lower, upper }) }; dbm.dropConnection();
  try { return await f(); } finally { g.indexedDB = had; g.IDBKeyRange = hadR; dbm.dropConnection(); }
}
/** Everything on the fake disk, as text. */
const disk = () => JSON.stringify([...rowsNow.entries()].map(([name, s]) => [name, [...s.rows.entries()].sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1))]));

function store(deckOpts: Record<string, unknown> = {}) {
  const s = new Store(); (s as any).touch = () => {}; s.notetypes.set(CLOZE.id, CLOZE);
  s.settings = { ...s.settings, newPerDay: 5, rollover: 4, burySiblings: true, maxReviewsPerDay: 0, deckOpts: deckOpts as any }; s.loaded = true; return s;
}
let k = 0;
function add(s: Store, deck: string, o: { text?: string; suspended?: boolean; tags?: string[] } = {}) {
  const nid = "w" + ++k;
  s.notes.set(nid, { id: nid, ntid: "yuzu-cloze", guid: nid, fields: [o.text ?? `line ${k} {{c1::x}}`, "", "", ""], tags: o.tags ?? [], created: k, modified: 1 } as Note);
  s.cards.set(`${nid}-0`, { id: `${nid}-0`, nid, ord: 0, state: "new", suspended: !!o.suspended, flag: 0, due: k, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: 0, step: 0, created: k, mod: 0, source: deck } as Card);
  return nid;
}
const card = (s: Store, nid: string) => s.cards.get(`${nid}-0`)!;
const packOf = (o: Record<string, unknown>, cards: Record<string, unknown>[]) => ({ yuzu_pack: 1, ...o, cards });
import { rewriteDiff, rewriteGrade, fixOk } from "../src/lib/engine/drills.ts";
import { stamp } from "../src/lib/clock.ts";

const rc = (s: Store, nid: string, c: Partial<Card> = {}) => { const now = Date.now();
  s.notes.set(nid, { id: nid, ntid: "yuzu-cloze", guid: nid, fields: ["Haus {{c1::house}}", "", "", ""], tags: [], created: 1, modified: 1 } as Note);
  s.cards.set(nid + "-0", { id: nid + "-0", nid, ord: 0, state: "review", suspended: false, flag: 0, due: now + 2 * DAY, stability: 2, difficulty: 5, reps: 1, lapses: 0, lastReview: now - DAY, step: 0, created: 1, mod: now - DAY, source: "G::M", ...c } as Card); };

test("rewrite drill: ae / ss and a small first letter the task never asked about still earn Easy; the sentence typed back unchanged does not", () => {
  const g = (typed: string, src: string, ans: string) => rewriteGrade(rewriteDiff(typed, src, [ans]));
  assert.equal(g("Das ist fuer Sie", "Das ist für sie", "Das ist für Sie."), 4);
  assert.equal(g("er nimmt drei Tabletten", "Er nimmt 3 Tabletten.", "Er nimmt drei Tabletten."), 4);
  assert.equal(g("die Straße ist nass", "Die Strasse ist nass.", "Die Straße ist nass."), 4);
  assert.equal(g("Das ist für sie", "Das ist für sie", "Das ist für Sie."), 1, "unchanged: the capital was the task");
  assert.ok(g("Die Strasse ist nass.", "Die Strasse ist nass.", "Die Straße ist nass.") < 4, "ss where ß was the task is not Easy");
});

test("find the mistake: a capital-letter fix typed with a full stop or with ae is taken; the wrong word again is not", () => {
  assert.equal(fixOk("Deutsch.", ["Deutsch"], "deutsch"), true);
  assert.equal(fixOk("Aerztin", ["Ärztin"], "ärztin"), true);
  assert.equal(fixOk("deutsch", ["Deutsch"], "deutsch"), false);
  assert.equal(fixOk("ärztin", ["Ärztin"], "ärztin"), false);
});

test("undo of a duplicate merge puts the kept card's own scheduling and the kept note's own tags back", async () => {
  await withDb(async () => {
    const s = store(); const now = Date.now(); rc(s, "keep"); rc(s, "drop", { stability: 40, reps: 9, due: now + 40 * DAY, lastReview: now - 2 * DAY });
    s.notes.set("keep", { ...s.notes.get("keep")!, tags: ["A1", "needs-review::similar"] }); s.notes.set("drop", { ...s.notes.get("drop")!, tags: ["leech", "needs-review::similar"] });
    await s.mergeNotes("keep", "drop"); assert.equal(card(s, "keep").reps, 9, "the stronger scheduling was taken");
    const merged = { note: structuredClone(s.notes.get("keep")!), card: structuredClone(card(s, "keep")) };
    await s.undoMerge(s.mergeLog[0].at);
    assert.equal(card(s, "keep").reps, 1); assert.equal(card(s, "keep").stability, 2); assert.ok(s.notes.has("drop")); assert.equal(card(s, "drop").reps, 9);
    assert.deepEqual([...s.notes.get("keep")!.tags].sort(), ["A1", "needs-review::similar"]);
    // another device that still holds the merged copies takes the undo, not the merge
    const other = new Map([["keep", merged.note]]); mergeNotes(other, [s.notes.get("keep")!], {});
    assert.deepEqual([...other.get("keep")!.tags].sort(), ["A1", "needs-review::similar"]);
    const oc = new Map([["keep-0", merged.card]]); mergeCards(oc, [card(s, "keep")], {}); assert.equal(oc.get("keep-0")!.reps, 1);
  });
});

test("undo of a duplicate merge still works when the kept card carried a time ahead of the clock", async () => {
  await withDb(async () => {
    const s = store(); const now = Date.now(); rc(s, "keep", { mod: now + 30_000 }); rc(s, "drop", { stability: 40, reps: 9, due: now + 40 * DAY });
    await s.mergeNotes("keep", "drop"); assert.equal(card(s, "keep").reps, 9);
    await s.undoMerge(s.mergeLog[0].at); assert.equal(card(s, "keep").reps, 1);
  });
});

test("a quick backup (cards without notes) restored onto an empty device keeps its cards for the decks imported next", async () => {
  await withDb(async () => {
    const a = store(); rc(a, "n1", { reps: 3 }); rc(a, "n2", { reps: 4 }); const file = JSON.parse(JSON.stringify(a.quickBackup()));
    const b = store(); await b.restore(file);
    assert.equal(b.cards.get("n1-0")?.reps, 3); assert.equal(b.cards.get("n2-0")?.reps, 4);
  });
});

test("looking at a file before importing it leaves the clock alone, and an import stamps from the clock", async () => {
  await withDb(async () => {
    const s = store(); const cards = Array.from({ length: 3000 }, (_, i) => ({ id: "c" + i, front: "Wort " + i, back: "word " + i }));
    const pack = packOf({ id: "big", category: "G::M::Neu" }, cards);
    const t0 = stamp(); await s.previewImports([{ name: "big.json", json: pack }]);
    assert.ok(stamp() - t0 < 1500, "the look did not push the clock ahead");
    await s.importPack(pack); const newest = Math.max(...[...s.notes.values()].map((n) => n.modified));
    assert.ok(stamp() > newest, "a change made right after the import is later than everything the import wrote");
    // undo by deleting, then the same file again at once: every note comes back later than its deletion
    const t = stamp(); for (const n of [...s.notes.values()]) s.tombstones["n:" + n.id] = t; s.notes.clear(); s.cards.clear();
    await s.importPack(pack, { restoreDeleted: true });
    const behind = [...s.notes.values()].filter((n) => n.modified <= t).length; assert.equal(behind, 0);
  });
});
