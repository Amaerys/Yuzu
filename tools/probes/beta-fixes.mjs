// Trial import of the beta-test fix file: every note it touches (from the deck export) under its real id and deck, then the file.
// Usage: node tools/probes/beta-fixes.mjs <fixes.curation.json> <export.json> <outDir>
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs";
const [file, exp, out] = process.argv.slice(2); fs.mkdirSync(out, { recursive: true });
const cur = JSON.parse(fs.readFileSync(file, "utf8")); const all = JSON.parse(fs.readFileSync(exp, "utf8")).cards;
const movedDecks = new Set(Object.keys(cur.decks));
const want = new Set([...cur.edits.map((e) => e.id), ...cur.suspend, ...Object.values(cur.untag).flat()]);
const real = all.filter((n) => want.has(n.id) || movedDecks.has(n.deck)).map((n) => ({ id: n.id, notetype: n.notetype, fields: n.fields, tags: n.tags, deck: n.deck }));
const server = spawn("python3", ["-m", "http.server", "4381", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); let fail = 0; const ok = (n, c, x = "") => { if (!c) fail++; console.log(c ? "PASS" : "FAIL", n, typeof x === "string" ? x : JSON.stringify(x)); };
const c = await b.newContext({ viewport: { width: 412, height: 915 }, serviceWorkers: "block" }); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
await p.goto("http://127.0.0.1:4381/"); await p.waitForFunction(() => window.yuzu && window.yuzu.notes, null, { timeout: 30000 }); await p.waitForSelector("nav.tabs"); await p.waitForTimeout(2500);
const r = await p.evaluate(async ({ cur, real }) => { const y = window.yuzu;
  await y.importPack({ yuzu_pack: 1, id: "tmpl", category: "Tmpl", cards: [{ id: "b", type: "basic", front: "f", back: "b" }, { id: "v", type: "vocab", word: "w", meaning: "m", article: "der", plural: "p", example: "e" }, { id: "c", type: "cloze", text: "a {{c1::b}} {{c2::c}} {{c3::d}}", extra: "" }, { id: "m", type: "mcq", question: "q", options: [{ text: "a", correct: true }, { text: "b" }] }, { id: "o", type: "order", sentence: "a b c" }, { id: "p", type: "match", pairs: [["a", "b"], ["c", "d"]] }] });
  const notes = [...y.notes.values()]; const cardOf = (nid) => [...y.cards.values()].filter((k) => k.nid === nid);
  const nts = new Map([...y.notetypes.values()].map((t) => [t.name, t]));
  const T = {}; for (const n of notes) T[y.notetypes.get(n.ntid).name] = n;
  let odd = 0;
  for (const r of real) { let t = T[r.notetype]; if (!t) { t = r.fields.length >= 6 ? T["Yuzu Vocab"] : T["Yuzu Basic"]; odd++; }
    const f = [...r.fields]; while (f.length < t.fields.length) f.push("");
    y.notes.set(r.id, { ...t, id: r.id, fields: f, tags: [...r.tags] });
    const want = r.notetype === "Yuzu Cloze" ? new Set([...r.fields[0].matchAll(/\{\{c(\d+)::/g)].map((m) => +m[1] - 1)) : null;
    cardOf(t.id).forEach((k) => { if (want && !want.has(k.ord)) return; y.cards.set(r.id + "-" + k.ord, { ...k, id: r.id + "-" + k.ord, nid: r.id, source: r.deck }); }); }
  for (const t of Object.values(T)) { for (const k of cardOf(t.id)) y.cards.delete(k.id); y.notes.delete(t.id); }
  const nBefore = y.notes.size; const t0 = performance.now(); const msg = await y.importCuration(cur); const ms = Math.round(performance.now() - t0);
  const bad = []; for (const e of cur.edits) { const n = y.notes.get(e.id); if (!n) { bad.push("missing " + e.id); continue; } for (const [k, v] of Object.entries(e.fields)) if (n.fields[+k] !== v) bad.push("field " + e.id + ":" + k); }
  const flags = [...y.notes.values()].filter((n) => (n.tags ?? []).includes("needs-review::similar")).length;
  const sus = new Set(cur.suspend); const cards = [...y.cards.values()];
  const notPaused = cards.filter((k) => sus.has(k.nid) && !k.suspended).length; const wrongPaused = cards.filter((k) => !sus.has(k.nid) && k.suspended).map((k) => k.id);
  const oldDeck = cards.filter((k) => Object.keys(cur.decks).includes(k.source)).length; const newDecks = {}; for (const k of cards) if (Object.values(cur.decks).includes(k.source)) newDecks[k.source] = (newDecks[k.source] ?? 0) + 1;
  const opts = y.settings.deckOpts ?? {}; const noReward = Object.keys(cur.deckopts).filter((d) => opts[d]?.reward !== cur.deckopts[d].reward);
  const notMoved = cur.edits.filter((e) => e.deck).filter((e) => cards.filter((k) => k.nid === e.id).some((k) => k.source !== e.deck)).length;
  const packIds = new Set(); let newNotes = 0, newSimilar = 0; for (const n of y.notes.values()) if (!real.some) {} 
  const realIds = new Set(real.map((x) => x.id)); const fresh = [...y.notes.values()].filter((n) => !realIds.has(n.id));
  const wantNew = cur.packs.reduce((a, p) => a + p.cards.length, 0);
  const freshSimilar = fresh.filter((n) => (n.tags ?? []).includes("needs-review::similar")).length;
  const freshDecks = {}; for (const n of fresh) { const k = cards.find((x) => x.nid === n.id); freshDecks[k?.source] = (freshDecks[k?.source] ?? 0) + 1; }
  // story choice cards: options parse cleanly
  const mcqBad = []; for (const e of cur.edits) { const n = y.notes.get(e.id); if (!n || y.notetypes.get(n.ntid).name !== "Yuzu MCQ" || !("1" in e.fields)) continue; const lines = n.fields[1].split("\n").filter((l) => l.trim()); const parsed = n.fields[1].split(/\r?\n|<br\s*\/?>/i).filter((l) => l.trim()); if (parsed.length !== lines.length || /<[a-z]/i.test(n.fields[1])) mcqBad.push(e.id); }
  return { msg: String(msg).slice(0, 300), ms, bad, flags, notPaused, wrongPaused: wrongPaused.slice(0, 8), wrongN: wrongPaused.length, oldDeck, newDecks, noReward, notMoved, nBefore, nAfter: y.notes.size, fresh: fresh.length, wantNew, freshSimilar, freshDecks, mcqBad, odd }; }, { cur, real });
console.log(r.msg, "|", r.ms, "ms |", real.length, "real notes,", r.odd, "of other note types");
ok("every edit landed", r.bad.length === 0, r.bad.slice(0, 5)); ok("no look-alike flag left", r.flags === 0, r.flags);
ok("every double and the draft deck are paused", r.notPaused === 0, r.notPaused); ok("no other card was paused", r.wrongN === 0, [r.wrongN, r.wrongPaused]);
ok("Reich VII decks renamed into reading order", r.oldDeck === 0 && Object.keys(r.newDecks).length === Object.keys(cur.decks).length, [r.oldDeck, Object.keys(r.newDecks).length]);
ok("rewards carried to the renamed decks", r.noReward.length === 0, r.noReward.slice(0, 3)); ok("single cards moved to their new decks", r.notMoved === 0, r.notMoved);
ok("all new cards arrived and nothing else was added", r.fresh === r.wantNew && r.nAfter === r.nBefore + r.wantNew, [r.fresh, r.wantNew, r.nBefore, r.nAfter]); ok("no new card got a look-alike flag", r.freshSimilar === 0, r.freshSimilar);
ok("edited pick-one cards have clean plain options", r.mcqBad.length === 0, r.mcqBad.slice(0, 5)); ok("no page errors", errs.length === 0, errs.slice(0, 3));
console.log(JSON.stringify(r.freshDecks));
await b.close(); server.kill(); process.exit(fail ? 1 : 0);
