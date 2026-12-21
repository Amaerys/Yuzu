// Heart and lung sounds made from a few numbers (1.15), so a listening card needs no recording. The numbers are the ones the
// Galen deck carries: { kind: "heart" | "lung", syn: {...}, piece: "bell" | "diaph" }. The result is plain samples (-1..1);
// the screen plays them through WebAudio. These are teaching sounds, built from timing and pitch, not recordings of patients.
export const RATE = 11025;
export interface Listen { key?: string; kind: "heart" | "lung"; syn: Record<string, any>; piece?: "bell" | "diaph" }
export function toListen(data: unknown): Listen | null { if (!data || typeof data !== "object") return null; const d = data as any; if (d.kind !== "heart" && d.kind !== "lung") return null; return { key: typeof d.key === "string" ? d.key.slice(0, 60) : undefined, kind: d.kind, syn: d.syn && typeof d.syn === "object" ? d.syn : {}, piece: d.piece === "bell" ? "bell" : "diaph" }; }
const rng = (seed: number) => () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return ((seed >>> 0) % 1_000_000) / 500_000 - 1; };
const num = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? x : d);
/** A short thud or click: a damped tone with a second partial. */
function thud(buf: Float32Array, at: number, f: number, dur: number, amp: number) {
  if (amp <= 0) return; const i0 = Math.round(at * RATE), n = Math.round(dur * RATE); const tau = dur / 4;
  for (let i = 0; i < n; i++) { const k = i0 + i; if (k < 0 || k >= buf.length) continue; const t = i / RATE; const env = Math.min(1, t / 0.004) * Math.exp(-t / tau); buf[k] += amp * env * (Math.sin(2 * Math.PI * f * t) + 0.45 * Math.sin(2 * Math.PI * f * 1.7 * t + 0.6)); }
}
/** Noise through a two-pole band-pass (centre fc, quality q), shaped by env(0..1 across the span). */
function noise(buf: Float32Array, at: number, dur: number, fc: number, q: number, amp: number, env: (x: number) => number, r: () => number) {
  if (amp <= 0 || dur <= 0) return; const i0 = Math.round(at * RATE), n = Math.round(dur * RATE); const w = (2 * Math.PI * fc) / RATE; const alpha = Math.sin(w) / (2 * q); const a0 = 1 + alpha; const b0 = alpha / a0, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0; const gain = amp * Math.sqrt(q) * 3.2;
  for (let i = 0; i < n; i++) { const x = r(); const y = b0 * x - b0 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; const k = i0 + i; if (k >= 0 && k < buf.length) buf[k] += gain * y * env(i / n); }
}
/** A steady tone with a little wobble and harmonics (wheeze, stridor, a musical murmur). */
function tone(buf: Float32Array, at: number, dur: number, f: number, amp: number, harm: number[], env: (x: number) => number) {
  const i0 = Math.round(at * RATE), n = Math.round(dur * RATE);
  for (let i = 0; i < n; i++) { const k = i0 + i; if (k < 0 || k >= buf.length) continue; const t = i / RATE; const ph = 2 * Math.PI * f * t + 1.5 * Math.sin(2 * Math.PI * 5 * t); let s = Math.sin(ph); harm.forEach((h, j) => { s += h * Math.sin((j + 2) * ph); }); buf[k] += amp * env(i / n) * s; }
}
const flat = (x: number) => Math.min(1, x / 0.06, (1 - x) / 0.06);
const bump = (peak: number) => (x: number) => (x < peak ? Math.sin((Math.PI / 2) * (x / peak)) : Math.cos((Math.PI / 2) * ((x - peak) / (1 - peak)))) ** 1.5;
const fall = (x: number) => Math.min(1, x / 0.04) * Math.exp(-3 * x); const rise = (x: number) => Math.min(1, (1 - x) / 0.05) * x * x;

/** Heart: `seconds` of sound at about 66 beats a minute (slow enough to pick the parts out). Breathing (4 s a breath) moves the second sound when syn.resp is set. */
export function heart(syn: Record<string, any>, seconds = 8, piece: "bell" | "diaph" = "diaph"): Float32Array {
  const buf = new Float32Array(Math.round(seconds * RATE)); const r = rng(20261215); const cyc = 60 / 66; const sys = 0.3;
  const s1 = num(syn.s1, 1), a2 = num(syn.a2, 0.85), p2 = num(syn.p2, 0.4); const split: [number, number] = Array.isArray(syn.split) ? [num(syn.split[0], 0.012), num(syn.split[1], 0.02)] : [0.012, 0.02];
  for (let b = 0, t0 = 0.12; t0 < seconds; b++, t0 += cyc) {
    const insp = syn.resp ? 0.5 - 0.5 * Math.cos((2 * Math.PI * t0) / 4) : 0; // 0 breathing out, 1 breathing in
    const gap = split[0] + (split[1] - split[0]) * insp; const t2 = t0 + sys;
    if (num(syn.s4, 0) > 0) thud(buf, t0 - 0.1, 32, 0.09, num(syn.s4, 0) * 0.9);
    thud(buf, t0, 58, 0.1, s1 * 0.9); thud(buf, t0 + 0.012, 95, 0.06, s1 * 0.35);
    if (num(syn.ec, 0) > 0) thud(buf, t0 + 0.07, 210, 0.03, num(syn.ec, 0) * 0.7);
    if (num(syn.msc, 0) > 0) thud(buf, t0 + 0.17, 240, 0.025, num(syn.msc, 0) * 0.7);
    // the second sound: aortic then pulmonary part, except when the split is paradoxical (pulmonary first, closing up on breathing in)
    const tA = syn.paradox ? t2 + gap : t2, tP = syn.paradox ? t2 : t2 + gap;
    if (syn.mech) { thud(buf, tA, 1900, 0.012, 0.8); thud(buf, tA, 900, 0.018, 0.5); thud(buf, t0 + 0.05, 1500, 0.01, 0.3); } else thud(buf, tA, 82, 0.075, a2);
    thud(buf, tP, 70, 0.07, p2);
    if (num(syn.os, 0) > 0) thud(buf, t2 + 0.085, 230, 0.03, num(syn.os, 0) * 0.7);
    if (num(syn.s3, 0) > 0) thud(buf, t2 + 0.15, 36, 0.1, num(syn.s3, 0) * 0.9);
    const dia = cyc - sys;
    for (const m of Array.isArray(syn.mur) ? syn.mur.slice(0, 4) : []) { const amp = num(m.amp, 0.3) * (m.carvallo ? 0.55 + 0.9 * insp : 1); const fc = num(m.fc, 0); const q = num(m.q, m.harsh ? 0.5 : 0.9);
      switch (m.t) {
        case "ej": noise(buf, t0 + 0.05, sys - 0.08, fc || 260, q, amp, bump(num(m.peak, 0.4)), r); break;
        case "flow": noise(buf, t0 + 0.05, sys * 0.55, fc || 220, q, amp, bump(0.35), r); break;
        case "hocm": noise(buf, t0 + 0.07, sys - 0.09, fc || 230, 0.6, amp, bump(0.6), r); break;
        case "holo": noise(buf, t0 + 0.02, sys - 0.02, fc || 380, q, amp, flat, r); break;
        case "late": noise(buf, t0 + sys * 0.5, sys * 0.5, fc || 380, q, amp, rise, r); break;
        case "early": noise(buf, t0 + 0.02, sys * 0.6, fc || 330, q, amp, fall, r); break;
        case "inn": tone(buf, t0 + 0.05, sys * 0.55, 130, amp * 0.9, [0.35, 0.12], bump(0.35)); break; // the musical, vibrating innocent murmur
        case "ar": noise(buf, t2 + 0.03, dia * 0.75, fc || 520, 1.1, amp, fall, r); break;
        case "ms": noise(buf, t2 + 0.11, dia - 0.13, fc || 65, 1.4, amp, (x) => 0.75 * Math.exp(-2.2 * x) + (x > 0.72 ? ((x - 0.72) / 0.28) ** 2 : 0), r); break; // rumble, louder again just before the first sound
        case "pda": noise(buf, t0, cyc, fc || 300, 0.8, amp, (x) => 0.45 + 0.55 * Math.exp(-(((x - sys / cyc) / 0.16) ** 2)), r); break; // continuous, loudest around the second sound
      } }
    if (num(syn.rub, 0) > 0) { const a = num(syn.rub, 0); noise(buf, t0 - 0.12, 0.09, 650, 0.5, a * 0.6, bump(0.5), r); noise(buf, t0 + 0.06, 0.2, 700, 0.5, a, bump(0.4), r); noise(buf, t2 + 0.07, 0.14, 650, 0.5, a * 0.75, bump(0.4), r); }
    if (num(syn.hamman, 0) > 0) for (let k = 0; k < 5; k++) thud(buf, t0 + 0.04 + 0.05 * k + 0.012 * r(), 900 + 500 * Math.abs(r()), 0.012, num(syn.hamman, 0) * (0.5 + 0.5 * Math.abs(r())));
  }
  return finish(buf, piece);
}
/** Lung: two or three breaths. base "ves" (soft, breathing in longer and louder) or "bron" (harsh, both phases, a pause between). */
export function lung(syn: Record<string, any>, seconds = 9, piece: "bell" | "diaph" = "diaph"): Float32Array {
  const buf = new Float32Array(Math.round(seconds * RATE)); const r = rng(40112233); const amp = num(syn.amp, 0.6); const bron = syn.base === "bron"; const Ti = Math.min(6, Math.max(0.3, num(syn.Ti, 1.5))), Te = Math.min(6, Math.max(0.3, num(syn.Te, 2.0))), pause = 0.45; // 2.1: within what a breath can be (a negative time never ended the loop)
  for (let t0 = 0.2; t0 < seconds; t0 += Ti + Te + pause) { const tE = t0 + Ti + (bron ? 0.18 : 0.04);
    if (bron) { noise(buf, t0, Ti, 520, 0.45, amp * 0.5, bump(0.45), r); noise(buf, tE, Te * 0.9, 480, 0.45, amp * 0.55, bump(0.3), r); }
    else { noise(buf, t0, Ti, 210, 0.5, amp * 0.5, bump(0.55), r); noise(buf, tE, Te * 0.45, 170, 0.5, amp * 0.2, fall, r); }
    if (syn.crk === "fine") for (let k = 0; k < 14; k++) thud(buf, t0 + Ti * (0.5 + 0.5 * (k / 14)) + 0.01 * r(), 700 + 150 * r(), 0.007, 0.5 * (0.6 + 0.4 * Math.abs(r())));
    if (syn.crk === "coarse") { for (let k = 0; k < 6; k++) thud(buf, t0 + Ti * (0.08 + 0.55 * (k / 6)) + 0.02 * r(), 330 + 60 * r(), 0.016, 0.6 * (0.6 + 0.4 * Math.abs(r()))); for (let k = 0; k < 3; k++) thud(buf, tE + Te * (0.1 + 0.2 * k), 300, 0.016, 0.4); }
    if (syn.wheeze) { const a = num(syn.wamp, 0.3); tone(buf, tE, Te * 0.95, 410, a, [0.3, 0.1], bump(0.3)); tone(buf, tE + 0.1, Te * 0.8, 290, a * 0.7, [0.25], bump(0.4)); tone(buf, tE + 0.25, Te * 0.6, 520, a * 0.5, [0.2], bump(0.5)); }
    if (syn.stridor) tone(buf, t0, Ti, 560, 0.4, [0.5, 0.25, 0.1], bump(0.45));
    if (syn.rhonchi) { tone(buf, t0 + 0.1, Ti * 0.85, 140, 0.3, [0.7, 0.5, 0.35, 0.2], bump(0.5)); tone(buf, tE, Te * 0.8, 125, 0.34, [0.7, 0.5, 0.35, 0.2], bump(0.35)); }
    if (syn.prub) { const creak = (x: number) => bump(0.5)(x) * (0.5 + 0.5 * Math.sign(Math.sin(2 * Math.PI * 22 * x * Ti))) ; noise(buf, t0 + Ti * 0.45, Ti * 0.5, 380, 0.7, 0.5, creak, r); noise(buf, tE, Te * 0.35, 380, 0.7, 0.45, creak, r); }
  }
  return finish(buf, piece);
}
/** The bell brings out low sounds, the diaphragm high ones; then the level is set so the loudest moment just fits. */
function finish(buf: Float32Array, piece: "bell" | "diaph"): Float32Array {
  if (piece === "bell") { let y = 0; const a = 1 - Math.exp((-2 * Math.PI * 260) / RATE); for (let i = 0; i < buf.length; i++) { y += a * (buf[i] - y); buf[i] = y * 1.3; } }
  else { let y = 0; const a = 1 - Math.exp((-2 * Math.PI * 28) / RATE); for (let i = 0; i < buf.length; i++) { y += a * (buf[i] - y); buf[i] -= y * 0.6; } }
  let peak = 0; for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i])); if (peak > 0.95) { const k = 0.95 / peak; for (let i = 0; i < buf.length; i++) buf[i] *= k; }
  return buf;
}
export function render(l: Listen): Float32Array { return l.kind === "heart" ? heart(l.syn, 8, l.piece) : lung(l.syn, 9, l.piece); }
/** Loudness (RMS) of a stretch of samples: used by the tests and by the little level meter. */
export function rms(buf: Float32Array, from: number, to: number): number { let s = 0; const a = Math.max(0, Math.round(from * RATE)), b = Math.min(buf.length, Math.round(to * RATE)); for (let i = a; i < b; i++) s += buf[i] * buf[i]; return Math.sqrt(s / Math.max(1, b - a)); }
