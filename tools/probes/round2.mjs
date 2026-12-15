// Trial import of the round-2 file on top of the deck as it stands after the beta-fix file.
// Usage: node tools/probes/round2.mjs <round2.curation.json> <base.json>
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs";
const [file, basef] = process.argv.slice(2); const cur = JSON.parse(fs.readFileSync(file, "utf8")); const real = JSON.parse(fs.readFileSync(basef, "utf8"));
const server = spawn("python3", ["-m", "http.server", "4382", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); let fail = 0; const ok = (n, c, x = "") => { if (!c) fail++; console.log(c ? "PASS" : "FAIL", n, typeof x === "string" ? x : JSON.stringify(x)); };
const c = await b.newContext({ viewport: { width: 412, height: 915 }, serviceWorkers: "block" }); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
await p.goto("http://127.0.0.1:4382/"); await p.waitForFunction(() => window.yuzu && window.yuzu.notes, null, { timeout: 30000 }); await p.waitForSelector("nav.tabs"); await p.waitForTimeout(2500);
const r = await p.evaluate(async ({ cur, real }) => { const y = window.yuzu;
  await y.importPack({ yuzu_pack: 1, id: "tmpl", category: "Tmpl", cards: [{ id: "b", type: "basic", front: "f", back: "b" }, { id: "v", type: "vocab", word: "w", meaning: "m", article: "der", plural: "p", example: "e" }, { id: "c", type: "cloze", text: "a {{c1::b}}", extra: "x" }, { id: "m", type: "mcq", question: "q", options: [{ text: "a", correct: true }, { text: "b" }] }] });
  const cardOf = (nid) => [...y.cards.values()].filter((k) => k.nid === nid); const T = {}; for (const n of y.notes.values()) T[y.notetypes.get(n.ntid).name] = n;
  let odd = 0; const pack = cur.packs[0]; const oldSeq = {};
  real.forEach((r, ix) => { let t = T[r.notetype]; if (!t) { t = T["Yuzu Basic"]; odd++; } const f = [...r.fields]; while (f.length < t.fields.length) f.push("");
    const src = /Bl\. (\d+)/.exec(r.fields[3] ?? ""); const seq = src && r.deck.includes("Geschichte") ? +src[1] * 10 : undefined; if (seq) oldSeq[r.id] = seq;
    y.notes.set(r.id, { ...t, id: r.id, fields: f, tags: [...r.tags], ...(seq ? { seq } : {}) });
    const want = r.notetype === "Yuzu Cloze" ? new Set([...r.fields[0].matchAll(/\{\{c(\d+)::/g)].map((m) => +m[1] - 1)) : null;
    cardOf(t.id).forEach((k) => { if (want && !want.has(k.ord)) return; y.cards.set(r.id + "-" + k.ord, { ...k, id: r.id + "-" + k.ord, nid: r.id, source: r.deck, due: 777000 + ix, reps: 3 }); }); });
  for (const t of Object.values(T)) { for (const k of cardOf(t.id)) y.cards.delete(k.id); y.notes.delete(t.id); }
  const nBefore = y.notes.size, cBefore = y.cards.size; const msg = await y.importCuration(cur);
  const bad = []; for (const e of cur.edits) { const n = y.notes.get(e.id); if (!n) { bad.push("missing " + e.id); continue; } for (const [k, v] of Object.entries(e.fields)) if (n.fields[+k] !== v) bad.push("field " + e.id + ":" + k); }
  const sus = new Set(cur.suspend); const cards = [...y.cards.values()];
  const notPaused = cards.filter((k) => sus.has(k.nid) && !k.suspended).length; const wrongPaused = cards.filter((k) => !sus.has(k.nid) && k.suspended).length;
  const seqBad = pack.cards.filter((c) => y.notes.get(c.replaces)?.seq !== c.seq).length;
  const txtBad = pack.cards.filter((c) => { const n = y.notes.get(c.replaces); const b = real.find((x) => x.id === c.replaces); const e = cur.edits.find((x) => x.id === c.replaces); return b.fields.some((f, i) => (e?.fields[i] ?? f) !== n.fields[i]); }).length;
  const moved = cards.filter((k) => { const b = real.find((x) => x.id === k.nid); return b && k.source !== b.deck; }).length;
  const sched = cards.filter((k) => k.reps !== 3 || !(k.due >= 777000)).length;
  // order inside each chapter after the import: by seq
  const order = {}; for (const c of pack.cards) (order[c.category] ??= []).push([y.notes.get(c.replaces).seq, c.replaces]); let sorted = true; for (const v of Object.values(order)) for (let i = 1; i < v.length; i++) if (v[i][0] <= v[i - 1][0]) sorted = false;
  const flags = [...y.notes.values()].filter((n) => (n.tags ?? []).includes("needs-review::similar")).length;
  return { msg: String(msg).slice(0, 400), bad, notPaused, wrongPaused, seqBad, txtBad, moved, sched, sorted, flags, nBefore, nAfter: y.notes.size, cBefore, cAfter: y.cards.size, odd, changedSeq: pack.cards.filter((c) => oldSeq[c.replaces] !== c.seq).length };
}, { cur, real });
console.log(r.msg, "|", real.length, "real notes,", r.odd, "of other note types");
ok("every edit landed", r.bad.length === 0, r.bad.slice(0, 5)); ok("the listed cards are paused", r.notPaused === 0, r.notPaused); ok("no other card was paused", r.wrongPaused === 0, r.wrongPaused);
ok("all 139 story cards carry their new place", r.seqBad === 0 && r.sorted, [r.seqBad, r.changedSeq]); ok("story text is exactly what the edits left", r.txtBad === 0, r.txtBad);
ok("no card changed deck", r.moved === 0, r.moved); ok("review history untouched", r.sched === 0, r.sched); ok("no note or card added or lost", r.nBefore === r.nAfter && r.cBefore === r.cAfter, [r.nBefore, r.nAfter, r.cBefore, r.cAfter]);
ok("no look-alike flag", r.flags === 0, r.flags); ok("no page errors", errs.length === 0, errs.slice(0, 3));
await b.close(); server.kill(); process.exit(fail ? 1 : 0);
