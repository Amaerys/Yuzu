// 2.20.1: the weekly review is taken out (the user's choice, Dec 25): no packet is written, no review is read, no switch.
// What earlier reviews left stored stays, so a backup made before still restores whole.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const src = (p: string) => readFileSync(new URL("../src/" + p, import.meta.url), "utf8");

test("no screen offers the weekly review, and nothing runs it", () => {
  assert.equal(existsSync(new URL("../src/ui/LoopReview.tsx", import.meta.url)), false);
  for (const f of ["ui/Settings.tsx", "ui/Today.tsx"]) { const s = src(f); assert.doesNotMatch(s, /LoopSettings|LoopReviewSheet|claudeLoop|weekly review/i, f); }
  const store = src("lib/store.ts");
  assert.doesNotMatch(store, /loopTick|loopPacket|loopAct\(|readReviews|buildPacket/);
  assert.doesNotMatch(src("lib/drive.ts"), /export async function readReviews/);
  assert.doesNotMatch(src("ui/Engines.tsx"), /kept for Claude/);
});

test("what is not the weekly review stays: the fix line, cards to improve, the stored reviews in a backup", () => {
  const settings = src("ui/Settings.tsx");
  assert.match(settings, /data-testid="fix-row"/); assert.match(settings, /<ImproveSection \/>/); assert.match(settings, /id="s-inbox"/);
  const store = src("lib/store.ts");
  assert.match(store, /loopReviews: this\.loopReviews/, "a backup still carries reviews read before");
  assert.match(store, /claudeLoop: boolean;/, "the setting's field stays, so other devices and old backups still fit");
});
