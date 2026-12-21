// 2.3 "Space out a note's cards": in a deck that is played in order, a note's later cards come a few lines after the one
// before, inside their story chapter. With the option off the order is 2.2.1's, card for card.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/lib/store.ts";
import type { Card, Note } from "../src/lib/model.ts";
import { OPT_KEYS, cleanDeckOpts, resolveOpts, compareLines } from "../src/lib/deckopts.ts";
import { levelsOf, levelBarAt } from "../src/lib/levels.ts";

const mem = {} as Record<string, string>;
(globalThis as any).localStorage ??= { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; } };

const ROOT = "German::Mephisto"; const GAP = Store.SIBLING_GAP;
const BASIC = { id: "yuzu-basic", name: "Yuzu Basic", kind: "basic", fields: ["Front", "Back", "Image", "Source"], templates: [{ name: "Card 1", qfmt: "{{Front}}", afmt: "{{Back}}" }, { name: "Card 2", qfmt: "{{Back}}", afmt: "{{Front}}" }], css: "" } as any;
const rng = (seed: number) => { let x = seed; return () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); };

interface Spec { deck: string; cards: number; tags?: string[] }
/** Chapters of a story, each followed by its drills: a chapter deck's lines (one card each, now and then two), then drill
 *  notes with one, two or three cards. `chapters` lists how many drill notes follow each chapter. */
function specs(seed: number, chapters: number[]): Spec[] {
  const r = rng(seed); const out: Spec[] = [];
  for (let i = 0; i < 6; i++) out.push({ deck: `${ROOT}::00 Stunde null::01 Laute`, cards: i === 2 ? 2 : 1, tags: ["mephisto::stufe::A1"] }); // before any chapter
  chapters.forEach((drills, c) => {
    const lvl = c < chapters.length / 2 ? "A1" : "A2"; const ch = `${ROOT}::Geschichte::Kapitel ${String(c + 1).padStart(2, "0")}`;
    for (let i = 0; i < 4; i++) out.push({ deck: ch, cards: c === 1 && i === 3 ? 2 : 1, tags: ["mephisto::stufe::" + lvl] });
    for (let i = 0; i < drills; i++) { const u = r(); out.push({ deck: `${ROOT}::Übungen::Lektion ${c + 1}${u < 0.3 ? "::Wörter" : ""}`, cards: u < 0.45 ? 2 : u < 0.6 ? 3 : 1, tags: ["mephisto::stufe::" + lvl] }); }
  });
  return out;
}
function build(list: Spec[], opts: Record<string, unknown> = {}, order: "plain" | "shuffled" = "plain"): Store {
  const s = new Store(); (s as any).touch = () => {}; (s as any).scheduleSync = () => {}; s.loaded = true; s.notetypes.set(BASIC.id, BASIC);
  s.settings = { ...s.settings, sync: { ...s.settings.sync, auto: false }, deckOpts: { [ROOT]: { playInOrder: true }, [`${ROOT}::Geschichte`]: { story: "story" }, ...opts } as any };
  const cards: Card[] = [];
  list.forEach((sp, i) => { const nid = "n" + String(i + 1).padStart(4, "0");
    s.notes.set(nid, { id: nid, ntid: BASIC.id, guid: nid, fields: [`Wort ${i}`, `word ${i}`, "", ""], tags: sp.tags ?? [], created: 1000 - i /* (the sequence decides, not the age) */, modified: 1, seq: i + 1 } as Note);
    for (let ord = 0; ord < sp.cards; ord++) cards.push({ id: `${nid}-${ord}`, nid, ord, state: "new", suspended: false, flag: 0, due: i, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: 0, step: 0, created: i, mod: 1, source: sp.deck } as Card); });
  if (order === "shuffled") { const r = rng(99); for (let i = cards.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [cards[i], cards[j]] = [cards[j], cards[i]]; } }
  for (const c of cards) s.cards.set(c.id, c);
  return s;
}
/** Studies the deck to its end, batch after batch, the way a session asks for the next batch: the cards in the order they came. */
function play(s: Store, path = ROOT): Card[] {
  const seq: Card[] = [];
  for (let guard = 0; guard < 500; guard++) { const q = s.queue(path).filter((c) => c.state === "new"); if (!q.length) break; for (const c of q) { seq.push(c); s.cards.set(c.id, { ...s.cards.get(c.id)!, state: "review", due: Date.now() + 9e9, reps: 1, lastReview: Date.now() }); } }
  return seq;
}
const ids = (l: Card[]) => l.map((c) => c.id);
/** 2.2.1's order, worked out the long way: every card by its note's line, then card number, then age. */
function plain(s: Store): Card[] { return [...s.cards.values()].filter((c) => !c.suspended && s.playRoot(c.source) === ROOT).sort((a, b) => compareLines(s.notes.get(a.nid), s.notes.get(b.nid)) || a.ord - b.ord || a.created - b.created); }
/** The spaced order, worked out the long way from the rule (not from the store's code). `off`: decks whose cards stay put. */
function spaced(s: Store, off: (deck: string) => boolean = () => false): { seq: Card[]; slot: Map<string, number> } {
  const all = plain(s); const lines: string[] = []; for (const c of all) if (lines[lines.length - 1] !== c.nid && !lines.includes(c.nid)) lines.push(c.nid);
  const deckOf = (nid: string) => all.filter((c) => c.nid === nid).map((c) => c.source).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }))[0];
  const end: number[] = []; let cur: string | null = null; const starts: number[] = [];
  lines.forEach((nid, i) => { const d = deckOf(nid); if (d.startsWith(`${ROOT}::Geschichte::`) && d !== cur) { if (i > 0) starts.push(i); cur = d; } });
  lines.forEach((_, i) => { end[i] = (starts.find((x) => x > i) ?? lines.length) - 1; });
  const slot = new Map<string, number>(); const key = new Map<string, number[]>();
  lines.forEach((nid, line) => { const cs = all.filter((c) => c.nid === nid); cs.forEach((c, k) => { const moved = k > 0 && !off(c.source); const at = moved ? Math.min(line + k * GAP, end[line]) : line; slot.set(c.id, at); key.set(c.id, [at, moved ? k : 0, line, c.ord]); }); });
  const seq = [...all].sort((a, b) => { const x = key.get(a.id)!, y = key.get(b.id)!; return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || x[3] - y[3]; });
  return { seq, slot };
}
const CH = [9, 12, 0, 7, 15, 1, 10, 6];

test("the option: kept as true or false, taken from the deck above, on when nothing is set", () => {
  assert.ok((OPT_KEYS as readonly string[]).includes("spaceCards"));
  const map = cleanDeckOpts({ [ROOT]: { playInOrder: true, spaceCards: false }, [`${ROOT}::Übungen`]: { spaceCards: true }, X: { spaceCards: "no" } });
  assert.deepEqual(map[ROOT], { playInOrder: true, spaceCards: false }); assert.deepEqual(map.X, {}, "anything but true/false is dropped");
  assert.equal(resolveOpts(map, `${ROOT}::Geschichte::Kapitel 01`).opts.spaceCards, false); assert.equal(resolveOpts(map, `${ROOT}::Übungen::Lektion 1`).opts.spaceCards, true);
  assert.equal(resolveOpts(cleanDeckOpts({ [ROOT]: { playInOrder: true } }), ROOT).opts.spaceCards, undefined, "nothing set: the store reads that as on");
});

test("off: the whole deck plays in 2.2.1's order, card for card, and nothing is worked out for it", () => {
  for (const seed of [1, 2, 3]) {
    const s = build(specs(seed, CH), { [ROOT]: { playInOrder: true, spaceCards: false } }); const want = ids(plain(s));
    assert.equal(s.playSpacing(ROOT), null); assert.deepEqual(ids(play(s)), want);
  }
  // a deck with one card per note: nothing to move, the same path as before
  const one = build(specs(4, CH).map((x) => ({ ...x, cards: 1 }))); assert.equal(one.playSpacing(ROOT), null); assert.deepEqual(ids(play(one)), ids(plain(one)));
});

test("on (nothing set): the order is the rule's, the same cards as before, and a note's cards never come one straight after the other while its chapter has other lines left", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const s = build(specs(seed, CH)); const before = plain(s); const { seq: want, slot } = spaced(s); const got = play(s);
    assert.deepEqual(ids(got), ids(want), `seed ${seed}`);
    assert.deepEqual([...ids(got)].sort(), [...ids(before)].sort(), "the same cards, each once");
    const at = new Map(got.map((c, i) => [c.id, i]));
    // first cards keep their order among themselves
    assert.deepEqual(ids(got.filter((c) => c.ord === 0)), ids(before.filter((c) => c.ord === 0)));
    let moved = 0, full = 0;
    for (const c of got) { if (c.ord === 0) continue; const prev = at.get(`${c.nid}-${c.ord - 1}`)!; const me = at.get(c.id)!; const gap = me - prev;
      assert.ok(gap > 0, "a later card never comes before an earlier one");
      const line = Number(c.nid.slice(1)) - 1; const clamped = slot.get(c.id)! < line + c.ord * GAP;
      if (!clamped) { assert.ok(gap > GAP, `${c.id}: ${gap} cards after the one before, at least ${GAP} lines`); full++; }
      if (gap > 1) moved++; }
    assert.ok(full >= 5 && moved >= 15, `seed ${seed}: ${full} cards moved the whole way, ${moved} moved at all`);
  }
});

test("a note's later cards stay inside their story chapter: everything of a chapter (its drills too) is played before the next chapter's first line", () => {
  const list = specs(7, CH); const s = build(list); const got = play(s); const at = new Map(got.map((c, i) => [c.id, i]));
  const chapterOf: number[] = []; let ch = -1; let cur = ""; list.forEach((sp, i) => { if (sp.deck.includes("::Geschichte::") && sp.deck !== cur) { ch++; cur = sp.deck; } chapterOf[i] = ch; });
  const firstOf = new Map<number, number>(), lastOf = new Map<number, number>();
  for (const c of got) { const k = chapterOf[Number(c.nid.slice(1)) - 1]; const i = at.get(c.id)!; if (!firstOf.has(k)) firstOf.set(k, i); lastOf.set(k, i); }
  for (let k = -1; k < ch; k++) assert.ok(lastOf.get(k)! < firstOf.get(k + 1)!, `chapter ${k + 1} is over before chapter ${k + 2} begins`);
  // the story line with two cards at its chapter's very end (chapter 2, last line, no drills between it and its own end): both before chapter 3
  // and the card that opens each chapter is its first line, as before
  const before = build(list, { [ROOT]: { playInOrder: true, spaceCards: false } }); const old = play(before);
  const opens = (l: Card[]) => l.filter((c, i) => c.source.includes("::Geschichte::") && !l.slice(0, i).some((x) => x.source === c.source)).map((c) => c.id);
  assert.deepEqual(opens(got), opens(old));
});

test("a chapter with a single note keeps the plain order; two notes at a chapter's end take turns", () => {
  const A = `${ROOT}::Geschichte::Kapitel 01`, B = `${ROOT}::Geschichte::Kapitel 02`, C = `${ROOT}::Geschichte::Kapitel 03`;
  const s = build([{ deck: A, cards: 3 }, { deck: B, cards: 1 }, { deck: B, cards: 3 }, { deck: B, cards: 3 }, { deck: C, cards: 1 }]);
  assert.deepEqual(ids(play(s)), ["n0001-0", "n0001-1", "n0001-2", "n0002-0", "n0003-0", "n0004-0", "n0003-1", "n0004-1", "n0003-2", "n0004-2", "n0005-0"]);
});

test("the place does not depend on what has been studied: after any number of answers the rest comes in the same order", () => {
  const list = specs(8, CH); const whole = ids(play(build(list)));
  for (const done of [1, 2, 3, 7, 40, 101, 160]) {
    const s = build(list); for (const id of whole.slice(0, done)) s.cards.set(id, { ...s.cards.get(id)!, state: "review", due: Date.now() + 9e9, reps: 1 });
    assert.deepEqual(ids(play(s)), whole.slice(done), `after ${done} cards`);
  }
  // a note's first card answered, the session closed: the next session does not open on its second card
  const s = build(list); const first = whole.findIndex((id, i) => id.endsWith("-0") && whole.indexOf(id.replace("-0", "-1")) > i + 1); const sib = whole[first].replace("-0", "-1");
  for (const id of whole.slice(0, first + 1)) s.cards.set(id, { ...s.cards.get(id)!, state: "review", due: Date.now() + 9e9, reps: 1 });
  assert.notEqual(s.queue(ROOT).filter((c) => c.state === "new")[0].id, sib);
  // studied out of turn (the second card first, on another device or before 2.3): nothing breaks, the first still comes at its line
  const t = build(list); t.cards.set(sib, { ...t.cards.get(sib)!, state: "review", due: Date.now() + 9e9, reps: 1 }); assert.deepEqual(ids(play(t)), whole.filter((id) => id !== sib));
});

test("the same order whatever order the cards were saved in (two devices), and for a part of the deck", () => {
  const list = specs(9, CH); const a = ids(play(build(list))); const b = ids(play(build(list, {}, "shuffled"))); assert.deepEqual(b, a);
  const sub = `${ROOT}::Übungen`; const part = ids(play(build(list), sub)); assert.deepEqual(part, a.filter((id) => build(list).cards.get(id)!.source.startsWith(sub)));
});

test("a deck inside can turn it off for its own cards; turning it off for the whole deck is seen at once", () => {
  const list = specs(10, CH); const offDeck = `${ROOT}::Übungen::Lektion 2`;
  const s = build(list, { [offDeck]: { spaceCards: false } }); const want = spaced(s, (d) => d === offDeck || d.startsWith(offDeck + "::")).seq; const got = play(s);
  assert.deepEqual(ids(got), ids(want)); const at = new Map(got.map((c, i) => [c.id, i]));
  let n = 0; for (const c of got) if (c.ord > 0 && (c.source === offDeck || c.source.startsWith(offDeck + "::"))) { n++; assert.ok(at.get(c.id)! > at.get(`${c.nid}-${c.ord - 1}`)!); } assert.ok(n > 3);
  // the option changed while the order is kept: the next queue goes by the new setting
  const t = build(list); const on = ids(t.queue(ROOT)); t.settings = { ...t.settings, deckOpts: { ...t.settings.deckOpts, [ROOT]: { playInOrder: true, spaceCards: false } } as any };
  const off = ids(t.queue(ROOT)); assert.notDeepEqual(off, on); assert.deepEqual(off, ids(plain(t)).slice(0, off.length));
  t.settings = { ...t.settings, deckOpts: { ...t.settings.deckOpts, [ROOT]: { playInOrder: true } } as any }; assert.deepEqual(ids(t.queue(ROOT)), on);
});

test("line N of M and the level bar go by the line a card is played at: they never step back, and M is unchanged", () => {
  const list = specs(11, CH); const s = build(list); const order = s.lineOrder(ROOT); const levels = levelsOf(order, (id) => s.notes.get(id)); assert.ok(levels);
  const total = list.length; let lastN = 0, lastPct = 0, moved = 0; const rank = ["A1", "A2", "B1", "B2", "C1", "C2"]; let lastLevel = 0;
  const { slot } = spaced(s); const seq = spaced(s).seq;
  for (const c of seq) { const li = s.lineOf(c)!; assert.equal(li.total, total); assert.equal(li.n, slot.get(c.id)! + 1); assert.ok(li.n >= lastN, `${c.id}: line ${li.n} after line ${lastN}`); lastN = li.n;
    if (li.n !== Number(c.nid.slice(1))) moved++;
    assert.equal(s.playLine(c), li.n - 1); const bar = levelBarAt(levels!, s.playLine(c)!)!; assert.ok(bar.percent >= lastPct); lastPct = bar.percent; assert.ok(rank.indexOf(bar.level) >= lastLevel); lastLevel = rank.indexOf(bar.level); }
  assert.ok(moved > 30);
  // off: every card shows its own line, as in 2.2.1
  const t = build(list, { [ROOT]: { playInOrder: true, spaceCards: false } }); for (const c of plain(t)) assert.equal(t.lineOf(c)!.n, Number(c.nid.slice(1)));
  assert.equal(build(list).playLine({ ...seq[0], source: "Elsewhere" } as Card), null);
});

test("paused cards: a paused first card does not hold its second back for ever, and a note un-paused later is placed without a restart", () => {
  const list = specs(12, CH); const s = build(list); const two = [...s.cards.values()].filter((c) => c.ord === 1 && !s.cards.has(`${c.nid}-2`));
  const a = two[3], b = two[9];
  s.cards.set(`${a.nid}-0`, { ...s.cards.get(`${a.nid}-0`)!, suspended: true }); // before anything is worked out: its second card is the note's only card in the stream
  s.cards.set(b.id, { ...b, suspended: true }); s.cards.set(`${b.nid}-0`, { ...s.cards.get(`${b.nid}-0`)!, suspended: true }); // a whole note paused
  const q1 = ids(s.queue(ROOT)); assert.ok(!q1.includes(`${a.nid}-0`)); const sp = s.playSpacing(ROOT)!; assert.equal(sp.slot.get(a.id), undefined, "the only card of its note in the stream stays on its line");
  // un-paused while the order is kept (a pause does not rebuild it): the queue notices the unknown note and builds the order once more
  s.cards.set(`${b.nid}-0`, { ...s.cards.get(`${b.nid}-0`)!, suspended: false }); s.cards.set(b.id, { ...s.cards.get(b.id)!, suspended: false });
  const got = play(s); const at = new Map(got.map((c, i) => [c.id, i])); assert.ok(at.has(b.id) && at.has(`${b.nid}-0`)); assert.ok(at.get(b.id)! > at.get(`${b.nid}-0`)!);
  const want = spaced(s).seq; assert.deepEqual(ids(got), ids(want));
});

test("large decks: the place of every card is worked out once and kept; a batch is one pass", () => {
  const big: Spec[] = []; const r = rng(5); for (let c = 0; c < 400; c++) { for (let i = 0; i < 4; i++) big.push({ deck: `${ROOT}::Geschichte::Kapitel ${c + 1}`, cards: 1 }); for (let i = 0; i < 130; i++) big.push({ deck: `${ROOT}::Übungen::Lektion ${c + 1}`, cards: r() < 0.04 ? 2 : 1 }); }
  const s = build(big); assert.ok(s.cards.size > 54000);
  const t0 = performance.now(); const q = s.queue(ROOT); const cold = performance.now() - t0; const kept = s.playSpacing(ROOT);
  const times: number[] = []; for (let i = 0; i < 7; i++) { const t = performance.now(); s.queue(ROOT); times.push(performance.now() - t); } times.sort((x, y) => x - y);
  assert.equal(s.playSpacing(ROOT)!.slot, kept!.slot, "kept, not rebuilt");
  assert.equal(q.length, Store.NEW_BATCH); console.log(`   ${s.cards.size} cards: first queue ${cold.toFixed(0)} ms (order built), then ${times[3].toFixed(1)} ms median`);
  assert.ok(times[3] < 250, "a batch stays a matter of milliseconds");
});
