// 2.2.1: what the card lint over the whole Mephisto deck (v8 chain, 17,253 real cards) and the 400-line soak turned up, each
// with the smallest card that shows it. The lint and the soak themselves are /tmp/cards221/lint.ts and
// /home/claude/harness/soak.mts (not part of the repo).
import { test } from "node:test";
import assert from "node:assert/strict";
import { htmlText } from "../src/lib/htmltext.ts";
import { lineText } from "../src/lib/line.ts";
import { expectedAnswer, checkTyped } from "../src/lib/typed.ts";
import { envelope } from "../src/lib/engine/payload.ts";
import { wordDiff, fixOk, rewriteDiff, rewriteGrade, strictAsk, gradeFrom, toDrill } from "../src/lib/engine/drills.ts";

const BASIC = { id: "yuzu-basic", kind: "standard", fields: ["Front", "Back", "Image", "Source"], templates: [{ name: "Card", qfmt: "{{Front}}", afmt: "{{FrontSide}}<hr id=answer>{{Back}}" }], css: "" } as any;
const MATCH = { id: "yuzu-match", kind: "standard", fields: ["Prompt", "Pairs", "Image", "Source", "Explanation"], templates: [], css: "" } as any;
const note = (...fields: string[]) => ({ id: "n", ntid: "yuzu-basic", fields: [...fields, "", "", ""].slice(0, 4), tags: [] } as any);
const DE = { lang: "de-DE" };

// ---- the line: read aloud (L, the Read button, listening cards, dictation) and shown as "Before" above the next card
test("the line leaves out what the sentence speakers never read: a translation, an eyebrow, small print", () => {
  // 8,761 of the deck's 16,646 notes had their English read out by the German voice (and shown in the "Before" strip)
  const mcqFront = "<div class='eyebrow'>✠ Kapitel 1</div><p>Warum sagen Sie am Feuer Ihren Namen nicht?</p><p class='en' lang='en'>Why don’t you say your name at the fire?</p>";
  assert.equal(lineText(note(mcqFront, "Antwort"), BASIC, DE), "Warum sagen Sie am Feuer Ihren Namen nicht?");
  assert.equal(lineText(note("<p>Vier Männer am Feuer.</p><span lang=\"en-GB\">Four men at the fire.</span><small>p. 3</small>", "x"), BASIC, DE), "Vier Männer am Feuer.");
  assert.equal(lineText(note("<p lang='de'>Guten Abend.</p><p lang='ar'>مساء الخير</p>", "x"), BASIC, DE), "Guten Abend.", "any other language, and the deck's own lang attribute stays");
  // with no language known nothing changes (a medical deck's small print and its class names are its own business)
  assert.equal(lineText(note("<p>Hyperkalaemia</p><small>ECG first</small><p class='en'>peaked T</p>", "x"), BASIC), "Hyperkalaemia ECG first peaked T");
  // an English deck keeps its English
  assert.equal(lineText(note("<p class='en' lang='en'>Good evening.</p><p lang='de'>Guten Abend.</p>", "x"), BASIC, { lang: "en-GB" }), "Good evening.");
});

test("a label line that opens the text is not part of the line; the same shape further in is kept", () => {
  assert.equal(htmlText("<div>✠ Grammatik · A2 · Fälle trainieren · Erklärung</div><p>Der Hund bellt.</p>", { skipLabels: true, lang: "de" }), "Der Hund bellt.");
  assert.equal(htmlText("<p>Zählen Sie:</p><p>drei · dreizehn · vier · vierzehn</p>", { skipLabels: true, lang: "de" }), "Zählen Sie: drei · dreizehn · vier · vierzehn", "an answer written with dots is not a label");
  assert.equal(htmlText("<div>Mephisto · Wörter · B1</div>", { skipLabels: true, lang: "de" }), "Mephisto · Wörter · B1", "a card that is nothing but a label keeps it");
  assert.equal(htmlText("<div>A · B · C</div><p>Text</p>", { skipLabels: true }), "A · B · C Text", "only when the language is known (as before 2.2.1)");
  assert.equal(htmlText("<div>A · B · C</div><p class='en'>Text</p>"), "A · B · C Text", "plain htmlText is untouched");
});

test("a field that is all translation has no line; a front that is only a heading hands over to the back", () => {
  // 180 match cards have an English-only prompt: nothing is read in the German voice (it used to read the English)
  assert.equal(lineText({ fields: ["<p class='en' lang='en'>Match each word to its meaning.</p>", "der Hund || dog<br>die Katze || cat", "", "", ""] } as any, MATCH, DE), "");
  // 48 rewrite cards had no line at all: the whole front is a heading marked data-yuzu-nosay, and the back has no small German word in it
  const heading = "<div data-yuzu-nosay>↻ Umformen · A1</div>";
  assert.equal(lineText(note(heading, "<p>Seit wann haben Sie Fieber?</p>"), BASIC, DE), "Seit wann haben Sie Fieber?");
  assert.equal(lineText(note("<p class='en' lang='en'>the dog</p>", "<p>Hund</p>"), BASIC, DE), "Hund", "an English front, a one-word German back");
});

test("a drill's line is its own sentence, not the instruction on the card", () => {
  const front = "<p lang='en' class='en'>The oldest of the men calls out to you. Write what he says.</p><p>Hören Sie zu und schreiben Sie den Satz.</p>";
  const d = (kind: any, data: unknown) => note(front + envelope(kind, data), "<p>Rückseite</p>");
  assert.equal(lineText(d("dictate", { text: "Guten Abend. Setzen Sie sich ans Feuer.", lang: "de-DE" }), BASIC, DE), "Guten Abend. Setzen Sie sich ans Feuer.");
  assert.equal(lineText(d("say", { text: "Guten Abend. Ich bin Arzt." }), BASIC, DE), "Guten Abend. Ich bin Arzt.");
  assert.equal(lineText(d("transform", { src: "Sie haben seit drei Tagen Fieber.", task: "Fragen Sie nach „seit drei Tagen“.", answers: ["Seit wann haben Sie Fieber?", "Wie lange haben Sie schon Fieber?"] }), BASIC, DE), "Seit wann haben Sie Fieber?", "the first right rewrite, not all seven run together");
  // find the mistake: the text with each mistake put right ("#2" is the second place of a word)
  const hunt = { text: "Frau Nowak, haben sie Schmerzen? Ihr Buls ist sehr schnell, sagen sie.", errors: [{ at: "sie", fix: ["Sie"] }, { at: "Buls", fix: ["Puls"] }, { at: "sie#2", fix: ["Sie"] }] };
  assert.equal(lineText(d("hunt", hunt), BASIC, DE), "Frau Nowak, haben Sie Schmerzen? Ihr Puls ist sehr schnell, sagen Sie.");
  assert.equal(lineText(d("hunt", { text: "Die Suppe ist heiß.", errors: [] }), BASIC, DE), "Die Suppe ist heiß.", "nothing wrong in it: the text itself");
  // the kinds with no one sentence keep the card's own line
  assert.equal(lineText(d("grid", { cols: ["ich"], rows: ["sein"], cells: [["bin"]] }), BASIC, DE), "Hören Sie zu und schreiben Sie den Satz.");
  assert.equal(lineText(d("dictate", { text: 42 }), BASIC, DE), "Hören Sie zu und schreiben Sie den Satz.", "broken data falls back to the card");
});

test("a pick-one question with one blank: its line is the sentence with the right option in it", () => {
  const MCQ = { id: "yuzu-mcq", kind: "standard", fields: ["Question", "Options", "Image", "Source", "Explanation"], templates: [], css: "" } as any;
  const q = (front: string, options: string) => ({ fields: [front, options, "", "", ""] } as any);
  assert.equal(lineText(q("<p>Im Herbst werden die ___ kürzer.</p><p class='en' lang='en'>In autumn the days get shorter.</p>", "Tag\n*Tage || Plural: die Tage\nTagen"), MCQ, DE), "Im Herbst werden die Tage kürzer.");
  assert.equal(lineText(q("Ich trinke [...] Kaffee.", "*– || no article\neinen\nder"), MCQ, DE), "Ich trinke Kaffee.", "a right option that is only a dash: the blank just goes");
  assert.equal(lineText(q("Er ___ , dass sie ___ .", "*sagt … kommt\nsagen … kommen"), MCQ, DE), "Er ___, dass sie ___ .".replace("___,", "___ ,"), "two blanks: left as written");
  assert.equal(lineText(q("Was passt? ___", "*a\n*b"), MCQ, DE), "Was passt? ___", "a story choice (every option right): left as written");
  assert.equal(lineText(q("Welches Wort passt?", "*Hund\nKatze"), MCQ, DE), "Welches Wort passt?", "no blank: the question itself");
  // 2,121 of the deck's 10,134 questions had their Options field as the line: a front with no small German word in it, options with one
  assert.equal(lineText(q("<p>Was finden Sie bei Frau Schwerdtlein?</p>", "*Der Puls stolpert manchmal. || Irregular at times.\nDas Herz ist gesund. || No."), MCQ, DE), "Was finden Sie bei Frau Schwerdtlein?");
  assert.equal(lineText(q("<p>Was finden Sie bei Frau Schwerdtlein?</p>", "*Der Puls stolpert manchmal. || Irregular at times.\nDas Herz ist gesund. || No."), MCQ), "Was finden Sie bei Frau Schwerdtlein?", "with no language too");
});

test("a word card whose article carries a note: die (Pl.) is die", () => {
  const VOCAB = { id: "yuzu-vocab", kind: "standard", fields: ["Word", "Article", "Meaning", "Example"], templates: [{ name: "a", qfmt: "{{Word}}", afmt: "{{Meaning}}" }, { name: "b", qfmt: "{{Meaning}}", afmt: "{{Article}} {{Word}}" }], css: "" } as any;
  const n = { fields: ["Kenntnisse", "die (Pl.)", "knowledge", "Ihre Kenntnisse sind gut."] } as any;
  const e = expectedAnswer(VOCAB, n, 1)!;
  assert.deepEqual(checkTyped("die Kenntnisse", e), { ok: true }, "9 plural-only words: it said “wrong article — it's die (Pl.)”");
  assert.deepEqual(checkTyped("Kenntnisse", e), { ok: true });
  assert.equal((checkTyped("der Kenntnisse", e) as any).near, "wrong article — it's die");
  assert.equal(e.shown, "die (Pl.) Kenntnisse", "the card still shows it as written");
  assert.equal(lineText(n, VOCAB, { lang: "de", example: true }), "die Kenntnisse. Ihre Kenntnisse sind gut.", "and it is read without the note");
  assert.equal(lineText({ fields: ["ausziehen", "", "to take off", "<p>Ich ziehe die Jacke aus.</p><p class='en' lang='en'>I'm taking off my jacket.</p>"] } as any, VOCAB, { lang: "de-DE", example: true }), "ausziehen. Ich ziehe die Jacke aus.", "the example without its translation");
  const plain = expectedAnswer(VOCAB, { fields: ["Hund", "der", "dog", ""] } as any, 1)!; assert.deepEqual(plain.accept, ["der Hund", "Hund"], "an ordinary word: as before");
});

// ---- drills that let a wrong answer pass
test("dictation: a focus entry of several words counts for each of its words", () => {
  // 77 dictations name a phrase ("seit wann"): as one string it matched no word, so the focus never counted
  const want = "Wo tut es weh, und seit wann, Herr Doktor?";
  assert.equal(wordDiff("Wo tut es weh, und seid wann, Herr Doktor?", want, ["seit wann"]).misses, 2, "the slip is on a focus word: it counts double");
  assert.equal(wordDiff("Wo tut es weh, und seid wann, Herr Doktor?", want, []).misses, 1);
  assert.equal(wordDiff(want, want, ["seit wann", "weh"]).misses, 0);
  assert.ok(wordDiff(want, want, ["seit wann"]).parts.filter((p) => p.focus).map((p) => p.want).join(" ") === "seit wann");
});

test("find the mistake: the wrong word typed again is never its own fix", () => {
  // 22 mistakes in 13 drills are a capital letter (sie → Sie, abend → Abend): the typed-answer check ignores capitals, so "sie" passed
  assert.equal(fixOk("sie", ["Sie"], "sie"), false);
  assert.equal(fixOk("Sie", ["Sie"], "sie"), true);
  assert.equal(fixOk("SIE", ["Sie"], "sie"), false, "where the capital is the point, it has to be typed as written");
  assert.equal(fixOk("deutscher", ["deutscher"], "Deutscher"), true);
  assert.equal(fixOk("fuer", ["für"], "fuer"), false, "ae / ue for an umlaut is forgiven elsewhere, not when it is the mistake");
  assert.equal(fixOk("für", ["für"], "fuer"), true);
  // any other mistake is checked as before: capitals and ue for ü forgiven
  assert.equal(fixOk("puls", ["Puls"], "Buls"), true);
  assert.equal(fixOk("Buls", ["Puls"], "Buls"), false);
  assert.equal(fixOk("fuer", ["für"], "vor"), true);
  assert.equal(fixOk("Puls", ["Puls"], "Buls#2"), true, "a place marker on the word is not part of it");
  assert.equal(fixOk("Sie", ["Sie"]), true, "without the wrong word: as before");
});

test("rewrite: a commas, capitals or spelling task is checked on just that, and the sentence typed back unchanged is never right", () => {
  const src = "Wenn Sie Fragen haben rufen Sie mich an damit wir alles klären können."; const ans = ["Wenn Sie Fragen haben, rufen Sie mich an, damit wir alles klären können."];
  assert.deepEqual(strictAsk(src, ans), { words: false, marks: true });
  assert.equal(rewriteGrade(rewriteDiff(src, src, ans)), 1, "the sentence as it was given used to earn Easy");
  assert.equal(rewriteDiff(src, src, ans).same, true);
  const right = rewriteDiff(ans[0], src, ans); assert.equal(rewriteGrade(right), 4); assert.equal(right.misses, 0);
  assert.equal(rewriteGrade(rewriteDiff("Wenn Sie Fragen haben, rufen Sie mich an damit wir alles klären können", src, ans)), 3, "one of the two commas (and no full stop: the last mark is not asked for)");
  assert.equal(rewriteDiff("Wenn Sie Fragen haben, rufen Sie mich an damit wir alles klären können", src, ans).misses > 0, true, "not counted as right");
  // numbers written out: the word check takes 3 for drei
  const n = rewriteDiff("3 · 13 · 4 · 14", "3 · 13 · 4 · 14", ["drei · dreizehn · vier · vierzehn"]); assert.equal(rewriteGrade(n), 1);
  assert.equal(rewriteGrade(rewriteDiff("drei, dreizehn, vier, vierzehn", "3 · 13 · 4 · 14", ["drei · dreizehn · vier · vierzehn"])), 4, "the marks are not what was asked for there");
  // capitals and ß
  assert.deepEqual(strictAsk("die strasse ist nass.", ["Die Straße ist nass."]), { words: true, marks: false });
  assert.equal(rewriteGrade(rewriteDiff("Die Straße ist nass", "die strasse ist nass.", ["Die Straße ist nass."])), 4);
  assert.equal(rewriteGrade(rewriteDiff("Die Strasse ist nass.", "die strasse ist nass.", ["Die Straße ist nass."])), 3, "the capital put right, the ß not");
  // the usual rewrite is marked word by word as before, except that the unchanged sentence no longer earns Good
  assert.equal(strictAsk("Ich habe Hunger.", ["Ich habe keinen Hunger."]), null);
  assert.equal(rewriteGrade(rewriteDiff("Ich habe Hunger.", "Ich habe Hunger.", ["Ich habe keinen Hunger."])), 1, "39 rewrites gave Good for the sentence typed back (one word of four missing)");
  assert.equal(rewriteGrade(rewriteDiff("ich habe keinen hunger", "Ich habe Hunger.", ["Ich habe keinen Hunger."])), gradeFrom(0.5, 4));
  assert.equal(rewriteGrade(rewriteDiff("Ich habe kein Hunger.", "Ich habe Hunger.", ["Ich habe keinen Hunger."])), 3);
  // a capitals task whose answer is the same letters: the right answer is not taken for "unchanged"
  assert.equal(rewriteGrade(rewriteDiff("Der Patient hat Fieber.", "der patient hat fieber.", ["Der Patient hat Fieber."])), 4);
  assert.equal(rewriteGrade(rewriteDiff("der patient hat fieber.", "der patient hat fieber.", ["Der Patient hat Fieber."])), 1);
  // a right answer that does change the words still counts when the first answer is a commas-only one
  assert.equal(rewriteGrade(rewriteDiff("Rufen Sie mich an, wenn Sie Fragen haben.", "Wenn Sie Fragen haben rufen Sie mich an.", ["Wenn Sie Fragen haben, rufen Sie mich an.", "Rufen Sie mich an, wenn Sie Fragen haben."])), 4);
});

test("the deck's drills still read as before (nothing in the payload format changed)", () => {
  const d = toDrill("dictate", { text: "Wo tut es weh, und seit wann?", focus: ["seit wann"], lang: "de-DE" });
  assert.ok(d && d.kind === "dictate" && d.d.focus[0] === "seit wann", "a focus phrase is kept as written");
});
