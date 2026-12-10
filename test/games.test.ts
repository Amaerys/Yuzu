// 1.14 game cards: build the sentence, match pairs, two-option order, the three doors, the run counter, and packs that carry them.
import test from "node:test"; import assert from "node:assert/strict";
import { sentenceTiles, orderRight, orderAnswers, orderDecoys, parsePairs, pairsFromPack, pairsValid, formatPairs, duelOrder, genderOf, bumpStat, isGameType, ORDER_ID, MATCH_ID } from "../src/lib/games";
import { parsePack } from "../src/import/pack";

test("a sentence becomes tiles without its closing mark", () => {
  assert.deepEqual(sentenceTiles("Morgen muss ich früh aufstehen."), ["Morgen", "muss", "ich", "früh", "aufstehen"]);
  assert.deepEqual(sentenceTiles("Wo wohnen Sie jetzt?"), ["Wo", "wohnen", "Sie", "jetzt"]);
  assert.deepEqual(sentenceTiles("Wenn es regnet, bleibe ich zu Hause."), ["Wenn", "es", "regnet,", "bleibe", "ich", "zu", "Hause"]);
});
test("a built row is right only in an accepted order; capitals do not count", () => {
  const a = orderAnswers("Morgen muss ich früh aufstehen.<br>Ich muss morgen früh aufstehen.");
  assert.equal(a.length, 2);
  assert.ok(orderRight(["Morgen", "muss", "ich", "früh", "aufstehen"], a));
  assert.ok(orderRight(["ich", "muss", "Morgen", "früh", "aufstehen"], a));
  assert.ok(!orderRight(["Morgen", "ich", "muss", "früh", "aufstehen"], a));
  assert.ok(!orderRight(["Morgen", "muss", "ich", "früh"], a));
  assert.ok(!orderRight([], a));
});
test("decoys and pairs parse; pairs need 2 to 8 and no repeats", () => {
  assert.deepEqual(orderDecoys("hat | gegangen |  "), ["hat", "gegangen"]);
  const p = parsePairs("die Masern || die Morbilli<br>die Röteln || die Rubella");
  assert.deepEqual(p, [{ left: "die Masern", right: "die Morbilli" }, { left: "die Röteln", right: "die Rubella" }]);
  assert.deepEqual(parsePairs(formatPairs(p)), p);
  assert.ok(pairsValid(p)); assert.ok(!pairsValid(p.slice(0, 1))); assert.ok(!pairsValid([...p, { left: "die Masern", right: "x" }]));
  assert.deepEqual(pairsFromPack([["a", "b"], { left: "c", right: "d" }, ["", "e"], 5]), [{ left: "a", right: "b" }, { left: "c", right: "d" }]);
});
test("two options: the yes side goes right; three or more are left alone", () => {
  const o = [{ text: "Wahr" }, { text: "Gelogen" }];
  assert.deepEqual(duelOrder([o[0], o[1]], o).map((x) => x.text), ["Gelogen", "Wahr"]);
  assert.deepEqual(duelOrder([o[1], o[0]], o).map((x) => x.text), ["Gelogen", "Wahr"]);
  const plain = [{ text: "dem" }, { text: "den" }]; assert.deepEqual(duelOrder([plain[1], plain[0]], plain).map((x) => x.text), ["dem", "den"]);
  const three = [{ text: "a" }, { text: "b" }, { text: "c" }]; assert.equal(duelOrder(three, three), three);
});
test("der, die, das are recognised only as the whole option", () => {
  assert.equal(genderOf(" Der "), "der"); assert.equal(genderOf("das"), "das"); assert.equal(genderOf("der Arzt"), null); assert.equal(genderOf("dem"), null);
});
test("the run counter grows on right answers, resets on a wrong one, keeps the best", () => {
  let s = bumpStat(undefined, true); s = bumpStat(s, true); s = bumpStat(s, true); assert.deepEqual(s, { run: 3, best: 3, right: 3, seen: 3 });
  s = bumpStat(s, false); assert.deepEqual(s, { run: 0, best: 3, right: 3, seen: 4 }); s = bumpStat(s, true); assert.equal(s.best, 3); assert.equal(s.run, 1);
});
test("game types", () => { assert.ok(isGameType("yuzu-mcq") && isGameType(ORDER_ID) && isGameType(MATCH_ID)); assert.ok(!isGameType("yuzu-cloze") && !isGameType(undefined)); });
test("a pack carries sentence and pairs cards; bad ones are refused with a reason", () => {
  const r = parsePack({ yuzu_pack: 1, id: "g", name: "G", category: "Games", cards: [
    { id: "o1", type: "order", question: "Tomorrow I have to get up early.", sentence: ["Morgen muss ich früh aufstehen.", "Ich muss morgen früh aufstehen."], decoys: ["habe"], explanation: "Verb second." },
    { id: "m1", type: "match", question: "Patient and letter", pairs: [["die Masern", "die Morbilli"], ["die Röteln", "die Rubella"], ["die Windpocken", "die Varizellen"]] },
    { id: "o2", type: "order", question: "One word", sentence: "Ja." },
    { id: "m2", type: "match", question: "Too few", pairs: [["a", "b"]] },
    { id: "m3", type: "match", question: "Repeat", pairs: [["a", "b"], ["a", "c"]] },
  ] } as any, []);
  assert.equal(r.notes.length, 2); assert.deepEqual(r.invalid.map((x) => x.reason), ["orderAnswer", "matchPairs", "matchPairs"]);
  const o = r.notes.find((n) => n.ntid === ORDER_ID)!; assert.equal(o.fields[1], "Morgen muss ich früh aufstehen.<br>Ich muss morgen früh aufstehen."); assert.equal(o.fields[5], "habe"); assert.equal(o.fields[4], "Verb second.");
  const m = r.notes.find((n) => n.ntid === MATCH_ID)!; assert.equal(parsePairs(m.fields[1]).length, 3);
  assert.ok(r.notetypes.some((n) => n.id === ORDER_ID) && r.notetypes.some((n) => n.id === MATCH_ID));
});
