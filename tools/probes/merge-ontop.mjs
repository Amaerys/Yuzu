// Import older curation files, study a few cards, then import the newest file on top: no duplicates, study history kept, text updated.
// Usage: node tools/probes/merge-ontop.mjs <newest.json> <older.json>...
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs";
const [newest, ...older] = process.argv.slice(2); const rd = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const server = spawn("python3", ["-m", "http.server", "4342", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const c = await b.newContext({ serviceWorkers: "block" }); const p = await c.newPage();
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
await p.goto("http://127.0.0.1:4342/"); await p.waitForFunction(() => window.yuzu?.loaded);
const res = await p.evaluate(async ({ cur, olds }) => { const y = window.yuzu;
  for (const o of olds) await y.importCuration(o);
  const n0 = y.notes.size, c0 = y.cards.size; const ids0 = new Set(y.notes.keys());
  // study every 5th card
  const studied = []; let i = 0; for (const k of [...y.cards.values()]) if (i++ % 5 === 0) { y.cards.set(k.id, { ...k, state: "review", reps: 3, stability: 33, difficulty: 5, lastReview: Date.now() - 86400000, due: Date.now() + 86400000 * 9 }); studied.push(k.id); }
  const before = new Map([...y.notes.values()].map((n) => [n.id, n.fields[0] + "|" + n.fields[1]]));
  const msg = await y.importCuration(cur);
  const want = cur.packs.reduce((s, k) => s + k.cards.length, 0);
  const kept = studied.filter((id) => { const k = y.cards.get(id); return k && k.reps === 3 && k.stability === 33; }).length;
  const gone = [...ids0].filter((id) => !y.notes.has(id)).length;
  const changed = [...before].filter(([id, v]) => y.notes.has(id) && (y.notes.get(id).fields[0] + "|" + y.notes.get(id).fields[1]) !== v).length;
  const perNote = new Map(); for (const k of y.cards.values()) perNote.set(k.nid, (perNote.get(k.nid) ?? 0) + 1);
  const decks = new Set([...y.cards.values()].map((k) => k.source));
  return { msg: String(msg).slice(0, 200), notesBefore: n0, cardsBefore: c0, notesAfter: y.notes.size, cardsAfter: y.cards.size, newestCards: want, studied: studied.length, studiedKept: kept, oldNotesGone: gone, oldNotesUpdated: changed, multiCardNotes: [...perNote.values()].filter((v) => v > 1).length, decks: decks.size }; }, { cur: rd(newest), olds: older.map(rd) });
console.log(JSON.stringify(res)); console.log("errors", JSON.stringify(errs)); await b.close(); server.kill();
