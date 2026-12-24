// 2.15: the story switch. Which notes of a deck are its story (two tags), how a deck without the tags is read, and that the
// switch is carried by the pause alone. The store's side is played in the app's own check; here: the marks and the code's shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { STORY_TAG, CHECK_TAG, markedPart, guessedPart, secondLevel } from "../src/lib/storymode.ts";
import { cleanDeckOpts } from "../src/lib/deckopts.ts";

const src = (f: string) => fs.readFileSync(path.join(import.meta.dirname, "..", "src", f), "utf8");
const opts = (list: [string, boolean][]) => list.map(([text, correct]) => (correct ? "*" : "") + text).join("\n");

test("the two tags mark a note, whatever their case, and the story mark wins", () => {
  assert.equal(STORY_TAG, "yuzu::story"); assert.equal(CHECK_TAG, "yuzu::story-check");
  assert.equal(markedPart(["a", "yuzu::story"]), "story");
  assert.equal(markedPart(["Yuzu::Story-Check"]), "check");
  assert.equal(markedPart(["yuzu::story-check", "YUZU::STORY"]), "story");
  assert.equal(markedPart([]), null);
  assert.equal(markedPart(["yuzu::storyboard", "story", "my::yuzu::story"]), null, "only the exact tag counts");
});

test("a deck without the tags is read by what its cards carry", () => {
  const n = (over: Partial<{ tags: string[]; fields: string[]; read: unknown }>) => ({ tags: [], fields: ["Vorne", "Hinten"], ...over });
  assert.equal(guessedPart(n({ read: "once" }), false), "story", "a page that is read once");
  assert.equal(guessedPart(n({ tags: ["tale::v9::page"] }), false), "story");
  assert.equal(guessedPart(n({ tags: ["tale::v9::title"] }), false), "story");
  assert.equal(guessedPart(n({ tags: ["tale::v9::choice"] }), true), "story");
  assert.equal(guessedPart(n({ tags: ["tale::v9::check"] }), true), "check", "a question about the plot");
  assert.equal(guessedPart(n({ fields: ['<span data-yuzu-set="door=open"></span>Vorne', "Hinten"] }), false), "story", "a card that sets a story flag");
  assert.equal(guessedPart(n({ fields: ['<p data-yuzu-if="door=open">Vorne</p>', "Hinten"] }), false), "story", "a card that asks a story flag");
  assert.equal(guessedPart(n({ fields: ["Gehen Sie hinein?", opts([["Ja", true], ["Nein", true]])] }), true), "story", "every option right: a decision");
  assert.equal(guessedPart(n({ fields: ["Wie ist der Wald?", opts([["still", true], ["laut", false]])] }), true), null, "a real question is learning");
  assert.equal(guessedPart(n({ fields: ["Eine Option", opts([["Ja", true]])] }), true), null, "one option is no decision");
  assert.equal(guessedPart(n({ tags: ["tale::v9::line", "tale::v9::dictate", "pagewise"] }), false), null, "gap lines and drills are learning");
  assert.equal(guessedPart(n({ fields: ["Frage", ""] }), true), null, "an empty option list is left alone");
});

test("the deck a switch belongs to, when nothing else says, is the second level of the path", () => {
  assert.equal(secondLevel("Medicine::Ember::Ward::Night"), "Medicine::Ember");
  assert.equal(secondLevel("Solo"), "Solo");
});

test("the switch's own keys ride along in a deck's options through cleaning and sync", () => {
  const c = (cleanDeckOpts({ "German::Tale": { storyMode: "learning", storyAsked: true, storyKept: ["a", "b"], playInOrder: true } }) as any)["German::Tale"];
  assert.equal(c.storyMode, "learning"); assert.equal(c.storyAsked, true); assert.deepEqual(c.storyKept, ["a", "b"]); assert.equal(c.playInOrder, true);
});

test("the switch only pauses and un-pauses: it never answers, re-dates or deletes a card", () => {
  const s = src("lib/store.ts"); const a = s.indexOf("async setStoryMode("); const b = s.indexOf("storyCards(", a);
  assert.ok(a > 0 && b > a, "the switch is in the store");
  const body = s.slice(a, b);
  assert.match(body, /suspended: true/); assert.match(body, /suspended: false/);
  assert.ok(!/\.answer\(|\.due\b|stability|difficulty|deleteCards|deleteNotes|reschedule|forget\(/.test(body), "nothing but the pause is touched");
});

test("Read the story is a practice run, and a card is told when animations are off", () => {
  const app = src("ui/App.tsx"); const i = app.indexOf("const onStory = "); assert.ok(i > 0);
  assert.match(app.slice(i, i + 900), /practice: true, story: true/);
  const study = src("ui/Study.tsx");
  assert.match(study, /yz-still/); assert.match(study, /export const stillCards/);
});
