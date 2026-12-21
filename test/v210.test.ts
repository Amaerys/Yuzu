// 2.1: the fixes from the full pass over the app (21/12/2026). Each test names the bug it keeps from coming back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, interleaveBySystem } from "../src/lib/store.ts";
import type { Card, Note } from "../src/lib/model.ts";
import { handScheduled, mergeCard, stampCard, stampSchedule } from "../src/lib/sync.ts";
import { mergeSettings } from "../src/lib/settingsync.ts";
import { gradeFrom, bestDiff, gridAsk, spokenDiff } from "../src/lib/engine/drills.ts";
import { htmlText } from "../src/lib/htmltext.ts";
import { checkTyped } from "../src/lib/typed.ts";
import { rewriteMedia, renderCard } from "../src/lib/render.ts";
import { lineText } from "../src/lib/line.ts";
import { strip } from "../src/lib/engine/ecg.ts";
import { lung } from "../src/lib/engine/synth.ts";

const mem = {} as Record<string, string>;
(globalThis as any).localStorage ??= { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; } };
const quiet = console.error; console.error = (...a: unknown[]) => { if (String(a[0]).includes("save failed")) return; quiet(...a); }; // (no database in these tests)

const DAY = 86_400_000;
const CLOZE = { id: "yuzu-cloze", name: "Yuzu Cloze", kind: "cloze", fields: ["Text", "Extra", "Image", "Source"], templates: [{ name: "Cloze", qfmt: "{{cloze:Text}}", afmt: "{{cloze:Text}}<br>{{Extra}}" }], css: "" } as any;
function store(deckOpts: Record<string, unknown> = {}) {
  const s = new Store(); (s as any).touch = () => {}; s.notetypes.set(CLOZE.id, CLOZE);
  s.settings = { ...s.settings, newPerDay: 5, rollover: 4, burySiblings: true, maxReviewsPerDay: 0, storyFirst: true, deckOpts: deckOpts as any }; s.loaded = true; return s;
}
let k = 0;
function add(s: Store, deck: string, o: { seq?: number; read?: string; suspended?: boolean; text?: string } = {}) {
  const nid = "v" + ++k;
  s.notes.set(nid, { id: nid, ntid: "yuzu-cloze", guid: nid, fields: [o.text ?? `line ${k} {{c1::x}}`, "", "", ""], tags: [], created: k, modified: 1, ...(o.seq !== undefined ? { seq: o.seq } : {}), ...(o.read ? { read: o.read } : {}) } as Note);
  s.cards.set(`${nid}-0`, { id: `${nid}-0`, nid, ord: 0, state: "new", suspended: !!o.suspended, flag: 0, due: k, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: 0, step: 0, created: k, mod: 0, source: deck } as Card);
  return nid;
}
const card = (s: Store, nid: string) => s.cards.get(`${nid}-0`)!;

test("a re-tune of the scheduler leaves read pages parked, keeps a reset, a hand-set date and learning steps", async () => {
  const s = store(); const now = Date.now();
  const page = add(s, "G::M::Geschichte", { read: "once" }); await s.answer(`${page}-0`, 3, 0, now - 10 * DAY);
  assert.ok(card(s, page).due > now + 30_000 * DAY, "a read page is parked far away");
  // a card with a long history, then reset and studied once
  const old = add(s, "G::M"); for (let i = 6; i >= 1; i--) await s.answer(`${old}-0`, 3, 0, now - (40 + i * 20) * DAY);
  await s.resetCards([`${old}-0`]); await s.answer(`${old}-0`, 3, 0, now - 60_000);
  assert.equal(card(s, old).state, "learning");
  // a card given its date by hand
  const hand = add(s, "G::M"); await s.answer(`${hand}-0`, 4, 0, now - 20 * DAY); await s.setDueDays([`${hand}-0`], 30); const handDue = card(s, hand).due;
  assert.ok(handScheduled(card(s, hand)));
  // a new card answered Good two minutes ago: in its 10-minute step
  const step = add(s, "G::M"); await s.answer(`${step}-0`, 3, 0, now - 120_000); const stepDue = card(s, step).due;
  s.settings = { ...s.settings, scheduler: { ...s.settings.scheduler, w: s.settings.scheduler.w.map((x: number, i: number) => (i < 4 ? x * 1.3 : x)) } };
  await s.rebuildMemory();
  assert.ok(card(s, page).due > now + 30_000 * DAY, "the read page did not come back as a review");
  assert.equal(card(s, old).state, "learning", "the reset is not undone"); assert.ok(card(s, old).due < now + DAY);
  assert.equal(card(s, hand).due, handDue, "the hand-set date stays");
  assert.equal(card(s, step).state, "learning"); assert.equal(card(s, step).due, stepDue, "a card in its steps keeps its minutes");
});

test("read pages are never offered for retiring (retiring deletes)", async () => {
  const s = store(); const now = Date.now(); s.settings = { ...s.settings, retireAskYears: 5, retireAutoYears: 20 } as any;
  const page = add(s, "G::M::Geschichte", { read: "once" }); await s.answer(`${page}-0`, 3, 0, now - 2 * DAY);
  assert.equal(s.intervalDays(card(s, page)), 0); assert.equal(s.masteryCandidates().length, 0); assert.equal(s.countBeyond(5), 0);
  assert.equal(await s.autoMaster(), 0); assert.ok(s.notes.has(page), "the page is still there");
});

test("a save that doesn't touch deck options keeps their identity (the word dictionary hangs on it)", async () => {
  const s = store({ "G::M": { playInOrder: true } }); const before = s.settings.deckOpts;
  await s.saveSettings({ gameStats: { "G::M": { seen: 1, right: 1, run: 1, best: 1 } } } as any);
  assert.equal(s.settings.deckOpts, before);
  await s.saveSettings({ deckOpts: { "G::M": { playInOrder: false } } } as any); assert.notEqual(s.settings.deckOpts, before);
});

test("two devices' story flags are joined, both ways round, and end up identical", () => {
  const base = {} as any;
  const deck = { ...base, deckSave: { "G::M": { met: "1", pact: "yes" } }, stamps: { "deckSave.G::M": 100 }, updatedAt: 100 } as any;
  const phone = { ...base, deckSave: { "G::M": { door: "left", pact: "no" } }, stamps: { "deckSave.G::M": 200 }, updatedAt: 200 } as any;
  const onDeck = mergeSettings(deck, phone).settings as any, onPhone = mergeSettings(phone, deck).settings as any;
  assert.deepEqual(onDeck.deckSave["G::M"], { door: "left", met: "1", pact: "no" }); // the later device wins the flag both set
  assert.equal(JSON.stringify(onDeck.deckSave), JSON.stringify(onPhone.deckSave));
  // a reset (null for the whole root) still wins whole
  const reset = { ...base, deckSave: { "G::M": null }, stamps: { "deckSave.G::M": 300 }, updatedAt: 300 } as any;
  assert.equal((mergeSettings(onDeck, reset).settings as any).deckSave["G::M"], null);
});

test("drills: one wrong word of one is Again; ss/ue only the right way round; table order; speech", () => {
  assert.equal(gradeFrom(1, 1), 1); assert.equal(gradeFrom(0, 1), 4); assert.equal(gradeFrom(1, 2), 3); assert.equal(gradeFrom(0.5, 1), 3); assert.equal(gradeFrom(2, 8), 2); assert.equal(gradeFrom(5, 8), 1);
  assert.equal(bestDiff("Ich weiß, daß er kommen muß.", ["Ich weiß, dass er kommen muss."]).misses, 2);
  assert.equal(bestDiff("Ich weiss, dass das Maedchen schoen ist", ["Ich weiß, dass das Mädchen schön ist"]).misses, 0);
  assert.equal(bestDiff("Feür", ["Feuer"]).misses, 1);
  assert.equal(bestDiff("Zwölf plus 8 ist 20.", ["Zwölf plus acht ist zwanzig."]).misses, 0);
  assert.deepEqual(gridAsk({ cols: ["a"], rows: ["1", "2", "3", "4"], cells: [["w"], ["x"], ["y"], ["z"]], ask: ["2,0", "0,0", "3,0"], accept: {} } as any, "s"), ["0,0", "2,0", "3,0"]);
  assert.equal(spokenDiff(["etwas anderes", "der 58 jährigen patientin geht es gut"], ["Der 58-jährigen Patientin geht es gut."]).misses, 0);
});

test("interleaving a backlog picks exactly what it picked before", () => {
  const old = <T,>(list: T[], g: (x: T) => string): T[] => { if (list.length < 3) return list; const out: T[] = []; const pending = [...list]; let last = ""; while (pending.length) { let idx = pending.findIndex((x, i) => i < 6 && g(x) !== last); if (idx < 0) idx = 0; const x = pending.splice(idx, 1)[0]; out.push(x); last = g(x); } return out; };
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let round = 0; round < 40; round++) { const list = Array.from({ length: Math.floor(rnd() * 60) }, (_, i) => ({ i, g: "g" + Math.floor(rnd() * (1 + (round % 5))) })); assert.deepEqual(interleaveBySystem(list, (x) => x.g), old(list, (x) => x.g)); }
});

test("deck counts follow the clock, not only changes of data", () => {
  const s = store(); const a = add(s, "G::M"); const real = Date.now;
  try {
    const t0 = real(); s.cards.set(`${a}-0`, { ...card(s, a), state: "learning", due: t0 + 60_000, reps: 1, lastReview: t0 });
    Date.now = () => t0; assert.equal(s.tree().due, 0);
    Date.now = () => t0 + 61_000; assert.equal(s.tree().due, 1, "the learning card fell due with no change of data");
  } finally { Date.now = real; }
});

test("Keep going lasts the study day, not the calendar day", () => {
  const s = store(); s.settings = { ...s.settings, rollover: 4 };
  const at = (h: number, m: number, plus = 0) => new Date(2026, 11, 20 + plus, h, m).getTime();
  s.keepGoing(at(23, 30)); assert.equal(s.newUnlimited(at(23, 45)), true); assert.equal(s.newUnlimited(at(0, 30, 1)), true, "still the same study day after midnight");
  assert.equal(s.newUnlimited(at(5, 0, 1)), false, "over once the study day turns");
  s.keepGoing(at(1, 0, 1)); assert.equal(s.newUnlimited(at(22, 0, 1)), false, "pressed after midnight: not the whole next day");
  delete mem["yuzu-keep-going"];
});

test("undoing an answer puts back the schedule only: a move made meanwhile stays", async () => {
  const s = store(); const a = add(s, "G::Old"); await s.answer(`${a}-0`, 3, 0, Date.now() - 1000);
  await s.renamePath("G::Old", "G::New", "decks"); assert.equal(card(s, a).source, "G::New");
  const back = await s.undoLast(); assert.ok(back); assert.equal(card(s, a).state, "new"); assert.equal(card(s, a).source, "G::New", "the rename is not undone with the answer");
});

test("a deck move is stamped as a deck change: a review made on another device survives it, and so does the move", async () => {
  const s = store(); const a = add(s, "G::Old"); const c0 = { ...card(s, a), state: "review" as const, reps: 2, lastReview: 1000, due: 5000, stability: 3, mod: 1000 }; s.cards.set(c0.id, c0);
  const phone: Card = { ...c0, reps: 3, lastReview: 2000, due: 9000, stability: 6, mod: 2000 }; // reviewed on the phone at 2000, not synced yet
  const moved = stampCard(c0, { ...c0, source: "G::New" }, 3000, ["d"]);                              // moved on the Deck at 3000
  for (const m of [mergeCard(moved, phone), mergeCard(phone, moved)]) { assert.equal(m.reps, 3, "the phone's review is kept"); assert.equal(m.source, "G::New", "the move is kept"); }
});

test("undoing an old merge leaves what happened to the kept card since", async () => {
  const s = store(); const keep = add(s, "G::M", { text: "Haus {{c1::house}}" }), drop = add(s, "G::M", { text: "Haus {{c1::house}}" });
  await s.mergeNotes(keep, drop); const at = s.mergeLog[0].at;
  await s.answer(`${keep}-0`, 3, 0, Date.now() + 10); const studied = card(s, keep);
  await s.undoMerge(at);
  assert.ok(s.notes.has(drop), "the dropped copy is back"); assert.equal(card(s, keep).reps, studied.reps, "the kept card keeps the review made after the merge");
});

test("line N of M counts what the stream plays", () => {
  const s = store({ "G::M": { playInOrder: true }, "G::M::Off": { playInOrder: false } });
  const a = add(s, "G::M::A", { seq: 1 }); add(s, "G::M::A", { seq: 2 }); add(s, "G::M::Archiv", { seq: 3, suspended: true }); add(s, "G::M::Off", { seq: 4 });
  const at = s.lineOf(card(s, a))!; assert.equal(at.n, 1); assert.equal(at.total, 2);
});

test("text and media edge cases that used to lose text or stop a card from drawing", () => {
  assert.equal(htmlText('<div style="overflow: hidden">der Hund</div><span hidden>x</span>'), "der Hund");
  assert.match(rewriteMedia('<img src="SpO2 90%.png">', (n) => (n === "SpO2 90%.png" ? "blob:1" : null)), /src="blob:1"/);
  const r = renderCard({ note: { fields: ["{{c1::Olfactory::<b>O</b>h}} nerve", "", "", ""] } as any, notetype: CLOZE, ord: 0, deck: "A" } as any); assert.match(r.front, /\[<b>O<\/b>h\]/);
  assert.equal(lineText({ fields: ["Bauen Sie den Satz", "Unser Zug fährt heute.\nHeute fährt unser Zug.", "", "", "", ""] } as any, { id: "yuzu-order", kind: "standard", fields: ["Prompt", "Answer", "Image", "Source", "Explanation", "Decoys"] } as any, { lang: "de" }), "Unser Zug fährt heute.");
  const near = checkTyped("dem Mann", { shown: "den Mann", accept: ["den Mann"] }); assert.ok(!near.ok && /article/.test((near as any).near));
  assert.equal(strip("sinus", 6, -60).length, strip("sinus", 6).length); assert.ok(lung({ Ti: -3, Te: 0 }).length > 0);
});

test("a date set by hand is recognisable, and a review afterwards ends that", async () => {
  const s = store(); const a = add(s, "G::M"); await s.answer(`${a}-0`, 4, 0, Date.now() - 5 * DAY);
  assert.equal(handScheduled(card(s, a)), false);
  const c = card(s, a); s.cards.set(c.id, stampSchedule(c, { ...c, due: c.due + DAY }, Date.now())); assert.equal(handScheduled(card(s, a)), true);
  await s.answer(`${a}-0`, 3, 0, Date.now() + 1000); assert.equal(handScheduled(card(s, a)), false);
});
