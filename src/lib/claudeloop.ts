// The weekly Claude loop (1.11.0; the contract in the project doc claude/claude-loop.md, after Orange 9.4.0).
// Yuzu writes a weekly packet to Drive (My Apps/Yuzu/claude/yuzu-packet-<friday>.json); a scheduled Claude task reads it on
// Friday and writes yuzu-review-<friday>.json next to it. The review is outside input: parseReview cuts it to the limits,
// and an action only survives if it is on the allow-list below with every field in range. Nothing changes until a tap.
// Pure functions; tested in test/claudeloop.test.ts.

export const LOOP_SCHEMA = 1;
const DAY = 86400000;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The Friday that starts the Fri–Thu week holding `dayStartMs` (a study day's start), and the Thursday that ends it. */
export function loopWeek(dayStartMs: number): { start: string; end: string; startMs: number; endMs: number } {
  const d = new Date(dayStartMs); const back = (d.getDay() + 2) % 7; // Fri → 0, Sat → 1 … Thu → 6
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate() - back, d.getHours(), d.getMinutes());
  const e = new Date(s.getFullYear(), s.getMonth(), s.getDate() + 7, s.getHours(), s.getMinutes());
  return { start: iso(s), end: iso(new Date(e.getTime() - DAY)), startMs: s.getTime(), endMs: e.getTime() };
}

export type LoopError = { at: number; last: number; n: number; v: string; where: string; msg: string; stack?: string };
/** Remember an error: the same message from the same place is counted, not repeated; the 20 newest are kept. */
export function addError(list: LoopError[], e: { where: string; msg: string; stack?: string; v: string }, now = Date.now()): LoopError[] {
  const msg = String(e.msg ?? "").slice(0, 300); const where = String(e.where ?? "").slice(0, 60);
  const i = list.findIndex((x) => x.msg === msg && x.where === where && x.v === e.v);
  if (i >= 0) { const x = { ...list[i], last: now, n: list[i].n + 1 }; return [x, ...list.slice(0, i), ...list.slice(i + 1)]; }
  return [{ at: now, last: now, n: 1, v: e.v, where, msg, ...(e.stack ? { stack: String(e.stack).slice(0, 1200) } : {}) }, ...list].slice(0, 20);
}

// ------------------------------------------------------------------------------------------------ the review
export type LoopAction =
  | { kind: "suspend"; cardId: string }
  | { kind: "improve"; noteId: string; note: string }
  | { kind: "newPerDay"; value: number }
  | { kind: "deckNew"; path: string; value: number }
  | { kind: "retention"; value: number }
  | { kind: "postpone"; days: number };
export type LoopAnswer = { q: string; text: string; action?: LoopAction };
export type LoopReview = {
  schema: 1; app: "yuzu"; kind: "week" | "month"; week: { start: string; end: string }; writtenAt: string;
  headline: string; score: { value: number; why: string } | null; sections: { title: string; lines: string[] }[]; focus: string[];
  followUps: { text: string; status: string }[]; answers: LoopAnswer[]; full: { title: string; lines: string[] }[];
  shipped: { version: string; what: string }[]; needsYou: string[]; dropped: number;
};
const str = (x: unknown, max: number) => (typeof x === "string" ? x.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max) : "");
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const isoDate = (x: unknown) => (typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : "");
const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : NaN);
const ID = /^[\w.:-]{1,80}$/;
const STATUSES = ["followed", "not-followed", "worked", "did-not-work", "too-early"];

/** An action from the review, kept only when it is on the allow-list with every field in range; else null (the answer stays as text). */
export function cleanAction(a: any): LoopAction | null {
  if (!a || typeof a !== "object") return null;
  switch (a.kind) {
    case "suspend": return typeof a.cardId === "string" && ID.test(a.cardId) ? { kind: "suspend", cardId: a.cardId } : null;
    case "improve": return typeof a.noteId === "string" && ID.test(a.noteId) ? { kind: "improve", noteId: a.noteId, note: str(a.note, 200) } : null;
    case "newPerDay": { const v = num(a.value); return Number.isInteger(v) && v >= 0 && v <= 200 ? { kind: "newPerDay", value: v } : null; }
    case "deckNew": { const v = num(a.value); const p = str(a.path, 300); return p && !/^::|::$/.test(p) && Number.isInteger(v) && v >= 0 && v <= 200 ? { kind: "deckNew", path: p, value: v } : null; }
    case "retention": { const v = num(a.value); return v >= 0.8 && v <= 0.97 ? { kind: "retention", value: Math.round(v * 100) / 100 } : null; }
    case "postpone": { const v = num(a.days); return Number.isInteger(v) && v >= 2 && v <= 14 ? { kind: "postpone", days: v } : null; }
    default: return null;
  }
}
const lines = (x: unknown, n: number, max: number) => arr(x).map((l) => str(l, max)).filter(Boolean).slice(0, n);
const blocks = (x: unknown, n: number, ln: number) => arr(x).map((s: any) => ({ title: str(s?.title, 80), lines: lines(s?.lines, ln, 320) })).filter((s) => s.title || s.lines.length).slice(0, n);

/** A review file as Yuzu will show it, or null when it isn't one (wrong app, schema or week, not JSON, too big). */
export function parseReview(text: string): LoopReview | null {
  if (typeof text !== "string" || text.length > 200 * 1024) return null;
  let j: any; try { j = JSON.parse(text); } catch { return null; }
  if (!j || typeof j !== "object" || j.schema !== 1 || j.app !== "yuzu") return null;
  const start = isoDate(j.week?.start), end = isoDate(j.week?.end); if (!start || !end) return null;
  let dropped = 0;
  const answers = arr(j.answers).slice(0, 14).map((a: any) => { const q = str(a?.q, 120), t = str(a?.text, 600); if (!q || !t) return null; const act = a?.action == null ? null : cleanAction(a.action); if (a?.action != null && !act) dropped++; return { q, text: t, ...(act ? { action: act } : {}) }; }).filter(Boolean) as LoopAnswer[];
  const sv = num(j.score?.value);
  return {
    schema: 1, app: "yuzu", kind: j.kind === "month" ? "month" : "week", week: { start, end }, writtenAt: str(j.writtenAt, 40),
    headline: str(j.headline, 240), score: sv >= 0 && sv <= 100 ? { value: Math.round(sv), why: str(j.score?.why, 240) } : null,
    sections: blocks(j.sections, 6, 8), focus: lines(j.focus, 3, 320),
    followUps: arr(j.followUps).map((f: any) => ({ text: str(f?.text, 320), status: STATUSES.includes(f?.status) ? f.status : "" })).filter((f) => f.text).slice(0, 8),
    answers, full: blocks(j.full, 10, 14),
    shipped: arr(j.shipped).map((s: any) => ({ version: /^\d+\.\d+\.\d+$/.test(s?.version) ? s.version : "", what: str(s?.what, 320) })).filter((s) => s.version && s.what).slice(0, 6),
    needsYou: lines(j.needsYou, 6, 320), dropped,
  };
}
/** Of several review files for one week (name, name-2, name-3…), the one to show: the highest suffix. */
export function reviewRank(name: string): number { const m = /^yuzu-review-\d{4}-\d{2}-\d{2}(?:-(\d+))?\.json$/i.exec(name); return m ? Number(m[1] ?? 1) : 0; }

// ------------------------------------------------------------------------------------------------ the packet
export type PacketInput = {
  version: string; now: number; week: ReturnType<typeof loopWeek>; final: boolean; wants: "week" | "month";
  reviews: { cid: string; ts: number; rating: number; durationMs: number }[];
  cardDeck: (cid: string) => string; settings: { newPerDay: number; dailyGoal: number; desiredRetention: number; leechThreshold: number };
  due: number; overdue: number; totalCards: number; newCardsSeenThisWeek: number;
  leeches: { cardId: string; noteId: string; deck: string; text: string; lapses: number; suspended: boolean }[];
  improve: { noteId: string; deck: string; text: string; reasons: string[]; note: string }[];
  exams: { name: string; date: string; daysLeft: number; covered: number; onTrack: boolean; needNewPerDay: number }[];
  deckNewPerDay: Record<string, number>; errors: LoopError[]; failedSyncs: { at: number; msg: string }[]; note: string;
  lastReview: { week: string; answers: { q: string; action: string; status: string }[] } | null;
};
const pct = (ok: number, all: number) => (all ? Math.round((ok / all) * 100) : null);
/** The packet: this week's study in numbers, the cards that keep failing, what the owner marked, and errors. No tokens, no other apps. */
export function buildPacket(p: PacketInput) {
  const wk = p.reviews.filter((r) => r.ts >= p.week.startMs && r.ts < p.week.endMs);
  const days = new Map<string, { n: number; ok: number; ms: number }>();
  const decks = new Map<string, { n: number; ok: number; again: number }>();
  for (const r of wk) {
    const d = iso(new Date(r.ts)); const x = days.get(d) ?? { n: 0, ok: 0, ms: 0 }; x.n++; if (r.rating > 1) x.ok++; x.ms += Math.min(120000, Math.max(0, r.durationMs || 0)); days.set(d, x);
    const k = p.cardDeck(r.cid) || "(no deck)"; const y = decks.get(k) ?? { n: 0, ok: 0, again: 0 }; y.n++; if (r.rating > 1) y.ok++; else y.again++; decks.set(k, y);
  }
  const ok = wk.filter((r) => r.rating > 1).length;
  const deckRows = [...decks].sort((a, b) => b[1].n - a[1].n).slice(0, 15).map(([path, x]) => ({ path, reviews: x.n, recall: pct(x.ok, x.n), again: x.again, newPerDay: p.deckNewPerDay[path] ?? null }));
  const weekId = p.week.start;
  const questions: { id: string; kind: string; text: string; evidence: string; cardId?: string; noteId?: string; path?: string }[] = [];
  for (const l of p.leeches.filter((l) => !l.suspended).slice(0, 8)) questions.push({ id: `leech:${l.cardId}`, kind: "leech", text: "Forgotten again and again: rewrite it, split it, or pause it?", evidence: `${l.lapses} lapses · ${l.deck} · ${l.text}`, cardId: l.cardId, noteId: l.noteId });
  for (const d of deckRows) if (d.reviews >= 30 && d.recall !== null && d.recall < Math.round(p.settings.desiredRetention * 100) - 8) questions.push({ id: `slip:${d.path}:${weekId}`, kind: "slip", text: "Recall in this deck is well under the target this week: why, and what helps?", evidence: `${d.recall}% of ${d.reviews} reviews (target ${Math.round(p.settings.desiredRetention * 100)}%)`, path: d.path });
  if (p.overdue >= 50) questions.push({ id: `backlog:${weekId}`, kind: "backlog", text: "A backlog is building: spread it, slow new cards, or push through?", evidence: `${p.overdue} overdue, ${p.due} due today, ${p.settings.newPerDay >= 9999 ? "no daily limit on new cards" : `${p.settings.newPerDay} new a day`}` });
  if (p.note.trim()) questions.push({ id: `note:${weekId}`, kind: "note", text: p.note.trim().slice(0, 1000), evidence: "The owner's own question" });
  return {
    schema: LOOP_SCHEMA, app: "yuzu", version: p.version, generatedAt: new Date(p.now).toISOString(), week: { start: p.week.start, end: p.week.end, final: p.final }, wants: p.wants,
    /* 2.1: "No limits" is stored as 9999 new a day; the packet says so in words, so the number is not read as a plan */
    plan: { newPerDay: p.settings.newPerDay, ...(p.settings.newPerDay >= 9999 ? { noLimits: true } : {}), dailyGoal: p.settings.dailyGoal, targetRecall: Math.round(p.settings.desiredRetention * 100), leechAfter: p.settings.leechThreshold },
    summary: { reviews: wk.length, recall: pct(ok, wk.length), daysStudied: days.size, minutes: Math.round([...days.values()].reduce((s, x) => s + x.ms, 0) / 60000), newSeen: p.newCardsSeenThisWeek, dueNow: p.due, overdue: p.overdue, totalCards: p.totalCards },
    days: [...days].sort().map(([date, x]) => ({ date, reviews: x.n, recall: pct(x.ok, x.n), minutes: Math.round(x.ms / 60000) })),
    decks: deckRows, leeches: p.leeches.slice(0, 20), improve: p.improve.slice(0, 20), exams: p.exams,
    health: { errors: p.errors.slice(0, 20), failedSyncs: p.failedSyncs.slice(0, 10) },
    questions: questions.slice(0, 14), lastReview: p.lastReview,
  };
}
/** What the packet says, without the times: a packet is only written again when this changes. */
export function packetFingerprint(pk: ReturnType<typeof buildPacket>): string { const { generatedAt: _g, ...rest } = pk; let h = 5381; for (const ch of JSON.stringify(rest)) h = (Math.imul(h, 33) ^ ch.charCodeAt(0)) >>> 0; return h.toString(36); }

/** What a tap on an action does, in words (shown on its button). */
export function actionLabel(a: LoopAction): string {
  switch (a.kind) {
    case "suspend": return "Pause this card";
    case "improve": return "Mark it for Claude to rewrite";
    case "newPerDay": return `New cards a day: ${a.value}`;
    case "deckNew": return `${a.path.split("::").pop()}: ${a.value} new a day`;
    case "retention": return `Target recall: ${Math.round(a.value * 100)}%`;
    case "postpone": return `Spread the overdue over ${a.days} days`;
  }
}
