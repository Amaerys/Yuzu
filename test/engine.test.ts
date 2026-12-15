import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { calc, calcSafe, fmt } from "../src/lib/engine/expr";
import { findPayloads, playable, envelope, KNOWN } from "../src/lib/engine/payload";
import { toScene, startPlay, pickOne, checkSet, timeOut, gradeOf, missed, logOf, stepCard, judgeSet, stepOf } from "../src/lib/engine/scene";
import { toSpot, hit, roundOf, nameOptions, spotGrade } from "../src/lib/engine/spot";
import { toBench, compute, roll, fill, genRight, parseTyped, curve, bandOf, startVars } from "../src/lib/engine/bench";
import { strip, stripPath, RHYTHMS, SAMPLE_RATE } from "../src/lib/engine/ecg";
import { heart, lung, rms, toListen, render, RATE } from "../src/lib/engine/synth";

const fx = JSON.parse(fs.readFileSync(new URL("./fixtures/engine-payloads.json", import.meta.url), "utf8"));

test("formulas: arithmetic, order, functions, conditions", () => {
  assert.equal(calc("1+2*3", {}), 7); assert.equal(calc("2^3^2", {}), 512); assert.equal(calc("-2^2", {}), -4);
  assert.equal(calc("a>3?10:20", { a: 4 }), 10); assert.equal(calc("1.5*hco3+8", { hco3: 10 }), 23);
  assert.ok(Math.abs(calc("6.1+log(hco3/(0.03*pco2))", { hco3: 24, pco2: 40 }) - 7.4) < 0.005);
  assert.equal(calc("between(x,2,4) && !(x==3)", { x: 3 }), 0); assert.equal(fmt(-0.01, 1), "0.0"); assert.equal(fmt(NaN), "–");
});
test("formulas: nothing but numbers gets in or out", () => {
  for (const bad of ["constructor", "a.b", "alert(1)", "1+", "x=1", "2 3", "a[0]", "`x`", "(1", "__proto__", "toString()"]) assert.throws(() => calc(bad, { a: 1 }), undefined, bad);
  assert.ok(Number.isNaN(calcSafe("q", {}))); assert.throws(() => calc("1+".repeat(400) + "1", {}));
  assert.throws(() => calc("(".repeat(60) + "1" + ")".repeat(60), {}));
});
test("payloads: old dialects, the new form, unknown kinds and newer versions", () => {
  const html = "<p>x</p>" + envelope("scene", fx.atls[0]) + `<span hidden data-yuzu-sim="{&quot;sim&quot;: &quot;sim-sepsis&quot;}"></span><span data-yuzu-spot='cxr' style='display:none'><span data-x='160' data-y='70' data-r='14'>Trachea central</span><span data-x='42' data-y='246' data-r='16'>R costophrenic angle</span></span><span data-yuzu="hologram" data-v="1" data-p="e30="></span>`;
  const p = findPayloads(["", html]); assert.deepEqual(p.map((x) => x.kind), ["scene", "scene", "spot"]); assert.equal(p[0].field, 1);
  assert.equal((p[2].data as any).targets.length, 2); assert.equal((p[2].data as any).key, "cxr");
  const newer = `<span data-yuzu="scene" data-v="${KNOWN.scene + 1}" data-p="e30="></span>`; assert.equal(playable([newer]), null);
  assert.equal(playable([newer + envelope("bench", { inputs: [] })])?.kind, "bench");
  assert.deepEqual(findPayloads(["<span data-yuzu-case='not base64 !!'></span>", "<span data-yuzu='scene' data-p='%%%'></span>"]), []);
  assert.equal(JSON.stringify((findPayloads([envelope("scene", { title: "Ödem – 38 °C" })])[0].data as any).title), '"Ödem – 38 °C"');
});
test("scenes: every deck's case shape plays through", () => {
  for (const k of Object.keys(fx)) for (const d of fx[k]) {
    const s = toScene(d); assert.ok(s, k); let p = startPlay(s!); let n = 0;
    while (!p.over && n++ < 80) { const st = stepOf(s!, p.at)!; p = st.kind === "pick" ? pickOne(s!, p, st.opts.findIndex((o) => o.ok)) : checkSet(s!, p, st.opts.map((o, i) => (o.ok ? i : -1)).filter((i) => i >= 0)); }
    assert.ok(p.over, k + " ends"); assert.equal(gradeOf(p), 4, k + " perfect = Easy"); assert.deepEqual(missed(p), []); assert.ok(logOf(p).length > 5);
    for (const st of s!.steps) assert.ok(stepCard(s!, st.id)!.back.length > 10);
  }
  assert.equal(toScene({ sim: "sim-sepsis" }), null); assert.equal(toScene(null), null); assert.equal(toScene({ nodes: [{ id: "a", opts: [{ t: "only" }] }] }), null);
});
test("scenes: wrong picks, branches, lethal options, grades", () => {
  const s = toScene({ title: "T", start: "a", nodes: [
    { id: "a", stem: "A?", opts: [{ t: "right", ok: true, next: "b" }, { t: "wrong", ok: false, next: "a", why: "no" }, { t: "detour", ok: false, next: "c" }, { t: "fatal", ok: false, lethal: true }] },
    { id: "b", stem: "B?", opts: [{ t: "r", ok: true, next: "end" }, { t: "w", ok: false }] }, { id: "c", stem: "C?", opts: [{ t: "r", ok: true, next: "b" }, { t: "w", ok: false }] }] })!;
  let p = pickOne(s, startPlay(s), 1); assert.equal(p.at, "a"); assert.deepEqual(p.tries, [1]); assert.equal(pickOne(s, p, 1), p, "the same wrong option twice does nothing");
  p = pickOne(s, p, 0); assert.equal(p.at, "b"); p = pickOne(s, p, 0); assert.ok(p.over); assert.equal(gradeOf(p), 3); assert.deepEqual(missed(p), ["a"]);
  p = pickOne(s, startPlay(s), 2); assert.equal(p.at, "c"); p = pickOne(s, p, 1); assert.equal(p.at, "b", "two options: a wrong pick shows the answer and the scene moves on"); p = pickOne(s, p, 0); assert.ok(p.over); assert.equal(gradeOf(p), 2); assert.deepEqual(missed(p), ["a", "c"]);
  p = pickOne(s, startPlay(s), 3); assert.ok(p.over && p.died); assert.equal(gradeOf(p), 1);
  p = timeOut(s, startPlay(s)); assert.equal(p.at, "b"); assert.deepEqual(missed(p), ["a"]);
  const e = toScene(fx.emberCase[0])!; const man = stepOf(e, "management")!; const ok = man.opts.map((o, i) => (o.ok ? i : -1)).filter((i) => i >= 0); const harm = man.opts.findIndex((o) => o.harm);
  assert.equal(judgeSet(man, ok).miss, false); assert.equal(judgeSet(man, [...ok, harm]).miss, true); assert.equal(judgeSet(man, ok.slice(0, 1)).miss, true); assert.equal(judgeSet(man, []).miss, true);
});
test("pictures: taps, rounds, names", () => {
  const s = toSpot({ targets: [{ x: 160, y: 70, r: 14, label: "Trachea" }, { x: 160, y: 122, r: 12, label: "Carina" }, { x: 190, y: 97, r: 13, label: "Aortic knob" }, { x: 42, y: 246, r: 16, label: "R costophrenic angle" }, { x: "x", y: 1, label: "bad" }, { x: 1, y: 1, label: "" }] })!;
  assert.equal(s.targets.length, 4); assert.equal(hit(s, 161, 72), 0); assert.equal(hit(s, 160, 100), -1); assert.equal(hit(s, 166, 115), 1, "between two: the nearer wins"); assert.equal(hit(s, 300, 300), -1);
  const r = roundOf(s, "c1:3"); assert.equal(r.length, 4); assert.equal(new Set(r).size, 4); assert.notDeepEqual(roundOf(s, "c1:3"), roundOf(s, "c1:9"));
  const o = nameOptions(s, 2, "x"); assert.ok(o.includes(2)); assert.equal(new Set(o).size, o.length);
  assert.equal(spotGrade(4, 0), 3); assert.equal(spotGrade(4, 1), 2); assert.equal(spotGrade(4, 2), 1); assert.equal(spotGrade(1, 1), 1); assert.equal(toSpot({ targets: [] }), null);
});
test("bench: outputs, bands, curve, practice questions", () => {
  const b = toBench({ title: "Winter", inputs: [{ key: "hco3", label: "HCO₃⁻", min: 4, max: 24, step: 1, start: 10, unit: "mmol/L" }, { key: "pco2", label: "pCO₂", min: 10, max: 80, step: 1, start: 23 }, { key: "bad key", min: 0, max: 1 }],
    outputs: [{ key: "exp", label: "Expected pCO₂", expr: "1.5*hco3+8", dp: 0 }, { key: "gap", label: "Difference", expr: "pco2-exp", dp: 0, bands: [{ when: "abs(gap)<=2", tone: "ok", say: "Compensated" }, { when: "gap>2", tone: "bad", say: "Added respiratory acidosis" }, { when: "gap<-2", tone: "warn", say: "Added respiratory alkalosis" }] }],
    plot: { x: "x", xmin: 4, xmax: 24, ymin: 10, ymax: 50, curves: [{ expr: "1.5*x+8" }], points: [{ x: "hco3", y: "pco2" }] }, tasks: [{ text: "Make it compensated", check: "abs(gap)<=2" }],
    gen: { ask: "HCO₃⁻ is {hco3}. What pCO₂ do you expect?", answer: "exp", tol: 2, unit: "mmHg", worked: "1.5 × {hco3} + 8 = {=1.5*hco3+8}" } })!;
  assert.equal(b.inputs.length, 2); const v = compute(b, startVars(b)); assert.equal(v.exp, 23); assert.equal(v.gap, 0); assert.equal(bandOf(b.outputs[1], v)?.say, "Compensated");
  assert.equal(bandOf(b.outputs[1], compute(b, { hco3: 10, pco2: 40 }))?.tone, "bad"); const c = curve(b, "1.5*x+8", v, 10); assert.equal(c.length, 11); assert.deepEqual(c[0], [4, 14]);
  const r1 = roll(b, "card:1"), r2 = roll(b, "card:2"); assert.deepEqual(roll(b, "card:1"), r1); assert.ok(r1.hco3 >= 4 && r1.hco3 <= 24 && Number.isInteger(r1.hco3)); assert.notDeepEqual(r1, r2);
  assert.equal(fill(b.gen!.worked!, b, { hco3: 12, pco2: 30 }), "1.5 × 12 + 8 = 26"); assert.ok(genRight(b.gen!, 26, 27.5)); assert.ok(!genRight(b.gen!, 26, 29)); assert.equal(parseTyped(" 7,35 "), 7.35); assert.ok(Number.isNaN(parseTyped("abc")));
  assert.ok(genRight({ ask: "a", answer: "x" }, 100, 101.9)); assert.ok(!genRight({ ask: "a", answer: "x" }, 100, 103)); assert.equal(toBench({ inputs: [] }), null);
});
test("rhythm strips: the right kind of line for each rhythm", () => {
  for (const k of Object.keys(RHYTHMS)) { const s = strip(k, 6); assert.equal(s.length, 6 * SAMPLE_RATE); assert.ok(s.every(Number.isFinite), k); assert.ok(stripPath(s).startsWith("M0.0 ")); }
  const peak = (s: number[]) => Math.max(...s.map(Math.abs)); const beats = (s: number[], th = 0.6) => s.filter((v, i) => v > th && v >= s[i - 1] && v > s[i + 1]).length;
  assert.ok(peak(strip("asys")) < 0.06); assert.ok(peak(strip("sinus")) > 0.9); const n = beats(strip("sinus", 6)); assert.ok(n >= 6 && n <= 9, "sinus about 75 a minute: " + n);
  assert.ok(beats(strip("brady_pea", 6)) <= 4); assert.ok(beats(strip("svt", 6)) >= 16); assert.deepEqual(strip("vf", 2, undefined, "a"), strip("vf", 2, undefined, "a")); assert.notDeepEqual(strip("vf", 2, undefined, "a"), strip("vf", 2, undefined, "b"));
  assert.equal(strip("no-such-rhythm", 1).length, SAMPLE_RATE);
});
test("sounds: the parts are where they should be", () => {
  const cyc = 60 / 66; const quiet = heart({}, 4); assert.equal(quiet.length, 4 * RATE); assert.ok(quiet.every(Number.isFinite)); let pk = 0; for (const v of quiet) pk = Math.max(pk, Math.abs(v)); assert.ok(pk > 0.2 && pk <= 0.96);
  const s1 = rms(quiet, 0.12, 0.2), mid = rms(quiet, 0.24, 0.38), dia = rms(quiet, 0.62, 0.95); assert.ok(s1 > 5 * mid && s1 > 5 * dia, "normal: silent systole and diastole");
  const as = heart({ mur: [{ t: "ej", amp: 0.55, peak: 0.55 }] }, 4); assert.ok(rms(as, 0.24, 0.38) > 6 * mid, "ejection murmur fills systole"); assert.ok(rms(as, 0.65, 0.95) < 2 * dia + 0.01, "and leaves diastole alone");
  const ar = heart({ mur: [{ t: "ar", amp: 0.38 }] }, 4); assert.ok(rms(ar, 0.5, 0.7) > 4 * rms(quiet, 0.5, 0.7) || rms(ar, 0.5, 0.7) > 0.02); assert.ok(rms(ar, 0.47, 0.6) > rms(ar, 0.8, 0.95), "early diastolic, fading");
  const s3 = heart({ s3: 0.6 }, 4, "bell"); assert.ok(rms(s3, 0.12 + 0.3 + 0.14, 0.12 + 0.3 + 0.24) > 4 * rms(heart({}, 4, "bell"), 0.12 + 0.3 + 0.14, 0.12 + 0.3 + 0.24));
  const s4 = heart({ s4: 0.55 }, 4, "bell"); assert.ok(rms(s4, 0.12 + cyc - 0.1, 0.12 + cyc - 0.02) > 4 * rms(heart({}, 4, "bell"), 0.12 + cyc - 0.1, 0.12 + cyc - 0.02));
  const ves = lung({ base: "ves", amp: 0.6 }, 9), dim = lung({ base: "ves", amp: 0.14 }, 9); assert.ok(rms(ves, 0.5, 1.5) > 3 * rms(dim, 0.5, 1.5)); assert.ok(rms(ves, 0.5, 1.5) > 2 * rms(ves, 2.6, 3.6), "vesicular: breathing in is the louder part");
  const wz = lung({ base: "ves", amp: 0.35, wheeze: true }, 9); assert.ok(rms(wz, 2.0, 3.4) > 2 * rms(ves, 2.0, 3.4), "wheeze sits in breathing out");
  assert.equal(toListen({ kind: "song" }), null); assert.equal(render(toListen({ kind: "lung", syn: { base: "bron" } })!).length, 9 * RATE); assert.deepEqual(heart({ rub: 0.5 }, 2), heart({ rub: 0.5 }, 2), "the same numbers give the same sound");
});

// ---- 1.15: what must survive a sync, a backup and a pack import ----
import { mergeNote, mergeReviews } from "../src/lib/sync";
import { mergeSettings, stampChanges, sanitizeSettings } from "../src/lib/settingsync";
import { parsePack } from "../src/import/pack";
import { cleanDeckOpts, resolveOpts } from "../src/lib/deckopts";
import { flagsToSet, flagTest, faceFor } from "../src/lib/engine/flags";

test("sync keeps the answer log, links, source and check date", () => {
  const rev = (id: string, a?: string) => ({ id, cid: "c", ts: Number(id), rating: 1 as const, state: "review" as const, elapsedDays: 1, scheduledDays: 1, durationMs: 1, ...(a ? { a } : {}) });
  const m = mergeReviews([rev("1", "picked: MR")], [rev("2", "n0!=x; n1=y"), rev("1", "picked: MR")]); assert.equal(m.list.length, 2); assert.deepEqual(m.list.map((r) => r.a).sort(), ["n0!=x; n1=y", "picked: MR"]);
  const base = { id: "n", ntid: "t", guid: "n", fields: ["a", "b"], tags: [], created: 1, modified: 5 };
  const newer = { ...base, modified: 9, fields: ["a2", "b"], links: ["x", "y"], meta: { src: "ERC 2025", checked: "2026-12", region: "UK" } };
  for (const out of [mergeNote(base as any, newer as any), mergeNote(newer as any, base as any)]) { assert.deepEqual(out.links, ["x", "y"]); assert.equal(out.meta?.checked, "2026-12"); assert.equal(out.fields[0], "a2"); }
});
test("save files and explain-it answers merge deck by deck and note by note", async () => {
  const start = { stamps: {}, deckSave: {}, explains: {} } as any;
  const phone = stampChanges(start, { ...start, deckSave: { "Languages::German": { door: "left" } }, explains: { n1: { t: "because bradykinin", at: 5 } } }, 100);
  const tablet = stampChanges(start, { ...start, deckSave: { "Medicine::Stories::ATLS": { mercy: "yes" } }, explains: { n2: { t: "afterload", at: 6 } } }, 200);
  const a = mergeSettings(phone, tablet).settings as any, b = mergeSettings(tablet, phone).settings as any;
  for (const s of [a, b]) { assert.equal(s.deckSave["Languages::German"].door, "left"); assert.equal(s.deckSave["Medicine::Stories::ATLS"].mercy, "yes"); assert.equal(s.explains.n1.t, "because bradykinin"); assert.equal(s.explains.n2.t, "afterload"); }
  const { DEFAULT_SETTINGS } = await import("../src/lib/store");
  const dirty = sanitizeSettings({ ...DEFAULT_SETTINGS, ...a, deckSave: { ok: { "a.b": 1, "bad key!": "x", long: "y".repeat(500) }, arr: [1], gone: null }, explains: { n1: { t: "x".repeat(9000) }, n2: { t: "  " }, n3: "text", n4: null } } as any, DEFAULT_SETTINGS as any) as any;
  assert.deepEqual(Object.keys(dirty.deckSave.ok), ["a.b", "long"]); assert.equal(dirty.deckSave.ok.long.length, 80); assert.equal(dirty.deckSave.arr, undefined); assert.equal(dirty.deckSave.gone, null);
  assert.equal(dirty.explains.n1.t.length, 4000); assert.equal(dirty.explains.n2, undefined); assert.equal(dirty.explains.n3, undefined); assert.equal(dirty.explains.n4, null);
});
test("packs: links to other cards of the pack, source and check date; a change of only those updates the note", () => {
  const pack = { yuzu_pack: 1, id: "lk", category: "T", cards: [{ id: "fact", type: "basic", front: "Dose of adrenaline in arrest?", back: "1 mg IV", meta: { src: "ERC 2025", checked: "2026-12", region: "UK" } }, { id: "case", type: "basic", front: "Arrest case", back: "Plan", links: ["fact", "nope"], meta: { checked: "next week" } }] };
  const r = parsePack(pack, [], 1000, {}); const fact = r.notes.find((n) => n.fields[0].includes("adrenaline"))!, cas = r.notes.find((n) => n.fields[0].includes("Arrest"))!;
  assert.deepEqual(fact.meta, { src: "ERC 2025", checked: "2026-12", region: "UK" }); assert.equal(cas.links![0], fact.id); assert.equal(cas.links!.length, 2); assert.equal(cas.meta, undefined, "a date that is not YYYY-MM is not kept");
  const gate = parsePack({ yuzu_pack: 1, id: "lk", category: "T", cards: [{ id: "drill", type: "basic", front: "Drill it", back: "x", after: "fact" }] }, r.notes, 1500, {}); assert.equal(gate.notes[0].after, fact.id, "a card can wait for another card of its pack");
  const again = parsePack(pack, r.notes, 2000, { hasCards: () => true }); assert.equal(again.notes.length, 0, "the same pack again changes nothing");
  const moved = parsePack({ ...pack, cards: [{ ...pack.cards[0], meta: { src: "ERC 2025", checked: "2027-01", region: "UK" } }, pack.cards[1]] }, r.notes, 3000, { hasCards: () => true }); assert.equal(moved.notes.length, 1); assert.equal(moved.notes[0].meta?.checked, "2027-01"); assert.equal(moved.notes[0].id, fact.id);
});
test("deck options: unlock rule, clock and ladder are kept and inherited; the save file's conditions", () => {
  const map = cleanDeckOpts({ "A": { unlockAfter: " B::Words ", clock: true, ladder: "yes", look: "own", newPerDay: 12 }, "A::Sub": { clock: false } });
  assert.equal(map.A!.unlockAfter, "B::Words"); assert.equal(map.A!.clock, true); assert.equal(map.A!.ladder, undefined); assert.equal(resolveOpts(map, "A::Sub::Deep").opts.unlockAfter, "B::Words"); assert.equal(resolveOpts(map, "A::Sub::Deep").opts.clock, false);
  const f = [`x<span hidden data-yuzu-set="door=left"></span><span hidden data-yuzu-set='mercy=yes' data-on="right"></span><span data-yuzu-set="bad key=1"></span><span data-yuzu-set="seen"></span>`];
  assert.deepEqual(flagsToSet(f, true), { door: "left", mercy: "yes", seen: "1" }); assert.deepEqual(flagsToSet(f, false), { door: "left", seen: "1" }); assert.deepEqual(flagsToSet(f, null), { door: "left", seen: "1" });
  assert.ok(flagTest("door=left", { door: "left" })); assert.ok(!flagTest("door=right", { door: "left" })); assert.ok(flagTest("door", { door: "left" })); assert.ok(flagTest("!door", {})); assert.ok(!flagTest("!door", { door: "left" })); assert.ok(flagTest("", {}));
  const faces = [{ from: 0, front: "easy" }, { from: 21, front: "harder" }, { from: 90, front: "hardest" }, { from: "x", front: "bad" }];
  assert.equal(faceFor(faces, 3), "easy"); assert.equal(faceFor(faces, 30), "harder"); assert.equal(faceFor(faces, 400), "hardest"); assert.equal(faceFor([{ from: 21, front: "later" }], 2), null); assert.equal(faceFor("nope", 2), null);
});
