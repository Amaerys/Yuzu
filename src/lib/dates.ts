// Dates are always dd/mm/yyyy (the user's standing preference), times 24-hour.
const p2 = (n: number) => String(n).padStart(2, "0");
export const fmtDate = (t: number | Date) => { const d = new Date(t); return `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`; };
export const fmtTime = (t: number | Date) => { const d = new Date(t); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
export const fmtDateTime = (t: number | Date) => `${fmtDate(t)} ${fmtTime(t)}`;

/**
 * 2.4: the study day an instant belongs to, as a whole number that goes up by one per calendar day in this device's time
 * zone; a study day starts at the rollover hour (04:00 by default), so 02:00 on Tuesday still counts for Monday. One helper
 * for the streak and the heat map: the heat map used to step back in fixed 24-hour blocks, which shifts by an hour across a
 * daylight-saving change (none in Riyadh; in Germany 70 of 158 early-morning reviews landed on another day than the streak's).
 */
export function studyDay(ts: number, rollover: number): number { const d = new Date(ts); const day = Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000); return d.getHours() < rollover ? day - 1 : day; }
/** When study day `day` (a number from studyDay) begins: local midnight of that calendar day plus the rollover hour. */
export function studyDayStart(day: number, rollover: number): number { const u = new Date(day * 86400000); return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), rollover, 0, 0, 0).getTime(); }
