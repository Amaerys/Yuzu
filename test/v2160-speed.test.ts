// 2.16: a library of the user's size (about 190,000 cards). What the screens ask of the store on every tab press and after
// every answer has to stay cheap, and the faster paths have to give what the plain ones gave.
// The time limits are loose (several times what a desktop needs): they catch a pass that went back to per-card work, not noise.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Store } from "../src/lib/store.ts";
import type { Card, Note } from "../src/lib/model.ts";

const mem = {} as Record<string, string>;
(globalThis as any).localStorage ??= { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; } };
const BASIC = { id: "yuzu-basic", name: "Yuzu Basic", kind: "basic", fields: ["Front", "Back", "Image", "Source"], templates: [{ name: "Card 1", qfmt: "{{Front}}", afmt: "{{Back}}" }], css: "" } as any;
const card = (id: string, nid: string, source: string, over: Partial<Card> = {}): Card => ({ id, nid, ord: 0, state: "new", suspended: false, flag: 0, due: 0, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: 0, step: 0, created: 1, mod: 1, source, ...over } as Card);
const note = (id: string, over: Partial<Note> = {}): Note => ({ id, ntid: BASIC.id, guid: id, fields: ["Front " + id, "Back " + id, "", ""], tags: [], created: 1, modified: 1, ...over } as Note);
function empty(): Store { const s = new Store(); (s as any).touch = () => {}; (s as any).scheduleSync = () => {}; s.loaded = true; s.notetypes.set(BASIC.id, BASIC); s.settings = { ...s.settings, newPerDay: 20, sync: { ...s.settings.sync, auto: false } }; return s; }
/** `n` cards in 14 × 36 medicine decks and 4 × 60 German ones, as the user's library is laid out; a few hundred studied. */
function big(n: number): Store {
  const s = empty();
  for (let i = 0; i < n; i++) {
    const id = "n" + i; const de = i % 9 >= 5;
    const source = de ? `German::Kurs ${1 + (Math.floor(i / 9000) % 7)}::${["A1", "A2", "B1", "B2"][i % 4]}::Einheit ${1 + (Math.floor(i / 4) % 60)}` : `Medicine::System ${1 + (i % 14)}::Topic ${1 + (Math.floor(i / 14) % 36)}`;
    s.notes.set(id, note(id)); s.cards.set(id + "-0", card(id + "-0", id, source, i % 500 === 0 ? { state: "review", due: Date.now() - 86400e3, stability: 12, difficulty: 5, reps: 3, lastReview: Date.now() - 13 * 86400e3 } : {}));
  }
  return s;
}
const timeOf = (f: () => unknown) => { const t = performance.now(); f(); return performance.now() - t; };
const best = (f: () => unknown, runs = 3) => Math.min(...Array.from({ length: runs }, () => timeOf(f)));

const N = 150000; const world = big(N);

test("the session list over 150,000 cards is built in well under half a second", () => {
  world.queue(""); // warm: the deck tree and the option look-ups are built once
  const ms = best(() => world.queue(""));
  assert.ok(ms < 450, `queue("") took ${ms.toFixed(0)} ms`);
  const q = world.queue(""); assert.ok(q.length > 20 && q.some((c) => c.state === "review") && q.some((c) => c.state === "new"));
});

test("new cards wait for the note they come after, with or without the short cut", () => {
  const s = empty();
  s.notes.set("a", note("a")); s.notes.set("b", note("b", { after: "a" } as any)); s.notes.set("c", note("c"));
  for (const id of ["a", "b", "c"]) s.cards.set(id + "-0", card(id + "-0", id, "Deck::One"));
  const ids = (list: Card[]) => list.map((c) => c.nid).sort().join("");
  assert.equal(ids(s.queue("")), "ac", "b waits for a");
  // once a is started, b comes
  s.cards.set("a-0", card("a-0", "a", "Deck::One", { state: "review", due: Date.now() + 5 * 86400e3, stability: 5, difficulty: 5, reps: 1, lastReview: Date.now() })); (s as any).bump();
  assert.equal(ids(s.queue("")), "bc");
  // a library where no note waits: every new card is taken
  const t = empty(); for (const id of ["x", "y"]) { t.notes.set(id, note(id)); t.cards.set(id + "-0", card(id + "-0", id, "Deck::Two")); }
  assert.equal(ids(t.queue("")), "xy");
  // …and a note given an "after" later is honoured (the short cut is asked again when the notes change)
  t.notes.set("y", note("y", { after: "x" } as any)); (t as any).bump(); assert.equal(ids(t.queue("")), "x");
});

test("a locked deck and a deck's own turn are worked out per deck and still hold card by card", () => {
  const s = empty();
  s.notes.set("gate", note("gate")); s.cards.set("gate-0", card("gate-0", "gate", "Med::Tale"));
  for (let i = 0; i < 6; i++) { const id = "d" + i; s.notes.set(id, note(id)); s.cards.set(id + "-0", card(id + "-0", id, i < 3 ? "Med::Drills" : "Med::Open")); }
  s.settings = { ...s.settings, deckOpts: { "Med::Drills": { unlockAfter: "note:gate" } } as any };
  const got = s.queue("").map((c) => c.nid).sort().join(" ");
  assert.equal(got, "d3 d4 d5 gate", "the locked deck's cards are left out, the others are in");
});

test("which cards are story is not worked out again after an answer, only after the library changed", () => {
  const s = big(4000);
  s.notes.set("p1", note("p1", { tags: ["yuzu::story"] })); s.cards.set("p1-0", card("p1-0", "p1", "Medicine::Tale::Ward"));
  const first = s.storyDecks(); assert.equal(first.get("Medicine::Tale")?.story.length, 1);
  const parts = (s as any).storyParts; assert.ok(parts);
  // an answer: the data changes, the library's shape does not
  s.cards.set("n3-0", { ...s.cards.get("n3-0")!, state: "review", due: Date.now() + 86400e3, reps: 1, lastReview: Date.now() } as Card); (s as any).bump();
  const second = s.storyDecks(); assert.equal((s as any).storyParts, parts, "the walk over every card is not repeated");
  assert.notEqual(second, first, "the counts are fresh"); assert.equal(second.get("Medicine::Tale")?.story.length, 1);
  // a new story note: now it is found
  s.notes.set("p2", note("p2", { tags: ["yuzu::story"] })); s.cards.set("p2-0", card("p2-0", "p2", "Medicine::Tale::Ward")); (s as any).bump();
  assert.equal(s.storyDecks().get("Medicine::Tale")?.story.length, 2); assert.notEqual((s as any).storyParts, parts);
});

test("the story check costs next to nothing between changes on 150,000 cards", () => {
  world.storyDecks(); (world as any).bump();
  const ms = best(() => { (world as any).bump(); world.storyDecks(); });
  assert.ok(ms < 60, `storyDecks() after an answer took ${ms.toFixed(1)} ms`);
});

test("opened tabs stay built, Today shows its last numbers first, and the overfilled tip is off Today", () => {
  const src = (f: string) => fs.readFileSync(path.join(import.meta.dirname, "..", "src", "ui", f), "utf8");
  const app = src("App.tsx");
  assert.match(app, /<Activity mode=\{on \? "visible" : "hidden"\}>/);
  for (const t of ["today", "library", "progress", "settings"]) assert.match(app, new RegExp(`has\\("${t}"\\) && <Kept on=\\{on\\("${t}"\\)\\}>`), t + " is kept");
  assert.ok(!/has\("read"\)/.test(app), "the reader is not kept: an open book is looked for on the whole page");
  assert.match(app, /if \(study !== null\) \{ kept\.current\.clear\(\)/, "nothing is kept across a session");
  assert.match(app, /querySelector\("\.sheet-backdrop, \[role=dialog\]"\)\) kept\.current\.delete\(lastTab\.current\)/, "a tab left with a sheet open is not kept");
  const today = src("Today.tsx");
  assert.match(today, /derivedSoon\(key, \(\) => setFresh/); assert.match(today, /store\.cards\.size < DERIVE_LATER_FROM\) return derived\(key\)/, "a small library is counted on the spot");
  assert.ok(!/look overfilled/.test(today.replace(/\/\/[^\n]*/g, "")), "no overfilled tip on Today");
});
