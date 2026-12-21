// 2.3: reading with the gamepad. What each button means in an open book, how a held button repeats, how the stick scrolls, and
// how far one "page" is in a view that scrolls. The moves themselves (the page really moving, the place saved) are checked in a
// simulated browser (harness/readerpad.mts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readerAct, holdRepeats, HOLD_FIRST_MS, HOLD_EVERY_MS, dpadScroll, HOLD_SCROLL_MS, DPAD_SPEED, stickScroll, STICK_DEAD, STICK_SPEED, stickPage, pressedNow } from "../src/lib/gamepad.ts";
import { screenStep, turnTarget, GLIDE_MS } from "../src/reader/paging.ts";

const A = 0, B = 1, X = 2, Y = 3, LB = 4, RB = 5, LT = 6, RT = 7, VIEW = 8, MENU = 9, UP = 12, DOWN = 13, LEFT = 14, RIGHT = 15;

test("in an open book: the shoulder buttons, the triggers, A and D-pad ← → turn the page; ↑ ↓ move lines; B and View keep their meaning", () => {
  for (const b of [RB, RT, RIGHT, A]) assert.deepEqual(readerAct(b), { page: 1 }, "button " + b);
  for (const b of [LB, LT, LEFT]) assert.deepEqual(readerAct(b), { page: -1 }, "button " + b);
  assert.deepEqual(readerAct(DOWN), { step: 1 }); assert.deepEqual(readerAct(UP), { step: -1 });
  assert.deepEqual(readerAct(Y), { cmd: "toc" }); assert.deepEqual(readerAct(X), { cmd: "aloud" }); assert.deepEqual(readerAct(MENU), { cmd: "all" });
  assert.equal(readerAct(B), null, "B stays Back"); assert.equal(readerAct(VIEW), null, "View stays the list of keys");
  for (const b of [10, 11, 16, 17]) assert.equal(readerAct(b), null, "stick clicks and the Steam button do nothing");
});

test("a held page button waits, then turns at a calm, even rate", () => {
  assert.equal(holdRepeats(0, 0), false); assert.equal(holdRepeats(HOLD_FIRST_MS - 1, HOLD_FIRST_MS - 1), false, "not before the first wait is over");
  assert.equal(holdRepeats(HOLD_FIRST_MS, HOLD_FIRST_MS), true);
  assert.equal(holdRepeats(HOLD_FIRST_MS + 100, 100), false, "not again straight after a turn"); assert.equal(holdRepeats(HOLD_FIRST_MS + HOLD_EVERY_MS, HOLD_EVERY_MS), true);
  // five seconds of holding, looked at 60 times a second: the first turn is the press itself, then one after the wait and one per interval
  let turns = 0, last = 0; for (let t = 0; t <= 5000; t += 1000 / 60) if (holdRepeats(t, t - last)) { turns++; last = t; }
  assert.ok(turns >= 12 && turns <= 14, `about 13 repeats in five seconds, got ${turns}`);
  assert.ok(HOLD_EVERY_MS >= 300, "slow enough to see each page");
});

test("a held D-pad ↑ / ↓ scrolls on only once the hold is meant, at a steady speed whatever the frame rate", () => {
  assert.equal(dpadScroll(HOLD_SCROLL_MS - 1, 16), 0); assert.ok(dpadScroll(HOLD_SCROLL_MS, 16) > 0);
  const at60 = Array.from({ length: 60 }, () => dpadScroll(1000, 1000 / 60)).reduce((a, b) => a + b, 0), at30 = Array.from({ length: 30 }, () => dpadScroll(1000, 1000 / 30)).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(at60 - DPAD_SPEED) < 1 && Math.abs(at30 - DPAD_SPEED) < 1, "a second of holding is the same distance at 60 and at 30 frames a second");
  assert.equal(dpadScroll(1000, 5000), dpadScroll(1000, 50), "a frame that took seconds (the tab was in the background) does not fling the page");
});

test("the stick scrolls: nothing in the dead zone, gently just past it, fastest at the end, and the same both ways", () => {
  assert.equal(stickScroll(0, 16), 0); assert.equal(stickScroll(STICK_DEAD, 16), 0); assert.equal(stickScroll(-STICK_DEAD, 16), 0); assert.equal(stickScroll(NaN, 16), 0);
  const slow = stickScroll(0.3, 16), half = stickScroll(0.6, 16), full = stickScroll(1, 16);
  assert.ok(slow > 0 && slow < half && half < full); assert.ok(slow < full / 20, "a small push is a crawl, for reading while it moves");
  assert.ok(Math.abs(full - (STICK_SPEED * 16) / 1000) < 1e-9); assert.equal(stickScroll(-1, 16), -full); assert.equal(stickScroll(1.4, 16), full, "a worn stick that reports more than 1 is not faster");
  assert.equal(stickScroll(1, 4000), stickScroll(1, 50));
});

test("the stick turns the page only when pushed clearly sideways, never while it scrolls", () => {
  assert.equal(stickPage(1, 0), 1); assert.equal(stickPage(-0.9, 0.1), -1);
  assert.equal(stickPage(0.7, 0), 0, "not far enough"); assert.equal(stickPage(0.85, 0.6), 0, "diagonal: that is scrolling"); assert.equal(stickPage(0, 1), 0); assert.equal(stickPage(0, 0), 0);
});

test("a trigger counts from half way down; every other button as the browser says", () => {
  assert.equal(pressedNow(RT, { pressed: true, value: 0.2 }), false, "a finger resting on the trigger"); assert.equal(pressedNow(RT, { pressed: true, value: 0.8 }), true); assert.equal(pressedNow(LT, { pressed: false, value: 0.6 }), true);
  assert.equal(pressedNow(RB, { pressed: true, value: 1 }), true); assert.equal(pressedNow(RB, { pressed: false, value: 0 }), false); assert.equal(pressedNow(A, { pressed: true, value: 0 }), true);
});

test("one page in a view that scrolls is a screen less a small overlap, and never nothing or backwards", () => {
  assert.equal(screenStep(900), 852); assert.equal(screenStep(900, 60), 840); assert.equal(screenStep(1296, 48), 1248);
  assert.equal(screenStep(80), 40, "a very short window: half a screen"); assert.equal(screenStep(40), 20); assert.equal(screenStep(0), 0);
  for (const h of [1, 30, 47, 48, 49, 96, 97, 700]) assert.ok(screenStep(h) > 0 && screenStep(h) <= h, "height " + h);
});

test("page turns add up: quick presses and a held button land on whole pages, and both ends of the text hold", () => {
  const step = 852, max = 10_000;
  assert.equal(turnTarget(0, null, 0, 1, step, max), 852); assert.equal(turnTarget(852, null, 0, -1, step, max), 0); assert.equal(turnTarget(100, null, 0, -1, step, max), 0, "not above the top");
  assert.equal(turnTarget(9_900, null, 0, 1, step, max), max, "not past the end"); assert.equal(turnTarget(500, null, 0, 1, step, -20), 0, "a text shorter than the screen stays put");
  // a second press while the first turn still glides (the page is somewhere between its two ends): two whole pages
  const first = { from: 0, target: 852, at: 1000 };
  assert.equal(turnTarget(300, first, 1200, 1, step, max), 1704); assert.equal(turnTarget(852, first, 1300, 1, step, max), 1704, "already arrived: the same");
  assert.equal(turnTarget(300, first, 1200, -1, step, max), 0, "back while gliding forward: back to where it started");
  // after the glide is over, or after a scroll by hand, a turn counts from where the page is
  assert.equal(turnTarget(600, first, 1000 + GLIDE_MS, 1, step, max), 1452); assert.equal(turnTarget(3000, first, 1100, 1, step, max), 3852, "scrolled away by hand since");
  // a held button: eight jumps in a row are eight pages
  let top = 0, last: { from: number; target: number; at: number } | null = null;
  for (let i = 0; i < 8; i++) { const now = i * 340; const target = turnTarget(top, last, now, 1, step, max); last = { from: top, target, at: now }; top = target; }
  assert.equal(top, 8 * 852);
  assert.equal(turnTarget(10.4, null, 0, 1, 100.3, 5000), 111, "whole pixels");
});
