// 2.3: search in Settings. The matcher on its own (the page is read by scanSettings, checked in a simulated browser).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fold, nearSections, searchSettings, sectionWords, wordsFor, type SetEntry, type SetKind } from "../src/lib/settingsearch.ts";

const row = (kind: SetKind, sectionId: string, section: string, label: string, detail = "", value?: string, own = ""): SetEntry =>
  ({ key: sectionId + "|" + kind[0] + "|" + fold(label), label, detail, section: kind === "section" ? "" : section, sectionId, kind, value, words: (wordsFor(label, own) + (kind === "section" ? " " + fold(sectionWords(sectionId)) : "")).trim() });
const PAGE: SetEntry[] = [
  row("section", "s-look", "", "Look and sound"),
  row("choice", "s-look", "Look and sound", "Interface", "8-bit: pixel type, square notched panels.", "Arcade"),
  row("choice", "s-look", "Look and sound", "Text size", "", "Normal"),
  row("choice", "s-look", "Look and sound", "Colours", "", "Yuzu"),
  row("toggle", "s-look", "Look and sound", "Slate cards", "dark card paper, easier at night", "On"),
  row("toggle", "s-look", "Look and sound", "Sound effects", "short 8-bit blips on answers, goal and boss fights", "On"),
  row("section", "s-study", "", "Daily study"),
  row("toggle", "s-study", "Daily study", "No limits", "as many new cards as you like", "On"),
  row("slider", "s-study", "Daily study", "New cards per day", "Each new card brings about 10 reviews over its first year.", "20"),
  row("slider", "s-study", "Daily study", "Max due cards per day", "", "no limit"),
  row("toggle", "s-study", "Daily study", "Bury siblings", "don't show two cards of one note in a session", "On"),
  row("section", "s-lang", "", "Language and voice"),
  row("choice", "s-lang", "Language and voice", "Voice for German", "", "Microsoft Katja"),
  row("toggle", "s-lang", "Language and voice", "A small speaker beside each sentence", "tap to hear it", "On"),
  row("choice", "s-lang", "Language and voice", "Dictation", "Yuzu reads a line and you type what you heard", "Some"),
  row("toggle", "s-lang", "Language and voice", "der/die/das colours", "German nouns your vocab cards teach show blue, red or green", "On"),
  row("section", "s-import", "", "Import"),
  row("action", "s-import", "Import", "Choose files"),
  row("section", "s-google", "", "Sync settings"),
  row("toggle", "s-google", "Sync settings", "Sync by itself after changes", "", "On"),
  row("field", "s-google", "Sync settings", "GitHub username"),
  row("field", "s-google", "Sync settings", "Token"),
  row("field", "s-google", "Sync settings", "This device's name"),
  row("section", "s-data", "", "Backups and data"),
  row("action", "s-data", "Backups and data", "Quick backup"),
  row("action", "s-data", "Backups and data", "Restore backup"),
  row("action", "s-data", "Backups and data", "Delete everything on this device"),
  row("action", "", "", "Keyboard and gamepad controls", "", undefined, "controller gamepad pad keys keyboard shortcuts"),
];
const labels = (q: string, max = 10) => searchSettings(PAGE, q, max).map((h) => h.entry.label);

test("fold: case, accents and ß do not matter, punctuation is a gap", () => {
  assert.equal(fold("  Größe / Thème — DER/die/das! "), "grosse theme der die das");
  assert.equal(fold("naïve Café"), "naive cafe");
});

test("a label is found by its own words: any case, accents typed or not, words in any order, the start of a word", () => {
  assert.equal(labels("bury siblings")[0], "Bury siblings");
  assert.equal(labels("SIBLINGS bury")[0], "Bury siblings");
  assert.equal(labels("sibl")[0], "Bury siblings");
  assert.equal(labels("tèxt sizé")[0], "Text size");
  assert.equal(labels("der die das")[0], "der/die/das colours");
  assert.equal(labels("cards new day")[0], "New cards per day", "every word has to fit, in any order");
  assert.deepEqual(labels("bury zebra"), [], "a word that fits nothing: no result");
  assert.deepEqual(labels("   "), []);
});

test("one slip in a longer word is forgiven; a short word has to be right", () => {
  assert.equal(labels("dictaton")[0], "Dictation");
  assert.equal(labels("sibligns")[0], "Bury siblings");
  assert.equal(labels("bakcup")[0].toLowerCase().includes("backup"), true);
  assert.deepEqual(labels("bry"), []);
});

test("plain other words find a setting its label would miss", () => {
  const has = (q: string, re: RegExp, top = 3) => assert.ok(labels(q).slice(0, top).some((l) => re.test(l)), `${q} → ${labels(q).slice(0, top).join(" | ")}`);
  has("dark", /Colours|Slate cards|Interface/); has("theme", /Colours|Interface/); has("font", /Text size/); has("bigger", /Text size/);
  has("limit", /No limits/, 1); has("cap", /No limits|New cards per day|Max due/); has("unlimited", /No limits/);
  has("voice", /Voice for German/, 1); has("read aloud", /Voice|speaker/); has("tts", /Voice/);
  has("google", /Sync/); has("drive", /Sync/); has("github", /GitHub username/, 1); has("login", /Sync settings/);
  has("backup", /backup/i, 1); has("restore", /Restore backup/, 1); has("export", /backup/i);
  has("controller", /Keyboard and gamepad controls/, 1); has("gamepad", /Keyboard and gamepad controls/, 1); has("shortcuts", /Keyboard and gamepad controls/, 1);
  has("undo import", /^Import$/, 1); has("anki", /Import|Choose files/);
  has("reset", /Delete everything/); has("wipe", /Delete everything|Backups and data/);
});

test("ranking: a hit on the label comes before a hit on the row's other words, and that before a hit on the section's name", () => {
  const sync = labels("sync");
  assert.ok(sync.indexOf("Sync by itself after changes") >= 0 && sync.indexOf("Sync settings") >= 0);
  assert.ok(sync.indexOf("Sync by itself after changes") < sync.indexOf("Token"), "the row called sync before a row that only lives in the Sync section");
  assert.ok(sync.indexOf("Sync settings") < sync.indexOf("Token"));
  const sound = labels("sound");
  assert.equal(sound[0], "Sound effects", "the setting named so comes first");
  assert.ok(sound.indexOf("Look and sound") > 0 && sound.indexOf("Look and sound") < sound.indexOf("Text size"), "then the section, then the rows that are only in it");
  const scores = searchSettings(PAGE, "colours");
  assert.equal(scores[0].entry.label, "Colours"); assert.ok(scores[0].score > scores[1].score);
  assert.equal(labels("backup")[0], "Quick backup"); // the shorter of two equal label hits
  assert.equal(labels("voice")[0], "Voice for German");
});

test("the list is short, and every result carries its section and value for the row that shows it", () => {
  assert.equal(labels("s", 5).length, 5);
  const [h] = searchSettings(PAGE, "no limits"); assert.equal(h.entry.section, "Daily study"); assert.equal(h.entry.value, "On"); assert.equal(h.entry.kind, "toggle");
  assert.equal(searchSettings(PAGE, "token")[0].entry.value, undefined, "a typed field has no value to show");
});

test("nothing found: the sections nearest to what was typed, else all of them", () => {
  assert.deepEqual(labels("synchronisieren"), []);
  assert.deepEqual(nearSections(PAGE, "synchronisieren").map((e) => e.label), ["Sync settings"]);
  assert.equal(nearSections(PAGE, "zzqx").length, PAGE.filter((e) => e.kind === "section").length);
});

test("a setting added later needs no entry here: its own words are enough", () => {
  const page = [...PAGE, row("toggle", "s-google", "Sync settings", "Check the other device before studying", "asks to sync first", "On")];
  const got = searchSettings(page, "before studying check"); assert.equal(got[0].entry.label, "Check the other device before studying");
  assert.equal(searchSettings(page, "sync check")[0].entry.label, "Check the other device before studying", "found through its section's name plus its own word");
});
