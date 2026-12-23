// 2.6: the Read tab. Short stories are found whatever the deck options above them say; a text is read sentence by sentence with its
// English; words are explained without a connection; places, finished chapters and highlights are kept and synced; the library's
// files are checked while building. All text here is invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const mem: Record<string, string> = {};
(globalThis as any).localStorage ??= { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; } };
import { store } from "../src/lib/store.ts";
import { sentences, pairUp, intoParas, placeOf, spotOf, flat, countOf, wordsIn, type RText } from "../src/reader/rtext.ts";
import { listDeckTexts, deckText, inRoom, cleanTitle, cardWords, lineEnglish } from "../src/reader/deckdoc.ts";
import { listStories } from "../src/reader/story.ts";
import { formsOf, inList, meanings, takeApart } from "../src/reader/meaning.ts";
import { setDictionary, dictionaryEntry } from "../src/reader/dictionary.ts";
import { loadLocal, saveLocal } from "../src/reader/books.ts";
import { pullPlaces } from "../src/reader/placesync.ts";
import { lastRead, readingStats } from "../src/lib/story.ts";
import { normWord } from "../src/lib/lexicon.ts";
import { mergeSettings } from "../src/lib/settingsync.ts";
import { parseText, buildLibrary } from "../scripts/library.mjs";

const CLOZE = { id: "yuzu-cloze", name: "Yuzu Cloze", kind: "cloze", fields: ["Text", "Extra", "Image", "Source"], templates: [{ name: "Cloze", qfmt: "{{cloze:Text}}", afmt: "{{cloze:Text}}<br>{{Extra}}" }], css: "" } as any;
const BASIC = { id: "t-basic", name: "Basic", kind: "standard", fields: ["Front", "Back", "Extra", "Source"], templates: [{ name: "Card 1", qfmt: "{{Front}}", afmt: "{{Back}}" }], css: "" } as any;
let made = 0;
function add(deck: string, nt: any, fields: string[], tags: string[] = []) { const id = `n${String(++made).padStart(4, "0")}`; store.notetypes.set(nt.id, nt); store.notes.set(id, { id, ntid: nt.id, fields: [...fields, "", "", "", ""].slice(0, nt.fields.length), tags, mod: 1, created: made } as any);
  store.cards.set(id + "-0", { id: id + "-0", nid: id, ord: 0, source: deck, state: "new", due: 0, mod: 1 } as any); return id; }
const line = (deck: string, i: number, n: number, de: string, en: string) => add(deck, CLOZE, [`<div data-yuzu-nosay>Zeile ${i}/${n}</div><p>${de}</p>`, `<span>${en}</span><br><b>die Lampe</b> <small>lamp</small>`]);
function shelf(deckOpts: any) {
  store.notes.clear(); store.cards.clear(); store.loaded = true;
  const A = "German::Kurs::Lesesaal::Erzählungen::Nachtlicht::1 · Die Lampe", B = "German::Kurs::Lesesaal::Erzählungen::Nachtlicht::2 · Der Keller";
  line(A, 1, 3, "Die {{c1::Lampe}} brennt.", "The lamp is on."); line(A, 2, 3, "Niemand ist {{c1::da}}.", "Nobody is there."); line(A, 3, 3, "„Wer war {{c1::hier}}?“", "“Who was here?”");
  for (let i = 1; i <= 4; i++) line(B, i, 4, `Er geht {{c1::weiter}}, Schritt ${i}.`, `He goes on, step ${i}.`);
  for (let i = 0; i < 6; i++) add("German::Kurs::Grammatik::Artikel", BASIC, ["der oder die?", "die"]);
  (store as any).settings = { ...store.settings, deckOpts }; (store as any).structureVersion++;
}

test("a short story in the reading room is on the shelf even when the whole language deck is set as one story", () => {
  for (const opts of [{ German: { ordered: true, story: "story" } }, { German: { ordered: false } }, {}, { "German::Kurs::Lesesaal::Erzählungen::Nachtlicht": { ordered: true } }]) {
    shelf(opts); const l = listDeckTexts(); assert.deepEqual(l.map((t) => t.title), ["Nachtlicht"], JSON.stringify(opts)); assert.deepEqual(l[0].chapters.map((c) => c.title), ["Die Lampe", "Der Keller"]); assert.equal(l[0].group, "Erzählungen");
    assert.deepEqual(listStories().map((s) => s.title), [], "not a second time as one big deck of lines: " + JSON.stringify(opts));
  }
  assert.equal(inRoom("German::Kurs::Lesesaal::X"), true); assert.equal(inRoom("German::Kurs::Grammatik"), false);
});
test("a real story deck still stands on the shelf, by its own story folder", () => {
  shelf({ German: { ordered: true, story: "story" } }); for (let i = 0; i < 4; i++) add("German::Kurs::Geschichte::Teil 1", CLOZE, [`Satz {{c1::${i}}} der Geschichte.`, "x"]); (store as any).structureVersion++;
  assert.deepEqual(listStories().map((s) => s.root), ["German::Kurs::Geschichte"]);
  shelf({ "Buffer": { ordered: true, story: "story" } }); for (let i = 0; i < 4; i++) add("Buffer::Kapitel 1", CLOZE, [`Line {{c1::${i}}} here.`, "x"]); (store as any).structureVersion++;
  assert.deepEqual(listStories().map((s) => s.root), ["Buffer"], "a deck without a reading room is listed as before");
});
test("the lines become sentences with their English, and the words on the cards become the word list", () => {
  shelf({}); const t = deckText(listDeckTexts()[0]); assert.equal(t.id, "s:German::Kurs::Lesesaal::Erzählungen::Nachtlicht"); assert.equal(t.chapters.length, 2);
  assert.deepEqual(flat(t.chapters[0]).map((s) => [s.de, s.en]), [["Die Lampe brennt.", "The lamp is on."], ["Niemand ist da.", "Nobody is there."], ["„Wer war hier?“", "“Who was here?”"]]);
  assert.ok(flat(t.chapters[0]).every((s) => s.nid), "each line still knows its card"); assert.deepEqual(t.chapters[0].words, [["die Lampe", "lamp"]]);
  assert.equal(cleanTitle("05 · Vor dem Tor"), "Vor dem Tor"); assert.equal(cleanTitle("1922"), "1922");
  assert.deepEqual(cardWords("<b>das Tor</b> <small>gate</small>"), [["das Tor", "gate"]]); assert.equal(lineEnglish("<span>He waits.</span><br>more"), "He waits.");
});

test("gap cards from elsewhere, with the sentence in a later field, read as a text too", () => {
  shelf({}); const F = { ...CLOZE, id: "ext-cloze", fields: ["Id", "Text", "English", "Sound"], templates: [{ name: "Cloze", qfmt: "{{cloze:Text}}", afmt: "{{cloze:Text}}" }] };
  for (const [i, [a, b]] of [["Es {{c1::regnet}} heute.", "It is <b><span style='color:red'>raining</span></b> today."], ["Wie {{c1::spät}} ist es?", "What time is it?"], ["Ich {{c1::gehe}} jetzt.", "I am going&nbsp;now."]].entries()) add("German::Kurs::Lesesaal::Café::01 · Das Wetter", F, [`X-000${i}cl`, a, b, "[sound:x.mp3]"]);
  (store as any).structureVersion++; const t = deckText(listDeckTexts().find((x) => x.title === "Café")!);
  assert.deepEqual(flat(t.chapters[0]).map((s) => [s.de, s.en]), [["Es regnet heute.", "It is raining today."], ["Wie spät ist es?", "What time is it?"], ["Ich gehe jetzt.", "I am going now."]]);
});

test("sentences are cut where they end, not after Dr., z. B. or 3.", () => {
  assert.deepEqual(sentences("Dr. Kern kommt um 8 Uhr. Er bringt z. B. Blut mit. Am 3. Mai war er krank."), ["Dr. Kern kommt um 8 Uhr.", "Er bringt z. B. Blut mit.", "Am 3. Mai war er krank."]);
  assert.deepEqual(sentences("„Halt!“ „Nein“, sagt sie. Dann ist es still …  Niemand geht."), ["„Halt!“", "„Nein“, sagt sie.", "Dann ist es still …", "Niemand geht."]);
  assert.deepEqual(pairUp([{ de: "Eins." }, { de: "Zwei." }], "One. Two.").s.map((s) => s.en), ["One.", "Two."]);
  const odd = pairUp([{ de: "Eins." }, { de: "Zwei." }], "One and two."); assert.equal(odd.en, "One and two."); assert.equal(odd.s[0].en, undefined, "never the wrong English under a sentence");
  const many = intoParas(Array.from({ length: 30 }, (_, i) => ({ de: `Das ist der Satz Nummer ${i}, und er ist nicht sehr kurz.` }))); assert.ok(many.length > 2); assert.equal(countOf(many), 30, "no line is lost");
});

const T: RText = { id: "l:x", title: "X", lang: "de-DE", chapters: [{ title: "1", paras: [{ s: [{ de: "Er steigt am Bahnhof aus." }, { de: "Die Züge fahren." }] }], words: [["aussteigen (steigt aus)", "to get off"], ["der Zug, Züge", "train"]], quiz: [], count: 2 }, { title: "2", paras: [{ s: Array.from({ length: 10 }, () => ({ de: "Der Gerichtsdiener wartet." })) }], words: [["das Gericht", "court"], ["der Diener", "servant"], ["zu Hause", "at home"]], quiz: [], count: 10 }] };
test("a word's meaning: the chapter's list first, then other chapters, the dictionary, the cards, and at last its parts", () => {
  const none = { cards: () => [], dictionary: () => null }; const m = (c: number, w: string, s: string, src: any = none) => meanings(T, c, w, s, src)[0];
  assert.equal(m(0, "steigt", "Er steigt am Bahnhof aus.").meaning, "to get off"); assert.equal(m(0, "aus", "Er steigt am Bahnhof aus.").meaning, "to get off", "the split-off part too");
  assert.equal(meanings(T, 0, "aus", "Er kommt aus Berlin.", none).length, 0, "but not when the verb is not there"); assert.equal(m(0, "Züge", "Die Züge fahren.").word, "der Zug, Züge");
  assert.equal(m(0, "Diener", "Der Diener kommt.").from, "text"); assert.equal(m(1, "Hause", "Er ist zu Hause.").meaning, "at home");
  const parts = m(1, "Gerichtsdiener", "Der Gerichtsdiener wartet."); assert.equal(parts.from, "parts"); assert.equal(parts.meaning, "court + servant");
  assert.equal(m(0, "ging", "Er ging.", { cards: () => [], dictionary: (k: string) => (k === "ging" ? ["gehen", "to go"] : null) }).word, "gehen");
  assert.equal(m(0, "Lampe", "Die Lampe.", { dictionary: () => null, cards: () => [{ word: "die Lampe", meaning: "lamp" }] }).from, "cards"); assert.deepEqual(meanings(T, 0, "Xyz", "Xyz.", none), []);
  assert.ok(formsOf("rufen (rief, gerufen)").some((f) => f[0] === "gerufen")); assert.equal(inList([["der Mann, Männer", "man"]], "Männer", "Zwei Männer.")[0][1], "man"); assert.equal(takeApart("Haus", () => ({ word: "x", meaning: "y" })), null, "short words are not taken apart");
  setDictionary({ ging: "gehen|to go", und: "|and" }); assert.deepEqual(dictionaryEntry("ging"), ["gehen", "to go"]); assert.deepEqual(dictionaryEntry("und"), ["und", "and"]); assert.equal(dictionaryEntry("constructor"), null); setDictionary(null);
});

test("the place is a chapter and a sentence; it comes back exactly, and a text is finished only at its end", () => {
  for (const spot of [{ ch: 0, at: 0 }, { ch: 0, at: 1 }, { ch: 1, at: 0 }, { ch: 1, at: 7 }, { ch: 1, at: 9 }]) assert.deepEqual(spotOf(T, placeOf(T, spot)), spot);
  assert.equal(placeOf(T, { ch: 1, at: 9 }).pct, 100); assert.ok(placeOf(T, { ch: 1, at: 8 }).pct < 97); assert.deepEqual(spotOf(T, undefined), { ch: 0, at: 0 }); assert.deepEqual(spotOf(T, { sec: 9, frac: 0.5 }), { ch: 1, at: 5 }, "a text that lost chapters still opens");
});
test("places, finished chapters, highlights and words from before stay, and travel between devices", () => {
  localStorage.removeItem("yuzu-reader"); const old = { sec: 3, frac: 0.4, pct: 40, at: 1000, title: "Altes Buch" };
  saveLocal({ places: { "b:alt": old }, marks: { "b:alt": [{ id: "m1", sec: 3, text: "ein Satz", note: "gut", at: 900 }] } as any, words: [{ w: "Tor", s: "", from: "", at: 1 }] as any });
  const l = loadLocal(); saveLocal({ places: { ...l.places, "l:x": { sec: 1, frac: 0.5, pct: 60, at: 5000, title: "X" }, "l:x#0": { sec: 0, frac: 0.999, pct: 100, at: 6000 } } });
  const now = loadLocal(); assert.deepEqual(now.places["b:alt"], old); assert.equal(now.marks["b:alt"][0].note, "gut"); assert.equal(now.words[0].w, "Tor"); assert.equal(now.prefs.view, "page", "someone who used the reader before gets the new choices at their defaults");
  assert.equal(lastRead()!.id, "l:x", "Today goes on with the text, not with a finished chapter's mark"); assert.equal(readingStats().finished, 0, "a chapter is not a finished book"); assert.equal(readingStats().open, 2);
  const from: any = { reader: { "l:y#2": { sec: 2, frac: 0.999, pct: 100, at: 7000 }, "b:alt": { ...old, pct: 10, at: 500 } } }; (store as any).settings = { ...store.settings, ...from };
  assert.equal(pullPlaces(), true); assert.equal(loadLocal().places["l:y#2"].pct, 100); assert.equal(loadLocal().places["b:alt"].pct, 40, "an older place never wins");
  assert.equal(typeof mergeSettings, "function");
});

const FILE = `title: Der Schlüssel\ntitle_en: The key\nlevel: A1\nkind: mystery\nseries: Das Haus\nseries_en: The house\npart: 2\nintro: A key is missing.\n---\nDer Schlüssel ist weg. || The key is gone.\nWer hat ihn? || Who has it?\n\n„Ich nicht“, sagt Mara. || "Not me," says Mara.\n==words==\nder Schlüssel, - | key\n==questions==\n? Was fehlt?\n* der Schlüssel\n- das Geld\n! Das steht im ersten Satz.\n==note==\nEin Satz zur Grammatik.\n`;
test("a library file is read, checked and packed; a broken one stops the build", () => {
  const x = parseText(FILE, "t"); assert.equal(x.paras.length, 2); assert.deepEqual(x.paras[0][1], ["Wer hat ihn?", "Who has it?"]); assert.deepEqual(x.words, [["der Schlüssel, -", "key"]]); assert.deepEqual(x.quiz[0], ["Was fehlt?", ["der Schlüssel", "das Geld"], 0, "Das steht im ersten Satz."]);
  assert.throws(() => parseText(FILE.replace("* der", "- der"), "t"), /without a right answer/); assert.throws(() => parseText("title: x", "t"), /no ---/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yz-lib-")); fs.mkdirSync(path.join(root, "texts")); fs.mkdirSync(path.join(root, "src/reader"), { recursive: true });
  fs.writeFileSync(path.join(root, "texts/a1-haus-02.txt"), FILE); fs.writeFileSync(path.join(root, "texts/a1-haus-01.txt"), FILE.replace("part: 2", "part: 1").replace("title: Der Schlüssel", "title: Das Tor"));
  const r = buildLibrary(root, path.join(root, "out")); assert.equal(r.books, 1); assert.equal(r.chapters, 2);
  const ix = JSON.parse(fs.readFileSync(path.join(root, "src/reader/library-index.json"), "utf8")); assert.equal(ix.books[0].title, "Das Haus"); assert.deepEqual(ix.books[0].parts.map((p: any) => p[0]), ["Das Tor", "Der Schlüssel"]);
  const pack = JSON.parse(fs.readFileSync(path.join(root, "out", ix.files.a1), "utf8")); assert.equal(pack["a1-haus"][1].p[1][0][1], '"Not me," says Mara.'); fs.rmSync(root, { recursive: true });
});
test("every text in the library has its English, a level and a source where it needs one", () => {
  const dir = path.join(path.dirname(new URL(import.meta.url).pathname), "../texts"); const seen = new Set<string>();
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".txt"))) { const x = parseText(fs.readFileSync(path.join(dir, f), "utf8"), f); const m: any = x.meta;
    assert.match(m.level, /^(A1|A2|B1|B2|C1)$/, f); assert.match(m.kind, /^(everyday|hospital|mystery|classic|knowledge|letter|funny)$/, f); assert.ok(m.title && x.paras.length, f); assert.ok(!seen.has(f)); seen.add(f);
    if (m.kind === "classic") assert.ok(m.author && m.year, f + ": a classic names its author and year"); if (!m.source) for (const p of x.paras) for (const s of p) assert.ok(s[1], `${f}: no English: ${s[0]}`); }
});
test("every word in the library's texts has its help: in the chapter's list or in words.tsv", () => {
  const dir = path.join(path.dirname(new URL(import.meta.url).pathname), "../texts"); const help = new Map(fs.readFileSync(path.join(dir, "words.tsv"), "utf8").split("\n").filter(Boolean).map((l) => l.split("\t") as [string, string])); const missing: string[] = [];
  for (const [k, v] of help) { assert.equal(k, normWord(k), k); assert.equal(v.split("|").length, 2, k); assert.ok(v.split("|")[1].trim(), k); }
  const all = fs.readdirSync(dir).filter((x) => x.endsWith(".txt")).map((f) => [f, parseText(fs.readFileSync(path.join(dir, f), "utf8"), f)] as const); for (const [, x] of all) for (const [w, m] of x.words) if (!help.has(normWord(w))) help.set(normWord(w), `${w}|${m}`); // (the build adds the lists' own words)
  for (const [f, x] of all) { for (const p of x.paras) for (const [de] of p) for (const w of wordsIn(de)) { const k = normWord(w); if (k && !/^\d/.test(k) && !help.has(k) && !inList(x.words as any, w, de).length) missing.push(`${w} (${f}: ${de.slice(0, 90)})`); } }
  assert.deepEqual(missing.slice(0, 60), []);
});

test("2.13.1: the reader's listening buttons are drawings, not typed signs that phones turn into emoji", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const { PRINT } = await import("../src/lib/seventies.js");
  for (const k of ["play", "prev", "next"]) assert.ok(Object.hasOwn(PRINT, k), k);
  for (const f of readdirSync("src/reader").filter((f) => f.endsWith(".tsx"))) assert.doesNotMatch(readFileSync("src/reader/" + f, "utf8"), /[\u25b6\u25c0\u23e9-\u23fa]/, f);
});
