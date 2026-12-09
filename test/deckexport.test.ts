import { test } from "node:test"; import assert from "node:assert/strict";
import { splitParts, deckFileName } from "../src/lib/deckexport";
test("a deck is cut into parts by count and by size, never losing or reordering a card", () => {
  const cards = Array.from({ length: 400 }, (_, i) => ({ id: i, t: "x".repeat(100) }));
  const p = splitParts(cards); assert.deepEqual(p.map((x) => x.length), [150, 150, 100]); assert.deepEqual(p.flat().map((c) => c.id), cards.map((c) => c.id));
  const big = Array.from({ length: 10 }, (_, i) => ({ id: i, t: "x".repeat(50_000) }));
  const q = splitParts(big); assert.ok(q.every((x) => x.length <= 2)); assert.equal(q.flat().length, 10);
  assert.deepEqual(splitParts([{ t: "x".repeat(500_000) }]).map((x) => x.length), [1]); assert.deepEqual(splitParts([]), []);
});
test("file names: the deck's own name, a date, a part number only when there are parts; same-named decks differ", () => {
  const d = new Date(2026, 11, 9);
  assert.match(deckFileName("Medicine::Specialties::05 · Renal", d), /^yuzu-deck-05-renal-[0-9a-z]{2}-09-12-2026\.json$/);
  assert.match(deckFileName("Languages::German::Wörter", d, 1, 3), /^yuzu-deck-worter-[0-9a-z]{2}-09-12-2026-p02\.json$/);
  assert.notEqual(deckFileName("Medicine::Radiology::Physics", d), deckFileName("Science::Physics", d));
});
