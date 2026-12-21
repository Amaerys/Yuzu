// 2.2: look before an import, one "Undo import", and Undo for the Library's bulk changes.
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
const pid = (x: string) => Store.packNoteId("vp", x);

/** The whole collection as plain data. `stamps: false` leaves out the change times (an undo is a new change, so those move on). */
function state(s: Store, stamps = true) {
  const cut = (o: any, keys: string[]) => { const x = { ...o }; if (!stamps) for (const key of keys) delete x[key]; return x; };
  const live = (m: any) => Object.fromEntries(Object.entries(m ?? {}).filter(([, v]) => v != null));
  const st = s.settings as any;
  return {
    notes: [...s.notes.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).map((n) => cut(n, ["modified", "pm", "edited"])), // (`edited` is a change time too: an undo counts as an edit made now)
    cards: [...s.cards.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).map((c) => cut(c, ["mod", "pm"])),
    tombstones: stamps ? { ...s.tombstones } : null,
    settings: stamps ? JSON.parse(JSON.stringify(st)) : { deckOpts: live(st.deckOpts), deckStyles: live(st.deckStyles), codex: live(st.codex), deckMap: st.deckMap, pins: st.pins },
    improve: JSON.parse(JSON.stringify(s.improve)), mergeLog: s.mergeLog.length,
  };
}

/** A collection and a curation file that does a bit of everything to it. */
async function world() {
  const s = store({ "G::M": { lang: "de-DE" } }); const now = Date.now();
  const keep = add(s, "G::M", { text: "das {{c1::Haus}}" }), drop = add(s, "G::M", { text: "das {{c1::Haus}} (copy)" });
  for (let i = 3; i >= 1; i--) await s.answer(`${drop}-0`, 3, 0, now - i * 9 * DAY);
  const gate = add(s, "G::M"), waiting = add(s, "G::M"), free = add(s, "G::M");
  s.notes.set(free, { ...s.notes.get(free)!, after: gate });
  const old1 = add(s, "G::Alt"), old2 = add(s, "G::Alt"), gone = add(s, "G::Weg");
  const tagMe = add(s, "G::M"), untagMe = add(s, "G::M", { tags: ["needs-review::similar"] }), pauseMe = add(s, "G::M"), editMe = add(s, "G::M", { text: "der {{c1::Hund}}" });
  const mine = add(s, "G::M", { text: "die {{c1::Katze}}" }); await s.updateNote(mine, ["die {{c1::Katze}}, meine Fassung", "", "", ""], []);
  const moveMe = add(s, "G::M"), page = add(s, "G::M::Geschichte"), answerMe = add(s, "G::M");
  const pack = packOf({ id: "vp", category: "G::M::Neu", lang: "de-DE", name: "Neue Karten" }, [{ id: "n1", front: "der Baum", back: "the tree" }, { id: "n2", front: "die Blume", back: "the flower" }, { id: "n3", front: "das Gras", back: "the grass" }]);
  const file = {
    yuzu_curation: 1, name: "everything",
    merges: [{ keep, drop: [drop] }], decks: { "G::Alt": "G::Neu::Alt", "G::Weg": null },
    tags: { "thema::natur": [tagMe, pid("n1")] }, untag: { "needs-review::similar": [untagMe] }, suspend: [pauseMe, pid("n2")],
    edits: [{ id: editMe, fields: { 0: "der {{c1::Hund}} bellt" } }, { id: mine, fields: { 0: "die {{c1::Katze}} (aus der Datei)" } }],
    after: { [waiting]: gate, [free]: null }, deckopts: { "G::M::Geschichte": { ordered: true, playInOrder: true } },
    sequence: { root: "G::M", order: [keep, gate, waiting, "pack:vp#n1"] },
    accept: { [answerMe]: { answer: ["genau", "stimmt"] } }, read: { [page]: "once" }, move: { [moveMe]: "G::M::Umzug" },
    codex: { root: "G::M", entries: [{ id: "faust", title: "Faust", text: "Ein Gelehrter." }] },
    packs: [pack],
  };
  return { s, file, ids: { keep, drop, gate, waiting, free, old1, old2, gone, tagMe, untagMe, pauseMe, editMe, mine, moveMe, page, answerMe } };
}

test("a look before the import: nothing is written, nothing changes, and it says what the import then does", async () => {
  await withDb(async () => {
    const { s, file } = await world();
    await dbm.setMeta("settings", s.settings); // (so the disk is not empty)
    const before = state(s), diskBefore = disk(); const notesRef = [...s.notes.values()], cardsRef = [...s.cards.values()], settingsRef = s.settings, tombRef = JSON.stringify(s.tombstones);
    const [p] = await s.previewImports([{ name: "everything.json", json: file }]);
    assert.deepEqual(state(s), before, "the collection is as it was"); assert.equal(disk(), diskBefore, "nothing reached the disk");
    assert.ok([...s.notes.values()].every((n, i) => n === notesRef[i]) && [...s.cards.values()].every((c, i) => c === cardsRef[i]) && s.settings === settingsRef && JSON.stringify(s.tombstones) === tombRef, "the very same objects");
    assert.equal(s.importUndo, null, "a look leaves no undo behind");
    assert.equal(p.exact, true); assert.equal(p.name, "everything.json");
    const c = p.counts;
    assert.equal(c.notesAdded, 3); assert.equal(c.cardsAdded, 3); assert.equal(c.notesRemoved, 2, "the merged copy and the dropped deck's note"); assert.equal(c.cardsRemoved, 2);
    assert.equal(c.textEdited, 2); assert.equal(c.handEdits, 1); assert.equal(c.paused, 1, "(the pack's own card comes in paused: counted with the added ones)"); assert.equal(c.moved, 3, "two with their deck, one by itself"); assert.equal(c.tagged, 1); assert.equal(c.untagged, 1);
    assert.equal(c.waits, 1); assert.equal(c.waitsLifted, 1); assert.equal(c.placed, 3); assert.equal(c.answers, 1); assert.equal(c.pages, 1); assert.equal(c.progress, 1, "the kept copy takes the studied copy's progress"); assert.equal(c.codex, 1); assert.ok(c.decksSet >= 1);
    assert.match(p.lines.join("\n"), /Adds 3 cards/); assert.match(p.lines.join("\n"), /Pauses 1 card/); assert.match(p.lines.join("\n"), /Changes the text of 2 notes/);
    assert.equal(p.warn.length, 1); assert.match(p.warn[0], /1 note you edited by hand/);
    // the real import does exactly that
    const snap = (s as any).importSnap();
    await s.recordImport("everything.json", () => s.importCuration(file));
    const real = (s as any).describeImport((s as any).importDiff(snap), snap);
    assert.deepEqual(real.counts, p.counts, "the same counts as the look"); assert.deepEqual(real.lines, p.lines);
    assert.deepEqual(s.importUndo!.lines, p.lines, "and the kept import says the same");
  });
});

test("several files are looked at in the order they will run, each against what the one before leaves", async () => {
  await withDb(async () => {
    const s = store(); const a = add(s, "G::M");
    const pack = packOf({ id: "vp", category: "G::M::Neu" }, [{ id: "n1", front: "der Baum", back: "the tree" }, { id: "n2", front: "die Blume", back: "the flower" }]);
    const second = { yuzu_curation: 1, suspend: [pid("n1"), a] };
    const before = state(s);
    const ps = await s.previewImports([{ name: "1.json", json: pack }, { name: "2.json", json: second }, { name: "3.json", json: pack }, { name: "bad.json", json: { hello: 1 } }]);
    assert.deepEqual(state(s), before);
    assert.equal(ps[0].counts.notesAdded, 2); assert.equal(ps[1].counts.paused, 2, "the second file sees the first one's card"); assert.match(ps[2].lines[0], /Nothing would change/);
    assert.equal(ps[3].lines.length + ps[3].warn.length > 0, true); assert.equal(ps.length, 4);
  });
});

test("import, then Undo import: notes, cards, deleted marks and the settings it touched are back exactly", async () => {
  await withDb(async () => {
    const { s, file, ids } = await world();
    const before = state(s, false); const full = state(s);
    const msg = await s.recordImport("everything.json", () => s.importCuration(file));
    assert.match(msg, /merged/); assert.notDeepEqual(state(s, false), before);
    assert.ok(s.importUndo && s.importUndo.kept === "disk" && s.importUndo.name === "everything.json");
    assert.ok(!s.notes.has(ids.drop) && s.tombstones["n:" + ids.drop] !== undefined && s.notes.has(pid("n1")));
    const said = await s.undoImport();
    assert.deepEqual(state(s, false), before, "everything is as before the import");
    assert.deepEqual(Object.keys(s.tombstones).sort(), ["n1", "n2", "n3"].flatMap((x) => ["n:" + pid(x), "u:n:" + pid(x)]).sort(), "only the cards it added are marked as removed (and as removed by an undo)");
    assert.match(said, /^Import undone: 3 added notes removed \(3 cards\)/); assert.match(said, /2 removed notes brought back/); assert.doesNotMatch(said, /kept|left as/);
    assert.equal(s.importUndo, null); assert.equal(await dbm.getMeta("importUndo", "x"), null); assert.equal(await dbm.getMeta("importUndo:0", null), null, "the safety copy is cleared away");
    // as new changes, so another device that already has the import follows
    assert.ok(s.notes.get(ids.editMe)!.modified > full.notes.find((n: any) => n.id === ids.editMe).modified); assert.ok(card(s, ids.pauseMe).mod > 0 && card(s, ids.pauseMe).pm?.u);
    assert.ok(s.tombstones["n:" + pid("n1")] !== undefined && s.tombstones["c:" + ids.drop + "-0"] === undefined && s.tombstones["n:" + ids.gone] === undefined);
    // the disk holds the same collection
    const rows = await dbm.loadSnapshot(); assert.ok(rows.notes.length > 5 && rows.cards.length > 5);
    for (const n of rows.notes) assert.deepEqual(n, s.notes.get(n.id), "a note on the disk is the one in memory (none that was removed)"); for (const c of rows.cards) assert.deepEqual(c, s.cards.get(c.id));
    assert.equal(rows.notes.find((n) => n.id === ids.mine)!.fields[0], "die {{c1::Katze}}, meine Fassung", "my own text is back");
    assert.deepEqual(await dbm.getMeta("tombstones", {}), s.tombstones);
    // the same file again brings its cards back (they were not "deleted by you")
    await s.recordImport("everything.json", () => s.importCuration(file));
    assert.ok(s.notes.has(pid("n1")) && s.cardsOfNote(pid("n1")).length === 1 && s.tombstones["n:" + pid("n1")] === undefined && s.tombstones["u:n:" + pid("n1")] === undefined); assert.equal(s.cardsOfNote(pid("n2"))[0].suspended, true);
  });
});

test("Undo import after a reload reads the safety copy from the disk, and refuses when a piece is missing", async () => {
  await withDb(async () => {
    const { s, file } = await world(); const before = state(s, false);
    await s.recordImport("everything.json", () => s.importCuration(file));
    const head = await dbm.getMeta<any>("importUndo", null); assert.ok(head && head.chunks >= 1 && head.name === "everything.json" && Array.isArray(head.lines));
    (s as any).importRec = null; s.importUndo = { at: head.at, doneAt: head.doneAt, name: head.name, lines: head.lines, kept: "disk", chunks: head.chunks }; // what a reload leaves
    const piece = await dbm.getMeta<any>("importUndo:0", null); await dbm.deleteMany("meta", ["importUndo:0"]);
    const mid = state(s);
    await assert.rejects(() => s.undoImport(), /incomplete/); assert.deepEqual(state(s), mid, "a refused undo changes nothing");
    await dbm.setMeta("importUndo:0", piece);
    await s.undoImport(); assert.deepEqual(state(s, false), before);
    await assert.rejects(() => s.undoImport(), /no import to undo/);
  });
});

test("Undo import keeps the cards studied since, and leaves alone what was changed after the import", async () => {
  await withDb(async () => {
    const s = store(); const a = add(s, "G::M"), b = add(s, "G::M"), c0 = add(s, "G::M", { text: "alt {{c1::x}}" });
    const pack = packOf({ id: "vp", category: "G::M::Neu" }, [{ id: "n1", front: "der Baum", back: "the tree" }, { id: "n2", front: "die Blume", back: "the flower" }, { id: "n3", front: "das Gras", back: "the grass" }]);
    const file = { yuzu_curation: 1, suspend: [a, b], edits: [{ id: c0, fields: { 0: "neu {{c1::x}}" } }], tags: { t1: [c0] }, deckopts: { "G::M": { ordered: true } }, packs: [pack] };
    await s.recordImport("f.json", () => s.importCuration(file));
    // since the import: one new card studied, one edited, a paused card un-paused by hand, the edited note edited again, the deck option changed
    const studied = s.cardsOfNote(pid("n1"))[0]; await s.answer(studied.id, 3, 0, Date.now() + 1000); const reviews = s.reviews.length;
    const n2 = s.notes.get(pid("n2"))!; await s.updateNote(n2.id, n2.fields.map((f, i) => (i === 0 ? f + " (meins)" : f)), n2.tags);
    await s.setSuspended(`${a}-0`, false);
    await s.updateNote(c0, ["ganz neu {{c1::x}}", "", "", ""], ["t1"]);
    await s.saveSettings({ deckOpts: { ...s.settings.deckOpts, "G::M": { ordered: false } } as any });
    const said = await s.undoImport();
    assert.ok(s.notes.has(pid("n1")) && s.cards.has(studied.id), "the studied card stays"); assert.equal(s.cards.get(studied.id)!.reps, 1); assert.equal(s.reviews.length, reviews, "no review is lost");
    assert.ok(s.notes.has(pid("n2")), "the card edited since stays"); assert.ok(!s.notes.has(pid("n3")), "the untouched one goes");
    assert.equal(card(s, a).suspended, false, "un-paused by hand: left"); assert.equal(card(s, b).suspended, false, "still as the import left it: put back");
    assert.equal(s.notes.get(c0)!.fields[0], "ganz neu {{c1::x}}", "text changed since: left"); assert.ok(!s.notes.get(c0)!.tags.includes("t1"), "the tag is still the import's: taken off");
    assert.equal((s.settings.deckOpts as any)["G::M"].ordered, false, "a setting changed since stays");
    assert.match(said, /1 added note removed/); assert.match(said, /2 added cards were kept: 1 studied since, 1 changed since \(edited, tagged, flagged, moved or paused\)/); assert.match(said, /left as/);
  });
});

test("only an import that asks for it is kept for Undo: the editor's own one-card packs don't replace it, and an import that changes nothing neither", async () => {
  await withDb(async () => {
    const s = store(); add(s, "G::M");
    const pack = packOf({ id: "vp", category: "G::M::Neu" }, [{ id: "n1", front: "der Baum", back: "the tree" }]);
    await s.recordImport("pack.json", () => s.importPack(pack)); const at = s.importUndo!.at; assert.match(s.importUndo!.lines[0], /Adds 1 card/);
    await s.importPack(packOf({ id: "ed", category: "G::M" }, [{ id: "e1", front: "eins", back: "one" }]));
    assert.equal(s.importUndo!.at, at); assert.equal(s.importUndo!.name, "pack.json");
    await s.recordImport("pack.json", () => s.importPack(pack)); assert.equal(s.importUndo!.at, at, "the same file again changed nothing: the first undo stays");
    await s.undoImport(); assert.ok(!s.notes.has(pid("n1")) && s.notes.has(Store.packNoteId("ed", "e1")), "only the recorded import is taken back");
    await s.forgetImportUndo(); assert.equal(s.importUndo, null);
  });
});

test("a very large file is counted from the file alone", () => {
  const s = store();
  const p = s.describeImportFile({ yuzu_curation: 1, packs: [packOf({ id: "a" }, [{ front: "x", back: "y" }, { front: "z", back: "w" }])], edits: [{ id: "1", fields: {} }], suspend: ["1", "2", "3"], tags: { t: ["1", "2"] }, sequence: { root: "G", order: ["1", "2", "3", "4"] }, deckopts: { G: {} } }, "big.json");
  assert.equal(p.exact, false); assert.equal(p.counts.packCards, 2); assert.equal(p.counts.suspend, 3); assert.equal(p.counts.sequence, 4); assert.equal(p.counts.tags, 2);
  assert.match(p.lines.join("\n"), /Carries 2 cards in 1 pack/); assert.match(p.lines.join("\n"), /play order of 4 notes/);
  assert.match(s.describeImportFile({ nothing: true }, "x.json").lines[0], /doesn't see anything/);
});

// ---- 2.2 review fixes: what the record holds, stale devices, failed saves, touched cards --------------------------------

/** A second device that holds the same collection (its own objects). */
function clone(a: Store): Store {
  const b = store(); b.notes = new Map([...a.notes].map(([id, v]) => [id, structuredClone(v)])) as any; b.cards = new Map([...a.cards].map(([id, v]) => [id, structuredClone(v)]));
  b.tombstones = { ...a.tombstones }; b.settings = structuredClone(a.settings); b.improve = structuredClone(a.improve); b.reviews = structuredClone(a.reviews);
  return b;
}
/** `dst` takes everything `src` has, the way a sync pull does (deleted marks, notes, cards, settings). */
function pull(dst: Store, src: Store) {
  const got = { tombstones: { ...src.tombstones }, notes: [...src.notes.values()].map((x) => structuredClone(x)), cards: [...src.cards.values()].map((x) => structuredClone(x)) };
  dst.tombstones = mergeTombstones(dst.tombstones, got.tombstones); (dst as any).takePulledDeletions(got.tombstones);
  mergeNotes(dst.notes, got.notes, dst.tombstones, {}); mergeCards(dst.cards, got.cards, dst.tombstones, { notes: dst.notes });
  dst.settings = mergeSettings(dst.settings as any, shareable(structuredClone(src.settings) as any) as any).settings as any;
}
const threePack = () => packOf({ id: "vp", category: "G::M::Neu" }, [{ id: "n1", front: "der Baum", back: "the tree" }, { id: "n2", front: "die Blume", back: "the flower" }, { id: "n3", front: "das Gras", back: "the grass" }]);

test("the kept import holds only what the import itself wrote: a review or an edit that lands meanwhile is not taken back", async () => {
  await withDb(async () => {
    const s = store(); const a = add(s, "G::M"), b = add(s, "G::M"), c0 = add(s, "G::M"), d = add(s, "G::M"), e = add(s, "G::M"), f = add(s, "G::M");
    const file = { yuzu_curation: 1, suspend: [a, b], edits: [{ id: c0, fields: { 0: "neu {{c1::x}}" } }], packs: [threePack()] };
    await s.recordImport("f.json", async () => {
      await s.answer(`${a}-0`, 3, 0, Date.now());               // a review just before the import reaches that card
      await s.importCuration(file);
      await s.answer(`${b}-0`, 3, 0, Date.now() + 5);           // one right after, on a card the import paused
      await s.updateNote(d, ["von mir {{c1::x}}", "", "", ""], ["meins"]); await s.setFlag(`${e}-0`, 2); await s.answer(`${f}-0`, 4, 0, Date.now() + 9); // and things the import never touched
    });
    assert.equal(s.reviews.length, 3); assert.ok(card(s, a).suspended && card(s, b).suspended && card(s, a).reps === 1);
    const rec = (s as any).importRec; const changed = new Set([...rec.notes.map((x: any) => x.id), ...rec.cards.map((x: any) => x.id)]);
    assert.ok(!changed.has(d) && !changed.has(`${e}-0`) && !changed.has(`${f}-0`), "what only the user changed is not in the record");
    assert.deepEqual(Object.keys(rec.cards.find((x: any) => x.id === `${a}-0`).h), ["suspended"], "the reviewed card: only the pause is the import's");
    const said = await s.undoImport();
    assert.equal(s.reviews.length, 3, "no review is lost");
    assert.equal(card(s, a).reps, 1); assert.equal(card(s, a).state !== "new", true, "the review made during the import stays"); assert.equal(card(s, a).suspended, false);
    assert.equal(card(s, b).reps, 1); assert.equal(card(s, b).suspended, false); assert.equal(card(s, f).reps, 1);
    assert.equal(s.notes.get(d)!.fields[0], "von mir {{c1::x}}"); assert.deepEqual(s.notes.get(d)!.tags, ["meins"]); assert.equal(card(s, e).flag, 2);
    assert.equal(s.notes.get(c0)!.fields[0].startsWith("line"), true, "the import's own edit is taken back"); assert.ok(!s.notes.has(pid("n1")));
    assert.doesNotMatch(said, /left as/);
    const rows = await dbm.loadSnapshot(); for (const c of rows.cards) assert.deepEqual(c, s.cards.get(c.id)); for (const n of rows.notes) assert.deepEqual(n, s.notes.get(n.id));
  });
});

test("no sync runs while an import is being recorded (it follows after), and the inbox file is cleared outside the record", async () => {
  await withDb(async () => {
    const s = store(); add(s, "G::M"); let synced = 0; const later: number[] = []; let depthAtDismiss = -1, depthInJob = -1;
    (s as any).syncNow = async () => { synced++; }; s.scheduleSync = (d?: number) => { later.push(d ?? 0); };
    await s.recordImport("pack.json", async () => {
      depthInJob = (s as any).recDepth;
      await s.sync("manual"); await s.sync("auto"); await s.sync("hidden"); await s.sync("poll");
      await s.importPack(threePack());
      await s.sync("manual");
    });
    assert.equal(depthInJob, 1); assert.equal(synced, 0, "every way into a sync waited"); assert.deepEqual(later, [1500], "one sync follows the import");
    await s.sync("auto"); assert.equal(synced, 1, "and afterwards sync is as before");
    // the inbox: the import is recorded, the call that clears the file from the sync folder is not part of it
    s.inbox = [{ file: "in.json", sha: "abc", at: 1, pack: packOf({ id: "ib", category: "G::In", name: "Inbox pack" }, [{ id: "i1", front: "eins", back: "one" }]) }];
    s.dismissInbox = async () => { depthAtDismiss = (s as any).recDepth; };
    const msg = await s.acceptInbox("abc", "all");
    assert.match(msg, /1/); assert.equal(depthAtDismiss, 0, "outside the recorded import"); assert.equal(s.importUndo!.name, "Inbox pack"); assert.ok(s.notes.has(Store.packNoteId("ib", "i1")));
  });
});

test("with sync set up, Undo import syncs first and refuses when that sync did not go through; what the sync brings is then kept", async () => {
  await withDb(async () => {
    const s = store(); const a = add(s, "G::M");
    await s.recordImport("f.json", () => s.importCuration({ yuzu_curation: 1, suspend: [a], packs: [threePack()] }));
    s.syncConfigured = () => true; const mid = state(s);
    for (const [st, msg] of [["error", "Offline — will sync when back online"], ["idle", "Waiting for a tap: press Sync now (or pull down on Today)"], ["error", "Sync failed: the server did not answer"]] as const) {
      s.sync = async () => { (s as any).syncStatus = { state: st, message: msg, at: Date.now() }; };
      await assert.rejects(() => s.undoImport(), (e: Error) => /^Sync first, then undo: /.test(e.message) && e.message.includes(msg) && /safety copy is kept/.test(e.message));
    }
    await new Promise((r) => setTimeout(r, 3)); s.sync = async () => { /* (another tab holds the sync: nothing happened here) */ };
    await assert.rejects(() => s.undoImport(), /Sync first, then undo: .*did not start/);
    assert.deepEqual(state(s), mid, "a refused undo changes nothing"); assert.ok(s.importUndo && (await dbm.getMeta<any>("importUndo", null))?.chunks >= 1, "the safety copy is kept");
    // the sync goes through and brings a review another device made of an added card: that card stays
    const n1 = s.cardsOfNote(pid("n1"))[0];
    s.sync = async () => { const c = { ...n1, state: "review" as const, reps: 1, stability: 3, lastReview: Date.now(), mod: Date.now() }; s.cards.set(c.id, c); await dbm.putOne("cards", c); (s as any).syncStatus = { state: "ok", message: "Synced", at: Date.now() }; };
    const said = await s.undoImport();
    assert.ok(s.notes.has(pid("n1")) && s.cards.get(n1.id)!.reps === 1, "studied on the other device: kept"); assert.ok(!s.notes.has(pid("n2")) && !s.notes.has(pid("n3")));
    assert.match(said, /1 added card was kept: 1 studied since/); assert.equal(card(s, a).suspended, false);
  });
});

test("two devices: an undone import is marked beside the deleted marks, travels with them, and the next file version comes in the same on both", async () => {
  await withDb(async () => {
    const A = store(); const a = add(A, "G::M"); const file = { yuzu_curation: 1, suspend: [a], packs: [threePack()] };
    await A.recordImport("f.json", () => A.importCuration(file)); const B = clone(A);
    await A.undoImport();
    const keys = ["n1", "n2", "n3"].map((x) => "n:" + pid(x));
    assert.deepEqual(Object.keys(A.tombstones).sort(), [...keys, ...keys.map((x) => "u:" + x)].sort(), "each removed note: a deleted mark and, beside it, the undone mark");
    assert.ok(keys.every((x) => A.tombstones["u:" + x] === A.tombstones[x]));
    pull(B, A);
    assert.ok(keys.every((x) => !B.notes.has(x.slice(2)) && B.tombstones["u:" + x] === A.tombstones[x]), "B follows the undo and knows it was one");
    assert.deepEqual([...(B as any).undoneKeys()].sort(), [...keys].sort()); assert.equal(card(B, a).suspended, false);
    // the next version of the file, on each device by itself: the undone cards come back on both (they were not "deleted by you")
    const v2 = { yuzu_curation: 1, suspend: [a], packs: [packOf({ id: "vp", category: "G::M::Neu" }, [{ id: "n1", front: "der Baum", back: "the tree" }, { id: "n2", front: "die Blume", back: "the flower" }, { id: "n3", front: "das Gras", back: "the grass (lawn)" }, { id: "n4", front: "der Stein", back: "the stone" }])] };
    const lookA = (await A.previewImports([{ name: "v2", json: v2 }]))[0].counts, lookB = (await B.previewImports([{ name: "v2", json: v2 }]))[0].counts;
    assert.deepEqual(lookB, lookA, "the look before says the same on both"); assert.equal(lookA.notesAdded, 4);
    await A.importCuration(v2); await B.importCuration(v2);
    const ids = (s: Store) => [...s.notes.keys()].sort();
    assert.deepEqual(ids(B), ids(A)); assert.ok(["n1", "n2", "n3", "n4"].every((x) => A.notes.has(pid(x)) && B.notes.has(pid(x)) && A.cardsOfNote(pid(x)).length === 1 && B.cardsOfNote(pid(x)).length === 1));
    assert.ok(keys.every((x) => A.tombstones[x] === undefined && A.tombstones["u:" + x] === undefined && B.tombstones[x] === undefined), "the marks are lifted with the cards");
    pull(A, B); pull(B, A); assert.deepEqual(ids(B), ids(A), "and they stay after a sync both ways"); assert.ok(A.notes.has(pid("n1")) && B.notes.has(pid("n2")));
    // a card deleted by hand afterwards is "deleted by you" again, on both, even with the old undone mark still travelling
    await new Promise((r) => setTimeout(r, 3)); await A.deleteNotes([pid("n1")]); pull(B, A);
    assert.ok(!B.notes.has(pid("n1")) && !(B as any).undoneKeys().has("n:" + pid("n1")) && !(A as any).undoneKeys().has("n:" + pid("n1")));
    await A.importCuration(v2); await B.importCuration(v2); assert.ok(!A.notes.has(pid("n1")) && !B.notes.has(pid("n1")), "it stays deleted on both"); assert.ok(A.notes.has(pid("n2")) && B.notes.has(pid("n2")));
  });
});

test("two devices: a card studied on a device that was offline during the undo survives it there, and comes back to the device that undid", async () => {
  await withDb(async () => {
    const A = store(); const a = add(A, "G::M"); const file = { yuzu_curation: 1, suspend: [a], packs: [threePack()] };
    await A.recordImport("f.json", () => A.importCuration(file)); const B = clone(A);
    const studied = B.cardsOfNote(pid("n1"))[0].id; await B.answer(studied, 3, 0, Date.now() + 5); // B studies, and has not synced
    await new Promise((r) => setTimeout(r, 5));
    await A.undoImport(); assert.ok(!A.notes.has(pid("n1")), "A could not know");
    pull(B, A);
    assert.ok(B.notes.has(pid("n1")) && B.cards.get(studied)!.reps === 1, "the studied card is not taken from B"); assert.ok(!B.notes.has(pid("n2")) && !B.notes.has(pid("n3")), "the untouched ones go");
    assert.ok(B.notes.get(pid("n1"))!.modified > A.tombstones["n:" + pid("n1")], "it is stamped after the deletion, so it wins everywhere");
    pull(A, B);
    assert.ok(A.notes.has(pid("n1")) && A.cards.get(studied)?.reps === 1, "and A gets the card back with its review");
    pull(B, A); assert.ok(B.notes.has(pid("n1")) && B.cards.get(studied)!.reps === 1);
    // an ordinary deletion (no undone mark) still deletes on the other device
    const C = store(); const x = add(C, "G::M"); const D = clone(C); await D.answer(`${x}-0`, 3, 0, Date.now() - 50_000); await new Promise((r) => setTimeout(r, 3)); await C.deleteNotes([x]); pull(D, C); assert.ok(!D.notes.has(x), "deleted by hand: deleted everywhere, as before");
  });
});

test("an undo that can't be saved is not done: memory and disk as before, the safety copy kept, and it says so; a second try then works", async () => {
  await withDb(async () => {
    const { s, file } = await world(); const before = state(s, false);
    await s.recordImport("everything.json", () => s.importCuration(file)); const mid = state(s); const midRows = await dbm.loadSnapshot();
    failPuts = 1;
    await assert.rejects(() => s.undoImport(), /could not save the undo.*not done.*safety copy is kept/);
    failPuts = 0;
    assert.deepEqual(state(s), mid, "memory is exactly as after the import"); assert.ok(s.importUndo && (await dbm.getMeta<any>("importUndo", null))?.chunks >= 1, "the safety copy is kept");
    const rows = await dbm.loadSnapshot(); assert.equal(rows.notes.length, midRows.notes.length); for (const n of rows.notes) assert.deepEqual(n, s.notes.get(n.id)); for (const c of rows.cards) assert.deepEqual(c, s.cards.get(c.id));
    assert.deepEqual(await dbm.getMeta("tombstones", {}), s.tombstones);
    const said = await s.undoImport(); assert.match(said, /^Import undone: /); assert.deepEqual(state(s, false), before, "the second try takes it back in full"); assert.equal(s.importUndo, null);
  });
});

test("Undo import puts back the \"needs improving\" marks the import cleared", async () => {
  await withDb(async () => {
    const s = store(); const a = add(s, "G::M"), b = add(s, "G::M"), c0 = add(s, "G::M", { tags: ["ask-claude"] }), d = add(s, "G::M");
    await s.markImprove([a], ["unclear"], "zu lang"); await s.markImprove([b], ["wrong"]); await s.markImprove([d], ["split"]);
    const was = structuredClone(s.improve); const before = state(s, false);
    await s.recordImport("f.json", () => s.importCuration({ yuzu_curation: 1, edits: [{ id: a, fields: { 0: "besser {{c1::x}}" } }], suspend: [b], resolved: [c0] }));
    assert.equal(s.improveFor(a), null); assert.equal(s.improveFor(b), null); assert.ok(s.improveFor(d), "a mark the file did not deal with stays"); assert.ok(!s.notes.get(c0)!.tags.includes("ask-claude"));
    await s.markImprove([b], ["media"], "neu"); // marked again by hand since the import: that newer mark stays
    const said = await s.undoImport();
    assert.deepEqual(s.improveFor(a)!.r, was[a].r); assert.equal(s.improveFor(a)!.t, "zu lang"); assert.ok(s.improveFor(a)!.m > was[a].m, "as a new change, so it syncs");
    assert.deepEqual(s.improveFor(b)!.r, ["media"]); assert.ok(s.notes.get(c0)!.tags.includes("ask-claude"), "the tag is back"); assert.match(said, /1 "needs improving" mark put back/);
    assert.deepEqual((await dbm.getMeta<any>("improve", {}))[a].r, was[a].r, "saved");
    const after = state(s, false); delete (after.improve as any)[a].m; delete (after.improve as any)[b]; const want = structuredClone(before); delete (want.improve as any)[a].m; delete (want.improve as any)[b];
    assert.deepEqual(after, want, "everything else is as before the import");
  });
});

test("Undo import keeps every added card that was touched since: studied, edited, tagged, flagged, moved, paused or given a note of yours", async () => {
  await withDb(async () => {
    const s = store(); add(s, "G::M");
    const pack = packOf({ id: "vp", category: "G::M::Neu" }, ["a", "b", "c", "d", "e", "f", "g", "h"].map((x) => ({ id: x, front: "Wort " + x, back: "word " + x })));
    await s.recordImport("pack.json", () => s.importPack(pack));
    const cid = (x: string) => s.cardsOfNote(pid(x))[0].id; const n = (x: string) => s.notes.get(pid(x))!;
    await s.answer(cid("a"), 3, 0, Date.now() + 5);
    await s.updateNote(pid("b"), n("b").fields.map((v, i) => (i === 0 ? v + " (meins)" : v)), n("b").tags);
    await s.bulk([cid("c")], { addTag: "wichtig" }); await s.setFlag(cid("d"), 2); await s.bulk([cid("e")], { source: "G::Woanders" }); await s.setSuspended(cid("f"), true); await s.setHook(pid("g"), "Eselsbrücke");
    const said = await s.undoImport();
    for (const x of ["a", "b", "c", "d", "e", "f", "g"]) assert.ok(s.notes.has(pid(x)) && s.cards.has(`${pid(x)}-0`) || s.cardsOfNote(pid(x)).length === 1, `${x} is kept`);
    assert.ok(!s.notes.has(pid("h")) && s.cardsOfNote(pid("h")).length === 0, "the untouched one goes");
    assert.equal(s.cardsOfNote(pid("a"))[0].reps, 1); assert.equal(s.cardsOfNote(pid("d"))[0].flag, 2); assert.equal(s.cardsOfNote(pid("e"))[0].source, "G::Woanders"); assert.equal(s.hookFor(pid("g")), "Eselsbrücke");
    assert.match(said, /^Import undone: 1 added note removed \(1 card\)\. 7 added cards were kept: 1 studied since, 5 changed since \(edited, tagged, flagged, moved or paused\), 1 with a note of yours\.$/);
    assert.deepEqual(Object.keys(s.tombstones).sort(), ["n:" + pid("h"), "u:n:" + pid("h")].sort());
  });
});

test("text an undo put back stays put back after a sync with a device that still has the import (the `edited` stamp)", async () => {
  await withDb(async () => {
    const A = store(); const c0 = add(A, "G::M", { text: "alt {{c1::x}}" }), mine = add(A, "G::M", { text: "meins {{c1::x}}" }); await A.updateNote(mine, ["meins, von Hand {{c1::x}}", "", "", ""], []);
    const editedBefore = A.notes.get(mine)!.edited!; assert.ok(editedBefore > 0 && A.notes.get(c0)!.edited === undefined);
    await new Promise((r) => setTimeout(r, 3));
    await A.recordImport("f.json", () => A.importCuration({ yuzu_curation: 1, edits: [{ id: c0, fields: { 0: "neu {{c1::x}}" } }, { id: mine, fields: { 0: "aus der Datei {{c1::x}}" } }] })); const B = clone(A);
    const importEdited = A.notes.get(c0)!.edited!; assert.ok(importEdited > editedBefore);
    await new Promise((r) => setTimeout(r, 3)); await A.undoImport();
    assert.equal(A.notes.get(c0)!.fields[0], "alt {{c1::x}}"); assert.equal(A.notes.get(mine)!.fields[0], "meins, von Hand {{c1::x}}"); assert.ok(A.notes.get(c0)!.edited! > importEdited, "counted as an edit made now");
    const undone = structuredClone([A.notes.get(c0), A.notes.get(mine)]);
    for (const id of [c0, mine]) {
      const a = A.notes.get(id)!, b = B.notes.get(id)!;
      assert.deepEqual(mergeNote(a, b), a, "A hears from the stale device: nothing moves"); assert.deepEqual(mergeNote(b, a), a, "the stale device takes A's note whole"); assert.deepEqual(mergeNote(structuredClone(b), structuredClone(a)), mergeNote(structuredClone(a), structuredClone(b)));
    }
    pull(A, B); assert.deepEqual([A.notes.get(c0), A.notes.get(mine)], undone, "A after pulling the stale device: still undone, `edited` included");
    pull(B, A); assert.deepEqual([B.notes.get(c0), B.notes.get(mine)], undone, "and B ends up with the very same notes");
  });
});

// ---- the Library's bulk changes -------------------------------------------------------------------------------------------
test("Undo for the Library's bulk changes: pause, unpause, flag, tag and move go back, and only where nothing changed since", async () => {
  await withDb(async () => {
    const s = store(); const a = add(s, "G::M"), b = add(s, "G::M", { suspended: true }), c0 = add(s, "G::N", { tags: ["wichtig"] }); const ids = [a, b, c0].map((x) => `${x}-0`);
    // pause
    assert.equal(await s.bulk(ids, { suspended: true }), 3); assert.ok(ids.every((id) => s.cards.get(id)!.suspended));
    const paused = s.cards.get(ids[0])!;
    assert.ok(await s.undoBulkEdit()); assert.deepEqual(ids.map((id) => s.cards.get(id)!.suspended), [false, true, false], "each card as it was");
    assert.ok(s.cards.get(ids[0])!.mod >= paused.mod && s.cards.get(ids[0])!.pm?.u, "stamped as a new change");
    assert.equal((await dbm.getOne<Card>("cards", ids[0]) ?? (await dbm.loadSnapshot()).cards.find((x) => x.id === ids[0]))!.suspended, false, "saved");
    assert.equal(await s.undoBulkEdit(), 0, "one level");
    // unpause
    await s.bulk(ids, { suspended: false }); await s.undoBulkEdit(); assert.deepEqual(ids.map((id) => s.cards.get(id)!.suspended), [false, true, false]);
    // flag, with one card changed by hand afterwards
    await s.bulk(ids, { flag: 1 }); await s.setFlag(ids[2], 3); await s.undoBulkEdit(); assert.deepEqual(ids.map((id) => s.cards.get(id)!.flag), [0, 0, 3], "a flag changed since stays");
    await s.setFlag(ids[2], 0);
    // tag: only notes that did not have it lose it again
    await s.bulk(ids, { addTag: "wichtig" }); assert.ok([a, b, c0].every((n) => s.notes.get(n)!.tags.includes("wichtig")));
    await s.undoBulkEdit(); assert.deepEqual([a, b, c0].map((n) => s.notes.get(n)!.tags.includes("wichtig")), [false, false, true]); assert.ok(s.notes.get(a)!.modified > 1);
    // move
    await s.bulk(ids, { source: "G::Ziel" }); assert.ok(ids.every((id) => s.cards.get(id)!.source === "G::Ziel"));
    await s.bulk([ids[1]], { source: "G::Woanders" }); // (a newer bulk change is the one Undo takes back)
    await s.undoBulkEdit(); assert.deepEqual(ids.map((id) => s.cards.get(id)!.source), ["G::Ziel", "G::Ziel", "G::Ziel"]);
    await s.bulk(ids, { source: "G::Drei" }); await s.undoBulkEdit(); assert.ok(ids.every((id) => s.cards.get(id)!.source === "G::Ziel") && s.cards.get(ids[0])!.pm?.d);
  });
});

test("Undo for set due, reset and delete (with cards and reviews) still works beside the new one", async () => {
  await withDb(async () => {
    const s = store(); const now = Date.now(); const a = add(s, "G::M"), b = add(s, "G::M"); const ids = [`${a}-0`, `${b}-0`];
    for (const id of ids) await s.answer(id, 3, 0, now - 5 * DAY);
    const was = ids.map((id) => ({ ...s.cards.get(id)! }));
    await s.setDueDays(ids, 30); assert.ok(s.cards.get(ids[0])!.due > was[0].due); await s.undoBulkEdit(); assert.deepEqual(ids.map((id) => s.cards.get(id)!.due), was.map((c) => c.due));
    await s.resetCards(ids); assert.equal(s.cards.get(ids[0])!.state, "new"); await s.undoBulkEdit(); assert.deepEqual(ids.map((id) => [s.cards.get(id)!.state, s.cards.get(id)!.stability]), was.map((c) => [c.state, c.stability]));
    const reviews = s.reviews.length; assert.ok(reviews >= 2);
    await s.deleteNotes([a, b]); assert.ok(!s.notes.has(a) && !s.cards.has(ids[0]) && s.tombstones["n:" + a] !== undefined);
    await s.undoDelete(); assert.ok(s.notes.has(a) && s.notes.has(b) && s.cards.has(ids[0]) && s.cards.has(ids[1])); assert.equal(s.reviews.length, reviews, "the reviews are back"); assert.equal(s.tombstones["n:" + a], undefined);
  });
});
