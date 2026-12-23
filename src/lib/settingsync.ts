import { cleanCodex } from "./codex";
// Settings sync, field by field. Each synced setting carries its own change time in `stamps` (like Orange's valueAt), so a
// change on one device survives an unrelated change on another. Device-only settings (look, sound, this device's habits,
// where it syncs) never travel. Settings written by older Yuzu versions carry only one `updatedAt` for the whole object:
// they still merge, as if every field had changed at that time (which is what those versions meant).

import { cleanDeckOpts, cleanDeckStyles, unknownKeys } from "./deckopts";

/** Settings that belong to this phone, tablet or computer: never sent, never taken from another device or from a backup file. */
export const DEVICE_ONLY = ["sync", "deviceName", "nightCards", "swipe", "typeAnswers", "mediaDownload", "theme", "sfx", "autoplay", "cardStyle", "cardArt", "todayLayout"] as const;
const DEVICE = new Set<string>(DEVICE_ONLY);
const META = new Set(["updatedAt", "stamps"]);
/** Objects whose fields are stamped one by one (the rota read on one device, Drive-is-master toggled on another). */
const NESTED = new Set(["google", "deckOpts", "deckStyles", "loopDone", "reader", "storySaid", "readerMarks", "readerWords", "deckSave", "explains", "codex", "optsShown"]);
/** 2.2.1: the stamped maps that an undo puts back as they were (null means "removed" in them, and their cleaners keep it). */
const NULLABLE = ["deckOpts", "deckStyles", "deckSave"];
/** The fallback stamp for fields never stamped individually (settings saved before per-field stamps). */
const BASE = "*";
/** Stamp-only key: when a story's save file (deckSave.<root>) last lost a flag. It is not a setting; it travels with the stamps. */
const CUT = "deckSaveCut.";

export type Stamps = Record<string, number>;
type Obj = Record<string, any>;

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const maxOf = (st: Stamps | undefined) => { let m = 0; if (st) for (const v of Object.values(st)) if (typeof v === "number" && v > m) m = v; return m; };
/** A legacy write: updatedAt newer than every stamp means an older Yuzu changed something without stamping it. */
const legacy = (s: Obj) => { const u = Number(s?.updatedAt) || 0; return u > maxOf(s?.stamps) ? u : 0; };
/** When `key` last changed in these settings. */
export function stampOf(s: Obj, key: string): number { const st: Stamps | undefined = s?.stamps; return Math.max(st?.[key] ?? st?.[BASE] ?? 0, legacy(s)); }

/** The synced keys present in `s` ("google.rota" for the nested ones). */
export function syncedKeys(s: Obj): string[] {
  const out: string[] = [];
  for (const k of Object.keys(s ?? {})) {
    if (DEVICE.has(k) || META.has(k) || s[k] === undefined) continue;
    if (NESTED.has(k) && s[k] && typeof s[k] === "object" && !Array.isArray(s[k])) { for (const sub of Object.keys(s[k])) out.push(`${k}.${sub}`); }
    else out.push(k);
  }
  return out;
}
const get = (s: Obj, key: string) => { const i = key.indexOf("."); return i < 0 ? s?.[key] : s?.[key.slice(0, i)]?.[key.slice(i + 1)]; };
function put(s: Obj, key: string, v: unknown) { const i = key.indexOf("."); if (i < 0) { s[key] = v; return; } const top = key.slice(0, i); s[top] = { ...(s[top] ?? {}), [key.slice(i + 1)]: v }; }
/** A value as text with its keys in one order, for the fixed way round when two changes carry the same time. */
const flat = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, (x as Obj)[key]])) : x)) ?? "";
const clone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
/** This device's stamps, starting from the whole-object time when the settings predate per-field stamps. */
function ownStamps(s: Obj): Stamps { return s?.stamps ? { ...s.stamps } : { [BASE]: Number(s?.updatedAt) || 0 }; }

/**
 * Stamp what a save changed. Only synced fields whose value differs get the new time; `updatedAt` moves only when one did,
 * so a colour change on the tablet never makes its stale study settings look newer than the phone's.
 */
export function stampChanges<T extends Obj>(prev: T, next: T, t: number, only?: string[]): T {
  const stamps = ownStamps(prev); let changed = false; const look = only ? new Set(only) : null;
  // 2.2.1: an entry left out of the deck options, deck looks or story save files is written as null, the way the app's own
  // removals write it. Putting an earlier map back (undoing a story's very first choice, undoing "No limits") leaves out what was
  // added since, and a missing entry says nothing to the other devices: what was taken back here stayed in place on them for good.
  for (const top of NULLABLE) {
    if ((look && !look.has(top)) || !prev?.[top] || typeof prev[top] !== "object" || Array.isArray(prev[top])) continue;
    const now = next?.[top] && typeof next[top] === "object" && !Array.isArray(next[top]) ? (next[top] as Obj) : {}; let filled: Obj | null = null;
    for (const key of Object.keys(prev[top])) if (prev[top][key] !== undefined && !(key in now)) (filled ??= { ...now })[key] = null;
    if (filled) next = { ...next, [top]: filled } as T;
  }
  for (const k of syncedKeys(next)) { if (look && !look.has(k.split(".")[0])) continue; if (!same(get(prev, k), get(next, k))) { stamps[k] = t; changed = true; } }
  // 2.1: a story's save file that lost a flag (a restart, undoing a choice) remembers when. Two devices join their flags only
  // while they agree on that moment (see mergeSettings); otherwise a flag taken away would come back from the other device.
  if ((!look || look.has("deckSave")) && prev?.deckSave && typeof prev.deckSave === "object") {
    for (const root of Object.keys(prev.deckSave)) {
      const p = prev.deckSave[root], n = next?.deckSave?.[root];
      if (p && typeof p === "object" && (!n || typeof n !== "object" || Object.keys(p).some((f) => !(f in n)))) stamps[CUT + root] = t;
    }
  }
  return { ...next, stamps, updatedAt: changed ? Math.max(t, Number(prev.updatedAt) || 0) : Number(prev.updatedAt) || 0 };
}

/**
 * Merge another device's settings into this device's, field by field: the later change of each field wins, device-only
 * fields stay as they are here. Returns the merged settings and the synced keys whose value (or, 2.2.1, whose later change time) came from `remote`.
 */
export function mergeSettings<T extends Obj>(local: T, remote: Obj | null | undefined): { settings: T; changed: string[] } {
  if (!remote || typeof remote !== "object") return { settings: local, changed: [] };
  const out: Obj = { ...local }; const stamps = ownStamps(local); const changed: string[] = [];
  for (const k of syncedKeys(remote)) {
    const rs = stampOf(remote, k), ls = stampOf(local, k);
    // 2.1: a story's save file is a set of flags that only grows (a reset writes null for the whole root). Two devices that each
    // set a flag before they synced both keep theirs: the flags are joined, and a flag both set goes to the later side. Before,
    // the later device's whole save file replaced the other's, and choices made there were forgotten.
    if (k.startsWith("deckSave.")) {
      const r0 = get(remote, k), l0 = get(local, k);
      const cut = CUT + k.slice(9); const rc = Number(remote?.stamps?.[cut]) || 0, lc = Number(local?.stamps?.[cut]) || 0;
      if (rc !== lc) {
        // One side restarted the story or took a choice back since the other knew: that side's save file stands whole.
        // (2.2.1: both sides end with the same time for it, whichever one pulls; the side that kept its own file used to keep its own time too)
        const m = Math.max(rs, ls);
        if (rc > lc) { if (!same(r0, l0)) put(out, k, clone(r0)); stamps[cut] = rc; }
        if (rc > lc || m !== ls) changed.push(k);
        stamps[k] = m;
        continue;
      }
      if (r0 && l0 && typeof r0 === "object" && typeof l0 === "object" && !Array.isArray(r0) && !Array.isArray(l0)) {
        /* (2.2.1: two changes stamped the same millisecond go one fixed way round, so both devices pick the same flags) */
        const rOver = rs !== ls ? rs > ls : flat(r0) > flat(l0);
        const j: Obj = rOver ? { ...l0, ...r0 } : { ...r0, ...l0 }; const joined: Obj = {}; for (const f of Object.keys(j).sort()) joined[f] = j[f]; // one order on every device
        const moved = !same(joined, l0); if (moved) put(out, k, joined);
        if (rs > ls) stamps[k] = rs;
        if (moved || rs > ls) changed.push(k);
        continue;
      }
    }
    const rv = get(remote, k);
    // 2.2.1: the same time on both sides with different values (two devices that changed one setting in the same millisecond,
    // or that both started from one backup): one fixed side wins, so both devices end with the same value. Each kept its own.
    if (rs < ls || (rs === ls && (same(rv, get(local, k)) || flat(rv) <= flat(get(local, k))))) continue;
    if (!same(rv, get(local, k))) put(out, k, clone(rv));
    // 2.2.1: a key whose value is the same but whose time is later there is reported too, so the caller keeps the later time.
    // The store only saved a merge that changed a value; two devices then kept different times for the same setting, their
    // settings files never matched, and each sync of either one uploaded its own again.
    changed.push(k); stamps[k] = rs;
  }
  // An older Yuzu stamped the whole object: every unstamped field here now holds its value as of that time (taken above or newer here).
  const rl = legacy(remote); if (rl) stamps[BASE] = Math.max(stamps[BASE] ?? 0, rl);
  out.stamps = stamps; out.updatedAt = Math.max(Number(local.updatedAt) || 0, Number(remote.updatedAt) || 0, maxOf(stamps));
  return { settings: out as T, changed };
}

/** What a device sends: the synced fields and their stamps, nothing that belongs to this device. */
export function shareable<T extends Obj>(s: T): Obj { const out: Obj = {}; for (const [k, v] of Object.entries(s)) if (!DEVICE.has(k)) out[k] = v; return out; }

/** Settings from outside (a backup file, another device): drop this device's own fields. */
export function withoutDeviceFields(s: Obj): Obj { const out: Obj = {}; for (const [k, v] of Object.entries(s ?? {})) if (!DEVICE.has(k) && !META.has(k)) out[k] = v; return out; }

const num = (v: unknown, lo: number, hi: number, dflt: number, int = true) => { let n = typeof v === "number" ? v : Number(v); if (!Number.isFinite(n)) return dflt; if (int) n = Math.round(n); return Math.min(hi, Math.max(lo, n)); };
const oneOf = <T,>(v: unknown, list: readonly T[], dflt: T): T => (list.includes(v as T) ? (v as T) : dflt);
const arr = (v: unknown, dflt: any[]) => (Array.isArray(v) ? v : dflt);
const obj = (v: unknown, dflt: Obj): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : dflt);

/**
 * 2.4: a setting, deck option or entry field this Yuzu has no name for is kept exactly as it came (unknownKeys), so a device on an
 * older Yuzu no longer strips what a newer one added when it saves and syncs. What is still put back to a default here is a value
 * this Yuzu cannot work with in a place it does know (an unknown choice, a number out of range): a release that adds such a value
 * raises DATA_FORMAT (sync.ts), and an older device then stops before it reads the settings at all.
 *
 * Keep settings inside what the app can work with, whatever wrote them (a slider, a backup file, another device, an old version):
 * no negative new-card limits, no goal of 0, no 100-year intervals from a target recall of 0.
 */
export function sanitizeSettings<T extends Obj>(s: T, d: Obj): T {
  const o: Obj = { ...s };
  o.newPerDay = num(o.newPerDay, 0, 9999, d.newPerDay);
  o.dailyGoal = num(o.dailyGoal, 1, 99999, d.dailyGoal);
  o.maxReviewsPerDay = num(o.maxReviewsPerDay, 0, 99999, d.maxReviewsPerDay);
  o.rollover = num(o.rollover, 0, 23, d.rollover);
  o.timebox = num(o.timebox, 0, 240, d.timebox ?? 0);
  o.restDays = num(o.restDays, 0, 6, d.restDays);
  o.leechThreshold = num(o.leechThreshold, 2, 99, d.leechThreshold);
  o.retireAskYears = num(o.retireAskYears, 1, 100, d.retireAskYears);
  o.retireAutoYears = num(o.retireAutoYears, 0, 100, d.retireAutoYears);
  o.dueOrder = oneOf(o.dueOrder, ["due", "forgotten", "shuffle", "rescue"] as const, d.dueOrder);
  o.leechAction = oneOf(o.leechAction, ["claude", "pause", "ask"] as const, d.leechAction);
  o.theme = oneOf(o.theme, ["yuzu", "orange", "gameboy", "night"] as const, d.theme);
  o.cardStyle = oneOf(o.cardStyle, ["yuzu", "deck"] as const, d.cardStyle);
  o.cardArt = oneOf(o.cardArt, ["off", "subtle", "rich"] as const, d.cardArt);
  o.claudeLoop = typeof o.claudeLoop === "boolean" ? o.claudeLoop : d.claudeLoop;
  o.loopNote = typeof o.loopNote === "string" ? o.loopNote.slice(0, 1000) : d.loopNote;
  o.loopDone = cleanLoopDone(o.loopDone);
  o.todayLayout = oneOf(o.todayLayout, ["calm", "full"] as const, d.todayLayout);
  const ed = arr(o.easyDays, d.easyDays); o.easyDays = ed.length === 7 ? ed.map((x: unknown, i: number) => num(x, 0, 1, d.easyDays[i] ?? 1, false)) : d.easyDays.slice();
  for (const k of ["pins", "smart", "deadlines", "hiddenFields", "applied"]) o[k] = arr(o[k], d[k]);
  for (const k of ["bosses", "deckMap"]) o[k] = obj(o[k], d[k]);
  o.deckOpts = cleanDeckOpts(o.deckOpts); o.deckStyles = cleanDeckStyles(o.deckStyles);
  // 2.1: the limits that were set before "No limits" was ticked (unticking puts them back). Anything else here is dropped.
  if (o.limitsBefore !== undefined) {
    const b = o.limitsBefore as Obj | null; let out: Obj | null = null;
    if (b && typeof b === "object" && !Array.isArray(b)) {
      out = { ...unknownKeys(b, ["newPerDay", "maxReviewsPerDay", "decks"]), newPerDay: num(b.newPerDay, 0, 9998, 20), maxReviewsPerDay: num(b.maxReviewsPerDay, 0, 99999, 0) }; const decks: Obj = {}; // (2.4: what a newer Yuzu added is kept)
      if (b.decks && typeof b.decks === "object" && !Array.isArray(b.decks)) for (const [p, v] of Object.entries(b.decks as Obj).slice(0, 2000)) { if (!p || p.length > 400 || !v || typeof v !== "object") continue; const e: Obj = { ...unknownKeys(v, ["newPerDay", "newPerChapter"], 400, 10) }; for (const k of ["newPerDay", "newPerChapter"]) if (typeof v[k] === "number" && Number.isFinite(v[k])) e[k] = Math.max(0, Math.min(9998, Math.round(v[k]))); if (Object.keys(e).length) decks[p] = e; }
      out.decks = decks;
    }
    o.limitsBefore = out;
  }
  // 1.15: story save files (deck root → a few short flags) and explain-it answers (note id → text), kept within bounds
  if (o.deckSave !== undefined) { const out: Obj = {}; if (o.deckSave && typeof o.deckSave === "object" && !Array.isArray(o.deckSave)) for (const [root, v] of Object.entries(o.deckSave as Obj).slice(0, 500)) { if (v === null) { out[root] = null; continue; } if (!v || typeof v !== "object" || Array.isArray(v) || root.length > 400) continue; const f: Obj = {}; for (const [k, x] of Object.entries(v as Obj).slice(0, 200)) if (/^[\w.-]{1,40}$/.test(k) && (typeof x === "string" || typeof x === "number")) f[k] = String(x).slice(0, 80); out[root] = f; } o.deckSave = out; }
  if (o.explains !== undefined) { const out: Obj = {}; if (o.explains && typeof o.explains === "object" && !Array.isArray(o.explains)) for (const [nid, v] of Object.entries(o.explains as Obj).slice(0, 5000)) { if (v === null) { out[nid] = null; continue; } const t = (v as Obj)?.t; if (typeof t === "string" && t.trim()) out[nid] = { ...unknownKeys(v as Obj, ["t", "at"], 400, 10), t: t.slice(0, 4000), at: Number((v as Obj).at) || 0 }; } o.explains = out; }
  // 2.5: the two learning switches (absent means on) and the cards whose options always show (card id → when; null: taken back)
  for (const k of ["ladder", "perfectGood"]) if (o[k] !== undefined && typeof o[k] !== "boolean") delete o[k];
  if (o.optsShown !== undefined) { const out: Obj = {}; if (o.optsShown && typeof o.optsShown === "object" && !Array.isArray(o.optsShown)) for (const [cid, v] of Object.entries(o.optsShown as Obj).slice(0, 20000)) if (cid.length <= 200 && (v === null || (typeof v === "number" && Number.isFinite(v)))) out[cid] = v; o.optsShown = out; }
  // 2.0: story codexes (deck root → entries), kept within bounds
  if (o.codex !== undefined) { const out: Obj = {}; if (o.codex && typeof o.codex === "object" && !Array.isArray(o.codex)) for (const [root, v] of Object.entries(o.codex as Obj).slice(0, 50)) { if (!root || root.length > 400) continue; out[root] = v === null ? null : cleanCodex(v); } o.codex = out; }
  // 1.13: where each book was left (one stamped entry per book), and what was answered at a story's choice cards.
  for (const k of ["reader", "storySaid", "readerMarks", "readerWords"]) { const v = o[k]; const out: Record<string, unknown> = {}; if (v && typeof v === "object" && !Array.isArray(v)) for (const [id, e] of Object.entries(v as Record<string, unknown>)) if (id.length <= 200 && (e === null || (e && typeof e === "object" && !Array.isArray(e) && JSON.stringify(e).length <= 1400))) out[id] = e; o[k] = out; }
  const m = obj(o.mastery, d.mastery); o.mastery = { ...unknownKeys(m, ["developing", "mastered", "durable"], 400, 10), developing: num(m.developing, 1, 36500, d.mastery.developing, false), mastered: num(m.mastered, 1, 36500, d.mastery.mastered, false), durable: num(m.durable, 1, 36500, d.mastery.durable, false) };
  const sc = obj(o.scheduler, d.scheduler); const w = Array.isArray(sc.w) && sc.w.every((x: unknown) => typeof x === "number" && Number.isFinite(x)) ? sc.w : d.scheduler.w;
  const steps = (v: unknown, dflt: number[]) => (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "number" && Number.isFinite(x) && x > 0) ? v : dflt); // 2.1: an empty list made a due date NaN
  o.scheduler = { ...sc, w, desiredRetention: num(sc.desiredRetention, 0.7, 0.99, d.scheduler.desiredRetention, false), maximumInterval: num(sc.maximumInterval, 1, 36500, d.scheduler.maximumInterval), learningSteps: steps(sc.learningSteps, d.scheduler.learningSteps), relearningSteps: steps(sc.relearningSteps, d.scheduler.relearningSteps) };
  o.google = { ...d.google, ...obj(o.google, d.google) };
  return o as T;
}

/** week → question id → "done" | "dismissed"; anything else is dropped (a removed week syncs as null and is dropped here). */
function cleanLoopDone(x: unknown): Record<string, Record<string, "done" | "dismissed">> {
  const out: Record<string, Record<string, "done" | "dismissed">> = {}; if (!x || typeof x !== "object" || Array.isArray(x)) return out;
  for (const [w, v] of Object.entries(x as Record<string, unknown>)) { if (!/^\d{4}-\d{2}-\d{2}$/.test(w) || !v || typeof v !== "object") continue; const m: Record<string, "done" | "dismissed"> = {}; for (const [q, s] of Object.entries(v as Record<string, unknown>)) if ((s === "done" || s === "dismissed") && q.length <= 120) m[q] = s; out[w] = m; }
  return out;
}
