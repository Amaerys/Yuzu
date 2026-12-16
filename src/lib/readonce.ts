// Read-once pages (2.0): story pages, letters, chapter openings, lecture intros, case vignettes. Shown in their place among
// the new cards with only a Continue button, then they leave the reviews (still in the Library, the story reader and
// listening). "recap:30" brings the page back once, 30 days later, as a reading and not a test.
import type { Card } from "./model";
const DAY = 86_400_000;
/** "once" | "recap:N" (N days, 1–3650); anything else is dropped. */
export function cleanRead(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined; const s = v.trim().toLowerCase(); if (s === "once") return "once";
  const m = /^recap:(\d{1,4})$/.exec(s); if (m) { const n = Number(m[1]); if (n >= 1 && n <= 3650) return "recap:" + n; }
  return undefined;
}
/** Where a page goes after it has been read: back once after the recap days, otherwise far out of the way. */
export function readThrough(next: Card, read: string, now: number): Card {
  const m = /^recap:(\d+)$/.exec(read); const days = m && next.reps <= 1 ? Number(m[1]) : 36_500;
  return { ...next, state: "review", step: 0, due: now + days * DAY, stability: Math.max(next.stability, days) };
}
