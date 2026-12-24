// 2.18: the ready cards. The next cards of the deck last studied are kept whole in one small record, so a session can start
// before the library has been read. What must hold, and is tested here on one device database with several starts of the app:
//  - an answer given on the ready cards alone gets exactly the state and date the whole library gives it (the balancer included);
//  - it is on the device at once, also when the app is closed before the library was read; an answer taken back leaves no trace;
//  - nothing is synced from half a library; the record is not used when it is out of date; a new day gets the next day's list.
// The device is the in-memory database of the sync tests (see v2143-kept.test.ts). All card text is made up.
import { test } from "node:test";
import assert from "node:assert/strict";

type StoreMod = typeof import("../src/lib/store.ts"); type Store = InstanceType<StoreMod["Store"]>;
const g = globalThis as any; const mem: Record<string, string> = {};
g.localStorage = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = String(v); }, removeItem: (k: string) => { delete mem[k]; } };
g.IDBKeyRange = { bound: (lower: any, upper: any) => ({ lower, upper }) };
const realSetTimeout = setTimeout;
// timers for later (a sync in 8 s, the ready cards written after a pause) never fire by themselves in this test
g.setTimeout = (fn: (...a: any[]) => void, ms = 0, ...a: any[]) => (ms >= 1000 ? { unref() {}, ref() {}, hasRef: () => false } : realSetTimeout(fn, ms, ...a));
g.setInterval = () => ({ unref() {}, ref() {} });
{ const quiet = console.error; console.error = (...a: unknown[]) => { if (/save failed|load failed/.test(String(a[0]))) quiet(...a); }; console.warn = () => {}; }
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
g.indexedDB = fakeIdb();

const DAY = 86400e3;
const text = "A made-up sentence about a made-up drug that is given first, then a second one, then a third.";
const cards = (n: number) => Array.from({ length: n }, (_, i) => (i % 3 === 0
  ? { type: "cloze", id: "m" + i, category: "Made up::Part " + (1 + (i % 5)), seq: String(i), text: `${text} {{c1::answer ${i}}} and {{c2::second ${i}}}`, extra: text }
  : { type: "basic", id: "m" + i, category: "Made up::Part " + (1 + (i % 5)), seq: String(i), front: `Question ${i}: ${text}?`, back: text }));
const sched = (c: any) => (c ? JSON.stringify([c.state, c.due, c.stability, c.difficulty, c.reps, c.lapses, c.lastReview, c.step ?? null]) : "none");
const J = () => JSON.parse(mem["yuzu-ready"] ?? "null");
const wait = (ms: number) => new Promise((r) => realSetTimeout(r, ms));

test("the ready cards: the same dates as the whole library, nothing lost, nothing synced early, thrown away when out of date", async () => {
  const S: StoreMod = await import("../src/lib/store.ts"); const db = await import("../src/lib/db.ts");
  // ---- an ordinary start, some study in the past, the record written
  const s1: Store = new S.Store(); await s1.load();
  await s1.importPack({ yuzu_pack: 1, id: "ready", name: "Made up", lang: "en", cards: cards(900) } as any);
  await s1.setNoLimits(true);
  { const t = Date.now(); const ids = [...s1.cards.keys()]; let n = 0; for (let i = 0; i < ids.length && n < 300; i += 4) { const back = n < 100 ? 30 : n < 200 ? 12 : 5; await s1.answer(ids[i], ([3, 4, 3, 2, 3] as const)[n % 5], 1200, t - back * DAY - n * 60000); if (n % 3 === 0) await s1.answer(ids[i], 3, 1200, t - (back - 4) * DAY - n * 60000); n++; } }
  await s1.flushWrites();
  const total = s1.cards.size, notes = s1.notes.size, revs0 = s1.reviews.length;
  assert.equal(await s1.saveReady(), true);
  assert.deepEqual([J().stale, J().used.length], [0, 0]);
  const R = await db.getMeta<any>("ready", null);
  assert.ok(R && R.today.length >= 40 && R.next.length >= 40 && R.load.length > 3, "a list for today and one for the next day's start");
  assert.deepEqual(R.today, s1.queue("", Date.now(), "decks", "all").slice(0, 60).map((c) => c.id), "today's list is the queue's start, in its order");
  { const per = new Map<string, number>(); for (const c of s1.cards.values()) per.set(c.nid, (per.get(c.nid) ?? 0) + 1); let want = 0; for (const n of new Set<string>(R.cards.map((c: any) => c.nid))) want += per.get(n) ?? 0; assert.equal(R.cards.length, want, "every sibling of a listed card is kept with it"); }
  // ---- what the whole library does with these answers (each taken back again)
  const L: string[] = R.today; const K = 12; const T0 = Date.now(); const grades = [3, 3, 4, 3, 2, 3, 1, 3, 4, 3, 3, 2] as const;
  (s1 as any).dueByDay = null; // the balancer's count as after a fresh start
  const control: string[] = [];
  for (let i = 0; i < K; i++) { const next = await s1.answer(L[i], grades[i], 1500, T0 + i * 1000); control.push(sched(next)); await s1.flushWrites(); assert.ok(await s1.undoLast(), "taken back"); }
  await s1.flushWrites();
  assert.deepEqual([J().stale, J().used.length], [0, 0], "answers taken back leave the record up to date");
  assert.ok(control.some((c) => { const x = JSON.parse(c); return x[0] === "review" && (x[1] - T0) / DAY >= 3; }), "some of them get a date the balancer spreads");
  // ---- the app starts; the library is held back
  let release: () => void = () => {}; const held = new Promise<void>((r) => { release = r; }); let offered: string[] | null | "unset" = "unset"; let holdThis: Store | null = null;
  g.__YUZU_LOAD_GATE = (st: Store) => { if (st === holdThis) return held; offered = st.quick ? [...st.quick.ids] : null; return Promise.resolve(); };
  db.dropConnection(); const s2: Store = new S.Store(); holdThis = s2; let synced = 0; (s2 as any).syncNow = async () => { synced++; };
  const loading = s2.load(); for (let i = 0; i < 400 && !s2.quick; i++) await wait(5);
  assert.ok(s2.quick && !s2.loaded, "the ready cards are in, the library is not");
  assert.equal(s2.cards.size, R.cards.length); assert.ok(s2.cards.size < total);
  assert.deepEqual(s2.quick!.ids, L);
  const got: string[] = []; for (let i = 0; i < K; i++) got.push(sched(await s2.answer(L[i], grades[i], 1500, T0 + i * 1000)));
  await s2.flushWrites();
  assert.deepEqual(got, control, "the same state and date as with the whole library");
  assert.equal(J().used.length, K, "each answered card is noted at once");
  { let done = false; void s2.sync("manual").then(() => { done = true; }); await wait(60); assert.equal(done, false, "a pressed sync waits for the library"); await s2.sync("auto"); assert.equal(synced, 0, "no sync from half a library"); }
  { const id = L[K]; const was = sched(s2.cards.get(id)); const n0 = s2.reviews.length; await s2.answer(id, 3, 900, T0 + 60000); await s2.flushWrites(); assert.ok(await s2.undoLast()); await s2.flushWrites(); assert.equal(sched(s2.cards.get(id)), was); assert.equal(s2.reviews.length, n0); assert.equal(J().used.length, K); }
  // ---- "the app was closed": another start while the first never finished reading
  db.dropConnection(); const s3: Store = new S.Store(); await s3.load();
  assert.equal(s3.cards.size, total); assert.equal(s3.reviews.length, revs0 + K, "every answer is on the device");
  for (let i = 0; i < K; i++) assert.equal(sched(s3.cards.get(L[i])), got[i]);
  assert.equal(sched(s3.cards.get(L[K])), sched(s1.cards.get(L[K])), "the answer taken back left no trace");
  assert.ok(Array.isArray(offered) && (offered as string[]).length === L.length - K && !(offered as string[]).some((id) => L.slice(0, K).includes(id)), "that start offers the ready cards without the answered ones");
  assert.equal(new Set(s3.reviews.map((r) => r.id)).size, s3.reviews.length, "no answer twice");
  // ---- the library comes in under the first
  release(); await loading;
  assert.ok(s2.loaded && !s2.quick); assert.equal(s2.cards.size, total); assert.equal(s2.notes.size, notes); assert.equal(s2.reviews.length, revs0 + K);
  for (const [id, c] of s3.cards) assert.equal(sched(s2.cards.get(id)), sched(c), "every schedule as a fresh start has it");
  for (let i = 1; i < s2.reviews.length; i++) assert.ok(s2.reviews[i].ts >= s2.reviews[i - 1].ts, "answers in time order");
  await wait(30); assert.equal(synced, 1, "the sync that waited runs once the library is in, once");
  // ---- out of date
  assert.equal(await s2.saveReady(), true); assert.deepEqual([J().stale, J().used.length], [0, 0]);
  { const before = s2.readyCounts.stale; (s2 as any).bump(); s2.uiBump(); assert.equal(s2.readyCounts.stale, before, "a redraw or a sync that brought nothing does not mark it out of date"); assert.equal(J().stale, 0); }
  { const c = [...s2.cards.values()].find((x) => !x.suspended)!; await s2.setSuspended(c.id, true); assert.equal(J().stale, 1, "a paused card does"); await s2.setSuspended(c.id, false); }
  offered = "unset"; holdThis = null; db.dropConnection(); const s4: Store = new S.Store(); await s4.load();
  assert.equal(offered, null, "out of date: nothing is offered early, the library is read as before"); assert.equal(s4.cards.size, total);
  // ---- a new day
  assert.equal(await s4.saveReady(), true); const R3 = await db.getMeta<any>("ready", null); const realNow = Date.now;
  try {
    Date.now = () => realNow() + DAY; offered = "unset"; db.dropConnection(); const s5: Store = new S.Store(); await s5.load();
    assert.deepEqual(offered, R3.next, "opened the next day: that day's list");
    Date.now = () => realNow() + 3 * DAY; offered = "unset"; db.dropConnection(); const s6: Store = new S.Store(); await s6.load();
    assert.equal(offered, null, "three days later: nothing early");
  } finally { Date.now = realNow; }
  // ---- a daily cap: answers since the record may have used it up, so the whole library decides
  { db.dropConnection(); const s7: Store = new S.Store(); await s7.load(); await s7.saveSettings({ newPerDay: 20 } as any); assert.equal(await s7.saveReady(), true); const R7 = await db.getMeta<any>("ready", null);
    offered = "unset"; db.dropConnection(); const s8: Store = new S.Store(); await s8.load(); assert.ok(Array.isArray(offered), "with a cap and nothing answered since, the list is offered");
    await s8.answer(R7.today[0], 3, 900); await s8.flushWrites(); assert.equal(J().used.length, 1);
    offered = "unset"; db.dropConnection(); const s9: Store = new S.Store(); await s9.load(); assert.equal(offered, null, "with a cap and an answer since, it is not"); }
  delete g.__YUZU_LOAD_GATE;
});
