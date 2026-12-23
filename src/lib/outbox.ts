// 2.9: things handed over from Citrus (its hand-over contract 1). He types one line in Citrus, taps Save there, and the part
// that is for Yuzu arrives as one card in the "Inbox" deck. It comes two ways: in Citrus's own outbox.json on Drive (read at a
// sync), and at once by a link that carries the same item. Anyone can write such a link, so an item that came only by link is
// shown and waits for a tap; one whose id is in Citrus's own file is saved without asking. The card's id is cx-<item id>
// either way, so a second device, a second sync and the link never save it twice, and a card he deleted stays deleted.
// Everything here is plain text from outside: it is checked for type and length and escaped before it becomes a card.
export const OUTBOX_CONTRACT = 1;
export const OUTBOX_ACCEPTS = ["card"] as const;
export const OUTBOX_DECK = "Inbox";
export const OUTBOX_KEEP_MS = 60 * 86400e3;

export interface OutboxCard { id: string; at: number; front: string; back: string; lang?: string }
const ID = /^[A-Za-z0-9_-]{3,64}$/; const LANG = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const text = (x: unknown, max: number): string | null => (typeof x === "string" && x.trim() && x.length <= max ? x.trim() : null);

/** One item of the contract as a card for Yuzu, or null when it is not for Yuzu, not a type this version knows, or not well formed. */
export function parseOutboxItem(x: unknown, now = Date.now()): OutboxCard | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null; const it = x as Record<string, unknown>;
  if (it.to !== "yuzu" || it.type !== "card" || typeof it.id !== "string" || !ID.test(it.id)) return null;
  const d = it.data; if (!d || typeof d !== "object" || Array.isArray(d)) return null; const data = d as Record<string, unknown>;
  const front = text(data.front, 2000); if (!front) return null;
  const back = data.back === undefined || data.back === null || data.back === "" ? "" : text(data.back, 4000); if (back === null) return null;
  const lang = typeof data.lang === "string" && LANG.test(data.lang) ? data.lang : undefined;
  const t = typeof it.at === "string" ? Date.parse(it.at) : NaN; const at = Number.isFinite(t) && t <= now + 86400e3 ? t : now;
  return { id: it.id, at, front, back, lang };
}
/** The items for Yuzu in Citrus's outbox file (anything else in it is left alone). At most 200, the newest last. */
export function parseOutboxFile(x: unknown, now = Date.now()): OutboxCard[] {
  if (!x || typeof x !== "object") return []; const f = x as Record<string, unknown>;
  if (f.app !== "citrus" || f.kind !== "outbox" || !Array.isArray(f.items)) return [];
  const out: OutboxCard[] = []; const seen = new Set<string>();
  for (const raw of f.items.slice(-2000)) { const c = parseOutboxItem(raw, now); if (c && !seen.has(c.id)) { seen.add(c.id); out.push(c); } }
  return out.slice(-200);
}
/** The item a hand-over link carries after "#item=" (base64url of its JSON), or null. Nothing longer than a card needs is read. */
export function parseOutboxHash(hash: string, now = Date.now()): OutboxCard | null {
  const m = /(?:^#|&)item=([A-Za-z0-9_-]{8,12000})(?:&|$)/.exec(hash || ""); if (!m) return null;
  try {
    const b64 = m[1].replace(/-/g, "+").replace(/_/g, "/"); const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0)); return parseOutboxItem(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), now);
  } catch { return null; }
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
/** His words as card text: nothing in them is markup, a line break stays a line break. */
export const outboxHtml = (s: string) => esc(s).replace(/\r?\n/g, "<br>");
/** The pack that makes these cards (Yuzu's own pack format, so the usual import does the saving: no doubles, deletions respected). */
export function outboxPack(cards: OutboxCard[]) {
  return { yuzu_pack: 1, id: "citrus-outbox", name: "From Citrus", cards: cards.map((c) => ({ type: "basic", id: "cx-" + c.id, category: OUTBOX_DECK, front: outboxHtml(c.front), back: outboxHtml(c.back || "…"), ...(c.lang ? { lang: c.lang } : {}), tags: ["from::citrus"] })) };
}
export interface OutboxTaken { s: "done" | "no"; at: number; why?: string }
/** What the status file says about the hand-over: the types understood, and each item taken in the last 60 days. */
export function outboxStatus(taken: Record<string, OutboxTaken>, base: string, now = Date.now()) {
  const out: Record<string, { s: string; url?: string; why?: string }> = {};
  for (const [id, t] of Object.entries(taken)) { if (now - t.at > OUTBOX_KEEP_MS) continue; out[id] = t.s === "done" ? { s: "done", url: base + "?do=open&id=" + encodeURIComponent(OUTBOX_DECK) } : { s: "no", ...(t.why ? { why: t.why } : {}) }; }
  return { contract: OUTBOX_CONTRACT, accepts: [...OUTBOX_ACCEPTS], taken: out };
}

// 2.10.1: a card that came by link waits for a tap. The address is cleaned as soon as the link is read, so a reload (an update
// taken meanwhile, or the page thrown out by the phone) would lose it. It is kept for this tab until the answer.
const WAIT = "yuzu-take";
export function keepWaiting(card: OutboxCard | null): void {
  try { if (card) sessionStorage.setItem(WAIT, JSON.stringify(card)); else sessionStorage.removeItem(WAIT); } catch { /* private mode: it waits in memory only */ }
}
export function waitingCard(): OutboxCard | null {
  try {
    const j = JSON.parse(sessionStorage.getItem(WAIT) || "null");
    if (!j || typeof j !== "object" || typeof j.id !== "string" || !ID.test(j.id) || typeof j.front !== "string" || !j.front.trim() || j.front.length > 2000 || typeof j.back !== "string" || j.back.length > 4000) return null;
    return { id: j.id, at: Number.isFinite(j.at) ? j.at : 0, front: j.front, back: j.back, ...(typeof j.lang === "string" && LANG.test(j.lang) ? { lang: j.lang } : {}) };
  } catch { return null; }
}
