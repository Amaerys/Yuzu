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

// ---- 2.1, imports and the store's bulk tools -----------------------------------------------------------------------------
import { parsePack, buildPackIndex, updatePackIndex, fieldsBase } from "../src/import/pack.ts";
import { replaceText } from "../src/lib/store.ts";
import * as dbm from "../src/lib/db.ts";

/** A small IndexedDB kept in memory, enough for the store's writes (the unit tests otherwise run without a database). */
function fakeIdb() {
  const stores = new Map<string, { keyPath: string; rows: Map<any, any> }>();
  const mkReq = (t: any, run: () => any) => { const r: any = { result: undefined, error: null, onsuccess: null, onerror: null }; t.pending++; queueMicrotask(() => { try { r.result = run(); } catch (e) { r.error = e; } t.pending--; if (r.error) r.onerror?.({ target: r }); else r.onsuccess?.({ target: r }); t.check(); }); return r; };
  const os = (t: any, name: string) => { const s = stores.get(name)!; const inRange = (k: any, q: any) => !q || (k >= q.lower && k <= q.upper); return {
    put: (v: any) => mkReq(t, () => { s.rows.set(v[s.keyPath], structuredClone(v)); return v[s.keyPath]; }), get: (k: any) => mkReq(t, () => structuredClone(s.rows.get(k))), delete: (k: any) => mkReq(t, () => { s.rows.delete(k); }), clear: () => mkReq(t, () => { s.rows.clear(); }),
    getAll: (q?: any) => mkReq(t, () => [...s.rows.entries()].filter(([k]) => inRange(k, q)).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, v]) => structuredClone(v))), getAllKeys: (q?: any) => mkReq(t, () => [...s.rows.keys()].filter((k) => inRange(k, q)).sort()), count: () => mkReq(t, () => s.rows.size), createIndex() {} }; };
  const db: any = { objectStoreNames: { contains: (n: string) => stores.has(n) }, createObjectStore: (n: string, o: { keyPath: string }) => { stores.set(n, { keyPath: o.keyPath, rows: new Map() }); return { createIndex() {} }; }, close() {},
    transaction: (_names: string | string[], _mode?: string) => { const t: any = { pending: 0, oncomplete: null, onerror: null, onabort: null, error: null, finished: false, objectStore: (n: string) => os(t, n), abort() { t.finished = true; t.onabort?.(); }, check() { setTimeout(() => { if (!t.finished && t.pending === 0) { t.finished = true; t.oncomplete?.(); } }, 0); } }; t.check(); return t; } };
  return { open: () => { const r: any = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null, readyState: "pending" }; setTimeout(() => { if (!stores.size) r.onupgradeneeded?.(); r.readyState = "done"; r.onsuccess?.(); }, 0); return r; } };
}
async function withDb<T>(f: () => Promise<T>): Promise<T> {
  const g = globalThis as any; const had = g.indexedDB, hadR = g.IDBKeyRange; g.indexedDB = fakeIdb(); g.IDBKeyRange = { bound: (lower: any, upper: any) => ({ lower, upper }) }; dbm.dropConnection();
  try { return await f(); } finally { g.indexedDB = had; g.IDBKeyRange = hadR; dbm.dropConnection(); }
}
const packOf = (o: Record<string, unknown>, cards: Record<string, unknown>[]) => ({ yuzu_pack: 1, ...o, cards });

test("a pack with no deck of its own never sets its language on Medicine::Inbox", () => {
  const split = parsePack(packOf({ id: "g1", lang: "de-DE" }, [{ id: "a", category: "German::Mephisto::A1", front: "Hund", back: "dog" }, { id: "b", category: "German::Mephisto::A2", front: "Katze", back: "cat" }]), []);
  assert.equal(split.deck?.langPath, "German::Mephisto", "the language goes on the deck the cards share"); assert.equal(split.deck?.hints.lang, "de-DE");
  const none = parsePack(packOf({ id: "g2", lang: "de-DE" }, [{ id: "a", front: "Hund", back: "dog" }]), []);
  assert.equal(none.deck?.hints.lang, undefined, "cards that land in the Inbox by default: no language is set there");
  const mixed = parsePack(packOf({ id: "g3", lang: "de-DE" }, [{ id: "a", category: "German::X", front: "Haus", back: "house" }, { id: "b", category: "Spanish::Y", front: "casa", back: "house (es)" }]), []);
  assert.equal(mixed.deck?.hints.lang, undefined, "no shared deck: nowhere");
  const own = parsePack(packOf({ id: "g4", lang: "de-DE", category: "German::Mephisto" }, [{ id: "a", front: "Baum", back: "tree" }]), []);
  assert.equal(own.deck?.path, "German::Mephisto"); assert.equal(own.deck?.hints.lang, "de-DE"); assert.equal(own.deck?.langPath, undefined, "a pack that names its deck: as before");
});

test("importing a pack again keeps a card edited by hand; a real revision of the pack still replaces it", async () => {
  const p1 = packOf({ id: "hp", category: "German::Edit" }, [{ id: "a", front: "der Hund", back: "the dog" }, { id: "b", front: "die Katze", back: "the cat" }]);
  const s = store(); const r1 = parsePack(p1, []); for (const n of r1.notes) s.notes.set(n.id, n); for (const c of r1.cards) s.cards.set(c.id, c);
  const a = r1.notes[0]; const mine = [...a.fields]; mine[1] = "the dog (my note: der, not das)";
  await s.updateNote(a.id, mine, a.tags);
  assert.equal(s.notes.get(a.id)!.editBase, fieldsBase(a.fields), "the first hand edit remembers what the text was");
  const again = parsePack(p1, s.notes.values());
  assert.equal(again.updated.length, 0); assert.equal(again.notes.length, 0); assert.ok(again.warnings.some((w) => /edited yourself/.test(w)), "said in the summary");
  const p2 = packOf({ id: "hp", category: "German::Edit" }, [{ id: "a", front: "der Hund", back: "the dog, a hound" }, { id: "b", front: "die Katze", back: "the cat" }]);
  const rev = parsePack(p2, s.notes.values());
  assert.deepEqual(rev.updated, [a.id], "the pack's text moved on: its revision comes in"); assert.equal(rev.notes[0].fields[1], "the dog, a hound"); assert.equal(rev.notes[0].editBase, undefined);
  // a note never edited by hand is revised as before
  const plain = new Store(); for (const n of r1.notes) plain.notes.set(n.id, n);
  assert.deepEqual(parsePack(p2, plain.notes.values()).updated, [a.id]);
});

test("the kept pack index gives the same import as reading the whole collection again", () => {
  const base: Note[] = []; for (let i = 0; i < 300; i++) base.push({ id: "b" + i, ntid: "yuzu-basic", guid: "b" + i, fields: [`Frage ${i}: was bedeutet Wort${i % 40} im Satz ${i}?`, `Antwort ${i % 25} mit etwas Text`, "", ""], tags: [], created: i, modified: 1 } as Note);
  const pA = packOf({ id: "A", category: "T::A" }, Array.from({ length: 40 }, (_, i) => ({ id: "a" + i, front: i % 5 ? `Neue Frage ${i} zum Thema Wort${i}` : `Frage ${i}: was bedeutet Wort${i % 40} im Satz ${i}?`, back: i % 5 ? `Neue Antwort ${i}` : `Antwort ${i % 25} mit etwas Text` })));
  const pB = packOf({ id: "B", category: "T::B" }, Array.from({ length: 40 }, (_, i) => ({ id: "b" + i, front: `Neue Frage ${i} zum Thema Wort${i}`, back: i % 2 ? `Neue Antwort ${i}` : `ganz andere Antwort ${i}` })));
  const strip = (r: any) => JSON.stringify({ ...r, notetypes: 0 });
  const notes1 = new Map(base.map((n) => [n.id, n])); const notes2 = new Map(base.map((n) => [n.id, n]));
  const idx = buildPackIndex(notes2.values());
  const a1 = parsePack(pA, notes1.values(), 1000), a2 = parsePack(pA, notes2.values(), 1000, { index: idx });
  assert.equal(strip(a1), strip(a2)); assert.ok(a1.duplicates > 0 && a1.notes.length > 0);
  for (const n of a1.notes) notes1.set(n.id, n); for (const n of a2.notes) notes2.set(n.id, n);
  assert.equal(updatePackIndex(idx, a2.notes), true, "new notes are added to the kept index");
  const b1 = parsePack(pB, notes1.values(), 2000), b2 = parsePack(pB, notes2.values(), 2000, { index: idx });
  assert.equal(strip(b1), strip(b2), "the second pack sees the first pack's cards the same way");
  const changed = { ...base[3], fields: ["a new text altogether", "x", "", ""], modified: 5 };
  assert.equal(updatePackIndex(idx, [changed]), false, "a note whose text changed: the index is built again");
});

test("Find & Replace reads what the card shows: an entity is one character and is never cut", () => {
  const g = (s: string, f: string, r: string | null) => replaceText(s, new RegExp(f, "giu"), r);
  assert.deepEqual(g("Tom &amp; Jerry &nbsp;amp <b class=\"amp\">amp</b>", "amp", "X"), { text: "Tom &amp; Jerry &nbsp;X <b class=\"amp\">X</b>", count: 2 });
  assert.equal(g("Tom &amp; Jerry", "&", "and").text, "Tom and Jerry");
  assert.equal(g("M&auml;dchen und M&#228;dchen", "ä", "ae").text, "Maedchen und Maedchen");
  assert.equal(g("x &amp; y", "amp", null).count, 0);
  assert.equal(g("{{c1::Herz::hint}} &amp; Herz", "herz", "Lunge").text, "{{c1::Lunge::hint}} &amp; Lunge", "cloze markers and untouched entities stay as written");
});

test("unticking No limits puts back the review cap and each deck's own caps", async () => {
  const s = store({ Story: { newPerDay: 2, newPerChapter: 1, ordered: true }, Med: { newPerDay: 5 } }); s.settings = { ...s.settings, newPerDay: 12, maxReviewsPerDay: 150 };
  (s as any).saveSettings = async (p: any) => { s.settings = { ...s.settings, ...p }; };
  await s.setNoLimits(true);
  assert.equal(s.settings.newPerDay, 9999); assert.equal(s.settings.maxReviewsPerDay, 0); assert.deepEqual(s.settings.limitsBefore, { newPerDay: 12, maxReviewsPerDay: 150, decks: { Story: { newPerDay: 2, newPerChapter: 1 }, Med: { newPerDay: 5 } } });
  await s.setNoLimits(true); assert.equal(s.settings.limitsBefore!.newPerDay, 12, "ticking it again keeps the first record");
  s.settings = { ...s.settings, deckOpts: { ...s.settings.deckOpts, Med: { newPerDay: 7 } } as any }; // a cap set by hand meanwhile
  await s.setNoLimits(false);
  assert.equal(s.settings.newPerDay, 12); assert.equal(s.settings.maxReviewsPerDay, 150); assert.equal(s.settings.limitsBefore, null);
  assert.deepEqual(s.settings.deckOpts, { Story: { ordered: true, newPerDay: 2, newPerChapter: 1 }, Med: { newPerDay: 7 } });
  const round = mergeSettings({ ...s.settings, limitsBefore: { newPerDay: 99999, maxReviewsPerDay: -4, decks: { A: { newPerDay: 3, junk: 1 }, B: "x" } } } as any, {} as any); assert.ok(round);
});

test("renaming a story's deck takes its flags, its codex and 'opens after' with it; undo brings them back", async () => {
  const s = store({ "G::Old": { story: true }, "G::Next": { unlockAfter: "G::Old::K1" } }); add(s, "G::Old::K1"); add(s, "G::Next");
  s.settings = { ...s.settings, deckSave: { "G::Old": { door: "left" } }, codex: { "G::Old": [{ id: "e1", title: "Faust", text: "Der Doktor." }] as any } };
  await s.renamePath("G::Old", "G::New");
  assert.deepEqual(s.settings.deckSave!["G::New"], { door: "left" }); assert.equal(s.settings.deckSave!["G::Old"], null);
  assert.equal(s.settings.codex!["G::New"]!.length, 1); assert.equal((s.settings.deckOpts as any)["G::Next"].unlockAfter, "G::New::K1");
  s.settings = { ...s.settings, deckSave: { ...s.settings.deckSave, "G::New": { door: "left", key: "found" } } }; // played on since the rename
  await s.undoRename();
  assert.deepEqual(s.settings.deckSave!["G::Old"], { door: "left", key: "found" }, "what was played since is kept"); assert.equal(s.settings.codex!["G::Old"]!.length, 1);
  assert.equal((s.settings.deckOpts as any)["G::Next"].unlockAfter, "G::Old::K1");
});

test("the start-up repair takes German off Medicine::Inbox only when nothing there is German", () => withDb(async () => {
  const db = await import("../src/lib/db.ts"); const again = () => db.setMeta("inboxLang21", false); // the "done" mark is the device's own (not synced)
  const a = store({ "Medicine::Inbox": { lang: "de-DE", ordered: true } }); add(a, "Medicine::Inbox", { text: "The {{c1::vagus}} nerve slows the heart" });
  await again(); await (a as any).repairLoaded();
  assert.deepEqual((a.settings.deckOpts as any)["Medicine::Inbox"], { ordered: true }); assert.ok(a.loadNotes.some((l) => /Medicine::Inbox/.test(l)));
  const b = store({ "Medicine::Inbox": { lang: "de-DE" } }); add(b, "Medicine::Inbox", { text: "Der {{c1::Vagusnerv}} verlangsamt das Herz" });
  await again(); await (b as any).repairLoaded();
  assert.equal((b.settings.deckOpts as any)["Medicine::Inbox"].lang, "de-DE", "German cards live there: left alone");
  const c = store({ "Medicine::Inbox": { lang: "es-ES" } }); await again(); await (c as any).repairLoaded(); assert.equal((c.settings.deckOpts as any)["Medicine::Inbox"].lang, "es-ES", "only the German a pack set by mistake");
}));

test("a curation file: a merge keeps the studied copy's progress, and tags, suspends and edits reach cards the same file adds", async () => {
  await withDb(async () => {
    const s = store(); const now = Date.now();
    const keep = add(s, "G::M", { text: "das {{c1::Haus}}" }), drop = add(s, "G::M", { text: "das {{c1::Haus}} (copy)" }), gate = add(s, "G::M"), waiting = add(s, "G::M");
    for (let i = 3; i >= 1; i--) await s.answer(`${drop}-0`, 3, 0, now - i * 9 * DAY);
    s.notes.set(waiting, { ...s.notes.get(waiting)!, after: gate });
    const studied = card(s, drop);
    const pack = packOf({ id: "cp", category: "G::M::Neu", lang: "de-DE" }, [{ id: "n1", front: "der Baum", back: "the tree" }, { id: "n2", front: "die Blume", back: "the flower" }, { id: "n3", front: "das Gras", back: "the grass" }]);
    const id = (x: string) => Store.packNoteId("cp", x);
    const msg = await s.importCuration({ yuzu_curation: 1, merges: [{ keep, drop: [drop] }], after: { [waiting]: null }, tags: { "thema::natur": [id("n1"), keep] }, suspend: [id("n2")], edits: [{ id: id("n3"), fields: {}, tags: ["wiese"], deck: "G::M::Wiese" }], packs: [pack] });
    const k = card(s, keep);
    assert.equal(k.reps, studied.reps, "the kept card took over the reviews' result"); assert.equal(k.state, studied.state); assert.equal(k.due, studied.due); assert.ok(!s.cards.has(`${drop}-0`));
    assert.ok(s.notes.get(id("n1"))!.tags.includes("thema::natur") && s.notes.get(keep)!.tags.includes("thema::natur"));
    assert.equal(s.cardsOfNote(id("n2")).every((c) => c.suspended), true, "a suspend that names a card of this file's pack");
    assert.ok(s.notes.get(id("n3"))!.tags.includes("wiese")); assert.equal(s.cardsOfNote(id("n3"))[0].source, "G::M::Wiese", "an edit's tags and deck move reach a card this file adds");
    assert.equal(s.notes.get(waiting)!.after, undefined); assert.match(msg, /no longer waits/); assert.doesNotMatch(msg, /set to wait/);
    assert.equal((s.settings.deckOpts as any)?.["Medicine::Inbox"], undefined); assert.equal((s.settings.deckOpts as any)["G::M::Neu"].lang, "de-DE");
    // the same file again changes nothing
    const before = JSON.stringify([...s.notes.values()]) + JSON.stringify([...s.cards.values()]);
    await s.importCuration({ yuzu_curation: 1, merges: [{ keep, drop: [drop] }], after: { [waiting]: null }, tags: { "thema::natur": [id("n1"), keep] }, suspend: [id("n2")], edits: [{ id: id("n3"), fields: {}, tags: ["wiese"], deck: "G::M::Wiese" }], packs: [pack] });
    { const after = [...s.notes.values(), ...s.cards.values()].map((x) => JSON.stringify(x)); const was = new Set((JSON.parse("[" + before.replace("][", "],[") + "]") as unknown[][]).flat().map((x) => JSON.stringify(x))); assert.deepEqual(after.filter((x) => !was.has(x)), [], "nothing is written again"); }
  });
});

test("packs one after another through the store: the kept index still finds a card the pack before just added", async () => {
  await withDb(async () => {
    const s = store(); for (let i = 0; i < 50; i++) add(s, "G::Base", { text: `Grundkarte ${i} mit dem {{c1::Wort${i}}} im Satz` });
    const one = await s.importPackDetailed(packOf({ id: "k1", lang: "de-DE" }, [{ id: "a", category: "G::Neu::A", front: "Wie heißt der Hund auf Englisch?", back: "the dog" }, { id: "b", category: "G::Neu::B", front: "Wie heißt die Katze auf Englisch?", back: "the cat" }]));
    assert.equal(one.added, 2); assert.ok((s as any).packIdx, "the index is kept for the next pack");
    assert.equal((s.settings.deckOpts as any)["G::Neu"].lang, "de-DE", "the language sits on the deck the cards share"); assert.equal((s.settings.deckOpts as any)["Medicine::Inbox"], undefined);
    const two = await s.importPackDetailed(packOf({ id: "k2", category: "G::Neu::C" }, [{ front: "Wie heißt der Hund auf Englisch?", back: "the dog" }, { front: "Wie heißt das Pferd auf Englisch?", back: "the horse" }]));
    assert.equal(two.skippedDuplicate, 1, "the same card again in the next pack is seen as already here"); assert.equal(two.added, 1);
    // something else changes a note in between: the index is built again, with the same answer
    const first = [...s.notes.values()].find((n) => n.fields[0].startsWith("Wie heißt die Katze"))!; await s.updateNote(first.id, ["Wie heißt die Katze auf Englisch, bitte?", "the cat", "", ""], first.tags);
    const three = await s.importPackDetailed(packOf({ id: "k3", category: "G::Neu::C" }, [{ front: "Wie heißt das Pferd auf Englisch?", back: "the horse" }]));
    assert.equal(three.skippedDuplicate, 1);
  });
});

test("a story flag taken away (restart, undo) does not come back from the other device", async () => {
  const { stampChanges } = await import("../src/lib/settingsync.ts");
  const base = { deckSave: { "G::M": { door: "left", pact: "signed" } }, stamps: { "deckSave.G::M": 100 }, updatedAt: 100 } as any;
  // The Deck restarts the story and picks the other door; the phone still holds the old save file.
  const deck1 = stampChanges(base, { ...base, deckSave: { "G::M": null } }, 200, ["deckSave"]) as any;
  const deck2 = stampChanges(deck1, { ...deck1, deckSave: { "G::M": { door: "right" } } }, 210, ["deckSave"]) as any;
  assert.equal(deck2.stamps["deckSaveCut.G::M"], 200);
  const onDeck = mergeSettings(deck2, base).settings as any, onPhone = mergeSettings(base, deck2).settings as any;
  assert.deepEqual(onDeck.deckSave["G::M"], { door: "right" });
  assert.deepEqual(onPhone.deckSave["G::M"], { door: "right" });
  assert.equal(onPhone.stamps["deckSaveCut.G::M"], 200);
  // From there on both agree on the restart, so flags set on either side are joined again.
  const phone2 = stampChanges(onPhone, { ...onPhone, deckSave: { "G::M": { door: "right", cat: "fed" } } }, 300, ["deckSave"]) as any;
  const deck3 = stampChanges(onDeck, { ...onDeck, deckSave: { "G::M": { door: "right", key: "found" } } }, 310, ["deckSave"]) as any;
  assert.deepEqual((mergeSettings(deck3, phone2).settings as any).deckSave["G::M"], { cat: "fed", door: "right", key: "found" });
  assert.deepEqual((mergeSettings(phone2, deck3).settings as any).deckSave["G::M"], { cat: "fed", door: "right", key: "found" });
  // Undoing one choice is a cut too.
  const undone = stampChanges(deck3, { ...deck3, deckSave: { "G::M": { door: "right" } } }, 400, ["deckSave"]) as any;
  assert.deepEqual((mergeSettings(undone, phone2).settings as any).deckSave["G::M"], { door: "right" });
});

test("a date is hand-set only when Set due date / postpone wrote it, not after a re-tune followed by a rename or a flag", () => {
  const c: Card = { id: "h1", nid: "n", ord: 0, state: "review", due: 5 * 86400000, stability: 10, difficulty: 5, reps: 3, lapses: 0, lastReview: 1000, step: 0, suspended: false, flag: 0, source: "A", mod: 1000 } as any;
  const retuned = { ...c, stability: 12, mod: 2000 };
  const renamed = stampCard(retuned, { ...retuned, source: "B" }, 3000, ["d"]);
  assert.equal(handScheduled(renamed), false);
  const flagged = stampCard(retuned, { ...retuned, flag: 1 }, 3000, ["u"]);
  assert.equal(handScheduled(flagged), false);
  const set = stampSchedule(c, { ...c, due: 9 * 86400000 }, 4000);
  assert.equal(handScheduled(set), true);
  assert.equal(handScheduled(stampCard(set, { ...set, source: "B" }, 5000, ["d"])), true); // a rename keeps it
  assert.equal(handScheduled({ ...set, lastReview: 6000, due: 20 * 86400000, mod: 6000 }), false); // a review ends it
  // the other device paused the card meanwhile: the merged card keeps the hand-set date and its mark
  const paused = stampCard(c, { ...c, suspended: true }, 4500, ["u"]);
  const m = mergeCard(set, paused); assert.equal(m.suspended, true); assert.equal(m.due, 9 * 86400000); assert.equal(handScheduled(m), true);
});
