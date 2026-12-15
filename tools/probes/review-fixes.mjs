// Trial import of the full-review fix file: the real touched notes (from the deck export) under their real ids, then the file.
// Usage: node tools/probes/review-fixes.mjs <fixes.curation.json> <export.json>
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs";
const [file, exp] = process.argv.slice(2);
const cur = JSON.parse(fs.readFileSync(file, "utf8")); const all = JSON.parse(fs.readFileSync(exp, "utf8")).cards;
const want = new Set([...cur.edits.map((e) => e.id), ...cur.suspend, ...Object.values(cur.untag).flat()]);
const real = all.filter((n) => want.has(n.id)).map((n) => ({ id: n.id, notetype: n.notetype, fields: n.fields, tags: n.tags, deck: n.deck }));
const server = spawn("python3", ["-m", "http.server", "4379", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); let fail = 0; const ok = (n, c, x = "") => { if (!c) fail++; console.log(c ? "PASS" : "FAIL", n, typeof x === "string" ? x : JSON.stringify(x)); };
const c = await b.newContext({ viewport: { width: 412, height: 915 }, serviceWorkers: "block" }); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
await p.goto("http://127.0.0.1:4379/"); await p.waitForFunction(() => window.yuzu && window.yuzu.notes, null, { timeout: 30000 });
const r = await p.evaluate(async ({ cur, real }) => { const y = window.yuzu;
  await y.importPack({ yuzu_pack: 1, id: "tmpl", category: "Tmpl", cards: [{ id: "b", type: "basic", front: "f", back: "b" }, { id: "v", type: "vocab", word: "w", meaning: "m", article: "der", plural: "p", example: "e" }, { id: "c", type: "cloze", text: "a {{c1::b}}", extra: "" }] });
  const notes = [...y.notes.values()]; const cardOf = (nid) => [...y.cards.values()].filter((k) => k.nid === nid);
  const tv = notes.find((n) => n.fields.length >= 6); const tc = notes.find((n) => /\{\{c1::/.test(n.fields[0])); const tb = notes.find((n) => n !== tv && n !== tc);
  for (const r of real) { const t = r.notetype === "Yuzu Vocab" ? tv : r.notetype === "Yuzu Cloze" ? tc : tb; y.notes.set(r.id, { ...t, id: r.id, fields: [...r.fields], tags: [...r.tags] }); cardOf(t.id).forEach((k, i) => y.cards.set(r.id + "-" + k.ord, { ...k, id: r.id + "-" + k.ord, nid: r.id, source: r.deck })); }
  for (const t of [tb, tv, tc]) { for (const k of cardOf(t.id)) y.cards.delete(k.id); y.notes.delete(t.id); }
  const nBefore = y.notes.size; const msg = await y.importCuration(cur);
  const bad = []; for (const e of cur.edits) { const n = y.notes.get(e.id); if (!n) { bad.push("missing " + e.id); continue; } for (const [k, v] of Object.entries(e.fields)) if (n.fields[+k] !== v) bad.push("field " + e.id); }
  const flags = [...y.notes.values()].filter((n) => (n.tags ?? []).includes("needs-review::similar")).length;
  const sus = new Set(cur.suspend); const cards = [...y.cards.values()];
  const paused = cards.filter((k) => sus.has(k.nid) && k.suspended).length; const notPaused = cards.filter((k) => sus.has(k.nid) && !k.suspended).length;
  const wrongPaused = cards.filter((k) => !sus.has(k.nid) && k.suspended).length; const amp = [...y.notes.values()].filter((n) => n.fields.join("").includes("&amp;amp;")).length;
  return { msg: String(msg).slice(0, 200), bad, flags, paused, notPaused, wrongPaused, nBefore, nAfter: y.notes.size, amp, cardsN: cards.length }; }, { cur, real });
console.log(r.msg); ok("touched notes loaded", real.length === want.size, [real.length, want.size]);
ok("every edit landed", r.bad.length === 0, r.bad.slice(0, 5)); ok("no look-alike flag left", r.flags === 0, r.flags);
ok("every double is paused", r.paused >= cur.suspend.length && r.notPaused === 0, [r.paused, r.notPaused]); ok("no other card was paused (edited gap cards stay active)", r.wrongPaused === 0, r.wrongPaused);
ok("no note added or removed", r.nBefore === r.nAfter, [r.nBefore, r.nAfter]); ok("no doubled & left", r.amp === 0, r.amp); ok("no page errors", errs.length === 0, errs.slice(0, 3));
await b.close(); server.kill(); process.exit(fail ? 1 : 0);
