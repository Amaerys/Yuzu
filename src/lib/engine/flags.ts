// A story deck's save file (1.15): a few named flags per deck. A card sets one when it is answered
//   <span hidden data-yuzu-set="door=left"></span>            always
//   <span hidden data-yuzu-set="mercy=yes" data-on="right"></span>   only when a played card was answered right ("wrong": the other way)
// and any element can depend on one:  data-yuzu-if="door=left" · data-yuzu-if="door" (set at all) · data-yuzu-if="!door" (not set)
export function flagsToSet(fields: string[], played: boolean | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) { if (!f || !f.includes("data-yuzu-set")) continue;
    for (const m of f.matchAll(/<[a-z]+\b[^>]*\sdata-yuzu-set=(?:"([^"]*)"|'([^']*)')[^>]*>/gi)) { const on = /\sdata-on=["']?(right|wrong)/i.exec(m[0])?.[1]?.toLowerCase();
      if (on && (played === null || (on === "right") !== played)) continue; const [k, ...v] = (m[1] ?? m[2] ?? "").split("="); const key = k.trim(); if (/^[\w.-]{1,40}$/.test(key)) out[key] = v.join("=").trim().slice(0, 80) || "1"; } }
  return out;
}
export function flagTest(expr: string, flags: Record<string, string>): boolean {
  const e = expr.trim(); if (!e) return true; if (e[0] === "!") return !flagTest(e.slice(1), flags);
  const i = e.indexOf("="); if (i < 0) return Object.hasOwn(flags, e) && flags[e] !== "" && flags[e] !== "0"; return (flags[e.slice(0, i).trim()] ?? "") === e.slice(i + 1).trim();
}
/** Remove the parts of a rendered card whose condition the save file does not meet. */
export function applyFlags(root: ParentNode, flags: Record<string, string>): void { for (const el of [...root.querySelectorAll<HTMLElement>("[data-yuzu-if]")]) if (!flagTest(el.getAttribute("data-yuzu-if") ?? "", flags)) el.remove(); }
/** "Harder as you learn": the front written for how well the card is known. faces = [{ from: days of stability, front: html }], the highest `from` reached wins. */
export function faceFor(data: unknown, stability: number): string | null {
  if (!Array.isArray(data)) return null; let best: { from: number; front: string } | null = null;
  for (const f of data.slice(0, 8)) { const from = Number((f as any)?.from), front = (f as any)?.front; if (!Number.isFinite(from) || typeof front !== "string" || !front.trim() || front.length > 20000) continue; if (stability >= from && (!best || from > best.from)) best = { from, front }; }
  return best?.front ?? null;
}
