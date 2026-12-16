// 1.16: the ending tracker, voice order, verb forms and who's who.
import test from "node:test"; import assert from "node:assert/strict";
import { findSlips, slipLabel } from "../src/lib/endings.ts";
import { voiceScore } from "../src/lib/voices.ts";
import { formsLine, infinitiveOf, drilledForms } from "../src/lib/forms.ts";
import { whoIsWho } from "../src/lib/whoswho.ts";

test("slips: articles and short endings only, word for word", () => {
  assert.deepEqual(findSlips("Ich gebe dem Mann den Brief", "Ich gebe dem Mann den Brief"), []);
  assert.deepEqual(findSlips("Ich sehe dem Hund", "Ich sehe den Hund"), [{ want: "den", got: "dem" }]);
  assert.deepEqual(findSlips("mit einem kleinen Kind", "mit einem kleinem Kind").map((s) => slipLabel(s.want, s.got)), ["-en → -em"]);
  assert.deepEqual(findSlips("Ich sehe einen Katze", "Ich sehe eine Katze").map((s) => slipLabel(s.want, s.got)), ["einen → eine"]);
  assert.deepEqual(findSlips("Ich gehe nach Hause", "Ich fahre nach Hause"), [], "a different word is not an ending slip");
  assert.deepEqual(findSlips("Ich sehe den", "Ich sehe den Hund"), [], "different word counts are left alone");
});

test("voices: natural and online voices before robotic ones", () => {
  const v = (name: string, lang = "de-DE", localService = true) => ({ name, lang, localService, default: false, voiceURI: name }) as any;
  const list = [v("espeak-ng German", "de"), v("Google Deutsch", "de-DE", false), v("Microsoft Katja Online (Natural) - German (Germany)", "de-DE", false), v("Anna", "de-DE")];
  const sorted = list.slice().sort((a, b) => voiceScore(b) - voiceScore(a)).map((x) => x.name);
  assert.equal(sorted[sorted.length - 1], "espeak-ng German");
  assert.ok(sorted.indexOf("Microsoft Katja Online (Natural) - German (Germany)") < sorted.indexOf("Anna"));
  assert.ok(sorted.indexOf("Google Deutsch") < sorted.indexOf("Anna"));
});

test("verb forms: from the card's Formen line, and from drill cards", () => {
  const note = { id: "v", fields: ["abnehmen", "to take", "<small>Formen: nimmt ab · nahm ab · hat abgenommen · trennbar · jdm. (D) Blut abnehmen · Gegenteil: zunehmen<br>Ähnlich: sinken</small>"] } as any;
  assert.deepEqual(formsLine(note), ["nimmt ab", "nahm ab", "hat abgenommen"]);
  assert.equal(infinitiveOf({ nid: "v", word: "sich erinnern", meaning: "", deck: "", vocab: true }, "erinnert"), "erinnern");
  assert.equal(infinitiveOf({ nid: "h", word: "der Hund", meaning: "", deck: "", vocab: true }, "Hund"), null);
  assert.deepEqual(drilledForms([{ id: "1", fields: ["Er {{c1::geht}} heim. (gehen)"] }, { id: "2", fields: ["Wir {{c1::gingen::Präteritum}}. (gehen)"] }, { id: "3", fields: ["{{c1::kam}} (kommen)"] }] as any, "gehen"), ["geht", "gingen"]);
});

test("who's who: marked names first, then names that keep coming back, never articles' nouns or vocab words", () => {
  const lines = ["Mephisto hebt die Laterne.", "Faust folgt Mephisto in die Nacht.", "Die Laterne brennt in Prag.", "In Prag schläft die Stadt.", "Mephisto lacht. Faust schweigt.", "Prag ist still. Die Laterne erlischt.", "Faust ruft: <span data-yuzu-who=\"person\">Gretchen</span>!"]
    .map((t) => ({ deck: "M::Akt I", html: t, text: t.replace(/<[^>]+>/g, "") }));
  const who = whoIsWho(lines, (w) => w === "Stadt");
  const names = who.map((w) => w.name);
  assert.equal(who[0].name, "Gretchen"); assert.equal(who[0].kind, "person");
  for (const n of ["Mephisto", "Faust", "Prag"]) assert.ok(names.includes(n), n);
  assert.ok(!names.includes("Laterne"), "a noun after die is not a name");
  assert.ok(!names.includes("Stadt"));
  assert.equal(who.find((w) => w.name === "Mephisto")!.first.line, "Mephisto hebt die Laterne.");
});

test("sentence speakers: German lines only, one per sentence, gaps read as a pause", async () => {
  const { looksLike } = await import("../src/lib/saybuttons.ts");
  assert.ok(looksLike("Ich nehme Ihnen jetzt Blut ab.", "de-DE"));
  assert.ok(looksLike("der Hund", "de-DE"));
  assert.ok(!looksLike("I am going to take some blood from you now.", "de-DE"));
  assert.ok(!looksLike("to take (blood, a sample); to lose weight", "de-DE"));
});
