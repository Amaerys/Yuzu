// Bench cards (1.15): sliders in, numbers and a drawing out; or the same model with the inputs rolled for you and a number to
// work out ("endless practice"). All formulas go through lib/engine/expr.ts.
import { calcSafe, type Vars } from "./expr";
export interface BInput { key: string; label: string; min: number; max: number; step: number; start: number; unit?: string }
export interface BOutput { key: string; label: string; expr: string; unit?: string; dp?: number; /** colour bands: the first whose test is true wins */ bands?: { when: string; tone: "ok" | "warn" | "bad"; say?: string }[] }
export interface BPlot { x: string; xmin: number; xmax: number; ymin: number; ymax: number; xlab?: string; ylab?: string; curves?: { expr: string; label?: string; dash?: boolean }[]; points?: { x: string; y: string; label?: string }[]; areas?: { x0: number; x1: number; y0: number; y1: number; label?: string }[] }
export interface BTask { text: string; /** true (non-zero) when the sliders meet the task */ check: string }
export interface BGen { /** the question; {key} is replaced by that input's rolled value */ ask: string; answer: string; tol?: number; /** tolerance as a share of the answer (0.05 = 5%) */ rel?: number; unit?: string; dp?: number; /** the worked answer, with {key} and {=formula} filled in */ worked?: string }
export interface Bench { title?: string; intro?: string; inputs: BInput[]; outputs: BOutput[]; plot?: BPlot; bars?: { label: string; expr: string; max: number; unit?: string }[]; tasks?: BTask[]; gen?: BGen; note?: string }
const S = (x: unknown, n = 400) => (x === null || x === undefined ? "" : String(x)).slice(0, n).trim(); const N = (x: unknown, d = 0) => (Number.isFinite(Number(x)) ? Number(x) : d);
export function toBench(data: unknown): Bench | null {
  if (!data || typeof data !== "object") return null; const d = data as any; if (!Array.isArray(d.inputs) || !d.inputs.length) return null;
  const inputs: BInput[] = d.inputs.slice(0, 8).map((i: any) => { const min = N(i.min), max = N(i.max, 1); const step = Math.max(1e-6, N(i.step, 1)); return { key: S(i.key, 24), label: S(i.label, 60) || S(i.key, 24), min, max, step, start: Math.min(max, Math.max(min, N(i.start, min))), unit: S(i.unit, 16) || undefined }; }).filter((i: BInput) => /^[A-Za-z_]\w*$/.test(i.key) && i.max > i.min);
  if (!inputs.length) return null;
  const outputs: BOutput[] = (Array.isArray(d.outputs) ? d.outputs : []).slice(0, 12).map((o: any) => ({ key: S(o.key, 24), label: S(o.label, 60), expr: S(o.expr, 600), unit: S(o.unit, 16) || undefined, dp: N(o.dp, 1), bands: Array.isArray(o.bands) ? o.bands.slice(0, 6).map((b: any) => ({ when: S(b.when, 300), tone: b.tone === "bad" || b.tone === "warn" ? b.tone : "ok", say: S(b.say, 120) || undefined })) : undefined })).filter((o: BOutput) => /^[A-Za-z_]\w*$/.test(o.key) && o.expr);
  const p = d.plot; const plot: BPlot | undefined = p && typeof p === "object" && N(p.xmax) > N(p.xmin) && N(p.ymax) > N(p.ymin) ? { x: /^[A-Za-z_]\w*$/.test(S(p.x, 24)) ? S(p.x, 24) : "x", xmin: N(p.xmin), xmax: N(p.xmax), ymin: N(p.ymin), ymax: N(p.ymax), xlab: S(p.xlab, 40) || undefined, ylab: S(p.ylab, 40) || undefined,
    curves: (Array.isArray(p.curves) ? p.curves : []).slice(0, 6).map((c: any) => ({ expr: S(c.expr, 600), label: S(c.label, 40) || undefined, dash: !!c.dash })), points: (Array.isArray(p.points) ? p.points : []).slice(0, 8).map((c: any) => ({ x: S(c.x, 300), y: S(c.y, 300), label: S(c.label, 40) || undefined })),
    areas: (Array.isArray(p.areas) ? p.areas : []).slice(0, 8).map((a: any) => ({ x0: N(a.x0), x1: N(a.x1), y0: N(a.y0), y1: N(a.y1), label: S(a.label, 40) || undefined })) } : undefined;
  const bars = Array.isArray(d.bars) ? d.bars.slice(0, 8).map((b: any) => ({ label: S(b.label, 40), expr: S(b.expr, 600), max: Math.max(1e-9, N(b.max, 1)), unit: S(b.unit, 16) || undefined })) : undefined;
  const tasks = Array.isArray(d.tasks) ? d.tasks.slice(0, 6).map((t: any) => ({ text: S(t.text, 300), check: S(t.check, 600) })).filter((t: BTask) => t.text && t.check) : d.task ? [{ text: S(d.task.text, 300), check: S(d.task.check, 600) }].filter((t) => t.text && t.check) : undefined;
  const g = d.gen; const gen: BGen | undefined = g && typeof g === "object" && S(g.ask) && S(g.answer) ? { ask: S(g.ask, 600), answer: S(g.answer, 600), tol: g.tol === undefined ? undefined : Math.abs(N(g.tol)), rel: g.rel === undefined ? undefined : Math.abs(N(g.rel)), unit: S(g.unit, 16) || undefined, dp: N(g.dp, 1), worked: S(g.worked, 1200) || undefined } : undefined;
  return { title: S(d.title, 120) || undefined, intro: S(d.intro, 600) || undefined, inputs, outputs, plot, bars, tasks: tasks?.length ? tasks : undefined, gen, note: S(d.note, 600) || undefined };
}
export const startVars = (b: Bench): Vars => Object.fromEntries(b.inputs.map((i) => [i.key, i.start]));
/** Inputs plus every output, worked out in order (an output may use the ones before it). */
export function compute(b: Bench, inputs: Vars): Vars { const v: Vars = { ...inputs }; for (const o of b.outputs) v[o.key] = calcSafe(o.expr, v); return v; }
export function bandOf(o: BOutput, v: Vars) { return o.bands?.find((b) => calcSafe(b.when, v) > 0) ?? null; }
/** A curve as points across the plot's x range (gaps where the formula gives no number). */
export function curve(b: Bench, expr: string, v: Vars, n = 80): [number, number][] { const p = b.plot!; const out: [number, number][] = []; for (let i = 0; i <= n; i++) { const x = p.xmin + ((p.xmax - p.xmin) * i) / n; out.push([x, calcSafe(expr, { ...v, [p.x]: x })]); } return out; }
/** Roll the inputs for a practice question: every input lands on one of its own steps, the same roll for the same seed. */
export function roll(b: Bench, seed: string): Vars { const v: Vars = {}; b.inputs.forEach((i) => { const n = Math.max(1, Math.round((i.max - i.min) / i.step)); let h = 2166136261; const key = seed + ":" + i.key; for (let k = 0; k < key.length; k++) h = Math.imul(h ^ key.charCodeAt(k), 16777619); h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13; v[i.key] = Number((i.min + ((h >>> 0) % (n + 1)) * i.step).toFixed(6)); }); return v; }
/** Fill {key} with a value and {=formula} with its result. */
export function fill(text: string, b: Bench, v: Vars): string { const all = compute(b, v); return text.replace(/\{=([^}]+)\}/g, (_, e) => trim(calcSafe(e, all))).replace(/\{(\w+)\}/g, (w, k) => (Object.hasOwn(all, k) ? trim(all[k]) : w)); }
const trim = (x: number) => (Number.isFinite(x) ? String(Number(x.toFixed(2))) : "–");
/** Is a typed number right? Within the absolute or relative tolerance (default: 2% or half of the last shown decimal). */
export function genRight(g: BGen, truth: number, typed: number): boolean { if (!Number.isFinite(truth) || !Number.isFinite(typed)) return false; const tol = Math.max(g.tol ?? 0, (g.rel ?? (g.tol === undefined ? 0.02 : 0)) * Math.abs(truth), 0.5 * 10 ** -(g.dp ?? 1)); return Math.abs(truth - typed) <= tol + 1e-9; }
/** A typed number: "7,35" and "7.35" both count. */
export function parseTyped(s: string): number { const t = s.trim().replace(",", ".").replace(/[^\d.eE+-]/g, ""); return t ? Number(t) : NaN; }
