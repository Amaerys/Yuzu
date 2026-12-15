// Picture cards (1.15): tap the right place on the card's own picture, or name the part that lights up.
import { shuffled } from "../mcq";
export interface Target { x: number; y: number; r: number; label: string }
export interface Spot { targets: Target[]; /** "tap": find the named place. "name": a place lights up, pick its name. Unset: tap, and name once the card is mature. */ mode?: "tap" | "name"; key?: string }
export function toSpot(data: unknown): Spot | null {
  if (!data || typeof data !== "object") return null; const d = data as any; if (!Array.isArray(d.targets)) return null;
  const targets: Target[] = d.targets.slice(0, 40).map((t: any) => ({ x: Number(t.x), y: Number(t.y), r: Math.max(6, Number(t.r) || 14), label: String(t.label ?? "").slice(0, 120).trim() })).filter((t: Target) => Number.isFinite(t.x) && Number.isFinite(t.y) && t.label);
  return targets.length ? { targets, mode: d.mode === "tap" || d.mode === "name" ? d.mode : undefined, key: typeof d.key === "string" ? d.key.slice(0, 80) : undefined } : null;
}
/** Up to `n` targets to ask this time, a different pick each review. */
export function roundOf(s: Spot, seed: string, n = 4): number[] { return shuffled(s.targets.map((_, i) => i), seed).slice(0, Math.min(n, s.targets.length)); }
/** Which target a tap landed on: inside its circle (with some forgiveness for a finger), the nearest one winning. */
export function hit(s: Spot, x: number, y: number, slack = 1.35): number {
  let best = -1, bd = Infinity; s.targets.forEach((t, i) => { const d = Math.hypot(t.x - x, t.y - y); if (d <= t.r * slack && d < bd) { bd = d; best = i; } }); return best;
}
/** Wrong names to offer beside the right one (name mode): other targets of the same picture. */
export function nameOptions(s: Spot, i: number, seed: string, n = 4): number[] { const others = shuffled(s.targets.map((_, k) => k).filter((k) => k !== i && s.targets[k].label !== s.targets[i].label), seed).slice(0, n - 1); return shuffled([i, ...others], seed + ":o"); }
/** Every place found first time → Good (Easy is left to the user); one miss → Hard; more → Again. */
export function spotGrade(asked: number, misses: number): 1 | 2 | 3 { return misses === 0 ? 3 : misses === 1 && asked > 1 ? 2 : 1; }
