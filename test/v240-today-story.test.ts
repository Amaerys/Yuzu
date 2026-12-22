// 2.4, round 3 (Today, the story tools, offline bits): what counts as a line of the story, the "Zuletzt" recap on a long page,
// which notes "overfilled" leaves alone and that a big collection is not scanned on the first paint, one study-day rule for
// the streak and the heat map across a daylight-saving change, and the import saying what it found no card for.
process.env.TZ = "Europe/Berlin"; // (before any date is made: the day helper is checked across Berlin's clock changes)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Store, store as shared } from "../src/lib/store.ts";
import type { Card, Note, Review } from "../src/lib/model.ts";
import { isNarrative, lastSentences } from "../src/lib/narrative.ts";
import { stories } from "../src/lib/story.ts";
import { studyDay, studyDayStart } from "../src/lib/dates.ts";
import { heatWeeks } from "../src/lib/heat.ts";
import { whoIsWho } from "../src/lib/whoswho.ts";
import { onlineVoice, localVoiceFor, voiceFor } from "../src/lib/voices.ts";
import * as dbm from "../src/lib/db.ts";

const mem = {} as Record<string, string>;
(globalThis as any).localStorage ??= { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; } };
// A small IndexedDB kept in memory (the one from v221-speed.test.ts), so imports save as they do in the app.
function fakeIdb() {
  const stores = new Map<string, { keyPath: string; rows: Map<any, any> }>();
  const mkReq = (t: any, run: () => any) => { const r: any = { result: undefined, error: null, onsuccess: null, onerror: null }; t.pending++; queueMicrotask(() => { try { r.result = run(); } catch (e) { r.error = e; } t.pending--; if (r.error) r.onerror?.({ target: r }); else r.onsuccess?.({ target: r }); t.check(); }); return r; };
  const os = (t: any, name: string) => { const s = stores.get(name)!; const inRange = (k: any, q: any) => !q || (k >= q.lower && k <= q.upper); return {
    put: (v: any) => mkReq(t, () => { s.rows.set(v[s.keyPath], v); return v[s.keyPath]; }), get: (k: any) => mkReq(t, () => s.rows.get(k)), delete: (k: any) => mkReq(t, () => { s.rows.delete(k); }), clear: () => mkReq(t, () => { s.rows.clear(); }),
    getAll: (q?: any) => mkReq(t, () => [...s.rows.entries()].filter(([k]) => inRange(k, q)).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, v]) => v)), getAllKeys: (q?: any) => mkReq(t, () => [...s.rows.keys()].filter((k) => inRange(k, q)).sort()), count: () => mkReq(t, () => s.rows.size), createIndex() {} }; };
  const db: any = { objectStoreNames: { contains: (n: string) => stores.has(n) }, createObjectStore: (n: string, o: { keyPath: string }) => { stores.set(n, { keyPath: o.keyPath, rows: new Map() }); return { createIndex() {} }; }, close() {},
    transaction: () => { const t: any = { pending: 0, oncomplete: null, onerror: null, onabort: null, error: null, finished: false, objectStore: (n: string) => os(t, n), abort() { t.finished = true; t.onabort?.(); }, check() { setTimeout(() => { if (!t.finished && t.pending === 0) { t.finished = true; t.oncomplete?.(); } }, 0); } }; setTimeout(() => t.check(), 0); return t; } };
  return { open: () => { const r: any = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null, readyState: "pending" }; setTimeout(() => { if (!stores.size) r.onupgradeneeded?.(); r.readyState = "done"; r.onsuccess?.(); }, 0); return r; } };
}
async function withDb<T>(f: () => Promise<T>): Promise<T> {
  const g = globalThis as any; const had = g.indexedDB, hadR = g.IDBKeyRange; g.indexedDB = fakeIdb(); g.IDBKeyRange = { bound: (lower: any, upper: any) => ({ lower, upper }) }; dbm.dropConnection();
  try { return await f(); } finally { g.indexedDB = had; g.IDBKeyRange = hadR; dbm.dropConnection(); }
}

const DAY = 86_400_000;
const CLOZE = { id: "yuzu-cloze", name: "Yuzu Cloze", kind: "cloze", fields: ["Text", "Extra", "Image", "Source"], templates: [{ name: "Cloze", qfmt: "{{cloze:Text}}", afmt: "{{cloze:Text}}<br>{{Extra}}" }], css: "" } as any;
const BASIC = { id: "t-basic", name: "Basic", kind: "standard", fields: ["Front", "Back", "Extra", "Source"], templates: [{ name: "Card 1", qfmt: "{{Front}}", afmt: "{{Front}}<hr id=answer>{{Back}}" }], css: "" } as any;
function fresh(deckOpts: Record<string, unknown> = {}, s = new Store()) {
  (s as any).touch = () => {}; (s as any).scheduleSync = () => {}; s.notetypes.set(CLOZE.id, CLOZE); s.notetypes.set(BASIC.id, BASIC);
  s.settings = { ...s.settings, newPerDay: 9999, rollover: 4, burySiblings: true, maxReviewsPerDay: 0, sync: { ...s.settings.sync, auto: false }, deckOpts: deckOpts as any }; s.loaded = true; return s;
}
let k = 0;
function add(s: Store, deck: string, o: { fields?: string[]; ntid?: string; read?: string; seq?: number; seen?: boolean } = {}) {
  const nid = "t" + String(++k).padStart(6, "0"); const ntid = o.ntid ?? CLOZE.id;
  s.notes.set(nid, { id: nid, ntid, guid: nid, fields: o.fields ?? [`Zeile ${k} hat eine {{c1::Lücke}}.`, "", "", ""], tags: [], created: k, modified: 1, ...(o.read ? { read: o.read } : {}), ...(o.seq !== undefined ? { seq: o.seq } : {}) } as Note);
  s.cards.set(`${nid}-0`, { id: `${nid}-0`, nid, ord: 0, state: o.seen ? "review" : "new", suspended: false, flag: 0, due: o.seen ? Date.now() + 5 * DAY : k, stability: o.seen ? 5 : 0, difficulty: o.seen ? 5 : 0, reps: o.seen ? 1 : 0, lapses: 0, lastReview: o.seen ? Date.now() - DAY : 0, step: 0, created: k, mod: 1, source: deck } as Card);
  return nid;
}
const here = path.dirname(fileURLToPath(import.meta.url));
// One real card of each kind from his own deck. The deck is his, so the file is not in the repository (.gitignore): where it is
// missing, the tests that need it are skipped and say so.
const SAMPLES_AT = path.join(here, "fixtures/v8-samples.json");
const SAMPLES = fs.existsSync(SAMPLES_AT) ? JSON.parse(fs.readFileSync(SAMPLES_AT, "utf8")) : null;
const needsSamples = { skip: SAMPLES ? false : "needs test/fixtures/v8-samples.json (his own deck's cards, kept out of the repository)" };
const sid = (x: string) => Store.packNoteId("v8s", x);

// ------------------------------------------------------------------------------------------------ a line of the story
test("a line of the story, on one real card of each kind from the v8 deck", needsSamples, async () => {
  await withDb(async () => {
    const s = fresh(); await s.importPack(SAMPLES);
    const is = (id: string) => { const n = s.notes.get(sid(id)); assert.ok(n, `the sample ${id} was imported`); return isNarrative(n, s.notetypes.get(n!.ntid)); };
    // what Mephisto or the narrator says: pages, gap sentences, plain lines, build-the-sentence, and drills about one sentence
    for (const id of ["s-basic-read", "s-long-page", "s-cloze", "s-basic", "s-order", "s-basic-dictate", "s-basic-say", "s-basic-transform", "s-basic-hunt"]) assert.equal(is(id), true, `${id} is a line`);
    // an instruction, a question or a word card is not what happened last
    for (const id of ["s-mcq", "s-match", "s-vocab", "s-basic-produce", "s-basic-grid", "s-basic-sequence", "s-basic-pairs", "s-basic-scene"]) assert.equal(is(id), false, `${id} is not a line`);
    assert.equal(isNarrative(undefined, undefined), false);
  });
});

test("the line before a story page skips the exercises between and finds the last story line", needsSamples, async () => {
  await withDb(async () => {
    const ROOT = "T::Kurs"; const s = fresh({ [ROOT]: { playInOrder: true, prevLine: true } }); await s.importPack(SAMPLES);
    // in play order: a story line, then three exercises (pick-one, a table, a word card), then the next page
    const line = add(s, ROOT + "::01", { seq: 1, fields: ["Der Wald ist {{c1::dunkel}}.", "The forest is dark.", "", ""] });
    const drills = ["s-mcq", "s-basic-grid", "s-vocab"].map((id, i) => { const n = s.notes.get(sid(id))!; const m = { ...n, seq: 2 + i }; s.notes.set(n.id, m); for (const c of [...s.cards.values()]) if (c.nid === n.id) s.cards.set(c.id, { ...c, source: ROOT + "::01" }); return n.id; });
    const page = add(s, ROOT + "::01", { seq: 5, ntid: BASIC.id, read: "once", fields: ["<p>Mephisto bleibt stehen.</p>", "<p class='en' lang='en'>Mephisto stops.</p>", "", ""] });
    for (const c of [...s.cards.values()]) if (!c.source.startsWith(ROOT)) s.cards.delete(c.id); // (only the course is on the table)
    const at = s.lineOf(s.cards.get(`${page}-0`)!); assert.ok(at, "the page has a place in the order");
    assert.equal(at!.prev?.id, line, "the line before is the story line, not the word card that sorts just before the page");
    assert.ok(!at!.prevs.some((n) => drills.includes(n.id)), "no exercise among the lines before");
  });
});

// ------------------------------------------------------------------------------------------------ the recap
test("the recap keeps a 400-character page, cut to its last sentences", () => {
  const page = "Am Rand der Stadt steht ein altes Haus mit einem roten Dach. Im Garten wachsen drei Apfelbäume. Jeden Morgen öffnet eine Frau das Fenster und schaut auf die Straße. Heute ist alles anders, denn vor dem Tor wartet ein Wagen. Zwei Männer tragen Kisten ins Haus. Die Frau zählt sie leise mit. Am Abend brennt Licht in allen Zimmern. „Das Haus gehört jetzt uns“, sagt sie ruhig. „Wir bleiben hier.“ Dann schließt sie das Fenster und geht schlafen.";
  assert.ok(page.length >= 400, "a page of 400 characters");
  const cut = lastSentences(page, 240);
  assert.ok(cut.length > 2 && cut.length <= 240, `it is kept and fits (${cut.length})`);
  assert.ok(cut.startsWith("… "), "what was cut is marked");
  assert.ok(page.endsWith(cut.slice(2)), "it is the end of the page, word for word");
  const start = page.length - (cut.length - 2); assert.match(page.slice(Math.max(0, start - 2), start), /[.!?“”] $/, "it starts at a sentence");
  assert.equal(lastSentences("Kurz und gut.", 240), "Kurz und gut.", "a short line is left alone");
  const one = "Wort ".repeat(120).trim() + "."; const tail = lastSentences(one, 240); assert.ok(tail.length <= 240 && tail.startsWith("… ") && one.endsWith(tail.slice(2)) && !tail.slice(2).startsWith("ort"), "one endless sentence: its end, cut at a word");
});

test("Today's recap: the long page read last is there, the pick-one question after it is not; the Story door goes on in play order", needsSamples, async () => {
  await withDb(async () => {
    const ROOT = "German::Mephisto"; const STORY = ROOT + "::Geschichte";
    const s = fresh({ [ROOT]: { playInOrder: true } }, shared); s.notes.clear(); s.cards.clear(); await s.importPack(SAMPLES);
    const move = (id: string, deck: string, seq: number, seen: boolean) => { const n = s.notes.get(sid(id))!; s.notes.set(n.id, { ...n, seq }); for (const c of [...s.cards.values()]) if (c.nid === n.id) s.cards.set(c.id, { ...c, source: deck, ...(seen ? { state: "review", reps: 1, stability: 5, difficulty: 5, lastReview: Date.now() - DAY, due: Date.now() + 5 * DAY } : {}) } as Card); return n.id; };
    add(s, STORY + "::01", { seq: 1, seen: true, fields: ["Es ist {{c1::Nacht}}.", "It is night.", "", ""] });
    move("s-long-page", STORY + "::01", 2, true);   // a read-once page of 400+ characters, read
    move("s-mcq", STORY + "::01", 3, true);         // the quiz question after it, answered
    add(s, ROOT + "::Grammatik::A1", { seq: 4 });   // an exercise between the chapters, not started
    const next = add(s, STORY + "::01", { seq: 5 }); add(s, STORY + "::01", { seq: 6 }); add(s, STORY + "::01", { seq: 7 });
    for (const c of [...s.cards.values()]) if (!c.source.startsWith(ROOT)) s.cards.delete(c.id);
    (s as any).bump?.();
    const st = stories().find((x) => x.root === STORY); assert.ok(st, "the story is found");
    const de = st!.last.map((l) => l.de);
    assert.ok(de.some((t) => /Ich bleibe hier/.test(t)), "the long page is in the recap: " + JSON.stringify(de));
    const long = st!.last.find((l) => /Ich bleibe hier/.test(l.de))!; assert.ok(long.de.length <= 240 && long.de.startsWith("… "), "cut to its last sentences");
    assert.ok(long.en.length > 0 && long.en.length <= 240 && !/[äöüß]/.test(long.en), "with its own English: " + long.en);
    const q = s.notes.get(sid("s-mcq"))!.fields.join(" ").replace(/<[^>]+>/g, " ").trim().slice(0, 25);
    assert.ok(!de.some((t) => t.includes(q)), "the quiz question is not told as what happened last");
    // the door: the deck is played in order, so it goes on at the exercise (line 4), where the study screen stands
    assert.equal(s.playRoot(STORY), ROOT);
    assert.ok(st!.play && st!.play.root === ROOT, "the door starts the deck that is played in order");
    const first = s.queue(ROOT, Date.now(), "decks", "new")[0]; const at = s.lineOf(first)!;
    assert.deepEqual({ line: st!.play!.line, total: st!.play!.total }, { line: at.n, total: at.total }, "and its line N of M is the study screen's");
    assert.notEqual(first.nid, next, "(the next card is the exercise before the next story line)");
    s.notes.clear(); s.cards.clear();
  });
});

test("who's who: guessed names only from story lines", () => {
  const mk = (text: string, guess: boolean) => ({ html: text, plain: text, guess } as any);
  const got = whoIsWho([mk("Heute spricht Gretchen mit Faust.", true), mk("Dann kommt Gretchen wieder.", true), mk("Wählen Sie: Schreiben Sie Berlin oder Hamburg. Schreiben Sie Berlin.", false), mk("Schreiben Sie Berlin noch einmal.", false)] as any, "de");
  const names = got.map((p: any) => p.name);
  assert.ok(!names.includes("Berlin") && !names.includes("Schreiben"), "a name from an exercise's instruction is not a person: " + names.join(", "));
});

// ------------------------------------------------------------------------------------------------ overfilled
const longBack = "<ul>" + Array.from({ length: 9 }, (_, i) => `<li>Punkt ${i}</li>`).join("") + "</ul>";
test("overfilled: only your own fact cards", needsSamples, async () => {
  await withDb(async () => {
    const PLAY = "German::Kurs"; const s = fresh({ [PLAY]: { playInOrder: true } }); await s.importPack(SAMPLES);
    const own = add(s, "Medizin", { ntid: BASIC.id, fields: ["Ursachen?", longBack, "", ""] });
    const ownLong = add(s, "Medizin", { ntid: BASIC.id, fields: ["Erkläre", "x ".repeat(400), "", ""] });
    const fine = add(s, "Medizin", { ntid: BASIC.id, fields: ["Kurz?", "Ja.", "", ""] });
    const page = add(s, "Medizin", { ntid: BASIC.id, read: "once", fields: ["Seite", longBack, "", ""] });
    const drill = add(s, "Medizin", { ntid: BASIC.id, fields: ["<span data-yuzu=\"grid\" hidden>{}</span>Tabelle", longBack, "", ""] });
    const played = add(s, PLAY + "::A1", { ntid: BASIC.id, fields: ["Im Kurs", longBack, "", ""] });
    const gap = add(s, "Medizin", { fields: ["Eine {{c1::Lücke}}", longBack, "", ""] });
    const got = new Set(s.overfilled());
    assert.ok(got.has(own) && got.has(ownLong), "a fact card with 9 list items, and one with an 800-character answer");
    for (const [id, what] of [[fine, "a short card"], [page, "a read-once page"], [drill, "an exercise"], [played, "a card of a deck played in order"], [gap, "a gap sentence"]] as const) assert.ok(!got.has(id), `${what} is left out`);
    // not one of the real v8 samples either (pages, pick-one, exercises, word cards, build and match)
    const real = [...s.notes.values()].filter((n) => n.id.startsWith("p") && got.has(n.id)).map((n) => n.id);
    const allowed = new Set([sid("s-basic")]); // (a plain front/back card of the deck is an ordinary fact card)
    assert.deepEqual(real.filter((id) => !allowed.has(id)), [], "no page, question or exercise of the v8 deck is called overfilled");
    // an edit is measured again, and only that note
    s.notes.set(fine, { ...s.notes.get(fine)!, fields: ["Kurz?", longBack, "", ""], modified: 2 }); (s as any).bump?.();
    assert.ok(new Set(await s.overfilledReady()).has(fine), "after an edit that crams it, it is listed");
  });
});

test("overfilled on a 56,000-card collection: the first call does not scan, the answer follows in slices and is the same", async () => {
  const PLAY = "German::Mephisto"; const s = fresh({ [PLAY]: { playInOrder: true } });
  const want: string[] = [];
  for (let i = 0; i < 40_000; i++) {
    const inPlay = i % 4 === 0; const crammed = i % 37 === 0; const cloze = i % 5 === 1;
    const nid = "b" + String(i).padStart(6, "0"); const deck = inPlay ? `${PLAY}::A1::Kapitel ${i % 12}` : `Medizin::Fach ${i % 20}`;
    s.notes.set(nid, { id: nid, ntid: cloze ? CLOZE.id : BASIC.id, guid: nid, fields: cloze ? [`Zeile ${i} {{c1::x}}`, crammed ? longBack : "", "", ""] : [`Frage ${i}`, crammed ? longBack : `Antwort ${i}`, "", ""], tags: [], created: i, modified: 1, ...(i % 11 === 0 ? { read: "once" } : {}) } as Note);
    const cards = cloze || i % 5 === 0 ? 1 : i % 5 === 2 ? 2 : 1; // 40,000 notes, 56,000 cards
    for (let ord = 0; ord < (i % 5 === 2 || i % 5 === 3 ? 2 : cards); ord++) s.cards.set(`${nid}-${ord}`, { id: `${nid}-${ord}`, nid, ord, state: "new", suspended: false, flag: 0, due: i, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: 0, step: 0, created: i, mod: 1, source: deck } as Card);
    if (crammed && !cloze && !inPlay && i % 11 !== 0) want.push(nid);
  }
  assert.equal(s.cards.size, 56_000, "56,000 cards");
  let bumps = 0; s.subscribe(() => { bumps++; });
  const t0 = performance.now(); const first = s.overfilled(); const ms = performance.now() - t0;
  assert.deepEqual(first, [], "nothing is claimed before it was measured");
  assert.ok(ms < 40, `the first call (Today's first paint) does not walk the notes: ${ms.toFixed(1)} ms`);
  const t1 = performance.now(); const got = await s.overfilledReady(); const whole = performance.now() - t1;
  assert.deepEqual(got, want, "the sliced scan lists exactly the crammed fact cards outside the played deck");
  assert.ok(bumps >= 1, "the screens are told once the answer is there");
  const t2 = performance.now(); for (let i = 0; i < 200; i++) s.overfilled(); const again = (performance.now() - t2) / 200;
  assert.ok(again < 1, `asked again it is a lookup: ${again.toFixed(3)} ms`);
  console.log(`   overfilled, 40,000 notes / 56,000 cards: first call ${ms.toFixed(2)} ms, scan in slices ${whole.toFixed(0)} ms, later calls ${again.toFixed(4)} ms`);
});

// ------------------------------------------------------------------------------------------------ one study day
test("one study day for the streak and the heat map, across Berlin's clock changes", () => {
  assert.equal(new Date(2026, 2, 29, 12).getTimezoneOffset(), -120, "the test runs on Berlin time");
  const at = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min).getTime();
  const cal = (y: number, m: number, d: number) => Math.floor(Date.UTC(y, m - 1, d) / DAY);
  // spring forward, 29 March 2026 (02:00 → 03:00, a 23-hour day); rollover 4
  assert.equal(studyDay(at(2026, 3, 29, 3, 30), 4), cal(2026, 3, 28), "03:30 on the short night still belongs to the 28th");
  assert.equal(studyDay(at(2026, 3, 29, 4, 0), 4), cal(2026, 3, 29), "04:00 starts the 29th");
  assert.equal(studyDay(at(2026, 3, 29, 23, 59), 4), cal(2026, 3, 29));
  assert.equal(studyDay(at(2026, 3, 30, 3, 59), 4), cal(2026, 3, 29), "03:59 the next morning is still the 29th");
  // fall back, 25 October 2026 (03:00 → 02:00, a 25-hour day)
  assert.equal(studyDay(at(2026, 10, 25, 3, 59), 4), cal(2026, 10, 24));
  assert.equal(studyDay(at(2026, 10, 25, 4, 0), 4), cal(2026, 10, 25));
  assert.equal(studyDay(at(2026, 10, 26, 3, 59), 4), cal(2026, 10, 25), "the 25th hour belongs to the 25th too");
  for (const [y, m, d] of [[2026, 3, 28], [2026, 3, 29], [2026, 3, 30], [2026, 10, 25], [2026, 10, 26]] as const) {
    const start = studyDayStart(cal(y, m, d), 4); assert.equal(start, at(y, m, d, 4), "a study day starts at 04:00 local time");
    assert.equal(studyDay(start, 4), cal(y, m, d)); assert.equal(studyDay(start - 1, 4), cal(y, m, d) - 1);
  }
  // the streak and the heat map count the same days: one review a day around both changes, some just before 04:00
  for (const [y, m, d0] of [[2026, 3, 24], [2026, 10, 20]] as const) {
    const s = fresh(); const reviews: Review[] = [];
    for (let i = 0; i < 9; i++) { const ts = i % 3 === 0 ? at(y, m, d0 + i + 1, 3, 40) : at(y, m, d0 + i, i % 3 === 1 ? 4 : 23, 5); reviews.push({ id: "r" + i, cid: "c", ts, rating: 3, state: "review", elapsedDays: 0, scheduledDays: 0, durationMs: 4000 } as Review); }
    reviews.sort((a, b) => a.ts - b.ts); s.reviews = reviews;
    const now = at(y, m, d0 + 8, 23, 30); const streak = s.stats(now).streak;
    const heat = heatWeeks(s.dayStart(now), reviews, 4); const days = heat.days.filter((x): x is NonNullable<typeof x> => !!x);
    const lit = days.filter((x) => x.n > 0);
    assert.equal(streak, 9, "nine study days in a row");
    assert.equal(lit.length, 9, "the heat map lights the same nine days");
    assert.ok(lit.every((x) => x.n === 1), "one review on each (none slipped into a neighbour day by the changed hour)");
    assert.deepEqual(lit.map((x) => x.at), Array.from({ length: 9 }, (_, i) => at(y, m, d0 + i, 4)), "and they are the days the streak counted");
    let run = 0; for (let i = days.length - 1; i >= 0 && days[i].n > 0; i--) run++; assert.equal(run, streak, "the lit run that ends today is as long as the streak");
  }
});

// ------------------------------------------------------------------------------------------------ the import's misses
test("an import says what found no card, in the look before it and in its result, and writes the same as before", async () => {
  await withDb(async () => {
    const s = fresh(); const a = add(s, "T"), b = add(s, "T");
    const file = { yuzu_curation: 1,
      edits: [{ id: a, fields: { 0: "Neu {{c1::x}}" } }, { id: "nope-1", fields: { 0: "y {{c1::x}}" } }, { id: Store.packNoteId("mp", "n1"), fields: {}, tags: ["neu"] }],
      tags: { wichtig: [a, "gone-1", "gone-2"] }, untag: { alt: ["gone-3"] }, suspend: [b, "zzz"], after: { "w-1": a },
      sequence: { root: "T", order: [a, "missing-line", b] }, accept: { "q-1": { c1: ["x"] } }, read: { "p-1": "once", "p-2": "once" }, move: { "m-1": "T::X" },
      packs: [{ yuzu_pack: 1, id: "mp", name: "mp", cards: [{ id: "n1", type: "cloze", text: "Aus dem {{c1::Pack}}", category: "T" }] }] };
    const want = "Left out, as the cards they name are not in your collection (a deck file can also list cards of its older versions): 1 text edit, 3 tag changes, 1 pause, 1 waiting rule, 1 place in the play order, 1 set of other right answers, 2 read-once marks, 1 move.";
    const [look] = await s.previewImports([{ name: "f.json", json: file }]);
    assert.ok(look.warn.includes(want.replace("Left out", "Would be left out")), "the look before says what would be left out: " + JSON.stringify(look.warn));
    assert.equal(s.notes.get(a)!.fields[0].includes("Neu"), false, "(the look wrote nothing)");
    const msg = await s.importCuration(file);
    assert.ok(msg.endsWith(want), "the result says it: " + msg);
    assert.ok(s.notes.get(a)!.fields[0].startsWith("Neu") && s.notes.get(a)!.tags.includes("wichtig") && s.cards.get(`${b}-0`)!.suspended && s.notes.get(Store.packNoteId("mp", "n1"))!.tags.includes("neu"), "what it found was done as before (an edit that names a card of the file's own pack is not a miss)");
    // a file whose every id is here says nothing about skipping
    const clean = await s.importCuration({ yuzu_curation: 1, tags: { noch: [a, b] }, sequence: { root: "T", order: [b, a] } });
    assert.ok(!/eft out/.test(clean), clean);
    const [look2] = await s.previewImports([{ name: "g.json", json: { yuzu_curation: 1, tags: { drei: [a] } } }]); assert.deepEqual(look2.warn, []);
    // a copy this same file merges away is not a miss
    const c1 = add(s, "T"), c2 = add(s, "T");
    const merged = await s.importCuration({ yuzu_curation: 1, merges: [{ keep: c1, drop: [c2] }], tags: { doppelt: [c1, c2] } });
    assert.ok(!/eft out/.test(merged), merged);
  });
});

// ------------------------------------------------------------------------------------------------ voices with no connection
test("offline, a voice kept on the device reads; online the usual pick stays", () => {
  const g = globalThis as any; const hadS = g.speechSynthesis, hadN = Object.getOwnPropertyDescriptor(g, "navigator");
  const voices = [{ name: "Microsoft Katja Online (Natural) - German (Germany)", lang: "de-DE", localService: false, default: false }, { name: "German (Germany)", lang: "de-DE", localService: true, default: false }, { name: "English local", lang: "en-US", localService: true, default: true }];
  let online = true;
  try {
    g.speechSynthesis = { getVoices: () => voices, addEventListener() {}, removeEventListener() {} };
    Object.defineProperty(g, "navigator", { configurable: true, value: { get onLine() { return online; }, language: "de-DE" } });
    assert.equal(onlineVoice(voices[0] as any), true); assert.equal(onlineVoice(voices[1] as any), false);
    assert.equal(localVoiceFor("de-DE")?.name, "German (Germany)");
    assert.equal(voiceFor("de-DE")?.name, voices[0].name, "online: the natural voice, as before");
    online = false;
    assert.equal(voiceFor("de-DE")?.name, "German (Germany)", "offline: the voice on the device");
    voices.splice(1, 1);
    assert.equal(localVoiceFor("de-DE"), undefined, "no German voice on the device");
    assert.equal(voiceFor("de-DE")?.name, voices[0].name, "(then the online one is still tried, and the app says once why nothing is heard)");
  } finally { g.speechSynthesis = hadS; if (hadN) Object.defineProperty(g, "navigator", hadN); else delete g.navigator; }
});
