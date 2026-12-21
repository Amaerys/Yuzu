// A rhythm strip drawn from a recipe (1.15), so a card can say { rhythm: "vf" } instead of carrying a picture.
// Returned as millivolt samples; the screen turns them into a path. Shapes are schematic teaching shapes, not recordings.
export const RHYTHMS: Record<string, string> = { sinus: "Sinus rhythm", brady: "Sinus bradycardia", tachy: "Sinus tachycardia", af: "Atrial fibrillation", svt: "Narrow-complex tachycardia", vt: "Ventricular tachycardia", vf: "Ventricular fibrillation", tdp: "Torsades de pointes", asys: "Asystole", pea: "Organised rhythm (no pulse: PEA)", pea_wide: "Wide-complex rhythm (no pulse: PEA)", brady_pea: "Slow organised rhythm (no pulse: PEA)", chb: "Complete heart block", hyperk: "Slow, broad rhythm without P waves (severe hyperkalaemia)" };
const rng = (seed: string) => { let h = 2166136261; for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619); return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 1_000_000) / 1_000_000; }; };
const g = (t: number, at: number, w: number, a: number) => a * Math.exp(-(((t - at) / w) ** 2));
/** One beat at time t (seconds from the R wave). */
function beat(t: number, o: { p?: boolean; wide?: boolean; qt?: number; tallT?: boolean }): number {
  const w = o.wide ? 2.6 : 1; const qt = o.qt ?? 0.3;
  return (o.p === false ? 0 : g(t, -0.16, 0.025, 0.12)) + g(t, -0.03 * w, 0.01 * w, -0.1) + g(t, 0, 0.012 * w, o.wide ? 0.9 : 1.1) + g(t, 0.035 * w, 0.014 * w, o.wide ? -0.55 : -0.22) + g(t, qt * (o.wide ? 1.15 : 1), o.tallT ? 0.04 : 0.055, o.tallT ? 0.75 : o.wide ? -0.3 : 0.28);
}
export const SAMPLE_RATE = 125;
/** `seconds` of the rhythm at 125 samples a second. `rate` overrides the rhythm's usual rate (beats a minute). */
export function strip(rhythm: string, seconds = 6, rate?: number, seed = "yuzu"): number[] {
  rate = rate !== undefined && Number.isFinite(rate) && rate > 0 ? Math.min(300, Math.max(20, rate)) : undefined; // 2.1: a negative or endless rate never ends the loop below
  const r = rng(rhythm + seed); const n = Math.round(seconds * SAMPLE_RATE); const out = new Array<number>(n).fill(0); const kind = Object.hasOwn(RHYTHMS, rhythm) ? rhythm : "sinus";
  const wander = (i: number) => 0.03 * Math.sin((2 * Math.PI * i) / (SAMPLE_RATE * 3.7));
  if (kind === "asys") { for (let i = 0; i < n; i++) out[i] = wander(i) * 0.8 + (r() - 0.5) * 0.012; return out; }
  if (kind === "vf") { const parts = Array.from({ length: 5 }, () => ({ f: 3.5 + r() * 4, ph: r() * 6.28, a: 0.15 + r() * 0.25 })); for (let i = 0; i < n; i++) { const t = i / SAMPLE_RATE; out[i] = parts.reduce((s, p) => s + p.a * Math.sin(2 * Math.PI * p.f * t + p.ph + 0.6 * Math.sin(1.3 * t + p.ph)), 0) * (0.75 + 0.25 * Math.sin(0.9 * t)); } return out; }
  if (kind === "vt" || kind === "tdp") { const f = (rate ?? (kind === "vt" ? 180 : 230)) / 60; for (let i = 0; i < n; i++) { const t = i / SAMPLE_RATE; const ph = (t * f) % 1; const shape = Math.sin(2 * Math.PI * ph) + 0.35 * Math.sin(4 * Math.PI * ph + 0.9); out[i] = (kind === "tdp" ? 0.75 * Math.sin((2 * Math.PI * t) / 2.6) : 0.85) * shape; } return out; }
  const base = rate ?? ({ sinus: 75, brady: 42, tachy: 125, af: 110, svt: 185, pea: 70, pea_wide: 55, brady_pea: 32, chb: 36, hyperk: 48 } as Record<string, number>)[kind] ?? 75;
  const beats: number[] = []; let t = 0.35 + r() * 0.2; while (t < seconds + 1) { beats.push(t); const rr = 60 / base; t += kind === "af" ? rr * (0.55 + r() * 0.9) : rr * (1 + (r() - 0.5) * 0.04); }
  const wide = kind === "pea_wide" || kind === "chb" || kind === "hyperk"; const noP = kind === "af" || kind === "svt" || kind === "chb" || kind === "hyperk";
  for (let i = 0; i < n; i++) { const ti = i / SAMPLE_RATE; let v = wander(i); for (const b of beats) { const d = ti - b; if (d > -0.3 && d < 0.6) v += beat(d, { p: !noP, wide, qt: Math.min(0.34, 0.16 + 6 / base), tallT: kind === "hyperk" }); }
    if (kind === "af") v += 0.035 * Math.sin(2 * Math.PI * 6.3 * ti + 2 * Math.sin(1.7 * ti)) + (r() - 0.5) * 0.02;
    if (kind === "chb") { const pr = 60 / 88; const d = ((ti + 0.21) % pr) - 0.1; v += g(d, 0, 0.025, 0.12); } // P waves marching through at their own rate
    out[i] = v; }
  return out;
}
/** The strip as an SVG path in a w × h box (1 mV = h × 0.36). */
export function stripPath(samples: number[], w = 600, h = 110): string { const dx = w / (samples.length - 1); const y0 = h * 0.58; const k = h * 0.36; return samples.map((v, i) => `${i ? "L" : "M"}${(i * dx).toFixed(1)} ${(y0 - Math.max(-1.3, Math.min(1.5, v)) * k).toFixed(1)}`).join(""); }
