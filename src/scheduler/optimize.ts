// FSRS parameter fitting from the review log.
// Minimizes the log-loss of predicted recall (retrievability before each review that happened
// ≥ 1 day after the previous one) against what actually happened (Again = forgot), by gradient
// descent with numerical gradients. Small and dependency-free; a few seconds for ~10k reviews.
import type { Review } from "../lib/model";
import { DEFAULT_W, DAY, S_MIN, S_MAX, retrievability, updateMemory, toFsrs6 } from "./fsrs";

// Parameter bounds: FSRS-6 (ts-fsrs FSRS6ParameterBounds, short-term on, w17/w18 ceiling 2).
const LO = [0.001, 0.001, 0.001, 0.001, 1, 0.001, 0.001, 0.001, 0, 0, 0.001, 0.001, 0.001, 0.001, 0, 0, 1, 0, 0, 0.01, 0.1];
const HI = [100, 100, 100, 100, 10, 4, 4, 0.75, 4.5, 0.8, 3.5, 5, 0.25, 0.9, 4, 1, 6, 2, 2, 0.8, 0.8];
/** Fitted from day-separated reviews: 0–16 and the personal decay (20). 17–19 shape same-day reviews and stay at their values. */
const FIT = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 20];

export interface Sample { seq: { rating: 1 | 2 | 3 | 4; elapsedDays: number }[] }

/** Group reviews by card into ordered rating/elapsed sequences. */
export function samplesFrom(reviews: Review[]): Sample[] {
  const by = new Map<string, Review[]>();
  for (const r of reviews) (by.get(r.cid) ?? by.set(r.cid, []).get(r.cid)!).push(r);
  const out: Sample[] = [];
  for (const list of by.values()) {
    list.sort((a, b) => a.ts - b.ts);
    // 2.1: a card that was reset starts again in the log with a review made from "new"; only its life since then is one memory
    let from = 0; for (let i = list.length - 1; i > 0; i--) if (list[i].state === "new") { from = i; break; }
    let lastDay = 0; const seq: Sample["seq"] = [];
    for (const r of from ? list.slice(from) : list) {
      const elapsedDays = lastDay ? (r.ts - lastDay) / DAY : 0;
      seq.push({ rating: r.rating, elapsedDays });
      if (elapsedDays >= 1 || r.rating >= 3) lastDay = r.ts; else lastDay = lastDay || r.ts;
    }
    if (seq.length >= 2) out.push({ seq });
  }
  return out;
}

/** Mean log-loss (and count) of recall predictions over all samples with the given weights. */
export function logLoss(w: number[], samples: Sample[]): { loss: number; n: number } {
  let loss = 0, n = 0;
  for (const s of samples) {
    let card = { stability: 0, difficulty: 0, reps: 0 };
    for (const r of s.seq) {
      if (card.reps > 0 && r.elapsedDays >= 1) {
        const p = Math.min(0.9999, Math.max(0.0001, retrievability(r.elapsedDays, card.stability, w)));
        const y = r.rating > 1 ? 1 : 0;
        loss += -(y * Math.log(p) + (1 - y) * Math.log(1 - p)); n++;
      }
      const mem = updateMemory(w, card, r.rating, r.elapsedDays);
      card = { stability: mem.stability, difficulty: mem.difficulty, reps: card.reps + 1 };
    }
  }
  return { loss: n ? loss / n : 0, n };
}

// 2.2.1: the fit runs logLoss about 2,400 times. The histories are laid out flat once (ratings and gaps in two typed arrays), and
// the pass below adds up the same numbers in the same order as logLoss does, without making an object for every review and
// without working the weights' constants out again for each one. A history counts up to its last scored review (one made a day
// or more after an earlier one); what comes after it, and a history with no scored review at all, adds nothing to the sum.
export interface FlatSamples { count: number; from: Int32Array; rating: Uint8Array; elapsed: Float64Array; /** false: a rating that is not 1 to 4 is in the log, and logLoss itself is used */ plain: boolean }
export function flattenSamples(samples: Sample[]): FlatSamples {
  const keep: number[] = []; let total = 0;
  for (const s of samples) { let last = -1; for (let i = 1; i < s.seq.length; i++) if (s.seq[i].elapsedDays >= 1) last = i; keep.push(last + 1); total += last + 1; }
  const from: number[] = [0]; const rating = new Uint8Array(total); const elapsed = new Float64Array(total); let at = 0; let plain = true;
  samples.forEach((s, k) => { const n = keep[k]; if (!n) return; for (let i = 0; i < n; i++) { const g = s.seq[i].rating; if (g !== 1 && g !== 2 && g !== 3 && g !== 4) plain = false; rating[at] = g; elapsed[at] = s.seq[i].elapsedDays; at++; } from.push(at); });
  return { count: from.length - 1, from: Int32Array.from(from), rating, elapsed, plain };
}
/** The loss of histories [a, b) added to `acc`: logLoss's sum, term for term (see fsrs.ts updateMemory for the formulas). */
export function lossPart(w: number[], F: FlatSamples, a: number, b: number, acc: { loss: number; n: number }): void {
  const decay = -(w[20] ?? 0.5); const factor = Math.pow(0.9, 1 / decay) - 1;
  const S0 = [0, 0, 0, 0, 0], D0 = [0, 0, 0, 0, 0], DELTA = [0, 0, 0, 0, 0], SHORT = [0, 0, 0, 0, 0];
  for (let g = 1; g <= 4; g++) {
    S0[g] = Math.min(S_MAX, Math.max(S_MIN, w[g - 1])); D0[g] = Math.min(10, Math.max(1, w[4] - Math.exp((g - 1) * w[5]) + 1));
    DELTA[g] = -w[6] * (g - 3); SHORT[g] = Math.exp(w[17] * (g - 3 + w[18]));
  }
  const easyPull = w[7] * (w[4] - Math.exp((4 - 1) * w[5]) + 1), keep = 1 - w[7]; // mean reversion toward D0(Easy)
  const e8 = Math.exp(w[8]), n9 = -w[9], w10 = w[10], w11 = w[11], n12 = -w[12], w13 = w[13], w14 = w[14], w15 = w[15], w16 = w[16], n19 = -(w[19] ?? 0), lapseFloor = Math.exp(w[17] * w[18]);
  const from = F.from, rating = F.rating, elapsed = F.elapsed; let loss = acc.loss, n = acc.n;
  for (let s = a; s < b; s++) {
    const start = from[s], end = from[s + 1]; let S = 0, D = 0;
    for (let i = start; i < end; i++) {
      const g = rating[i], e = elapsed[i]; const seen = i > start; const scored = seen && e >= 1; let r = 0;
      if (scored) {
        r = S <= 0 ? 0 : Math.pow(1 + factor * Math.max(0, e) / S, decay);
        const p = Math.min(0.9999, Math.max(0.0001, r));
        loss += -(g > 1 ? Math.log(p) : Math.log(1 - p)); n++;
      }
      if (i === end - 1) break; // the last scored review: nothing after it reads the memory
      if (!seen || S <= 0) { S = S0[g]; D = D0[g]; continue; }
      const dPrime = D + (DELTA[g] * (10 - D)) / 9; const nextD = Math.min(10, Math.max(1, easyPull + keep * dPrime));
      if (e < 1) { const sinc = Math.pow(S, n19) * SHORT[g]; S = Math.min(S_MAX, Math.max(S_MIN, S * (g >= 2 ? Math.max(sinc, 1) : sinc))); D = nextD; continue; }
      if (!scored) r = Math.pow(1 + factor * Math.max(0, e) / S, decay); // (only a gap that is not a number gets here)
      if (g === 1) { const sf = Math.min(S_MAX, Math.max(S_MIN, w11 * Math.pow(D, n12) * (Math.pow(S + 1, w13) - 1) * Math.exp((1 - r) * w14))); S = Math.min(sf, Math.max(S_MIN, S / lapseFloor)); }
      else S = Math.min(S_MAX, Math.max(S_MIN, S * (1 + e8 * (11 - D) * Math.pow(S, n9) * (Math.exp((1 - r) * w10) - 1) * (g === 2 ? w15 : 1) * (g === 4 ? w16 : 1))));
      D = nextD;
    }
  }
  acc.loss = loss; acc.n = n;
}

export interface FitResult { w: number[]; before: number; after: number; n: number; iterations: number }

/** Fit weights starting from `start` (default FSRS-6). Needs enough data; returns the start weights otherwise. */
export async function fit(reviews: Review[], start0: number[] = DEFAULT_W, opts: FitOpts = {}): Promise<FitResult> {
  // At most ~6,000 cards' histories (picked evenly, so the fit stays representative): enough for stable weights and
  // keeps every pass short, so a phone with a million reviews never freezes. The loop yields to the UI often.
  let samples = samplesFrom(reviews); const MAX = opts.maxCards ?? 6000;
  if (samples.length > MAX) { const step = samples.length / MAX; samples = Array.from({ length: MAX }, (_, i) => samples[Math.floor(i * step)]); }
  return fitSamples(samples, start0, opts);
}
export interface FitOpts { iterations?: number; minSamples?: number; onProgress?: (i: number, loss: number) => void; yieldEvery?: number; maxCards?: number;
  /** 2.4: pull toward the published defaults (see PRIOR_SD), times this strength. Off when absent. */ prior?: number }
/** 2.4: how far a weight may plausibly sit from its published default, as a share of that default (never under 0.05 in absolute
 *  terms). The pull is a Gaussian prior around the defaults: with few reviews it holds the weights that the data cannot see (the
 *  ones that decide gaps of months, when the longest gap in the log is a week); with many reviews it fades (it is divided by
 *  their number). Chosen from the simulations in test/v240-tuning.test.ts, not taken from the reference optimiser. */
export const PRIOR_SD = 0.35;
function priorPenalty(w: number[], strength: number, n: number): number {
  let z = 0; for (const k of FIT) { const d = DEFAULT_W[k]; const sd = Math.max(0.05, Math.abs(d) * PRIOR_SD); const x = (w[k] - d) / sd; z += x * x; }
  return (strength / (2 * Math.max(1, n))) * z;
}
/** The fit itself, over histories already grouped (fit() and fitChecked() share it). */
async function fitSamples(samples: Sample[], start0: number[], opts: FitOpts): Promise<FitResult> {
  const start = toFsrs6(start0);
  const base = logLoss(start, samples);
  const iterations = opts.iterations ?? 120, minSamples = opts.minSamples ?? 400;
  if (base.n < minSamples) return { w: start, before: base.loss, after: base.loss, n: base.n, iterations: 0 };
  let w = start.slice(); let best = base.loss; let bestW = w.slice();
  // 2.2.1: with `yieldEvery` the work comes in slices of about 12 ms with a pause after each (it paused after every pass however
  // short, some 2,300 times, and a pass over long histories could not pause at all); the numbers are the same.
  const F = flattenSamples(samples); const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now()); let sliceFrom = clock();
  const breathe = async () => { if (opts.yieldEvery && clock() - sliceFrom >= 12) { await new Promise((r) => setTimeout(r, 0)); sliceFrom = clock(); } };
  const rawLoss = async (ws: number[]): Promise<number> => {
    const acc = { loss: 0, n: 0 };
    if (!F.plain) { const l = logLoss(ws, samples).loss; await breathe(); return l; }
    if (!opts.yieldEvery) lossPart(ws, F, 0, F.count, acc);
    else for (let a = 0; a < F.count; a += 256) { lossPart(ws, F, a, Math.min(F.count, a + 256), acc); await breathe(); }
    return acc.n ? acc.loss / acc.n : 0;
  };
  // (without a prior this is rawLoss itself, number for number: the 2.2.1 results stand)
  const lossOf = opts.prior ? async (ws: number[]) => (await rawLoss(ws)) + priorPenalty(ws, opts.prior!, base.n) : rawLoss;
  if (opts.prior) best = base.loss + priorPenalty(start, opts.prior, base.n);
  // Adam on the day-scale parameters (FIT), numerical gradients.
  const m = new Array(21).fill(0), v = new Array(21).fill(0); const b1 = 0.9, b2 = 0.999, eps = 1e-8;
  let lr = 0.05;
  for (let it = 1; it <= iterations; it++) {
    const f0 = await lossOf(w);
    const g = new Array(21).fill(0);
    for (const k of FIT) {
      const h = Math.max(1e-3, Math.abs(w[k]) * 1e-2);
      const wp = w.slice(); wp[k] = Math.min(HI[k], w[k] + h);
      if (wp[k] === w[k]) { wp[k] = Math.max(LO[k], w[k] - h); }
      const fp = await lossOf(wp);
      g[k] = wp[k] !== w[k] ? (fp - f0) / (wp[k] - w[k]) : 0;
    }
    for (const k of FIT) {
      m[k] = b1 * m[k] + (1 - b1) * g[k]; v[k] = b2 * v[k] + (1 - b2) * g[k] * g[k];
      const mh = m[k] / (1 - Math.pow(b1, it)), vh = v[k] / (1 - Math.pow(b2, it));
      // scale the step with the parameter's range so big parameters (w3 ≈ 8) can move
      const scale = Math.max(0.05, Math.abs(w[k]));
      w[k] = Math.min(HI[k], Math.max(LO[k], w[k] - lr * scale * mh / (Math.sqrt(vh) + eps)));
    }
    const f1 = await lossOf(w);
    if (f1 < best) { best = f1; bestW = w.slice(); } else lr *= 0.9;
    opts.onProgress?.(it, f1);
    await breathe(); // keep the UI responsive
  }
  return { w: bestW, before: base.loss, after: opts.prior ? logLoss(bestW, samples).loss : best, n: base.n, iterations };
}

// ---- 2.4: a fit that is checked before it is believed -------------------------------------------------------------------
// The plain fit above scores itself on the reviews it was fitted to. With a week or two of history the longest gap in the log
// is a few days, the weights that decide gaps of months are fitted to noise, and the fit still "gains" on its own data: a
// simulated learner whose memory is exactly the defaults came out with interval ladders from 2 → 3 → 3 → 3 days to
// 3 → 38 → 496 → 6,442 (true: 2 → 11 → 46 → 163). So: one card in five is set aside and never shown to the fit; the fit is
// pulled toward the published defaults as long as the evidence is thin; and it is accepted only when it predicts the cards it
// never saw better than the weights in use, and its ladder stays within a stated factor of theirs.

/** The gaps a card answered Good each time gets at 90% (first Good, a second ten minutes later, then each review on its day). */
export function goodLadder(w0: number[], steps = 4): number[] {
  const w = toFsrs6(w0); let c = { stability: 0, difficulty: 0, reps: 0 }; const out: number[] = [];
  let m = updateMemory(w, c, 3, 0); c = { stability: m.stability, difficulty: m.difficulty, reps: 1 }; m = updateMemory(w, c, 3, 0.007); c = { stability: m.stability, difficulty: m.difficulty, reps: 2 };
  const decay = -(w[20] ?? 0.5), factor = Math.pow(0.9, 1 / decay) - 1;
  for (let i = 0; i < steps; i++) { const iv = Math.min(36500, Math.max(1, Math.round((c.stability / factor) * (Math.pow(0.9, 1 / decay) - 1)))); out.push(iv); m = updateMemory(w, c, 3, iv); c = { stability: m.stability, difficulty: m.difficulty, reps: c.reps + 1 }; }
  return out;
}
/** What the log holds for a fit: scored reviews (made a day or more after an earlier one), the days it spans, and how many of
 *  the scored reviews came after a gap of three weeks or more (the only evidence there is about long gaps). */
export function fitEvidence(reviews: Review[]): { scored: number; days: number; long: number } {
  let scored = 0, long = 0, first = Infinity, last = -Infinity;
  for (const r of reviews) { if (r.ts < first) first = r.ts; if (r.ts > last) last = r.ts; }
  for (const s of samplesFrom(reviews)) for (let i = 1; i < s.seq.length; i++) if (s.seq[i].elapsedDays >= 1) { scored++; if (s.seq[i].elapsedDays >= LONG_GAP_DAYS) long++; }
  return { scored, days: last > first ? (last - first) / DAY : 0, long };
}
export const LONG_GAP_DAYS = 21;
/** What a fit made by itself waits for (a fit he asks for needs only MANUAL_MIN scored reviews, and is checked the same way). */
export const AUTO_GATE = { scored: 5000, days: 60, long: 300 } as const;
export const MANUAL_MIN = 1000;
/** A fit is kept when it predicts the set-aside cards at least this much better (share of the log-loss)… */
export const HELD_GAIN = 0.005;
/** …and no step of its Good ladder is more than this factor away from the same step with the weights in use. */
export const LADDER_FACTOR = 4;
/** How hard the fit is pulled toward the defaults (1 = a plain Gaussian prior of PRIOR_SD; 10 held the simulated ladders within
 *  a factor of 1.5 of the truth at the automatic gate, and still let a learner who really differs be followed). */
export const PRIOR_STRENGTH = 10;

export interface CheckedFit extends FitResult {
  /** the log-loss on the cards set aside, with the weights in use and with the fitted ones, and how many reviews that is */
  held: { before: number; after: number; n: number };
  ok: boolean;
  /** why it was not kept: too few reviews; no better on the cards it never saw; or a ladder too far from the one in use */
  why?: "few" | "no gain" | "wild";
  ladder: { before: number[]; after: number[] };
}
/** Fit on four cards in five, score on the fifth. `w` is the start weights unless `ok`. */
export async function fitChecked(reviews: Review[], start0: number[] = DEFAULT_W, opts: FitOpts & { minHeld?: number; minScored?: number } = {}): Promise<CheckedFit> {
  let samples = samplesFrom(reviews); const MAX = opts.maxCards ?? 6000;
  if (samples.length > MAX) { const step = samples.length / MAX; samples = Array.from({ length: MAX }, (_, i) => samples[Math.floor(i * step)]); }
  const train: Sample[] = [], test: Sample[] = []; samples.forEach((s, i) => (i % 5 === 4 ? test : train).push(s));
  const start = toFsrs6(start0); const hb = logLoss(start, test); const before = goodLadder(start);
  // Too little to fit and check: say so before any work (a fit he asks for needs MANUAL_MIN scored reviews in all, 150 of them set aside).
  const tb = logLoss(start, train);
  if (tb.n + hb.n < (opts.minScored ?? MANUAL_MIN) || hb.n < (opts.minHeld ?? 150)) return { w: start, before: tb.loss, after: tb.loss, n: tb.n, iterations: 0, ok: false, why: "few", held: { before: hb.loss, after: hb.loss, n: hb.n }, ladder: { before, after: before } };
  const res = await fitSamples(train, start, { ...opts, prior: opts.prior ?? PRIOR_STRENGTH });
  const none = (why: CheckedFit["why"], held = { before: hb.loss, after: hb.loss, n: hb.n }): CheckedFit => ({ ...res, w: start, ok: false, why, held, ladder: { before, after: before } });
  if (res.iterations === 0 || hb.n < (opts.minHeld ?? 150)) return none("few");
  const ha = logLoss(res.w, test); const held = { before: hb.loss, after: ha.loss, n: hb.n }; const after = goodLadder(res.w);
  if (!(hb.loss > 0) || 1 - ha.loss / hb.loss < HELD_GAIN) return { ...none("no gain", held), ladder: { before, after } };
  // (measured against the timing in use and against the published one: a device that carries an early, collapsed fit from 2.3.1
  // would otherwise refuse every sound fit for being "more than fourfold away" from its own bad one)
  const std = goodLadder(DEFAULT_W); const far = (ref: number[]) => after.some((x, i) => x > ref[i] * LADDER_FACTOR || x < ref[i] / LADDER_FACTOR);
  if (far(before) && far(std)) return { ...none("wild", held), ladder: { before, after } };
  return { ...res, ok: true, held, ladder: { before, after } };
}

/** Observed vs predicted recall, bucketed by predicted retrievability. For the calibration chart. */
export function calibration(reviews: Review[], w: number[]): { bucket: string; predicted: number; observed: number; n: number }[] {
  const samples = samplesFrom(reviews);
  const B = 10; const sumP = new Array(B).fill(0), sumY = new Array(B).fill(0), cnt = new Array(B).fill(0);
  for (const s of samples) {
    let card = { stability: 0, difficulty: 0, reps: 0 };
    for (const r of s.seq) {
      if (card.reps > 0 && r.elapsedDays >= 1) {
        const p = retrievability(r.elapsedDays, card.stability, w); const b = Math.min(B - 1, Math.floor(p * B));
        sumP[b] += p; sumY[b] += r.rating > 1 ? 1 : 0; cnt[b]++;
      }
      const mem = updateMemory(w, card, r.rating, r.elapsedDays);
      card = { stability: mem.stability, difficulty: mem.difficulty, reps: card.reps + 1 };
    }
  }
  return Array.from({ length: B }, (_, b) => ({ bucket: `${b * 10}–${b * 10 + 10}%`, predicted: cnt[b] ? sumP[b] / cnt[b] : 0, observed: cnt[b] ? sumY[b] / cnt[b] : 0, n: cnt[b] })).filter((x) => x.n > 0);
}

/**
 * Workload vs recall target: simulate a year of learning `perDay` new cards a day at each target, with this user's
 * weights, answer mix and answer times. Returns minutes per day and the share of everything learned that is still
 * remembered at the end. (Pure "remembered per minute" always favours ~70%; like current Anki, show the trade-off.)
 */
export async function retentionTradeoff(w0: number[], reviews: Review[], opts: { from?: number; to?: number; days?: number; perDay?: number } = {}) {
  const w = toFsrs6(w0); const from = opts.from ?? 0.7, to = opts.to ?? 0.97, days = opts.days ?? 365, wanted = opts.perDay ?? 10;
  // Workload grows in proportion to new cards a day, so simulate at most 15 a day and scale the minutes (keeps it fast).
  const perDay = Math.min(15, wanted), scale = wanted / perDay;
  // The user's own costs and answer mix (sensible defaults until there is history).
  const med = (xs: number[], d: number) => { const v = xs.filter((x) => x > 500 && x < 120000).sort((a, b) => a - b); return v.length >= 30 ? v[Math.floor(v.length / 2)] / 1000 : d; };
  const rev = reviews.filter((r) => r.state === "review");
  const recallCost = med(rev.filter((r) => r.rating > 1).map((r) => r.durationMs), 8);
  const forgetCost = med(rev.filter((r) => r.rating === 1).map((r) => r.durationMs), 18) + recallCost; // + relearning step
  const learnCost = med(reviews.filter((r) => r.state === "new").map((r) => r.durationMs), 20);
  const okMix = [0, 0, 0, 0]; for (const r of rev) if (r.rating > 1) okMix[r.rating - 1]++;
  const okN = okMix[1] + okMix[2] + okMix[3]; const pOk = okN >= 50 ? [okMix[1] / okN, okMix[2] / okN, okMix[3] / okN] : [0.1, 0.8, 0.1];
  const firstMix = [0, 0, 0, 0]; for (const r of reviews) if (r.state === "new") firstMix[r.rating - 1]++;
  const fN = firstMix.reduce((a, b) => a + b, 0); const pFirst = fN >= 50 ? firstMix.map((x) => x / fN) : [0.3, 0.1, 0.5, 0.1];
  const curve: { r: number; efficiency: number; minutesPerDay: number; remembered: number }[] = [];
  for (let target = from; target <= to + 1e-9; target += 0.01) {
    await new Promise((r) => setTimeout(r, 0)); // one target at a time, so the screen stays responsive
    let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const pick = (ps: number[]) => { let u = rnd(); for (let i = 0; i < ps.length; i++) { u -= ps[i]; if (u <= 0) return i; } return ps.length - 1; };
    let cost = 0, known = 0;
    for (let d = 0; d < days; d++) for (let k = 0; k < perDay; k++) {
      let g = (pick(pFirst) + 1) as 1 | 2 | 3 | 4; let card = { stability: 0, difficulty: 0, reps: 0 }; cost += learnCost;
      let m = updateMemory(w, card, g, 0); card = { ...m, reps: 1 };
      if (g === 1) { cost += recallCost; m = updateMemory(w, card, 3, 0); card = { ...m, reps: 2 }; } // learning step
      let t = d;
      for (;;) {
        const ivl = Math.max(1, Math.round((card.stability / (Math.pow(0.9, 1 / -w[20]) - 1)) * (Math.pow(target, 1 / -w[20]) - 1)));
        if (t + ivl >= days) { known += retrievability(days - t, card.stability, w); break; }
        t += ivl; const R = retrievability(ivl, card.stability, w);
        if (rnd() < R) { g = (pick(pOk) + 2) as 2 | 3 | 4; cost += recallCost; m = updateMemory(w, card, g, ivl); card = { ...m, reps: card.reps + 1 }; }
        else { cost += forgetCost; m = updateMemory(w, card, 1, ivl); card = { ...m, reps: card.reps + 1 }; m = updateMemory(w, card, 3, 0); card = { ...m, reps: card.reps + 1 }; }
      }
    }
    curve.push({ r: Math.round(target * 100) / 100, efficiency: known / cost, minutesPerDay: (cost * scale) / days / 60, remembered: known * scale });
  }
  return { curve: curve.map((c) => ({ ...c, rememberedShare: c.remembered / (days * wanted) })), costs: { recallCost, forgetCost, learnCost } };
}
