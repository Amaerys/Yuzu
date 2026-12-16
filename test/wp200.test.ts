// 2.0: more right answers, the drills' checks and grades, read-once pages and the story codex.
import test from "node:test"; import assert from "node:assert/strict";
import { toDrill, wordDiff, bestDiff, gradeFrom, huntTargets, fixOk, gridAsk, gridExpected, sequenceMisses, pairRounds, tokens } from "../src/lib/engine/drills.ts";
import { cleanAccept, acceptFor, acceptKeys } from "../src/lib/accept.ts";
import { cleanRead, readThrough } from "../src/lib/readonce.ts";
import { cleanCodex, codexView } from "../src/lib/codex.ts";
import { envelope, findPayloads, DRILL_KINDS } from "../src/lib/engine/payload.ts";
import { checkTyped } from "../src/lib/typed.ts";

test("accept: cleaned, keyed by card, and taken from the note, the envelope and the old attribute", () => {
  assert.deepEqual(cleanAccept({ C1: ["gerne", "gerne", 3], word: "der Notarzt", bogus: ["x"], meaning: [] }), { c1: ["gerne"], word: ["der Notarzt"] });
  assert.equal(cleanAccept([1]), undefined);
  assert.deepEqual(acceptKeys({ id: "x", kind: "cloze" } as any, 1), ["c2", "*"]);
  assert.deepEqual(acceptKeys({ id: "yuzu-vocab", kind: "standard" } as any, 0), ["meaning", "*"]);
  const note: any = { fields: ["Ich helfe Ihnen {{c1::gern}}." + envelope("accept", { c1: ["gerne!"], c2: ["nope"] }), 'x <span data-yuzu-accept="sehr gern"></span>'], accept: { c1: ["gern geschehen"] } };
  assert.deepEqual(acceptFor(note, { id: "c", kind: "cloze" } as any, 0), ["gern geschehen", "gerne!", "sehr gern"]);
  assert.ok(checkTyped("gerne", { shown: "gern", accept: ["gern", ...acceptFor(note, { id: "c", kind: "cloze" } as any, 0)] }).ok);
});

test("drills: every kind is known, and bad data falls back to an ordinary card", () => {
  for (const k of DRILL_KINDS) assert.equal(toDrill(k, null), null, k);
  assert.equal(toDrill("dictate", { text: "" }), null);
  assert.equal(toDrill("hunt", { text: "Ich bin hier.", errors: [{ at: "nicht", fix: ["x"] }] }), null, "an error naming a word the text lacks");
  assert.equal(toDrill("grid", { cols: ["a"], rows: ["x", "y"], cells: [["1"]] }), null, "rows and cells must agree");
  const p = findPayloads([envelope("transform", { src: "Ich gehe.", answers: ["Ich bin gegangen."] })]); assert.equal(p[0].kind, "transform");
  assert.equal(toDrill("dictate", { text: "Hallo", speed: 9 })!.d && (toDrill("dictate", { text: "Hallo", speed: 9 }) as any).d.speed, 1.5);
});

test("word by word: left out, one too many, capital, umlaut, one letter off, numbers", () => {
  const t = "Der Patient klagt seit drei Tagen über Brustschmerzen.";
  assert.equal(wordDiff(t, t).misses, 0);
  assert.equal(wordDiff("der Patient klagt seit drei Tagen ueber Brustschmerzen", t).misses, 0, "a small first letter of the sentence and ue for ü are right");
  assert.equal(wordDiff("Der patient klagt seit drei Tagen über Brustschmerzen", t).misses, 0.5, "a small capital inside costs half");
  const d = wordDiff("Der Patient klagt seit 3 Tagen uber Brustschmerz", t);
  assert.ok(d.parts.some((x) => x.want === "Brustschmerzen" && x.mark === "wrong"));
  assert.equal(wordDiff("Der Patient klagt seit drei Tagen über Brustschmerzn", t).parts.find((x) => x.want === "Brustschmerzen")!.mark, "typo");
  assert.ok(d.parts.some((x) => x.mark === "umlaut" && x.want === "über"));
  assert.ok(d.parts.every((x) => !(x.want === "drei" && x.mark !== "ok")), "3 for drei is right");
  const m = wordDiff("Der Patient seit drei Tagen über über Brustschmerzen", t);
  assert.ok(m.parts.some((x) => x.mark === "missing" && x.want === "klagt")); assert.ok(m.parts.some((x) => x.mark === "extra"));
  assert.equal(wordDiff("Der Patient seit drei Tagen über Brustschmerzen", t, ["klagt"]).misses, 2, "a focus word counts double");
  assert.equal(bestDiff("Ich bin gegangen", ["Ich ging", "Ich bin gegangen."]).answer, "Ich bin gegangen.");
});

test("grades: no misses Easy, one Good, more Hard, mostly wrong Again", () => {
  assert.equal(gradeFrom(0, 8), 4); assert.equal(gradeFrom(1, 8), 3); assert.equal(gradeFrom(0.5, 8), 3); assert.equal(gradeFrom(3, 8), 2); assert.equal(gradeFrom(5, 8), 1);
});

test("hunt, grid, sequence and pairs", () => {
  const h: any = toDrill("hunt", { text: "Gestern habe ich habe nach Hause gegangen.", errors: [{ at: "habe#2", fix: ["bin"] }] })!.d;
  const toks = tokens(h.text); assert.equal(toks[huntTargets(h)[0]].text, "habe"); assert.equal(huntTargets(h)[0], 6);
  assert.ok(fixOk(" Bin ", ["bin"])); assert.ok(!fixOk("war", ["bin"]));
  const g: any = toDrill("grid", { cols: ["Präsens", "Perfekt"], rows: ["ich", "du", "er"], cells: [["gehe", "bin gegangen"], ["gehst", "bist gegangen"], ["geht", "ist gegangen"]], ask: "random:2", accept: { "0,0": ["geh"] } })!.d;
  const a = gridAsk(g, "s1"); assert.equal(a.length, 2); assert.deepEqual(gridAsk(g, "s1"), a, "the same review keeps its blanks"); assert.equal(gridAsk(g, "s1", true).length, 4, "a known card blanks more");
  assert.ok(checkTyped("geh", gridExpected(g, "0,0")).ok);
  assert.equal(gridAsk({ ...g, ask: ["9,9"] }, "x").length, 6, "a list naming no real cell asks them all");
  const s: any = { items: ["a", "b", "c", "d"], decoys: ["z"] };
  assert.equal(sequenceMisses(["a", "b", "c", "d"], s), 0); assert.equal(sequenceMisses(["b", "a", "c", "d"], s), 1); assert.equal(sequenceMisses(["a", "b", "c", "z"], s), 2);
  const r = pairRounds({ sets: [["Hölle", "Hülle"], ["schon", "schön"]], rounds: 5 } as any, "k"); assert.equal(r.length, 5); assert.ok(r.every((x) => x.set.includes(x.word)));
});

test("read-once pages: once leaves the reviews, recap comes back once", () => {
  assert.equal(cleanRead("once"), "once"); assert.equal(cleanRead("Recap:30"), "recap:30"); assert.equal(cleanRead("recap:0"), undefined); assert.equal(cleanRead(5), undefined);
  const now = 1_800_000_000_000, DAY = 86_400_000; const c: any = { reps: 1, stability: 2, state: "learning", step: 1, due: now };
  assert.equal(readThrough(c, "recap:30", now).due, now + 30 * DAY); assert.equal(readThrough({ ...c, reps: 2 }, "recap:30", now).due, now + 36_500 * DAY);
  assert.equal(readThrough(c, "once", now).state, "review"); assert.ok(readThrough(c, "once", now).due > now + 99 * 365 * DAY);
});

test("codex: cleaned, and opened by notes seen and the story's flags", () => {
  const e = cleanCodex([{ id: "m", kind: "person", title: "Mephisto", body: "<p>A guest.</p>", unlock: "note:n1", update: [{ unlock: "flag:lantern=mephisto", body: "He carries the lantern." }] }, { id: "m", title: "dupe" }, { id: "x", title: "Clock", unlock: "rm -rf" }, { title: "no id" }]);
  assert.equal(e.length, 2); assert.equal(e[1].unlock, "always"); assert.equal(e[1].kind, "other");
  const v = codexView(e, (n) => n === "n1", { lantern: "mephisto" }); assert.equal(v[0].open, true); assert.equal(v[0].bodies.length, 2);
  const v2 = codexView(e, () => false, {}); assert.equal(v2[0].open, false); assert.deepEqual(v2[0].bodies, []);
});

test("a cap per chapter: each chapter of a story gets its own N a day, a chapter's own cap wins", async () => {
  const { Store } = await import("../src/lib/store.ts");
  const s = new Store(); let n = 0;
  s.settings = { ...s.settings, newPerDay: 100, rollover: 4, burySiblings: false, maxReviewsPerDay: 0, deckOpts: { "Story": { newPerChapter: 3 }, "Story::B": { newPerDay: 5 } } } as any;
  for (const src of ["Story::A::x", "Story::A", "Story::B", "Story::C"]) for (let k = 0; k < 8; k++) { const id = "c" + n++; s.cards.set(id, { id, nid: "n" + id, ord: 0, state: "new", suspended: false, flag: 0, due: n, stability: 0, difficulty: 5, reps: 0, lapses: 0, lastReview: 0, step: 0, created: n, mod: 1, source: src } as any); }
  const q = s.queue("Story", Date.now());
  const count = (pre: string) => q.filter((c) => c.source === pre || c.source.startsWith(pre + "::")).length;
  assert.equal(count("Story::A"), 3, "a chapter's subdecks share its cap");
  assert.equal(count("Story::B"), 5, "its own cap");
  assert.equal(count("Story::C"), 3);
});

test("speed log: median and 95th of the newest times, one plain line", async () => {
  const { markTime, timeSummary, speedLine } = await import("../src/lib/perfmon.ts");
  for (const ms of [10, 20, 30, 40, 1000]) markTime("card", ms); markTime("load", 812.4); markTime("card", -5); markTime("card", NaN);
  assert.deepEqual(timeSummary("card"), { n: 5, median: 30, p95: 1000, max: 1000 });
  assert.equal(speedLine(), "start-up 812 ms · card to card 30 ms (95% under 1000 ms, 5 cards)");
  assert.equal(timeSummary("none"), null);
});
