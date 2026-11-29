import { test } from "node:test"; import assert from "node:assert/strict";
import { loopWeek, addError, cleanAction, parseReview, reviewRank, buildPacket, packetFingerprint, actionLabel } from "../src/lib/claudeloop";
const DAY = 86400000;
test("the loop week runs Friday to Thursday", () => {
  const fri = new Date(2026, 10, 27, 4).getTime(); // Friday 27/11/2026
  for (let i = 0; i < 7; i++) { const w = loopWeek(fri + i * DAY); assert.equal(w.start, "2026-11-27"); assert.equal(w.end, "2026-12-03"); }
  assert.equal(loopWeek(fri - DAY).start, "2026-11-20");
  assert.equal(loopWeek(fri + 7 * DAY).start, "2026-12-04");
});
test("errors are counted, newest first, 20 kept", () => {
  let l = addError([], { where: "error", msg: "boom", v: "1.11.0" }, 1); l = addError(l, { where: "error", msg: "boom", v: "1.11.0" }, 2);
  assert.equal(l.length, 1); assert.equal(l[0].n, 2); assert.equal(l[0].last, 2);
  for (let i = 0; i < 30; i++) l = addError(l, { where: "x", msg: "e" + i, v: "1" }, 3 + i);
  assert.equal(l.length, 20); assert.equal(l[0].msg, "e29");
});
test("actions survive only on the allow-list and in range", () => {
  assert.deepEqual(cleanAction({ kind: "suspend", cardId: "c1" }), { kind: "suspend", cardId: "c1" });
  assert.equal(cleanAction({ kind: "suspend", cardId: "a b; drop" }), null);
  assert.equal(cleanAction({ kind: "delete", cardId: "c1" }), null);
  assert.equal(cleanAction({ kind: "newPerDay", value: 500 }), null);
  assert.equal(cleanAction({ kind: "newPerDay", value: 12.5 }), null);
  assert.deepEqual(cleanAction({ kind: "newPerDay", value: 15 }), { kind: "newPerDay", value: 15 });
  assert.equal(cleanAction({ kind: "retention", value: 0.5 }), null);
  assert.deepEqual(cleanAction({ kind: "retention", value: 0.921 }), { kind: "retention", value: 0.92 });
  assert.equal(cleanAction({ kind: "postpone", days: 30 }), null);
  assert.equal(cleanAction({ kind: "deckNew", path: "::x", value: 3 }), null);
  assert.equal(cleanAction({ kind: "improve", noteId: "n1", note: "x".repeat(900) })!.kind, "improve");
  assert.equal((cleanAction({ kind: "improve", noteId: "n1", note: "x".repeat(900) }) as any).note.length, 200);
  assert.match(actionLabel({ kind: "deckNew", path: "Medicine::Renal", value: 5 }), /Renal: 5 new/);
});
test("a hostile review is cut to the limits; bad actions become text", () => {
  assert.equal(parseReview("not json"), null);
  assert.equal(parseReview(JSON.stringify({ schema: 1, app: "orange", week: { start: "2026-11-20", end: "2026-11-26" } })), null);
  assert.equal(parseReview("x".repeat(210 * 1024)), null);
  const r = parseReview(JSON.stringify({ schema: 1, app: "yuzu", week: { start: "2026-11-20", end: "2026-11-26" }, headline: "h".repeat(999) + "\u0007", score: { value: 140 },
    sections: Array.from({ length: 9 }, (_, i) => ({ title: "s" + i, lines: Array.from({ length: 20 }, () => "l") })), focus: ["a", "b", "c", "d"],
    answers: [{ q: "leech:c1", text: "Pause it.", action: { kind: "suspend", cardId: "c1" } }, { q: "x", text: "Wipe.", action: { kind: "wipe" } }, { q: "", text: "no id" }],
    followUps: [{ text: "ok", status: "worked" }, { text: "?", status: "evil" }], shipped: [{ version: "1.11.1", what: "fix" }, { version: "latest", what: "x" }] }))!;
  assert.equal(r.headline.length, 240); assert.equal(r.score, null); assert.equal(r.sections.length, 6); assert.equal(r.sections[0].lines.length, 8); assert.equal(r.focus.length, 3);
  assert.equal(r.answers.length, 2); assert.equal(r.answers[0].action?.kind, "suspend"); assert.equal(r.answers[1].action, undefined); assert.equal(r.dropped, 1);
  assert.equal(r.followUps[1].status, ""); assert.equal(r.shipped.length, 1);
});
test("review files rank by their suffix", () => {
  assert.equal(reviewRank("yuzu-review-2026-11-20.json"), 1); assert.equal(reviewRank("yuzu-review-2026-11-20-3.json"), 3); assert.equal(reviewRank("orange-review-2026-11-20.json"), 0);
});
test("the packet counts the week only and asks about leeches, slipping decks, the backlog and the owner's note", () => {
  const week = loopWeek(new Date(2026, 10, 27, 4).getTime());
  const reviews = [...Array.from({ length: 40 }, (_, i) => ({ cid: "r" + (i % 5), ts: week.startMs + 3600e3 + i * 60000, rating: i % 2 ? 1 : 3, durationMs: 6000 })), { cid: "old", ts: week.startMs - DAY, rating: 3, durationMs: 5000 }];
  const pk = buildPacket({ version: "1.11.0", now: week.startMs + DAY, week, final: false, wants: "week", reviews, cardDeck: (c) => (c === "old" ? "Old" : "Medicine::Renal"),
    settings: { newPerDay: 20, dailyGoal: 100, desiredRetention: 0.9, leechThreshold: 8 }, due: 300, overdue: 120, totalCards: 1000, newCardsSeenThisWeek: 5,
    leeches: [{ cardId: "c9", noteId: "n9", deck: "Medicine::Renal", text: "GFR", lapses: 11, suspended: false }], improve: [], exams: [], deckNewPerDay: {}, errors: [], failedSyncs: [], note: "Why is Renal hard?", lastReview: null });
  assert.equal(pk.summary.reviews, 40); assert.equal(pk.summary.recall, 50); assert.equal(pk.decks[0].path, "Medicine::Renal"); assert.equal(pk.summary.minutes, 4);
  const ids = pk.questions.map((q) => q.id);
  assert.ok(ids.includes("leech:c9")); assert.ok(ids.includes("slip:Medicine::Renal:2026-11-27")); assert.ok(ids.includes("backlog:2026-11-27")); assert.ok(ids.includes("note:2026-11-27"));
  assert.ok(!JSON.stringify(pk).match(/token|ghp_|ya29\./i));
  const later = buildPacket({ ...(pk as any), version: "1.11.0", now: week.startMs + 2 * DAY, week, final: false, wants: "week", reviews, cardDeck: () => "Medicine::Renal", settings: { newPerDay: 20, dailyGoal: 100, desiredRetention: 0.9, leechThreshold: 8 }, due: 300, overdue: 120, totalCards: 1000, newCardsSeenThisWeek: 5, leeches: [{ cardId: "c9", noteId: "n9", deck: "Medicine::Renal", text: "GFR", lapses: 11, suspended: false }], improve: [], exams: [], deckNewPerDay: {}, errors: [], failedSyncs: [], note: "Why is Renal hard?", lastReview: null });
  assert.equal(packetFingerprint(pk as any), packetFingerprint(later as any)); // only the time changed
});
