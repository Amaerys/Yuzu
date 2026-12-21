// 2.2: the study-screen features (Later, the A1 to C1 bar, Stop at the end of a chapter). The pure parts are tested here;
// the screen itself is driven in a simulated DOM by /home/claude/harness/later.mts (not part of the repo).
import { test } from "node:test";
import assert from "node:assert/strict";
import { levelIndex, buildLevels, levelBarAt, levelsOf, LEVELS } from "../src/lib/levels.ts";
import { cleanDeckOpts, resolveOpts, OPT_KEYS } from "../src/lib/deckopts.ts";

test("a line's level comes from a tag's last part, else from a deck named like a level", () => {
  assert.equal(levelIndex(["mephisto::stufe::A1"], "German::Mephisto::Geschichte"), 0);
  assert.equal(levelIndex(["x", "mephisto::level::b2"], undefined), 3);
  assert.equal(levelIndex(["C1"], undefined), 4);
  assert.equal(levelIndex(["mephisto::v5::page"], "German::Mephisto::Grammatik::A2::03 Dativ"), 1, "the deck path is the fallback");
  assert.equal(levelIndex(["mephisto::stufe::B1"], "German::Mephisto::Grammatik::A2"), 2, "a tag wins over the path");
  assert.equal(levelIndex(["a1b", "Teil A1 extra", "auto::System::Renal"], "German::A1x::Words"), -1, "only an exact last part or deck name counts");
  assert.equal(levelIndex(undefined, undefined), -1);
});

test("a note with two level tags: the sequence's stufe tag decides, then a level tag, then any other, then the deck", () => {
  // real Mephisto notes carry an older "…::level::A2" beside "…::stufe::B1"; the first tag found used to win (one line in ten on the wrong level)
  assert.equal(levelIndex(["mephisto::level::A2", "mephisto::v5::drill", "mephisto::stufe::B1"], "German::Mephisto::Grammatik::A2"), 2);
  assert.equal(levelIndex(["mephisto::stufe::b1", "mephisto::level::A2"], undefined), 2);
  assert.equal(levelIndex(["Stufe::C1", "level::A1"], undefined), 4, "the kind is matched whatever its case, with or without a prefix");
  assert.equal(levelIndex(["topic::B2", "mephisto::level::A2"], undefined), 1, "a level tag before any other tag that ends in a level");
  assert.equal(levelIndex(["topic::B2", "A1"], "German::C1"), 3, "any other tag (the first of them) before the deck path");
  assert.equal(levelIndex(["mephisto::stufe::x9", "mephisto::level::A2"], undefined), 1, "a stufe tag that names no level is passed over");
  const tags = [["k::level::A1", "k::stufe::A1"], ["k::level::A1", "k::stufe::A2"], ["k::level::A1", "k::stufe::A2"]];
  const m = buildLevels(3, (i) => tags[i], () => undefined)!; assert.deepEqual([...m.at], [0, 1, 1]); assert.deepEqual(m.counts.slice(0, 2), [1, 2]);
});

test("the bar: each level as wide as its share, filled up to the current line; unlabelled lines go with the level before", () => {
  // 10 lines: 2 unlabelled (count as A1, the first level named), 2 A1, 3 A2, 1 unlabelled (A2), 2 B1
  const tags = [[], [], ["k::A1"], ["k::A1"], ["k::A2"], ["k::a2"], ["k::A2"], ["other"], ["k::B1"], ["k::B1"]];
  const m = buildLevels(tags.length, (i) => tags[i], () => "Deck")!;
  assert.deepEqual(m.present.map((i) => LEVELS[i]), ["A1", "A2", "B1"]); assert.deepEqual(m.counts.slice(0, 3), [4, 4, 2]);
  const at0 = levelBarAt(m, 0)!; assert.equal(at0.level, "A1"); assert.deepEqual(at0.parts.map((p) => [p.level, p.share, p.done, p.current]), [["A1", 0.4, 0.25, true], ["A2", 0.4, 0, false], ["B1", 0.2, 0, false]]);
  const at5 = levelBarAt(m, 5)!; assert.equal(at5.level, "A2"); assert.deepEqual(at5.parts.map((p) => p.done), [1, 0.5, 0]); assert.equal(at5.percent, 60);
  assert.equal(at5.label, "Level A2, 60% of the way through A1 to B1");
  const at7 = levelBarAt(m, 7)!; assert.equal(at7.level, "A2", "a line without a level belongs to the one before"); assert.equal(at7.parts[1].done, 1);
  const last = levelBarAt(m, 9)!; assert.deepEqual(last.parts.map((p) => p.done), [1, 1, 1]); assert.equal(last.percent, 100);
  assert.equal(levelBarAt(m, 10), null); assert.equal(levelBarAt(m, -1), null);
});

test("no bar with fewer than two levels; a sequence that jumps back still fills each level by its own lines", () => {
  assert.equal(buildLevels(3, () => ["x::A1"], () => "D"), null);
  assert.equal(buildLevels(3, () => [], () => "Plain::Deck"), null);
  assert.equal(buildLevels(0, () => [], () => ""), null);
  const lv = ["A1", "A2", "A1", "A2"]; const m = buildLevels(4, (i) => ["t::" + lv[i]], () => "")!;
  assert.deepEqual(levelBarAt(m, 2)!.parts.map((p) => p.done), [1, 0]); // the second A1 line: A1 is done, A2 (later in the scale) not shown as done
  assert.deepEqual(levelBarAt(m, 3)!.parts.map((p) => p.done), [1, 1]);
});

test("a sequence of 80,000 lines is read once and kept with its order object", () => {
  const n = 80000; const nids = Array.from({ length: n }, (_, i) => "n" + i); const deck = new Map(nids.map((id) => [id, "G::M"]));
  const lv = ["A1", "A2", "B1", "B2", "C1"]; let asked = 0;
  const noteOf = (id: string) => { asked++; return { tags: ["m::stufe::" + lv[Math.min(4, Math.floor((Number(id.slice(1)) / n) * 5))]] } as any; };
  const order = { nids, deck }; const t0 = performance.now(); const m = levelsOf(order, noteOf)!; const ms = performance.now() - t0;
  assert.equal(asked, n); assert.ok(ms < 1500, `built in ${Math.round(ms)} ms`);
  for (let i = 0; i < 1000; i++) levelBarAt(levelsOf(order, noteOf)!, (i * 79) % n);
  assert.equal(asked, n, "nothing is read again for the next cards");
  assert.equal(levelBarAt(m, 40000)!.level, "B1"); assert.equal(levelBarAt(m, 40000)!.percent, 50);
  assert.notEqual(levelsOf({ nids, deck }, noteOf), null); assert.equal(asked, 2 * n, "a new order object (the deck changed) is read afresh");
});

test("Stop at the end of a chapter is a deck option like the others: kept when cleaned, inherited, and a deck inside can turn it off", () => {
  assert.ok((OPT_KEYS as readonly string[]).includes("stopAtChapter"));
  const map = cleanDeckOpts({ "German::Mephisto": { playInOrder: true, stopAtChapter: true }, "German::Mephisto::Medizin": { stopAtChapter: false }, "X": { stopAtChapter: "yes" } });
  assert.deepEqual(map["German::Mephisto"], { playInOrder: true, stopAtChapter: true }); assert.deepEqual(map["X"], {}, "anything but true/false is dropped");
  const story = resolveOpts(map, "German::Mephisto::Geschichte::Reich I::Kapitel 02"); assert.equal(story.opts.stopAtChapter, true); assert.equal(story.at.stopAtChapter, "German::Mephisto");
  assert.equal(resolveOpts(map, "German::Mephisto::Medizin::Kardio").opts.stopAtChapter, false);
  assert.equal(resolveOpts(cleanDeckOpts({ "German::Mephisto": { playInOrder: true } }), "German::Mephisto::Geschichte").opts.stopAtChapter, undefined, "off unless set: older decks play as before");
});
