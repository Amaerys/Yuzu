// A story opens the session: with words in learning and reviews due, the first cards are today's new story lines.
import { chromium } from "playwright"; import { spawn } from "node:child_process";
const server = spawn("python3", ["-m", "http.server", "4396", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 412, height: 915 }, serviceWorkers: "block" }); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
let fail = 0; const ok = (c, n, x = "") => { if (!c) fail++; console.log(c ? "PASS" : "FAIL", n, x); };
await p.goto("http://127.0.0.1:4396/"); await p.waitForFunction(() => window.yuzu && window.yuzu.notes); await p.waitForSelector("nav.tabs"); await p.waitForTimeout(2500);
const r = await p.evaluate(async () => { const y = window.yuzu; const now = Date.now(); await y.saveSettings({ newPerDay: 20, burySiblings: false });
  await y.importPack({ yuzu_pack: 1, id: "st", category: "German::Mephisto::Geschichte::Reich I", ordered: true, cards: Array.from({ length: 8 }, (_, i) => ({ id: "l" + i, type: "cloze", text: `Zeile ${i + 1}: {{c1::Wort${i}}}` })) });
  await y.importPack({ yuzu_pack: 1, id: "w", category: "German::Mephisto::Wörter::B2", cards: Array.from({ length: 12 }, (_, i) => ({ id: "w" + i, type: "basic", front: "word " + i, back: "b" })) });
  const words = [...y.cards.values()].filter((k) => k.source.includes("Wörter")); words.slice(0, 2).forEach((k) => y.cards.set(k.id, { ...k, state: "learning", reps: 2, lastReview: now - 600000, due: now - 1000 })); words.slice(2, 8).forEach((k) => y.cards.set(k.id, { ...k, state: "review", stability: 5, difficulty: 5, reps: 3, lastReview: now - 6 * 864e5, due: now - 1000 }));
  const kind = (k) => (k.source.includes("Geschichte") ? "S" : k.state === "learning" ? "L" : k.state === "review" ? "R" : "N"); const line = (k) => y.notes.get(k.nid).fields[0].slice(0, 8);
  const on = y.queue(""); const a = on.map(kind).join(""); const firstLines = on.slice(0, 3).map(line); await y.saveSettings({ storyFirst: false }); const off = y.queue("").map(kind).join(""); await y.saveSettings({ storyFirst: true }); const deck = y.queue("German::Mephisto::Wörter").map(kind).join("");
  return { a, off, deck, firstLines }; });
const lead = /^S+/.exec(r.a)?.[0].length ?? 0;
ok(lead >= 1 && !/S/.test(r.a.slice(lead)), "the session opens with today's story lines, all of them together", r.a); ok(r.firstLines[0].startsWith("Zeile 1") && r.firstLines[1]?.startsWith("Zeile 2"), "… in the story's own order", r.firstLines.join(" | "));
ok(r.a.slice(lead).startsWith("LL"), "then the cards in learning, then the rest as before", r.a); ok(r.off.startsWith("LL") && /S/.test(r.off), "switched off: the old order (learning first, story lines among the reviews)", r.off);
ok(r.deck.startsWith("LL") && !/S/.test(r.deck), "studying a word deck alone is unchanged", r.deck); ok(errs.length === 0, "no page errors");
await b.close(); server.kill(); process.exit(fail ? 1 : 0);
