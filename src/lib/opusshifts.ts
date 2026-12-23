// 2.4.5: your shifts as Opus knows them. Opus (the rota app; its id in the Citrus family is "mandarin") writes shifts.json
// into its own Drive folder: one entry per day for you, with swaps you corrected and overtime included. Citrus's plan.json
// and the department's schedule files know neither, so a swap or an overtime day showed wrong in Yuzu (23/12/2026:
// off on the 20th read as a shift, the 22nd as free, overtime on the 23rd, 24th and 30th missing). Yuzu reads this file
// first; the plan and the schedule files only cover days Opus doesn't.
import { shiftInfo } from "./rota.js";

/** One day of yours in Opus's file: only what Yuzu uses is kept (never the roster of other people). */
export interface OpusDay { kind?: string; code?: string; label?: string; type?: string; start?: string; end?: string; overnight?: boolean; overtime?: boolean; dayKind?: string }
export interface OpusShifts { updatedAt: string; /** the last day Opus knows your shifts for, when it says so (Opus 2.8.0) */ knownTo?: string; days: Record<string, OpusDay> }
export type ShiftKind = "off" | "day" | "evening" | "late" | "night" | "leave" | "duty";
export interface ShiftFacts { code: string; kind: ShiftKind; label: string; hours: string; start?: number; overtime?: boolean }

const ISO = /^\d{4}-\d{2}-\d{2}$/; const HM = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const str = (v: unknown, max = 80) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const realDay = (iso: string) => { if (!ISO.test(iso)) return false; const d = new Date(iso + "T12:00:00Z"); return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso; };

/** Opus's shifts.json, checked: null when the text isn't that file (another app's, cut off, an old shape). */
export function parseShifts(text: string): OpusShifts | null {
  let j: any; try { j = JSON.parse(text); } catch { return null; }
  if (!j || typeof j !== "object" || Array.isArray(j) || !Array.isArray(j.days)) return null;
  const app = str(j.app).toLowerCase(); if (app !== "mandarin" && app !== "opus") return null;
  const days: Record<string, OpusDay> = {};
  for (const d of j.days) {
    if (!d || typeof d !== "object") continue; const date = str(d.date, 10); if (!realDay(date)) continue;
    const o: OpusDay = {}; for (const k of ["kind", "code", "label", "type", "dayKind"] as const) { const v = str(d[k]); if (v) o[k] = v; }
    for (const k of ["start", "end"] as const) { const v = str(d[k], 5); if (HM.test(v)) o[k] = v; }
    if (d.overnight === true) o.overnight = true; if (d.overtime === true) o.overtime = true;
    days[date] = o;
  }
  if (!Object.keys(days).length) return null;
  const knownTo = str(j.knownTo, 10);
  return { updatedAt: str(j.updatedAt, 40), ...(realDay(knownTo) ? { knownTo } : {}), days };
}

/** Opus's entry for a date, when it covers it: the day is listed, and not past the last day Opus says it knows. */
export function opusDay(s: OpusShifts | null | undefined, iso: string): OpusDay | null {
  const d = s?.days?.[iso]; if (!d) return null;
  if (s!.knownTo && iso > s!.knownTo) return null;
  return d;
}

const hourOf = (hm?: string) => { const m = hm ? HM.exec(hm) : null; return m ? Number(m[1]) + Number(m[2]) / 60 : undefined; };
const KINDS: ShiftKind[] = ["off", "day", "evening", "late", "night", "leave", "duty"];
/**
 * What Yuzu shows and plans with for one of Opus's days. Opus's own hours and label win (it holds the real key: D1 is
 * 09:00–21:00 there); the kind is Opus's when it names one, else the code's (SF is a late shift, not a night, though it
 * ends after midnight), else worked out from the hours, so a code Yuzu has never seen (QD: overtime) still reads right.
 */
export function opusFacts(o: OpusDay): ShiftFacts {
  const k = (o.kind ?? "").toLowerCase(), dk = (o.dayKind ?? "").toLowerCase();
  if (k === "off" || (!k && dk === "off")) return { code: "", kind: "off", label: "Off", hours: "" };
  const base = shiftInfo(o.code || o.type || "");
  const start = hourOf(o.start) ?? base.start, end = hourOf(o.end);
  const hours = o.start && o.end ? `${o.start.padStart(5, "0")}–${o.end.padStart(5, "0")}` : base.hours;
  const code = base.code || (o.overtime ? "OT" : "DUTY");
  if (k === "leave" || dk === "leave" || base.kind === "leave") return { code, kind: "leave", label: o.label || base.label || "Leave", hours: "" };
  let kind: ShiftKind;
  if (dk !== "off" && dk !== "duty" && (KINDS as string[]).includes(dk)) kind = dk as ShiftKind;
  else if (base.kind !== "duty" && base.kind !== "off") kind = base.kind;
  else if ((o.type ?? "").toUpperCase() === "N") kind = "night";
  else if ((o.type ?? "").toUpperCase() === "E") kind = "evening";
  else if (start === undefined) kind = o.overnight ? "night" : "duty";
  else if (start >= 17 || start < 4) kind = "night";
  else if (start >= 12) kind = "late";
  else if (start >= 10 && !(end !== undefined && end > start && end <= 21)) kind = "evening";
  else kind = "day";
  return { code, kind, label: o.label || (base.kind === "duty" ? code : base.label), hours, ...(start !== undefined ? { start } : {}), ...(o.overtime ? { overtime: true } : {}) };
}
