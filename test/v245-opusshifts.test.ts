// 2.4.5: Yuzu reads your shifts from Opus's shifts.json first (swaps and overtime included); Citrus's plan and the
// department's schedule files only stand in for days Opus doesn't cover. The names and days below are invented.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { fakeGoogle } from "./fake-google.ts";

const mem = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, String(v)), removeItem: (k: string) => mem.delete(k) };
let G = fakeGoogle();
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: any, init?: any) => { const u = String(url); if (/googleapis\.com/.test(u)) return G.fetchImpl(u, init ?? {}); return realFetch(url, init); }) as any;
const { setRetryScale, forgetTags, forgetVerified } = await import("../src/lib/google.ts");
const { readShifts } = await import("../src/lib/drive.ts");
const { parseShifts, opusDay, opusFacts } = await import("../src/lib/opusshifts.ts");
const { Store } = await import("../src/lib/store.ts");
before(() => { setRetryScale(0.002); localStorage.setItem("yuzu-google", JSON.stringify({ access: "tok1", expires: Date.now() + 3600e3, email: "someone@example.com", scope: "drive" })); });
const newSession = () => { forgetTags(); forgetVerified(); };
const enc = (o: unknown) => new TextEncoder().encode(typeof o === "string" ? o : JSON.stringify(o));

/** Opus's file as it is written today (contract 2): your days, then everybody's roster and the key, which Yuzu must not keep. */
const file = (extra: Record<string, unknown> = {}) => ({
  app: "mandarin", contract: 2, updatedAt: "2026-12-23T07:50:14.343Z", me: { name: "Dr. Test", key: "id:1" },
  days: [
    { date: "2026-12-19", kind: "work", code: "D1", label: "Day · Upper Village", type: "D", site: "Upper Village", start: "09:00", end: "21:00", overnight: false, minutes: 720, with: ["Someone"], dayKind: "day" },
    { date: "2026-12-20", kind: "off", code: "", corrected: true, dayKind: "off" },
    { date: "2026-12-21", kind: "work", code: "N1", label: "Night · Upper Village", type: "N", start: "21:00", end: "09:00", overnight: true, dayKind: "night" },
    { date: "2026-12-22", kind: "work", code: "D1", label: "Day · Upper Village", type: "D", start: "09:00", end: "21:00", overnight: false, corrected: true, dayKind: "day" },
    { date: "2026-12-23", kind: "work", code: "QD", label: "Overtime · Site · Post", type: "D", site: "Site", start: "08:00", end: "20:00", overnight: false, minutes: 720, overtime: true, dayKind: "day" },
    { date: "2026-12-24", kind: "work", code: "SF", label: "SF shift (13:00–01:00)", type: "SF", start: "13:00", end: "01:00", overnight: true },
    { date: "2026-12-25", kind: "leave", code: "AL", label: "Annual leave" },
    { date: "2026-12-26", kind: "off", code: "", dayKind: "off" },
    { date: "2026-13-45", kind: "work", code: "D1" }, { date: "tomorrow", kind: "work", code: "D1" }, null, "x",
  ],
  roster: { "id:2": { name: "Dr. Other", unit: "gp", days: { "2026-12-19": "D1" } } }, legend: { D1: { label: "Day · Upper Village", start: "09:00", end: "21:00" } }, ...extra,
});

test("Opus's file is read; another app's, a broken or an empty one is not", () => {
  const s = parseShifts(JSON.stringify(file()))!; assert.ok(s);
  assert.deepEqual(Object.keys(s.days), ["2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"], "days that are no dates are left out");
  assert.equal(s.updatedAt, "2026-12-23T07:50:14.343Z"); assert.equal(s.knownTo, undefined);
  const kept = JSON.stringify(s); assert.doesNotMatch(kept, /Dr\. Other|Someone|roster|legend|Dr\. Test/, "only your own days are kept: nobody's name, no roster");
  assert.deepEqual(s.days["2026-12-23"], { kind: "work", code: "QD", label: "Overtime · Site · Post", type: "D", start: "08:00", end: "20:00", overtime: true, dayKind: "day" });
  assert.equal(parseShifts(JSON.stringify({ ...file(), app: "citrus" })), null);
  assert.equal(parseShifts(JSON.stringify({ app: "mandarin", days: {} })), null);
  assert.equal(parseShifts(JSON.stringify({ app: "mandarin", days: [] })), null);
  assert.equal(parseShifts('{"app":"mandarin","days":[{"date":"2026-12-2'), null);
  assert.equal(parseShifts("null"), null); assert.equal(parseShifts("[]"), null);
  assert.equal(parseShifts(JSON.stringify({ ...file(), app: "Opus" }))?.days["2026-12-20"].kind, "off");
  assert.equal(parseShifts(JSON.stringify(file({ knownTo: "2026-12-24" })))?.knownTo, "2026-12-24");
  assert.equal(parseShifts(JSON.stringify(file({ knownTo: "soon" })))?.knownTo, undefined);
  assert.equal(parseShifts(JSON.stringify({ app: "mandarin", days: [{ date: "2026-12-23", start: "8 o'clock", end: "25:00", code: 7 }] }))?.days["2026-12-23"].start, undefined, "hours that aren't hours are dropped, the day stays");
});

test("a day counts as Opus's when it is listed and not past the last day Opus says it knows", () => {
  const s = parseShifts(JSON.stringify(file()))!;
  assert.equal(opusDay(s, "2026-12-20")?.kind, "off"); assert.equal(opusDay(s, "2026-12-27"), null); assert.equal(opusDay(null, "2026-12-20"), null);
  const k = parseShifts(JSON.stringify(file({ knownTo: "2026-12-24" })))!;
  assert.equal(opusDay(k, "2026-12-24")?.code, "SF"); assert.equal(opusDay(k, "2026-12-25"), null, "past knownTo: Opus doesn't know yet, the other sources may");
  assert.equal(opusDay(k, "2026-12-26"), null, "an 'off' after knownTo is not a known day off");
});

test("what Yuzu shows for Opus's days: Opus's hours and label, a kind for codes Yuzu never saw", () => {
  const s = parseShifts(JSON.stringify(file()))!; const f = (d: string) => opusFacts(s.days[d]);
  assert.deepEqual(f("2026-12-20"), { code: "", kind: "off", label: "Off", hours: "" });
  assert.deepEqual(f("2026-12-19"), { code: "D1", kind: "day", label: "Day · Upper Village", hours: "09:00–21:00", start: 9 });
  assert.deepEqual(f("2026-12-21"), { code: "N1", kind: "night", label: "Night · Upper Village", hours: "21:00–09:00", start: 21 });
  assert.deepEqual(f("2026-12-23"), { code: "QD", kind: "day", label: "Overtime · Site · Post", hours: "08:00–20:00", start: 8, overtime: true });
  assert.equal(f("2026-12-24").kind, "late", "SF ends after midnight and is still a late shift, not a night");
  assert.deepEqual(f("2026-12-25"), { code: "AL", kind: "leave", label: "Annual leave", hours: "" });
  // codes Yuzu has no rule for, with and without hours
  assert.equal(opusFacts({ kind: "work", code: "ZZ", start: "22:00", end: "06:00", overnight: true }).kind, "night");
  assert.equal(opusFacts({ kind: "work", code: "ZZ", start: "14:00", end: "23:00" }).kind, "late");
  assert.equal(opusFacts({ kind: "work", code: "ZZ", start: "10:00", end: "22:00" }).kind, "evening");
  assert.equal(opusFacts({ kind: "work", code: "ZZ", start: "10:00", end: "18:00" }).kind, "day");
  assert.equal(opusFacts({ kind: "work", code: "ZZ", start: "07:30", end: "16:30" }).start, 7.5);
  assert.deepEqual(opusFacts({ kind: "work", code: "ZZ" }), { code: "ZZ", kind: "duty", label: "ZZ", hours: "" });
  assert.equal(opusFacts({ kind: "work", overtime: true, start: "08:00", end: "20:00" }).code, "OT", "a worked day with no code still shows as one");
  assert.equal(opusFacts({ kind: "work", code: "D2", dayKind: "weird" }).kind, "day", "a kind Yuzu doesn't know falls back to the code's");
  assert.equal(opusFacts({ dayKind: "off" }).kind, "off");
});

test("on Drive: found by Opus's tag, as Citrus finds it; untagged, by what the file says; missing, no file", async () => {
  G = fakeGoogle(); newSession();
  assert.deepEqual(await readShifts(), { file: false, shifts: null }, "no file at all");
  // another app's shifts.json and Opus's, nothing tagged yet
  const other = G.seedFile("shifts.json", ["Somewhere", "Else"], enc({ app: "other", days: [{ date: "2026-12-20", kind: "work", code: "N1" }] }), "application/json");
  newSession(); assert.deepEqual(await readShifts(), { file: false, shifts: null }, "another app's file of the same name is not Opus's");
  const id = G.seedFile("shifts.json", ["Work", "Opus"], enc(file()), "application/json");
  newSession(); let r = await readShifts(); assert.equal(r.file, true); assert.equal(r.shifts?.days["2026-12-23"].code, "QD", "untagged: Opus's file is told by its content");
  // tagged: only Opus's folder is looked in, even when a same-named file elsewhere is newer and says it is Opus's
  const folder = G.files.get(G.files.get(id)!.parents[0])!; folder.props = { citrusApp: "mandarin" };
  G.seedFile("shifts.json", ["Old copies"], enc({ ...file(), days: [{ date: "2026-12-23", kind: "off" }] }), "application/json");
  newSession(); r = await readShifts(); assert.equal(r.shifts?.days["2026-12-23"].code, "QD");
  // the tagged folder holds a shifts.json that can't be read: said so, so the caller keeps what it had; nothing is invented from the other copies
  const good = G.files.get(id)!.bytes; G.files.get(id)!.bytes = enc('{"app":"mandarin","days":[{"da');
  newSession(); assert.deepEqual(await readShifts(), { file: true, shifts: null });
  // the file was removed from Opus's folder
  G.files.get(id)!.bytes = good; G.files.get(id)!.trashed = true; newSession(); assert.deepEqual(await readShifts(), { file: false, shifts: null });
  assert.equal(G.files.get(other)!.trashed, undefined, "reading changes nothing on Drive");
});

test("a failed look at Drive is an error, never 'no shifts'", async () => {
  G = fakeGoogle(); newSession(); G.seedFile("shifts.json", ["Work", "Opus"], enc(file()), "application/json");
  const was = globalThis.fetch; globalThis.fetch = (async () => new Response(JSON.stringify({ error: { message: "nope" } }), { status: 401 })) as any;
  try { await assert.rejects(() => readShifts()); } finally { globalThis.fetch = was; }
});

test("23/12/2026: the swap and the overtime days read right, and Opus's days win over the plan and the schedule file", () => {
  const s = new Store();
  // Citrus's plan (written before the swap) and the schedule file both say: shift on the 20th, free on the 22nd, no overtime
  s.plan = { app: "citrus", days: { "2026-12-20": { shift: { code: "D1", overnight: false } }, "2026-12-22": { shift: null }, "2026-12-23": { shift: null }, "2026-12-27": { shift: { code: "N2", overnight: true } } } } as any;
  s.rota = { "2026-12": { "20": "D1", "22": "", "23": "", "28": "D2", "29": "" } };
  assert.equal(s.shiftOn("2026-12-20")?.code, "D1"); assert.equal(s.shiftOn("2026-12-22")?.kind, "off"); assert.equal(s.shiftOn("2026-12-23")?.kind, "off");
  s.shifts = parseShifts(JSON.stringify(file()))!;
  assert.equal(s.shiftOn("2026-12-20")?.kind, "off", "the day swapped away is off");
  assert.deepEqual(s.shiftOn("2026-12-22"), { code: "D1", kind: "day", label: "Day · Upper Village", hours: "09:00–21:00", start: 9, afterNight: true }, "the day swapped in is a shift (after the night of the 21st)");
  assert.deepEqual(s.shiftOn("2026-12-23"), { code: "QD", kind: "day", label: "Overtime · Site · Post", hours: "08:00–20:00", start: 8, overtime: true, afterNight: false });
  // days Opus doesn't list: the plan, then the schedule file, as before
  assert.equal(s.shiftOn("2026-12-27")?.kind, "night"); assert.equal(s.shiftOn("2026-12-28")?.code, "D2"); assert.equal(s.shiftOn("2026-12-28")?.afterNight, true); assert.equal(s.shiftOn("2026-12-29")?.kind, "off");
  assert.equal(s.shiftOn("2027-02-01"), null, "nothing covers it");
  // the hub's fit of a day, and the light days of the balancer, follow
  assert.equal(s.slotOn("2026-12-23"), "early"); assert.equal(s.slotOn("2026-12-20"), "free"); assert.equal(s.slotOn("2026-12-21"), "before");
  // Opus's file gone again: back to what the plan says
  s.shifts = null; assert.equal(s.shiftOn("2026-12-20")?.code, "D1");
});
