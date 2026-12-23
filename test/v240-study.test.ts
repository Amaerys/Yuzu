// 2.4: the study-screen and controller fixes from the third round of testing. The pure parts are tested here; the screen and
// the pad are driven in a simulated DOM by /home/claude/harness/studypad.mts (not part of the repo).
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSlips } from "../src/lib/endings.ts";

const study = () => import("../src/ui/Study.tsx");

test("a long line before the card is cut to its last sentences, not hidden", async () => {
  const { lastSentences } = await study();
  assert.equal(lastSentences("Kurz und gut."), "Kurz und gut.", "a short line is left alone");
  assert.equal(lastSentences(""), "");
  const long = "Der Alte sieht Sie lange an. ".repeat(12) + "Dann lacht er leise. „Setzen Sie sich ans Feuer.“";
  assert.ok(long.length > 280);
  const cut = lastSentences(long);
  assert.ok(cut.startsWith("… "), "it says that something came before");
  assert.ok(cut.length <= 282, "it fits (" + cut.length + ")");
  assert.ok(cut.endsWith("„Setzen Sie sich ans Feuer.“"), "it ends where the line ends");
  assert.ok(/^… [A-ZÄÖÜ„]/.test(cut), "it starts at the start of a sentence: " + cut.slice(0, 30));
  assert.ok(long.endsWith(cut.slice(2)), "nothing is reworded");
  // one sentence longer than the room there is: nothing sensible to show
  assert.equal(lastSentences("a".repeat(400)), "");
  assert.equal(lastSentences("Erster Satz. " + "b".repeat(300) + "."), "");
  // a smaller room
  assert.equal(lastSentences("Eins. Zwei. Drei.", 12), "… Zwei. Drei.");
});

test("a chapter's title card: the name is the headline, the number the small line", async () => {
  const { chapterTitle } = await study();
  assert.deepEqual(chapterTitle("Kapitel 01b · Das Köhlerfeuer"), { title: "Das Köhlerfeuer", sub: "Kapitel 01b" });
  assert.deepEqual(chapterTitle("Kapitel 3: Der Fluss"), { title: "Kapitel 3: Der Fluss", sub: "" }, "a colon without a space before it is part of the name");
  assert.deepEqual(chapterTitle("Kapitel 3 : Der Fluss"), { title: "Der Fluss", sub: "Kapitel 3" });
  assert.deepEqual(chapterTitle("Reich I – Der Schwarzwald – Teil 2"), { title: "Der Schwarzwald · Teil 2", sub: "Reich I" });
  assert.deepEqual(chapterTitle("Prolog"), { title: "Prolog", sub: "" }, "a name with no number keeps the headline");
  assert.deepEqual(chapterTitle("Herz-Kreislauf"), { title: "Herz-Kreislauf", sub: "" }, "a hyphen inside a word does not split it");
});

test("the controller tip says what A does on this kind of card", async () => {
  const { padTip } = await study();
  const q = (kind: "plain" | "mcq" | "duel" | "ladder" | "typed" | "panel") => padTip({ readOnce: false, showAnswer: false, grade: "Good", kind });
  assert.match(q("plain"), /A: show the answer/);
  assert.match(q("mcq"), /D-pad ↑ ↓: choose · A: confirm/);
  assert.match(q("duel"), /D-pad ← →: pick a side/);
  assert.match(q("ladder"), /A: show the options/);
  assert.match(q("typed"), /A: check your answer/);
  assert.match(q("panel"), /D-pad: move · A: press/);
  for (const k of ["mcq", "duel", "ladder", "typed", "panel"] as const) assert.doesNotMatch(q(k), /show the answer/, k + ": A does not show the answer there");
  assert.match(padTip({ readOnce: true, showAnswer: false, grade: "Good", kind: "plain" }), /^A: continue/);
  // on the answer side A is the grade that will be saved, by name
  assert.match(padTip({ readOnce: false, showAnswer: true, grade: "Again", kind: "typed" }), /A = Again/);
  assert.match(padTip({ readOnce: false, showAnswer: true, grade: "Hard", kind: "panel" }), /A = Hard/);
  const all = [q("plain"), q("mcq"), q("duel"), q("ladder"), q("typed"), q("panel")];
  assert.equal(new Set(all).size, all.length, "each kind has its own sentence");
  for (const t of all) assert.match(t, /RB later/, "Later is named on every question side");
});

test("a drill's typed line gives the endings tracker the same slips as a typed answer", () => {
  // what the rewrite and the dictation now hand on (Drills.tsx onTyped → Study answer → recordSlips)
  assert.deepEqual(findSlips("Die Ärzte untersuchen den Füße.", "Die Ärzte untersuchen die Füße."), [{ want: "die", got: "den" }]);
  assert.deepEqual(findSlips("mit dem kleinem Hund", "mit dem kleinen Hund"), [{ want: "kleinen", got: "kleinem" }]);
  assert.deepEqual(findSlips("Die Ärzte untersuchen die Füße.", "Die Ärzte untersuchen die Füße."), [], "a right line records nothing");
  assert.deepEqual(findSlips("etwas ganz anderes", "Die Ärzte untersuchen die Füße."), [], "a different sentence is not an ending slip");
});

test("the Keys screen lists what the study screen does", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../src/ui/Shortcuts.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /"Good \(after the answer\)"/, "Space is the suggested grade, not always Good");
  assert.match(src, /suggested grade after the answer/);
  assert.match(src, /the whole line read aloud[^"]*", "L · R", "LB"/); // 2.5: one row for hearing it again, with the pad's LB
  assert.match(src, /"Draw on the card", "D"/);
  assert.match(src, /A two-way choice[^"]*", "← → · 1–2", "D-pad ← →"/);
  assert.match(src, /Skip a drill/);
});

test("the study screen no longer hides a second action behind holding a grade", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../src/ui/Study.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /holdGood|holdAgain/);
  assert.doesNotMatch(src, /Hold: /);
  assert.match(src, /Good, and this note's other cards wait for another day/);
  assert.match(src, /Again, and say what is wrong with this card/);
  // his rule: no limit language on the end screen
  assert.doesNotMatch(src, /new-card limit is reached/);
  assert.doesNotMatch(src, /Short sessions spread over days beat one long one/);
});
