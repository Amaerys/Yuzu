// Load a whole deck export, apply curation files in order, and report every note that Yuzu tags needs-review::similar with the note it resembles.
// Usage: node tools/probes/similar-report.mjs <out.json> <deck.json> <curation.json>...
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs";
const [out, deck, ...curs] = process.argv.slice(2); const real = JSON.parse(fs.readFileSync(deck, "utf8")).cards;
const server = spawn("python3", ["-m", "http.server", "4343", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const c = await b.newContext({ serviceWorkers: "block" }); const p = await c.newPage(); p.setDefaultTimeout(0);
await p.goto("http://127.0.0.1:4343/"); await p.waitForFunction(() => window.yuzu?.loaded);
const res = await p.evaluate(async ({ real, curs }) => { const y = window.yuzu;
  await y.importPack({ yuzu_pack: 1, id: "tmpl", category: "Tmpl", cards: [{ id: "b", type: "basic", front: "f", back: "b" }, { id: "v", type: "vocab", word: "w", meaning: "m", article: "der", plural: "p", example: "e" }] });
  const notes = [...y.notes.values()]; const tb = notes.find((n) => n.fields.length === 2) ?? notes[0]; const tv = notes.find((n) => n.fields.length >= 6);
  const cardOf = (nid) => [...y.cards.values()].filter((k) => k.nid === nid); const kb = cardOf(tb.id), kv = cardOf(tv.id);
  for (const r of real) { const t = r.notetype === "Yuzu Vocab" ? tv : tb; y.notes.set(r.id, { ...t, id: r.id, fields: [...r.fields], tags: [...r.tags] }); (t === tv ? kv : kb).forEach((k, i) => y.cards.set(r.id + "-" + i, { ...k, id: r.id + "-" + i, nid: r.id, source: r.deck })); }
  const msgs = []; for (const cur of curs) msgs.push(String(await y.importCuration(cur)).slice(0, 160));
  const deckOf = (id) => cardOf(id)[0]?.source ?? ""; const rows = [];
  for (const n of y.notes.values()) if (n.tags.includes("needs-review::similar") && n.similarTo) { const o = y.notes.get(n.similarTo); rows.push({ id: n.id, f: n.fields.slice(0, 6), deck: deckOf(n.id), oid: n.similarTo, of: o ? o.fields.slice(0, 6) : null, odeck: deckOf(n.similarTo), osusp: cardOf(n.similarTo).every((k) => k.suspended) }); }
  return { msgs, rows, tagged: [...y.notes.values()].filter((n) => n.tags.includes("needs-review::similar")).length }; }, { real, curs: curs.map((f) => JSON.parse(fs.readFileSync(f, "utf8"))) });
fs.writeFileSync(out, JSON.stringify(res)); console.log(res.msgs.join("\n")); console.log("tagged", res.tagged, "with similarTo", res.rows.length); await b.close(); server.kill();
