// Trial import of the six story-deck files (Medicine::Stories) on top of the owner's real medicine notes they touch.
// Usage: node tools/probes/wings.mjs <dir with out/*.curation.json and in/base.json>
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path";
const dir = process.argv[2]; const files = ["kumquat", "embergine", "galen", "buffer", "atls", "bassiet"].map((n) => `out/${n}-deck.curation.json`);
const server = spawn("python3", ["-m", "http.server", "4383", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); let fail = 0; const ok = (n, c, x = "") => { if (!c) fail++; console.log(c ? "PASS" : "FAIL", n, typeof x === "string" ? x : JSON.stringify(x)); };
const c = await b.newContext({ viewport: { width: 412, height: 915 }, serviceWorkers: "block" }); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
await p.route("**/wingsdata/**", (r) => r.fulfill({ path: path.join(dir, r.request().url().split("/wingsdata/")[1]), contentType: "application/json" }));
await p.goto("http://127.0.0.1:4383/"); await p.waitForFunction(() => window.yuzu && window.yuzu.notes, null, { timeout: 30000 }); await p.waitForSelector("nav.tabs"); await p.waitForTimeout(2500);
const n0 = await p.evaluate(async () => { const y = window.yuzu; const real = await (await fetch("/wingsdata/in/base.json")).json();
  await y.importPack({ yuzu_pack: 1, id: "tmpl", category: "Tmpl", cards: [{ id: "b", type: "basic", front: "f", back: "b" }, { id: "c", type: "cloze", text: "a {{c1::b}}", extra: "x" }] });
  const cardOf = (nid) => [...y.cards.values()].filter((k) => k.nid === nid); const T = {}; for (const n of y.notes.values()) T[y.notetypes.get(n.ntid).name] = n; const tc = { b: cardOf(T["Yuzu Basic"].id), c: cardOf(T["Yuzu Cloze"].id) };
  real.forEach((r, ix) => { const cl = /\{\{c\d+::/.test(r.fields[0] ?? ""); const t = cl ? T["Yuzu Cloze"] : T["Yuzu Basic"]; const f = [...r.fields]; while (f.length < t.fields.length) f.push("");
    y.notes.set(r.id, { ...t, id: r.id, fields: f, tags: [...r.tags] }); const k = (cl ? tc.c : tc.b)[0]; y.cards.set(r.id + "-0", { ...k, id: r.id + "-0", nid: r.id, source: r.deck, due: 777000 + ix, reps: 2 }); });
  for (const t of Object.values(T)) { for (const k of cardOf(t.id)) y.cards.delete(k.id); y.notes.delete(t.id); } window.__base = new Map(real.map((r) => [r.id, r])); return y.notes.size; });
console.log("base notes", n0); let want = n0; const owner = new Map();
for (const f of files) {
  const r = await p.evaluate(async (f) => { const y = window.yuzu; const cur = await (await fetch("/wingsdata/" + f)).json(); const root = "Medicine::Stories::"; const before = y.notes.size; const t0 = performance.now();
    const msg = await y.importCuration(cur); const ms = Math.round(performance.now() - t0); const cards = [...y.cards.values()]; const byN = new Map(); for (const k of cards) { if (!byN.has(k.nid)) byN.set(k.nid, []); byN.get(k.nid).push(k); }
    let notMoved = 0, fieldBad = 0, sched = 0; for (const e of cur.edits ?? []) { const ks = byN.get(e.id) ?? []; if (e.deck && ks.some((k) => k.source !== e.deck)) notMoved++; const n = y.notes.get(e.id); for (const [k, v] of Object.entries(e.fields ?? {})) if (n.fields[+k] !== v) fieldBad++; if (ks.some((k) => k.reps !== 2)) sched++; }
    const sus = new Set(cur.suspend ?? []); const notPaused = [...sus].filter((i) => (byN.get(i) ?? []).some((k) => !k.suspended)).length;
    const packCards = cur.packs.reduce((a, p) => a + p.cards.length, 0); const wing = Object.keys(cur.deckopts)[0].split("::").slice(0, 3).join("::");
    const inWing = cards.filter((k) => k.source === wing || k.source.startsWith(wing + "::")); const wingNotes = new Set(inWing.map((k) => k.nid)).size;
    const opts = y.settings.deckOpts ?? {}; const optMissing = Object.keys(cur.deckopts).filter((d) => !opts[d]).length;
    return { msg: String(msg).slice(0, 260), ms, added: y.notes.size - before, packCards, edits: (cur.edits ?? []).length, notMoved, fieldBad, sched, notPaused, sus: sus.size, wing, wingNotes, optMissing, ids: (cur.edits ?? []).map((e) => e.id) }; }, f);
  console.log("\n" + f, "|", r.ms, "ms |", r.msg);
  ok("all story cards arrived", r.added === r.packCards, [r.added, r.packCards]); ok("your cards moved in, text edits applied, history kept", r.notMoved === 0 && r.fieldBad === 0 && r.sched === 0, [r.edits, r.notMoved, r.fieldBad, r.sched]);
  ok("listed cards paused", r.notPaused === 0, [r.sus, r.notPaused]); ok("deck sits under " + r.wing + " with its options", r.wing.startsWith("Medicine::Stories::") && r.optMissing === 0 && r.wingNotes === r.packCards + r.edits, [r.wingNotes, r.packCards + r.edits]);
  for (const i of r.ids) { if (owner.has(i)) { fail++; console.log("FAIL note in two files", i); break; } owner.set(i, f); } want += r.packCards; }
const end = await p.evaluate(() => { const y = window.yuzu; const cards = [...y.cards.values()]; const tops = {}; for (const k of cards) { const t = k.source.split("::").slice(0, 3).join("::"); tops[t] = (tops[t] ?? 0) + 1; } const flags = [...y.notes.values()].filter((n) => (n.tags ?? []).includes("needs-review::similar")).length; return { notes: y.notes.size, tops, flags, wrongSusp: 0 }; });
ok("total notes add up", end.notes === want, [end.notes, want]); ok("no page errors", errs.length === 0, errs.slice(0, 3)); console.log("look-alike flags:", end.flags); console.log(JSON.stringify(end.tops, null, 0));
await b.close(); server.kill(); process.exit(fail ? 1 : 0);
