// 2.0.7: Play in order. Every new card under a deck set to it is one stream in the deck's sequence (note.seq, then card
// order): stories, side decks, drills and subdecks together, with no cap, no waits, no story-first or priority turns.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/lib/store.ts";
import type { Card, Note } from "../src/lib/model.ts";
import { cleanDeckOpts, resolveOpts } from "../src/lib/deckopts.ts";
import { parsePack } from "../src/import/pack.ts";

const mem = {} as Record<string, string>;
(globalThis as any).localStorage ??= { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; } };

const CLOZE = { id: "yuzu-cloze", name: "Yuzu Cloze", kind: "cloze", fields: ["Text", "Extra", "Image", "Source"], templates: [], css: "" } as any;
function store(deckOpts: Record<string, unknown>, newPerDay = 5) {
  const s = new Store(); (s as any).touch = () => {}; s.notetypes.set(CLOZE.id, CLOZE);
  s.settings = { ...s.settings, newPerDay, rollover: 4, burySiblings: true, maxReviewsPerDay: 0, storyFirst: true, deckOpts: deckOpts as any }; s.loaded = true; return s;
}
let k = 0;
function add(s: Store, deck: string, o: { seq?: number; ords?: number[]; created?: number; after?: string; suspended?: boolean }) {
  const nid = "n" + ++k; const created = o.created ?? k;
  s.notes.set(nid, { id: nid, ntid: "yuzu-cloze", guid: nid, fields: [`line ${k} {{c1::x}}`, "", "", ""], tags: [], created, modified: 1, ...(o.seq !== undefined ? { seq: o.seq } : {}), ...(o.after ? { after: o.after } : {}) } as Note);
  for (const ord of o.ords ?? [0]) s.cards.set(`${nid}-${ord}`, { id: `${nid}-${ord}`, nid, ord, state: "new", suspended: !!o.suspended, flag: 0, due: created, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: 0, step: 0, created, mod: 0, source: deck } as Card);
  return nid;
}

test("the option is kept by the cleaner and inherited by the decks under it", () => {
  const c = cleanDeckOpts({ "G::M": { playInOrder: true, newPerDay: 3 }, "G::M::X": { playInOrder: "yes" } });
  assert.deepEqual(c, { "G::M": { playInOrder: true, newPerDay: 3 }, "G::M::X": {} });
  const r = resolveOpts(c, "G::M::Story::K1"); assert.equal(r.opts.playInOrder, true); assert.equal(r.at.playInOrder, "G::M");
});

test("one stream by sequence then card order, across every subdeck; caps, waits, unlock rules and story-first don't hold", () => {
  const s = store({
    "G::M": { playInOrder: true, newPerDay: 2, spaceCards: false }, // (2.3 moves a note's second card a few lines on: test/v230-spacing.test.ts; this test is about the stream)
    "G::M::Geschichte": { story: "story", newPerDay: 1, newPerChapter: 1 },
    "G::M::Drills": { unlockAfter: "G::M::Geschichte", priority: true },
    "G::M::Side": { side: true, newPerDay: 1 },
    "Other": { newPerDay: 3 },
  });
  const a = add(s, "G::M::Geschichte::K1", { seq: 1 });
  const b = add(s, "G::M::Drills::Verben", { seq: 2, ords: [1, 0], after: "n999" });
  const c = add(s, "G::M::Side", { seq: 3 });
  const d = add(s, "G::M::Geschichte::K2", { seq: 4, after: a });
  const e = add(s, "G::M::Drills::Kasus", { seq: 5 });
  const nos = add(s, "G::M::Anki", { created: -5 }); // no seq: last, by when it was made
  add(s, "G::M::Geschichte::K1", { seq: 0.5, suspended: true }); // paused stays out
  for (let i = 0; i < 6; i++) add(s, "Other::Deck", {});
  const q = s.queue("G::M", Date.now());
  assert.deepEqual(q.map((x) => x.id), [`${a}-0`, `${b}-0`, `${b}-1`, `${c}-0`, `${d}-0`, `${e}-0`, `${nos}-0`]);
  // the whole collection: the stream doesn't use up the other decks' share, and other decks keep their caps
  const all = s.queue("", Date.now());
  assert.equal(all.filter((x) => x.source.startsWith("G::M")).length, 7);
  assert.equal(all.filter((x) => x.source.startsWith("Other")).length, 3);
  // started cards of the stream don't count against the overall limit
  const now = Date.now(); s.reviews = [a, b, c].map((nid, i) => ({ id: "r" + i, cid: `${nid}-0`, ts: now - 100 + i, state: "new", rating: 3 } as any));
  assert.equal(s.newCountedToday(now), 0);
  assert.equal(s.newWaiting("G::M"), false, "nothing in the stream is held back, so no Keep going");
});

test("a batch at a time, and the next batch carries on where it stopped", () => {
  const s = store({ "G::M": { playInOrder: true } }, 0);
  const ids: string[] = []; for (let i = 0; i < 250; i++) ids.push(add(s, i % 2 ? "G::M::A" : "G::M::B", { seq: 250 - i }));
  const q = s.queue("G::M", Date.now()); assert.equal(q.length, Store.NEW_BATCH);
  assert.equal(q[0].nid, ids[249]); assert.equal(q[99].nid, ids[150]);
  for (const c of q) s.cards.set(c.id, { ...c, state: "review", due: Date.now() + 86400000 * 3, reps: 1 });
  const q2 = s.queue("G::M", Date.now()); assert.equal(q2[0].nid, ids[149]);
  assert.equal(s.queue("G::M", Date.now(), "decks", "due").length, 0, "a due-only session takes no new cards");
});

test("a deck under it can turn it off; reviews still come among the new cards", () => {
  const s = store({ "G::M": { playInOrder: true }, "G::M::Off": { playInOrder: false, newPerDay: 1 } }, 10);
  const x = add(s, "G::M::A", { seq: 1 }); const y = add(s, "G::M::A", { seq: 2 });
  add(s, "G::M::Off", { seq: 0 }); add(s, "G::M::Off", { seq: 0 });
  const r = add(s, "G::M::A", { seq: 9 }); s.cards.set(`${r}-0`, { ...s.cards.get(`${r}-0`)!, state: "review", due: 1, reps: 3, stability: 5 });
  const q = s.queue("G::M", Date.now());
  assert.equal(q.filter((c) => c.source === "G::M::Off").length, 1, "the deck that turned it off keeps its own cap");
  assert.ok(q.some((c) => c.nid === r), "the due review is there");
  const stream = q.filter((c) => c.source === "G::M::A" && c.state === "new").map((c) => c.nid); assert.deepEqual(stream, [x, y]);
});

test("line N of M counts the whole sequence; the line before still comes from the same story", () => {
  const s = store({ "G::M": { playInOrder: true }, "G::M::Geschichte": { ordered: true, prevLine: true } });
  const l1 = add(s, "G::M::Geschichte::K1", { seq: 1 }); add(s, "G::M::Drills", { seq: 2 }); const l2 = add(s, "G::M::Geschichte::K1", { seq: 3 }); const dr = add(s, "G::M::Drills", { seq: 4 });
  const at = s.lineOf(s.cards.get(`${l2}-0`)!)!; assert.equal(at.n, 3); assert.equal(at.total, 4); assert.equal(at.prev?.id, l1);
  const d = s.lineOf(s.cards.get(`${dr}-0`)!)!; assert.equal(d.n, 4); assert.equal(d.prevs.length, 0);
});

test("a pack's seq on a revision of a card already here moves the note (progress kept)", () => {
  const first = parsePack({ yuzu_pack: 1, id: "st", category: "G::M", cards: [{ id: "a", text: "{{c1::A}}", seq: 5 }, { id: "b", text: "{{c1::B}}", seq: 6 }] }, []);
  const again = parsePack({ yuzu_pack: 1, id: "st", category: "G::M", cards: [{ id: "a", text: "{{c1::A}}", seq: 40 }, { id: "b", text: "{{c1::B changed}}", seq: 41 }] }, first.notes);
  const got = new Map(again.notes.map((n) => [n.id, n.seq]));
  assert.equal(got.get(Store.packNoteId("st", "a")), 40); assert.equal(got.get(Store.packNoteId("st", "b")), 41);
});
