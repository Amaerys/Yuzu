// 2.0.3: No limits (overall and per deck) and Keep going.
import test from "node:test"; import assert from "node:assert/strict";

const store = {} as Record<string, string>;
(globalThis as any).localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } };

async function make(deckOpts: Record<string, unknown>, newPerDay = 10) {
  const { Store } = await import("../src/lib/store.ts");
  const s = new Store(); let n = 0;
  s.settings = { ...s.settings, newPerDay, rollover: 4, burySiblings: false, maxReviewsPerDay: 0, deckOpts } as any;
  for (const src of ["Story::A", "Story::B", "Med::X", "Med::Y"]) for (let k = 0; k < 150; k++) { const id = "c" + n++; s.cards.set(id, { id, nid: "n" + id, ord: 0, state: "new", suspended: false, flag: 0, due: n, stability: 0, difficulty: 5, reps: 0, lapses: 0, lastReview: 0, step: 0, created: n, mod: 1, source: src } as any); }
  return { s, Store };
}
const count = (q: { source: string }[], pre: string) => q.filter((c) => c.source === pre || c.source.startsWith(pre + "::")).length;

test("limits as before: the overall number and a deck's own cap", async () => {
  for (const k of Object.keys(store)) delete store[k];
  const { s } = await make({ "Story": { newPerDay: 2, newPerChapter: 1 } });
  const q = s.queue("", Date.now());
  assert.equal(q.length, 10); assert.equal(count(q, "Story"), 2);
});

test("No limits: past every cap, a batch at a time", async () => {
  for (const k of Object.keys(store)) delete store[k];
  const { s, Store } = await make({ "Story": { newPerDay: 2, newPerChapter: 1 } }, Store_NO_LIMIT());
  const q = s.queue("Story", Date.now());
  assert.equal(q.length, Store.NEW_BATCH, "a deck's own caps don't hold");
  assert.equal(s.queue("", Date.now()).length, Store.NEW_BATCH);
});

test("setNoLimits clears every deck's caps and keeps its other options; undo puts them back", async () => {
  for (const k of Object.keys(store)) delete store[k];
  const { s } = await make({ "Story": { newPerDay: 2, newPerChapter: 1, ordered: true }, "Med": { newPerDay: 5 } });
  (s as any).saveSettings = async (p: any) => { s.settings = { ...s.settings, ...p }; };
  const undo = await s.setNoLimits(true);
  assert.equal(s.settings.newPerDay, 9999); assert.deepEqual(s.settings.deckOpts, { Story: { ordered: true }, Med: null });
  await undo(); assert.equal(s.settings.newPerDay, 10); assert.equal((s.settings.deckOpts as any).Med.newPerDay, 5);
  await s.setNoLimits(true); await s.setNoLimits(false); assert.equal(s.settings.newPerDay, 10, "back to the last number");
});

test("a deck set to no limit: its cards past the overall number, and they don't use up the others' share", async () => {
  for (const k of Object.keys(store)) delete store[k];
  const { s } = await make({ "Story": { newPerDay: 9999 }, "Story::B": { newPerDay: 3 } });
  const q = s.queue("", Date.now());
  assert.equal(count(q, "Med") + count(q, "Story::B"), 10, "the other decks still share the overall 10");
  assert.ok(count(q, "Story::A") > 10, "the free deck goes past 10");
  assert.equal(count(q, "Story::B"), 3, "a deck inside with its own cap keeps it");
  // reviews of free-deck cards today don't count against the overall number
  const now = Date.now(); const ids = [...s.cards.values()].filter((c) => c.source === "Story::A").slice(0, 30).map((c) => c.id);
  s.reviews = ids.map((cid, i) => ({ id: "r" + i, cid, ts: now - 1000 + i, state: "new", rating: 3 } as any));
  assert.equal(s.newCountedToday(now), 0);
  assert.equal(count(s.queue("Med", now), "Med"), 10);
});

test("Keep going: no limit for the rest of today", async () => {
  for (const k of Object.keys(store)) delete store[k];
  const { s, Store } = await make({ "Med": { newPerDay: 2 } });
  assert.equal(s.queue("Med", Date.now()).length, 2);
  assert.ok(s.newWaiting("Med"));
  s.keepGoing(); assert.ok(s.newUnlimited());
  assert.equal(s.queue("Med", Date.now()).length, Store.NEW_BATCH);
});

function Store_NO_LIMIT() { return 9999; }
