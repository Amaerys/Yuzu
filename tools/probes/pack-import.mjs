// Import the packs of a curation file into an empty Yuzu and report what arrived. Usage: node tools/probes/pack-import.mjs <file> [shotDir]
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs";
const [file, out] = process.argv.slice(2); const cur = JSON.parse(fs.readFileSync(file, "utf8"));
const server = spawn("python3", ["-m", "http.server", "4384", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 412, height: 915 }, serviceWorkers: "block" }); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
await p.goto("http://127.0.0.1:4384/"); await p.waitForFunction(() => window.yuzu && window.yuzu.notes, null, { timeout: 30000 }); await p.waitForSelector("nav.tabs"); await p.waitForTimeout(2500);
const r = await p.evaluate(async (cur) => { const y = window.yuzu; const msgs = []; for (const pk of cur.packs) msgs.push(String(await y.importPack(pk)).slice(0, 200)); const cards = [...y.cards.values()]; const decks = {}; for (const k of cards) { const d = k.source.split("::").slice(3, 5).join("::"); decks[d] = (decks[d] ?? 0) + 1; }
  return { msgs, notes: y.notes.size, cards: cards.length, decks, flags: [...y.notes.values()].filter((n) => (n.tags ?? []).includes("needs-review::similar")).length }; }, cur);
const want = cur.packs.reduce((a, p) => a + p.cards.length, 0);
console.log(r.msgs.join("\n")); console.log(r.notes === want ? "PASS" : "FAIL", "all notes arrived", r.notes, want, "| cards to study", r.cards, "| look-alike flags", r.flags, "| page errors", errs.length); console.log(JSON.stringify(r.decks));
await b.close(); server.kill(); process.exit(r.notes === want && !errs.length ? 0 : 1);
