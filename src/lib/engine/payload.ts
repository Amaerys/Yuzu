// What a card can carry for the app to play (1.15). A playable card is an ordinary note with a readable front and back; the
// data sits in a hidden element of one of its fields. An app that does not know a kind (an older Yuzu, Anki, a sync partner)
// just shows the card.
//   new form:  <span hidden data-yuzu="scene" data-v="1" data-p="BASE64(JSON)"></span>
//   older decks: data-yuzu-case / -sim / -lab / -listen (base64 or escaped JSON) and data-yuzu-spot (child spans with x, y, r)
export type Kind = "scene" | "spot" | "bench" | "listen" | "ecg" | "explain" | "faces"
  // 2.0: more right answers, and the drills (lib/engine/drills.ts, ui/Drills.tsx)
  | "accept" | "dictate" | "transform" | "hunt" | "grid" | "sequence" | "pairs" | "produce" | "say";
/** The newest version of each kind this app plays. A card asking for more is shown as a plain card. */
export const KNOWN: Record<Kind, number> = { scene: 1, spot: 1, bench: 1, listen: 1, ecg: 1, explain: 1, faces: 1, accept: 1, dictate: 1, transform: 1, hunt: 1, grid: 1, sequence: 1, pairs: 1, produce: 1, say: 1 };
/** The kinds a drill panel plays (2.0). */
export const DRILL_KINDS: Kind[] = ["dictate", "transform", "hunt", "grid", "sequence", "pairs", "produce", "say"];
export interface Payload { kind: Kind; v: number; data: unknown; /** which field of the note it was found in */ field: number; /** the dialect it was written in */ from: string }
const MAX = 400_000;
const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
export function b64json(s: string): unknown {
  const raw = unesc(s).trim(); if (!raw || raw.length > MAX) return null;
  try { if (raw[0] === "{" || raw[0] === "[") return JSON.parse(raw);
    const bin = atob(raw.replace(/-/g, "+").replace(/_/g, "/")); const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0)); return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
}
const OLD: Record<string, Kind> = { case: "scene", sim: "scene", scene: "scene", lab: "bench", model: "bench", bench: "bench", listen: "listen", ecg: "ecg", explain: "explain", faces: "faces" };
const attr = (tag: string, name: string) => { const m = new RegExp(`\\s${name}=(?:"([^"]*)"|'([^']*)')`).exec(tag); return m ? m[1] ?? m[2] ?? "" : null; };
/** Every playable payload in a note's fields, in field order. Broken or oversized data is skipped. */
export function findPayloads(fields: string[]): Payload[] {
  const out: Payload[] = [];
  fields.forEach((f, field) => {
    if (!f || !f.includes("data-yuzu")) return;
    for (const m of f.matchAll(/<[a-z]+\b[^>]*\sdata-yuzu(?:-([a-z]+))?=(?:"([^"]*)"|'([^']*)')[^>]*>/gi)) {
      const tag = m[0]; const suffix = (m[1] ?? "").toLowerCase(); const val = m[2] ?? m[3] ?? "";
      if (!suffix) { // new form
        const kind = val.trim().toLowerCase() as Kind; if (!Object.hasOwn(KNOWN, kind)) continue;
        const v = Number(attr(tag, "data-v") ?? 1) || 1; const p = attr(tag, "data-p");
        const data = kind === "spot" && !p ? spotFromHtml(f, m.index ?? 0) : p ? b64json(p) : null; if (data === null) continue;
        out.push({ kind, v, data, field, from: "v" + v });
      } else if (suffix === "spot") { const data = spotFromHtml(f, m.index ?? 0); if (data) out.push({ kind: "spot", v: 1, data: { ...data, key: unesc(val) }, field, from: "spot" }); }
      else if (Object.hasOwn(OLD, suffix)) { const data = b64json(val); if (data && typeof data === "object") out.push({ kind: OLD[suffix], v: Number((data as any).v) || 1, data, field, from: suffix }); }
    }
  });
  return out;
}
/** The first payload this app can play (kind known, version not newer than the app's). */
export function playable(fields: string[], kinds?: Kind[]): Payload | null { return findPayloads(fields).find((p) => p.v <= KNOWN[p.kind] && (!kinds || kinds.includes(p.kind))) ?? null; }
/** Tap targets written as child spans: <span data-yuzu-spot="key"><span data-x="160" data-y="70" data-r="14">Trachea</span>…</span> */
export function spotFromHtml(html: string, at: number): { targets: { x: number; y: number; r: number; label: string }[] } | null {
  const rest = html.slice(at, at + 20_000); const open = rest.indexOf(">"); if (open < 0) return null; const targets: { x: number; y: number; r: number; label: string }[] = [];
  const re = /<span\b([^>]*\sdata-x=[^>]*)>([^<]*)<\/span>|<\/span>/gy; re.lastIndex = open + 1;
  for (let m = re.exec(rest); m; m = re.exec(rest)) { if (!m[1]) break; const x = Number(attr(m[0], "data-x")), y = Number(attr(m[0], "data-y")), r = Number(attr(m[0], "data-r") ?? 14); const label = unesc(m[2]).trim();
    if (Number.isFinite(x) && Number.isFinite(y) && label) targets.push({ x, y, r: Number.isFinite(r) && r > 0 ? r : 14, label }); if (targets.length >= 40) break; }
  return targets.length ? { targets } : null;
}
/** Wrap data for a card field (used by tests and by the card builders' documentation). */
export function envelope(kind: Kind, data: unknown, v = 1): string { const bytes = new TextEncoder().encode(JSON.stringify(data)); let bin = ""; for (const b of bytes) bin += String.fromCharCode(b); return `<span hidden data-yuzu="${kind}" data-v="${v}" data-p="${btoa(bin)}"></span>`; }
