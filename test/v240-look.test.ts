// 2.4: two of the look tester's faults that live in code, not in CSS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isShortCard, carriesExercise } from "../src/ui/cardskin.ts";
import { noteTitle } from "../src/lib/render.ts";
import type { Note } from "../src/lib/model.ts";

test("a card that carries an exercise is never laid out as a short, centred card (its back and the exercise are left-aligned)", () => {
  assert.equal(isShortCard("der Baum"), true, "a plain short card is still centred");
  assert.equal(isShortCard(`Füllen Sie die Tabelle aus.<span hidden data-yuzu="grid" data-v="1" data-p="eyJhIjoxfQ"></span>`), false);
  assert.equal(isShortCard(`Hören Sie zu.<span hidden data-yuzu-listen='e30'></span>`), false, "the older data-yuzu-<kind> forms count");
  assert.equal(isShortCard(`<span data-yuzu-nosay>Kapitel</span> der Baum`), true, "markup such as data-yuzu-nosay is not an exercise");
  assert.equal(isShortCard(`der Baum<span hidden data-yuzu="accept" data-p="e30"></span>`), true, "more right answers are not an exercise");
  assert.equal(carriesExercise(`<p data-yuzu-say="x" data-yuzu-if="a">Hallo</p>`), false);
});

test("a row's one-line title: a space where one element ends and the next begins; a word with markup inside stays whole", () => {
  const t = (f: string) => noteTitle({ id: "x", ntid: "t", guid: "x", fields: [f], tags: [], created: 1, modified: 1 } as Note);
  assert.equal(t(`<div><span style='display:block'></span><span style='display:flex'><span>DIKTAT</span><span>Kapitel 01b · Das Köhlerfeuer</span></span></div>Through the smoke`), "DIKTAT Kapitel 01b · Das Köhlerfeuer Through the smoke");
  assert.equal(t(`Kranken<b>haus</b> und d<u>em</u> Arzt`), "Krankenhaus und dem Arzt");
  assert.equal(t(`eins<br>zwei<p>drei</p>vier`), "eins zwei drei vier");
  assert.equal(t(`Das {{c1::Herz}} schlägt.`), "Das Herz schlägt.");
  assert.equal(t(`  <div> </div> `), "(empty)");
});
