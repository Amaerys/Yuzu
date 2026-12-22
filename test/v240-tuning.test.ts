// 2.4: the scheduler's fit to his own history (src/scheduler/optimize.ts, the tuning code in src/lib/store.ts).
// The fault (round 3, learning tester): the fit Yuzu made by itself started after 1,000 reviews, judged itself on the very reviews
// it was fitted to, and then re-dated every studied card. On a few days of history it "won" by learning that long gaps do not
// exist (nobody had waited long yet), and the cards were re-dated with gaps that hardly grow.
// What is checked here, on a seeded simulated learner whose true memory is known:
//  - the fault itself: 10 days of history, the old fit passes its own test with a ladder that has collapsed; the checked fit keeps nothing;
//  - at the gate the automatic fit waits for (60 days, 5,000 scored reviews, 300 of them after three weeks or more): a learner who
//    forgets faster than the standard is followed, every step of the fitted Good ladder within a factor of 2 of the true one
//    (steps 2 to 4 within 1.7); for a learner the standard already describes, nothing is kept;
//  - a fit Yuzu makes by itself moves no due date; below the gate it does not run at all;
//  - the buttons say their counts first; "new answers only" moves nothing; "re-date" moves exactly the cards it said.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, DEFAULT_SETTINGS } from "../src/lib/store.ts";
import type { Card, Review } from "../src/lib/model.ts";
import { rate, DEFAULT_CONFIG, DEFAULT_W, retrievability, updateMemory, DAY } from "../src/scheduler/fsrs.ts";
import { fit, fitChecked, fitEvidence, goodLadder, AUTO_GATE, MANUAL_MIN } from "../src/scheduler/optimize.ts";
import { sanitizeSettings } from "../src/lib/settingsync.ts";

const mem = {} as Record<string, string>;
(globalThis as any).localStorage ??= { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; } };
{ const quiet = console.error; console.error = (...a: unknown[]) => { if (String(a[0]).includes("save failed")) return; quiet(...a); }; } // (no database in these tests)

// ---- the simulated learner. Cards are scheduled by Yuzu's own scheduler with the standard weights (what the app does until a fit
// is kept); whether an answer is right follows the learner's TRUE memory (`truth`), which the app never sees.
const mk = (id: string): any => ({ id, nid: id, ord: 0, source: "G::M", state: "new", step: 0, due: 0, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: 0, created: 0, mod: 0, suspended: false, flag: 0 });
function learner(days: number, perDay: number, truth: number[], seed0: number): { reviews: Review[]; cards: Card[] } {
  let seed = seed0; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const t0 = Date.UTC(2026, 5, 1, 18, 0, 0); const reviews: Review[] = []; const cards: { card: any; tS: number; tD: number }[] = [];
  for (let d = 0; d < days; d++) {
    const now0 = t0 + d * DAY;
    for (const c of cards) {
      if (c.card.due > now0 + 3600000) continue;
      let now = now0 + Math.floor(rnd() * 3600000); let guard = 0;
      while (c.card.due <= now && guard++ < 6) {
        const el = (now - c.card.lastReview) / DAY; let g: number;
        if (c.card.state === "review") { const R = retrievability(el, c.tS, truth); g = rnd() < R ? (rnd() < 0.05 ? 2 : rnd() < 0.1 ? 4 : 3) : 1; } else g = rnd() < 0.9 ? 3 : 1;
        const m = updateMemory(truth, { stability: c.tS, difficulty: c.tD, reps: c.card.reps }, g as any, el); c.tS = m.stability; c.tD = m.difficulty;
        const r = rate(c.card, g as any, now, DEFAULT_CONFIG, 6000); c.card = r.card; reviews.push(r.review);
        now = Math.max(now + 20000, Math.min(c.card.due, now + 15 * 60000)); if (c.card.state === "review") break;
        if (c.card.due > now + 20 * 60000) break; now = c.card.due;
      }
    }
    for (let k = 0; k < perDay; k++) {
      const c = { card: mk(`c${d}-${k}`), tS: 0, tD: 0 }; let now = now0 + 3600000 + k * 15000; const u = rnd(); let g = u < 0.2 ? 1 : u < 0.9 ? 3 : 4; let guard = 0;
      for (;;) {
        const el = c.card.lastReview ? (now - c.card.lastReview) / DAY : 0;
        const m = updateMemory(truth, { stability: c.tS, difficulty: c.tD, reps: c.card.reps }, g as any, el); c.tS = m.stability; c.tD = m.difficulty;
        const r = rate(c.card, g as any, now, DEFAULT_CONFIG, 9000); c.card = r.card; reviews.push(r.review);
        if (c.card.state === "review" || guard++ > 5) break; now = c.card.due; g = rnd() < 0.9 ? 3 : 1;
      }
      cards.push(c);
    }
  }
  reviews.sort((a, b) => a.ts - b.ts); return { reviews, cards: cards.map((c) => c.card as Card) };
}
/** Forgets faster than the standard: first gaps half as long, and they grow more slowly. True Good ladder 1 → 5 → 17 → 53 days (standard: 2 → 11 → 46 → 163). */
const WEAK = DEFAULT_W.map((x, i) => (i < 4 ? x * 0.5 : i === 8 ? x - 0.35 : x));
const worst = (a: number[], b: number[]) => Math.max(...a.map((x, i) => Math.max(x / b[i], b[i] / x)));

function store(h: { reviews: Review[]; cards: Card[] }): Store {
  const s = new Store(); (s as any).touch = () => {}; s.loaded = true;
  for (const c of h.cards) s.cards.set(c.id, { ...c }); s.reviews = h.reviews.slice(); return s;
}
const snap = (s: Store) => JSON.stringify([...s.cards.values()].map((c) => [c.id, c.due, c.stability, c.difficulty, c.mod, c.state]));
const dues = (s: Store) => new Map([...s.cards.values()].map((c) => [c.id, c.due]));
const movedBetween = (a: Map<string, number>, b: Map<string, number>) => { let n = 0; for (const [id, d] of a) if (Math.abs((b.get(id) ?? d) - d) >= 3600000) n++; return n; };

// One history just past the gate, used by several tests (62 days, 100 new cards a day), and one of 10 days.
const atGate = learner(62, 100, WEAK, 77 * 60 + 100 + 13);
const thin = learner(10, 200, DEFAULT_W, 1000 * 10 + 200 + 4);

test("the fault: on 10 days of history the old fit passes its own test with a collapsed ladder; the checked fit keeps nothing", async (t) => {
  const ev = fitEvidence(thin.reviews); assert.ok(ev.scored >= 1000 && ev.scored < AUTO_GATE.scored && ev.days < 11, `10 days, ${ev.scored} scored reviews`);
  const truth = goodLadder(DEFAULT_W); assert.deepEqual(truth, [2, 11, 46, 163]);
  // 2.3.1: fit on everything, keep when the same reviews are predicted 0.5% better. This learner IS the standard: any change is noise.
  const old = await fit(thin.reviews, DEFAULT_W, { iterations: 120 }); const ladder = goodLadder(old.w);
  assert.ok(old.after < old.before * 0.995, `the old fit passes its own test (${((1 - old.after / old.before) * 100).toFixed(2)}% better on what it was fitted to)`);
  assert.ok(ladder[3] < truth[3] / 3, `and its fourth gap is ${ladder[3]} days where the truth is ${truth[3]} (${ladder.join(" → ")})`);
  // 2.4: the same history, checked on cards it was not shown
  const res = await fitChecked(thin.reviews, DEFAULT_W, { iterations: 120 });
  t.diagnostic(`10 days, ${ev.scored} scored: 2.3.1's fit ${((1 - old.after / old.before) * 100).toFixed(2)}% better on its own reviews, ladder ${ladder.join(" → ")} (truth ${truth.join(" → ")}); checked fit: ${res.ok ? "kept" : "not kept, " + res.why}, held-out ${((1 - res.held.after / res.held.before) * 100).toFixed(2)}%`);
  assert.equal(res.ok, false, `the checked fit is not kept (${res.why})`); assert.deepEqual(res.w, DEFAULT_W, "the weights stay the standard ones");
  // and the fit Yuzu makes by itself does not even run on this much
  const s = store(thin); const before = snap(s); let fits = 0; const real = (s as any).checkedFit.bind(s); (s as any).checkedFit = () => { fits++; return real(); };
  assert.equal(await s.autoTune(), "waiting"); assert.equal(fits, 0, "no fit was run"); assert.equal(snap(s), before); assert.deepEqual(s.settings.scheduler.w, DEFAULT_SETTINGS.scheduler.w); assert.equal(s.settings.fit, null);
});

test("at the gate: a learner who forgets faster is followed within a factor of 2; pressing Tune says what would move, and moves it only when told to", async (t) => {
  const ev = fitEvidence(atGate.reviews);
  assert.ok(ev.scored >= AUTO_GATE.scored && ev.days >= AUTO_GATE.days && ev.long >= AUTO_GATE.long, `gate met: ${ev.scored} scored, ${ev.days.toFixed(0)} days, ${ev.long} after 3 weeks or more`);
  const truth = goodLadder(WEAK); assert.deepEqual(truth, [1, 5, 17, 53]);
  const s = store(atGate); const before = snap(s); const due0 = dues(s);
  let rebuilds = 0; const rb = s.rebuildMemory.bind(s); s.rebuildMemory = (o: any = {}) => { if (!o.dry) rebuilds++; return rb(o); };
  assert.match(s.timingLine(), /^Timing in use: the standard one \(FSRS-6 as published\), not fitted to you\.$/);

  // "Tune to my history", first half: the fit, checked on cards it was not shown, and the count. Nothing changes.
  const plan = await s.tunePlan(); assert.equal(plan.ok, true, (plan as any).message); if (!plan.ok) return;
  assert.ok(plan.gain >= 0.5, `it predicts the set-aside cards ${plan.gain.toFixed(2)}% better`); assert.ok(plan.fit.held.n >= 150);
  const fitted = plan.fit.ladder.after;
  t.diagnostic(`gate: ${ev.scored} scored, ${ev.days.toFixed(0)} days, ${ev.long} long; held-out gain ${plan.gain.toFixed(2)}% on ${plan.fit.held.n}; ladder ${fitted.join(" → ")} (truth ${truth.join(" → ")}, standard ${goodLadder(DEFAULT_W).join(" → ")}); would move ${plan.moves.moved} of ${plan.moves.studied}: ${plan.moves.later} later, ${plan.moves.earlier} earlier, median ${plan.moves.medianDays.toFixed(1)} d, max ${plan.moves.maxDays.toFixed(0)} d`);
  assert.ok(worst(fitted, truth) <= 2, `every step within a factor of 2 of the truth: ${fitted.join(" → ")} against ${truth.join(" → ")}`);
  assert.ok(worst(fitted.slice(1), truth.slice(1)) <= 1.7, `steps 2 to 4 within 1.7 (${worst(fitted.slice(1), truth.slice(1)).toFixed(2)})`);
  assert.ok(worst(goodLadder(DEFAULT_W), truth) > 2.5, "(the standard ladder is further from this learner than the fit is)");
  assert.ok(plan.moves.studied > 1000 && plan.moves.moved > 0 && plan.moves.moved <= plan.moves.studied, `${plan.moves.moved} of ${plan.moves.studied} would move`);
  assert.equal(plan.moves.later + plan.moves.earlier, plan.moves.moved); assert.ok(plan.moves.medianDays > 0 && plan.moves.maxDays >= plan.moves.medianDays);
  assert.ok(plan.moves.earlier > plan.moves.later, "a learner who forgets faster gets most cards sooner");
  assert.equal(snap(s), before, "working it out changed no card"); assert.deepEqual(s.settings.scheduler.w, DEFAULT_SETTINGS.scheduler.w, "and no weight"); assert.equal(rebuilds, 0);

  // "Use for new answers only": the weights change, no card does.
  assert.equal(await s.tuneApply(plan.fit, false), "Timing tuned to your history for the answers you give from now on. No card was moved.");
  assert.equal(snap(s), before, "new answers only: not one card moved"); assert.equal(rebuilds, 0);
  assert.deepEqual(s.settings.scheduler.w, plan.fit.w); assert.equal(s.settings.fit?.by, "hand"); assert.equal(s.settings.fit?.held?.n, plan.fit.held.n);
  assert.match(s.timingLine(), /^Timing in use: fitted to your own answers on \d{1,2} \w+ \d{4}, from [\d,]+ reviews \(you pressed Tune\)\.$/);
  assert.equal(s.timing().kind, "fitted");

  // "Tune and re-date my cards": exactly the cards it said.
  const said = await s.tuneApply(plan.fit, true); assert.equal(rebuilds, 1);
  assert.equal(said, `Timing tuned to your history, and ${plan.moves.moved.toLocaleString()} cards re-dated with it.`);
  assert.equal(movedBetween(due0, dues(s)), plan.moves.moved, "the number of cards whose date moved is the number that was shown first");

  // "Back to default timing": says first what would move; "new answers only" moves nothing; "re-date" moves what it said.
  const back = await s.defaultPlan(); assert.equal(back.same, false); assert.ok(back.moves.moved > 0); const mid = snap(s); const due1 = dues(s);
  assert.equal(snap(s), mid, "asking moved nothing");
  assert.equal(await s.defaultApply(false), "The standard timing is back for the answers you give from now on. No card was moved.");
  assert.equal(snap(s), mid); assert.deepEqual(s.settings.scheduler.w, DEFAULT_W); assert.equal(s.settings.fit?.by, "hand"); assert.equal(s.timing().kind, "default");
  assert.equal(await s.autoTune(), "waiting", "he chose the standard timing himself: Yuzu does not fit again by itself");
  assert.equal((await s.defaultPlan()).same, true, "with the standard timing in use there is nothing to go back to");
  s.settings = { ...s.settings, scheduler: { ...s.settings.scheduler, w: plan.fit.w } }; // (fitted again, then back with re-dating)
  const back2 = await s.defaultPlan(); assert.equal(back2.moves.moved, back.moves.moved);
  assert.equal(await s.defaultApply(true), `The standard timing is back, and ${back.moves.moved.toLocaleString()} cards re-dated with it.`);
  assert.equal(movedBetween(due1, dues(s)), back.moves.moved);
  const none = await s.retimeMoves(DEFAULT_W); assert.equal(none.moved, 0, "and a second look finds nothing left to move");
});

test("a fit Yuzu makes by itself moves no due date, and for a learner the standard already describes it keeps nothing", async () => {
  // the learner who differs: the fit is kept, for the answers from now on
  const s = store(atGate); const before = snap(s);
  let rebuilds = 0; const rb = s.rebuildMemory.bind(s); s.rebuildMemory = (o: any = {}) => { rebuilds++; return rb(o); };
  assert.equal(await s.autoTune(), "kept");
  assert.equal(snap(s), before, "not one card changed: no date, no stability, no edit time"); assert.equal(rebuilds, 0, "the re-dating was not even worked out");
  assert.notDeepEqual(s.settings.scheduler.w, DEFAULT_W); assert.equal(s.settings.fit?.by, "auto"); assert.ok((s.settings.fit?.held?.n ?? 0) >= 150);
  assert.match(s.timingLine(), /\(by Yuzu itself\)\.$/);
  assert.match(s.syncLog[0].message, /^Timing fitted to your history for the answers you give from now on \([\d,]+ reviews\); no card was moved$/);
  // the next answer uses it: a card answered Good now gets a shorter gap than the standard would give this learner's cards
  const c = [...s.cards.values()].find((x) => x.state === "review" && x.reps >= 3)!; const now = Math.max(c.due, c.lastReview + DAY);
  const std = rate(c, 3, now, { ...DEFAULT_CONFIG }, 1000).card.due; await s.answer(c.id, 3, 1000, now);
  assert.ok(s.cards.get(c.id)!.due < std, "the answer given after the fit is timed with it");

  // the learner the standard describes, with as much history: nothing is kept, nothing moves
  const same = learner(62, 100, DEFAULT_W, 77 * 60 + 100 + 13); const ev = fitEvidence(same.reviews); assert.ok(ev.scored >= AUTO_GATE.scored && ev.days >= AUTO_GATE.days && ev.long >= AUTO_GATE.long);
  const t = store(same); const b2 = snap(t);
  assert.equal(await t.autoTune(), "not kept"); assert.equal(snap(t), b2); assert.deepEqual(t.settings.scheduler.w, DEFAULT_SETTINGS.scheduler.w); assert.equal(t.settings.fit, null);
  assert.equal(t.timing().kind, "default");
  // and the advice "Why so many reviews?" (optimizeScheduler) says so in a sentence, and moves nothing either
  assert.equal(await t.optimizeScheduler(), "A fit to your history predicts your answers no better than the timing in use, on cards it was not shown. Nothing changed."); assert.equal(snap(t), b2);
});

test("too little history says so; a device that already holds a fit keeps its weights and is labelled", async () => {
  const few = learner(4, 60, DEFAULT_W, 7); const s = store(few); const before = snap(s);
  const plan = await s.tunePlan(); assert.equal(plan.ok, false);
  assert.match((plan as any).message, new RegExp(`^Not enough history yet: [\\d,]+ reviews can be scored so far, and a fit needs about ${MANUAL_MIN.toLocaleString()} \\(reviews made a day or more after the one before\\)\\. Nothing changed\\.$`));
  assert.equal(snap(s), before);
  // 2.3.1 saved a fit as { at, n, before, after } with its weights: the upgrade changes neither, and the line names it
  const w = DEFAULT_W.map((x, i) => (i < 4 ? x * 0.8 : x)); const fitRec = { at: Date.UTC(2026, 11, 20), n: 4321, before: 0.41, after: 0.4 };
  const saved = sanitizeSettings({ ...DEFAULT_SETTINGS, scheduler: { ...DEFAULT_SETTINGS.scheduler, w }, fit: fitRec } as any, DEFAULT_SETTINGS);
  assert.deepEqual(saved.scheduler.w, w); assert.deepEqual(saved.fit, fitRec);
  const u = store(few); u.settings = saved as any; const b = snap(u);
  assert.equal(u.timingLine(), "Timing in use: fitted to your own answers on 20 Dec 2026, from 4,321 reviews."); assert.equal(snap(u), b);
  assert.equal(await u.autoTune(), "waiting"); assert.deepEqual(u.settings.scheduler.w, w, "below the gate the fit he has stays as it is");
});
