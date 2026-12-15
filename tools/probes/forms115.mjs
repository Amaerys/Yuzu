// Trial import of the Mephisto "form drills wait for their word" file on the real deck export (words and form drills only).
// Usage: node tools/probes/forms115.mjs <forms.curation.json> <mephisto export.json>
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs";
const [file, basef] = process.argv.slice(2); const cur = JSON.parse(fs.readFileSync(file, "utf8")); const real = JSON.parse(fs.readFileSync(basef, "utf8")).cards.filter((n) => /^German::Mephisto::(Wörter|Medizin::Wörter|Formen)/.test(n.deck)).map((n) => ({ id: n.id, deck: n.deck, notetype: n.notetype, fields: n.fields, tags: n.tags }));
const server = spawn("python3", ["-m", "http.server", "4395", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); let fail = 0; const ok = (n, c, x = "") => { if (!c) fail++; console.log(c ? "PASS" : "FAIL", n, typeof x === "string" ? x : JSON.stringify(x)); };
const c = await b.newContext({ viewport: { width: 412, height: 915 }, serviceWorkers: "block" }); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
await p.goto("http://127.0.0.1:4395/"); await p.waitForFunction(() => window.yuzu && window.yuzu.notes, null, { timeout: 30000 }); await p.waitForSelector("nav.tabs"); await p.waitForTimeout(2500);
const r = await p.evaluate(async ({ cur, real }) => { const y = window.yuzu; await y.saveSettings({ newPerDay: 9999, burySiblings: false });
  await y.importPack({ yuzu_pack: 1, id: "tmpl", category: "Tmpl", cards: [{ id: "b", type: "basic", front: "f", back: "b" }, { id: "v", type: "vocab", word: "w", meaning: "m", article: "der", plural: "p", example: "e" }, { id: "c", type: "cloze", text: "a {{c1::b}}", extra: "x" }] });
  const cardOf = (nid) => [...y.cards.values()].filter((k) => k.nid === nid); const T = {}; for (const n of y.notes.values()) T[y.notetypes.get(n.ntid).name] = n;
  real.forEach((r, ix) => { const t = T[r.notetype] ?? T["Yuzu Basic"]; const f = [...r.fields]; while (f.length < t.fields.length) f.push(""); y.notes.set(r.id, { ...t, id: r.id, fields: f, tags: [...r.tags] });
    const want = r.notetype === "Yuzu Cloze" ? new Set([...r.fields[0].matchAll(/\{\{c(\d+)::/g)].map((m) => +m[1] - 1)) : null; cardOf(t.id).forEach((k) => { if (want && !want.has(k.ord)) return; y.cards.set(r.id + "-" + k.ord, { ...k, id: r.id + "-" + k.ord, nid: r.id, source: r.deck, due: 777000 + ix }); }); });
  for (const t of Object.values(T)) { for (const k of cardOf(t.id)) y.cards.delete(k.id); y.notes.delete(t.id); }
  const isDrill = (k) => k.source.startsWith("German::Mephisto::Formen::") && !k.source.includes("Lückensätze"); const drills = [...y.cards.values()].filter(isDrill).length;
  const q0 = y.queue(""); const t0 = performance.now(); const msg = await y.importCuration(cur); const ms = Math.round(performance.now() - t0);
  const gated = [...y.notes.values()].filter((n) => n.after).length; const t1 = performance.now(); const q1 = y.queue(""); const qms = Math.round(performance.now() - t1);
  // start one word: its drills (and only its drills) come into the queue
  const drill = [...y.notes.values()].find((n) => n.after && /Grundform: selten/.test(n.fields[1])); const word = y.notes.get(drill.after); const wc = cardOf(word.id); const mine = [...y.notes.values()].filter((n) => n.after === word.id).length;
  for (const k of wc) await y.answer(k.id, 3); const q2 = y.queue("");
  const again = await y.importCuration(cur);
  return { notes: y.notes.size, drills, msg: String(msg).slice(0, 200), ms, gated, q0: q0.length, q0d: q0.filter(isDrill).length, q1: q1.length, q1d: q1.filter(isDrill).length, qms, word: word.fields[0], wordCards: wc.length, mine, q2d: q2.filter((k) => k.state === "new" && isDrill(k)).length, again: String(again).slice(0, 120) }; }, { cur, real });
console.log(r.msg, `(${r.ms} ms)`);
ok("every form drill is set to wait for its word", r.gated === Object.keys(cur.after).length && r.gated === 9971, `${r.gated} of ${Object.keys(cur.after).length}`);
ok("before the file, drills are offered as new cards", r.q0d > 0, `${r.q0d} drills among ${r.q0} cards`); ok("after it, no drill is offered while its word is new", r.q1d === 0 && r.q1 > 0, `${r.q1d} drills among ${r.q1} cards (queue built in ${r.qms} ms)`);
ok("starting a word opens exactly its own drills", r.q2d === r.mine && r.mine > 0, `word "${r.word}" (${r.wordCards} card${r.wordCards > 1 ? "s" : ""}): ${r.q2d} drills offered, ${r.mine} belong to it`);
ok("importing the file twice changes nothing more", !/wait/.test(r.again), r.again); ok("no page errors", errs.length === 0, errs.slice(0, 2).join(" | "));
await b.close(); server.kill(); process.exit(fail ? 1 : 0);
