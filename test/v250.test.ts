// 2.5: harder as you learn (options hidden after two right answers), a perfect drill counts as Good, the controller's LB and
// triggers, a story word's meaning from the card's own word list, and one backup file with everything. All text here is invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { needsOptions, rightRuns, LADDER_RUN } from "../src/lib/mcq.ts";
import { glossPairs, cardGloss, ownGloss, candidates, buildLexicon, lookup } from "../src/lib/lexicon.ts";
import { mergeSettings, stampChanges, sanitizeSettings } from "../src/lib/settingsync.ts";
import { DEFAULT_SETTINGS } from "../src/lib/store.ts";
import { planParts, parseManifest, safeName, readmeText, RESTORE_STEPS, EVERYTHING_CONTRACT, type EverythingManifest } from "../src/lib/everything.ts";
import { padTip } from "../src/ui/Study.tsx";
import { writeZip } from "../src/lib/zipwrite.ts";
import { ZipFile } from "../src/lib/zipfile.ts";

test("a run of right answers is counted per card, and Again starts it over", () => {
  const log = [{ cid: "a", rating: 3 }, { cid: "b", rating: 3 }, { cid: "a", rating: 4 }, { cid: "b", rating: 1 }, { cid: "c", rating: 2 }, { cid: "b", rating: 3 }];
  const runs = rightRuns(log);
  assert.equal(runs.get("a"), 2); assert.equal(runs.get("b"), 1, "wrong, then right: one"); assert.equal(runs.get("c"), 1, "Hard is a right answer");
  assert.equal(runs.get("never"), undefined); assert.equal(LADDER_RUN, 2);
});

test("only a question that is nothing but “which is true?” keeps its options for good", () => {
  assert.equal(needsOptions("<p>Was stimmt?</p>"), true);
  assert.equal(needsOptions("<p>Welche Aussage ist richtig?</p>"), true);
  assert.equal(needsOptions("<p>Which sentence is correct?</p>"), true);
  // a label over a real question is not the question
  assert.equal(needsOptions("<div class='eyebrow' data-yuzu-nosay>Kapitel 2</div><p><b>Was stimmt?</b> Wohin geht der Bäcker am Morgen?</p><p class='en' lang='en'>Where does the baker go in the morning?</p>"), false);
  assert.equal(needsOptions("<p>Ein Mann kommt mit Husten und Fieber seit drei Tagen in die Praxis. Was ist richtig?</p>"), false, "the case is the question");
  assert.equal(needsOptions("<p>Welcher Artikel? ___ Haus</p>"), false);
  assert.equal(needsOptions("<div data-yuzu-nosay>Was stimmt? · A1</div><p>Hören Sie den Text.</p><p>Was stimmt?</p>"), false, "an instruction beside it: still a question to answer");
  assert.equal(needsOptions("<span data-yuzu-nosay>Test 3 · Frage 4</span><p>Was stimmt?</p><p class=\"en\" lang=\"en\">What is true?</p>"), true, "labels and the English line don't count as a question");
  assert.equal(needsOptions(""), false);
});

test("a card's own word list is read as word and meaning; explanations are not", () => {
  const html = `<p>Der Müller hat das Rad zurückgedreht.</p><span><b>der M&uuml;ller</b> <span class='en' lang='en'>· miller</span></span><span><b>das Rad</b> <span class="small en" lang="en">· wheel (pl. die R&auml;der)</span></span><span><b>zurückdrehen</b> <span class='en'>· to turn back</span></span>`
    + `<p><b>Räder →</b> <span class='en'>· plural with umlaut</span></p><p><b>Regel 3:</b> <span class='en'>· verb second</span></p><p><b>fett</b> <span class='en'>bold but no dot</span></p>`;
  assert.deepEqual(glossPairs(html.replace("&uuml;", "ü").replace("&auml;", "ä")), [{ word: "der Müller", meaning: "miller" }, { word: "das Rad", meaning: "wheel (pl. die Räder)" }, { word: "zurückdrehen", meaning: "to turn back" }]);
  assert.deepEqual(glossPairs("<p>nothing here</p>"), []);
  assert.equal(cardGloss([html, html]).length, 3, "each word once over all fields");
  assert.equal(glossPairs(`<b>trotz (+ Gen.)</b> <span class='en'>· despite</span>`).length, 1, "a note in brackets is fine");
});

test("a tapped word finds its line in the list: the noun, a verb form, a split verb and its prefix", () => {
  const f = [`<p>Der Müller dreht das Rad zurück.</p>`, `<b>der Müller</b> <span class='en'>· miller</span> <b>das Rad</b> <span class='en'>· wheel</span> <b>zurückdrehen</b> <span class='en'>· to turn back</span>`];
  const S = "Der Müller dreht das Rad zurück.";
  const m = (w: string, sentence: string | undefined = S) => ownGloss(f, w, "n1", "German::Test", sentence).map((e) => e.meaning);
  assert.deepEqual(m("Müller"), ["miller"]); assert.deepEqual(m("Rad"), ["wheel"]);
  assert.deepEqual(m("zurückgedreht"), ["to turn back"], "the participle of a separable verb");
  assert.deepEqual(m("dreht"), ["to turn back"], "the stem, with its prefix elsewhere in the sentence");
  assert.deepEqual(m("zurück"), ["to turn back"], "the prefix, where it closes the clause");
  assert.deepEqual(m("Bäcker"), []);
  // the looser rules only where the sentence really splits the verb
  assert.deepEqual(m("dreht", "Der Müller dreht das Rad."), [], "no prefix in the sentence: the plain verb is not the glossed one");
  assert.deepEqual(m("zurück", "Er geht zurück in die Mühle und schläft."), [], "a prefix word in the middle of a clause is not the verb's prefix");
  assert.deepEqual(m("dreht", ""), [], "without the sentence only an exact match counts");
  assert.deepEqual(m("zurückgedreht", ""), ["to turn back"]);
  const g = [`<b>ankommen</b> <span class='en'>· to arrive</span> <b>mitkommen</b> <span class='en'>· to come along</span>`];
  const pm = (w: string, sentence: string) => ownGloss(g, w, "n2", "German::Test", sentence).map((e) => e.meaning);
  assert.deepEqual(pm("an", "Der Zug kommt um acht an."), ["to arrive"]);
  assert.deepEqual(pm("an", "Er steht an der Tür."), [], "“an” as a preposition");
  assert.deepEqual(pm("mit", "Sie kommt mit dem Hund."), []);
  assert.deepEqual(pm("kommt", "Der Zug kommt um acht an."), ["to arrive"], "of two glossed verbs, the one whose prefix is in the sentence");
  const e = ownGloss(f, "Rad", "n1", "German::Test")[0]; assert.equal(e.here, true); assert.equal(e.gloss, true); assert.equal(e.vocab, false);
  assert.ok(candidates("zurückzudrehen").includes("zuruckdrehen") || candidates("zurückzudrehen").includes("zurückdrehen"), "zu inside a separable infinitive");
});

test("the dictionary also learns from word lists on other cards, after your own word cards", () => {
  const VOCAB = "yuzu-vocab";
  const notes: any[] = [
    { id: "v1", ntid: VOCAB, fields: ["die Mühle", "mill (your card)", ""], tags: [] },
    { id: "p1", ntid: "basic", fields: ["<p>Die Mühle steht am Bach.</p>", `<b>die Mühle</b> <span class='en'>· mill</span> <b>der Bach</b> <span class='en'>· stream</span> <b>am Bach stehen</b> <span class='en'>· to stand by the stream</span>`], tags: [] },
    { id: "p2", ntid: "basic", fields: ["<p>Der Bach ist kalt.</p>", `<b>der Bach</b> <span class='en'>· stream</span>`], tags: [] },
  ];
  const nt = (id: string) => ({ id, name: id, kind: "basic", fields: ["a", "b", "c"], templates: [] }) as any;
  const lex = buildLexicon(notes, nt, () => "de-DE", () => "German::Test");
  const bach = lookup(lex, "Bach"); assert.equal(bach.length, 1, "the same meaning from two lists is kept once"); assert.equal(bach[0].meaning, "stream"); assert.equal(bach[0].gloss, true);
  const muehle = lookup(lex, "Mühle"); assert.ok(muehle.length >= 1);
  if (muehle.some((e) => e.vocab)) assert.equal(muehle[0].vocab, true, "your own word card comes first");
  assert.equal(lookup(lex, "stehen").length, 0, "a phrase of several words is not a dictionary key");
});

test("word lists never push your own word cards out of the dictionary", () => {
  const VOCAB = "yuzu-vocab"; const nt = (id: string) => ({ id, name: id, kind: "basic", fields: id === VOCAB ? ["Word", "Meaning", "Example"] : ["a", "b"], templates: [] }) as any;
  const pages: any[] = Array.from({ length: 8 }, (_, i) => ({ id: "p" + i, ntid: "basic", fields: ["<p>Text.</p>", `<b>der Steg</b> <span class='en'>· meaning number ${i}</span>`], tags: [] }));
  const mine: any = { id: "v1", ntid: VOCAB, fields: ["der Steg", "footbridge", ""], tags: [] };
  const lex = buildLexicon([...pages, mine], nt, () => "de-DE", () => "German::Test");
  const got = lookup(lex, "Steg"); assert.ok(got.length <= 6);
  if (got.some((e) => !e.gloss)) { assert.equal(got[0].gloss, undefined, "your own card first"); assert.equal(got[0].meaning, "footbridge"); }
  else assert.fail("the word card was pushed out by eight word-list lines");
  // a note that both lists a word and is that word's own card keeps both entries
  const both: any = { id: "b1", ntid: "basic2", fields: ["der Kahn", `barge <b>der Kahn</b> <span class='en'>· barge (small boat)</span>`], tags: [] };
  const nt2 = (id: string) => ({ id, name: id, kind: "basic", fields: ["German", "English"], templates: [] }) as any;
  const lex2 = buildLexicon([both], nt2, () => "de-DE", () => "German::Test"); const k = lookup(lex2, "Kahn");
  assert.ok(k.some((e) => e.gloss), "the list line"); assert.ok(k.length >= 1);
});

test("a label is taken off a question without a slow pattern, also on broken markup", () => {
  const junk = "<p>Was stimmt?</p>" + '<span class="en" '.repeat(4000); const t0 = Date.now(); needsOptions(junk); const ms = Date.now() - t0;
  assert.ok(ms < 400, `broken markup of ${junk.length} characters took ${ms} ms`);
  assert.equal(needsOptions("<div data-yuzu-nosay><div>Kapitel zwei</div> Am kalten Bach</div><p>Was stimmt?</p>"), false, "a nested label is left in, so the question counts as having more to it (the safe side: options may hide, one tap shows them)");
  assert.equal(needsOptions("<SPAN CLASS='small en' lang='en'>What is true about the miller?</SPAN><p>Was stimmt?</p>"), true);
});

test("the three new settings sync and are kept clean", () => {
  const base: any = { ...DEFAULT_SETTINGS };
  const phone = stampChanges(base, { ...base, optsShown: { c1: 1700000000000 }, ladder: false }, 100, ["optsShown", "ladder"]);
  const deck = stampChanges(base, { ...base, optsShown: { c2: 1700000000500 }, perfectGood: false }, 200, ["optsShown", "perfectGood"]);
  const a = mergeSettings(phone as any, deck as any).settings as any, b = mergeSettings(deck as any, phone as any).settings as any;
  assert.deepEqual(a.optsShown, { c1: 1700000000000, c2: 1700000000500 }, "the cards pinned on each device are both kept"); assert.deepEqual(a.optsShown, b.optsShown);
  assert.equal(a.ladder, false); assert.equal(a.perfectGood, false);
  const dirty = sanitizeSettings({ ...base, ladder: "yes", perfectGood: 1, optsShown: { ok: 5, gone: null, bad: "x", ["k".repeat(300)]: 1, nan: NaN } } as any, DEFAULT_SETTINGS) as any;
  assert.equal(dirty.ladder, undefined); assert.equal(dirty.perfectGood, undefined); assert.deepEqual(dirty.optsShown, { ok: 5, gone: null });
  assert.equal((DEFAULT_SETTINGS as any).ladder, undefined, "on unless switched off (no stored default to migrate)");
});

test("the controller tip names LB and the triggers where they work", () => {
  assert.match(padTip({ readOnce: true, showAnswer: false, grade: "Good", kind: "plain" }), /LB hear it · LT RT word meanings/);
  assert.match(padTip({ readOnce: false, showAnswer: true, grade: "Good", kind: "plain" }), /A = Good · X undo · LB hear it · LT RT words/);
  assert.doesNotMatch(padTip({ readOnce: false, showAnswer: false, grade: "Good", kind: "plain" }), /LT RT/, "not on the question side: meanings come with the answer");
});

test("a swipe never picks an option that is hidden", async () => {
  const fs = await import("node:fs"); const src = fs.readFileSync(new URL("../src/ui/Study.tsx", import.meta.url), "utf8");
  assert.match(src, /!showAnswer && duel && !ladderHide && Math\.abs\(d\.dx\) > 60/);
});

test("the gamepad sends LB and the triggers to the study screen, and B only closes a meaning", async () => {
  const fs = await import("node:fs"); const src = fs.readFileSync(new URL("../src/lib/gamepad.ts", import.meta.url), "utf8");
  assert.match(src, /b === LB \|\| b === LT \|\| b === RT\) && studying\(\) && !open/);
  assert.match(src, /"yuzu-study-act", \{ detail: b === LB \? "hear" : b === RT \? "word\+" : "word-" \}/);
  assert.match(src, /if \(bubble && b === B\) return;/);
  const sc = fs.readFileSync(new URL("../src/ui/Shortcuts.tsx", import.meta.url), "utf8"); assert.match(sc, /"L · R", "LB"\]/); assert.match(sc, /"RT · LT \(any button closes it\)"/);
});

const man = (over: Partial<EverythingManifest> = {}): EverythingManifest => ({ app: "yuzu", kind: "backup", contract: 1, appVersion: "2.5.0", format: 1, at: Date.UTC(2026, 11, 23), device: "Test phone", counts: { notes: 3, cards: 4, reviews: 5, media: 6, books: 1 }, part: 1, parts: 1, files: { collection: "collection.json", extras: "extras.json", media: "m/", books: "books/" }, restore: "", ...over });

test("the backup's manifest is checked before anything is restored", () => {
  assert.deepEqual(parseManifest(JSON.stringify(man())).counts, { notes: 3, cards: 4, reviews: 5, media: 6, books: 1 });
  assert.throws(() => parseManifest("{"), /can't be read/);
  assert.throws(() => parseManifest(JSON.stringify({ app: "zest", kind: "backup", contract: 1 })), /not a Yuzu backup/);
  assert.throws(() => parseManifest(JSON.stringify({ app: "yuzu", kind: "media", contract: 1 })), /not a Yuzu backup/);
  assert.throws(() => parseManifest(JSON.stringify({ ...man(), contract: EVERYTHING_CONTRACT + 1 })), /newer Yuzu/);
  const odd = parseManifest(JSON.stringify({ app: "yuzu", kind: "backup", contract: 1, counts: { cards: -4, media: "many" }, part: 0, files: { media: 7 } }));
  assert.equal(odd.counts.cards, 0); assert.equal(odd.counts.media, 0); assert.equal(odd.part, 1); assert.equal(odd.files.media, "m/", "a wrong type falls back to the usual name");
});

test("names from a backup that could leave the media folder are refused", () => {
  for (const bad of ["", "a/b.png", "..", ".", "x\\y.png", "a\0b", "n".repeat(300)]) assert.equal(safeName(bad), null, JSON.stringify(bad.slice(0, 12)));
  for (const ok of ["bild eins.png", "übrig (2).jpg", "pack-abc-1.png", ".hidden"]) assert.equal(safeName(ok), ok);
});

test("a big backup is split into parts that each stay under the limit", () => {
  const e = (name: string, size: number) => ({ name, data: new Uint8Array(0), size });
  const parts = planParts([e("collection.json", 50000), e("m/a", 30000), e("m/b", 30000), e("m/c", 80000), e("m/d", 1000)], 1000, 3, 100000, 100);
  assert.deepEqual(parts.map((p) => p.map((x) => x.name)), [["collection.json", "m/a"], ["m/b"], ["m/c", "m/d"]]);
  for (const p of parts) assert.ok(1000 + p.reduce((a, x) => a + x.size + 160, 0) <= 100000, "each part fits");
  assert.equal(parts.flat().length, 5, "nothing is left out");
  assert.equal(planParts([], 100, 3).length, 1, "an empty Yuzu still makes one file");
  const byCount = planParts(Array.from({ length: 10 }, (_, i) => e("m/" + i, 1)), 0, 3, 1e9, 7); assert.ok(byCount.every((p) => p.length + 3 <= 7) && byCount.flat().length === 10, "the file-count limit splits too");
});

test("the README inside the backup carries the same restore steps as the app", () => {
  const t = readmeText(man({ parts: 2 }));
  for (let i = 0; i < RESTORE_STEPS.length; i++) assert.ok(t.includes(`${i + 1}. ${RESTORE_STEPS[i]}`));
  assert.match(t, /part 1 of 2/); assert.match(t, /No password, sign-in or key is in this file/); assert.match(t, /nothing on the device is deleted/);
  assert.equal(RESTORE_STEPS.length, 5); assert.match(RESTORE_STEPS[2], /Restore backup/);
});

test("the zip the backup is written as reads back byte for byte, odd names included", async () => {
  const enc = new TextEncoder(); const big = new Uint8Array(70000).map((_, i) => (i * 31) & 255);
  const files = [{ name: "backup.json", data: enc.encode(JSON.stringify(man())) }, { name: "m/übrig (2).jpg", data: new Blob([big]) }, { name: "books/b1", data: enc.encode("Kapitel eins") }];
  const zip = await writeZip(files); const z = new ZipFile(zip, async (d) => d); const list = await z.list();
  assert.deepEqual(list.map((e) => e.name), files.map((f) => f.name));
  assert.deepEqual([...(await z.read(list[1])).slice(0, 50)], [...big.slice(0, 50)]); assert.equal((await z.read(list[1])).length, 70000);
  assert.equal(parseManifest(new TextDecoder().decode(await z.read(list[0]))).device, "Test phone");
});
