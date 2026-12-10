// Today's three doors, the scene before a story session, the story map, and the door into the reader.
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path";
const shots = process.argv[2]; if (shots) fs.mkdirSync(shots, { recursive: true });
const server = spawn("python3", ["-m", "http.server", "4348", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const results = []; const ok = (n, c, x = "") => results.push([n, !!c, x]);
for (const [label, vp] of [["phone", { width: 412, height: 915, isMobile: true, hasTouch: true }], ["desktop", { width: 1440, height: 900 }]]) {
  const c = await b.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.isMobile, hasTouch: !!vp.hasTouch, serviceWorkers: "block" }); const p = await c.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("http://127.0.0.1:4348/"); await p.waitForFunction(() => window.yuzu?.loaded);
  await p.evaluate(async () => { const y = window.yuzu; const mk = (ch, n) => Array.from({ length: n }, (_, i) => ({ id: ch + "-" + i, type: "cloze", category: `Probe::Mephisto::Geschichte::Reich I::Kapitel 0${ch} · Teil ${ch}`, text: `Kapitel ${ch}, Zeile ${i + 1}: Der {{c1::Wald}} ist still.`, extra: `Chapter ${ch}, line ${i + 1}: The forest is quiet.` }));
    await y.importPack({ yuzu_pack: 1, id: "probe-story", name: "Probe story", category: "Probe::Mephisto::Geschichte", ordered: true, prevLine: true, lang: "de-DE", cards: [...mk(1, 6), ...mk(2, 6)] });
    await y.importPack({ yuzu_pack: 1, id: "probe-words", name: "Words", category: "Probe::Words", cards: Array.from({ length: 5 }, (_, i) => ({ id: "w" + i, type: "basic", front: "Wort " + i, back: "word " + i })) });
    let k = 0; for (const card of [...y.cards.values()].sort((a, b) => (y.notes.get(a.nid).seq ?? 0) - (y.notes.get(b.nid).seq ?? 0))) if (card.source.includes("Kapitel 01") && k++ < 4) y.cards.set(card.id, { ...card, state: "review", reps: 2, due: Date.now() + 9e8 }); y.structureVersion++; await y.saveSettings({}); });
  await p.click('nav.tabs button:has-text("Library")'); await p.click('nav.tabs button:has-text("Today")'); await p.waitForSelector(".doors");
  ok(label + " three doors", (await p.locator(".door").count()) === 3);
  const story = await p.textContent(".door >> nth=1"); ok(label + " story door names the chapter and line", /Kapitel 01/.test(story) && /line 5 of 12/.test(story), story);
  if (shots) await p.screenshot({ path: path.join(shots, label + "-doors.png") });
  await p.click(".door >> nth=1"); await p.waitForSelector(".story-gate"); const gate = await p.textContent(".story-gate");
  ok(label + " gate shows the last lines as a scene", /Zuletzt/.test(gate) && /Zeile 4: Der Wald ist still/.test(gate) && /line 4: The forest is quiet/.test(gate), gate.slice(0, 200));
  if (shots) await p.screenshot({ path: path.join(shots, label + "-gate.png") });
  await p.click(".story-gate button:has-text('Map')"); await p.waitForSelector(".story-map"); const map = await p.textContent(".story-map");
  ok(label + " map lists both chapters, the second closed", /Kapitel 01/.test(map) && /4\/6/.test(map) && /closed/.test(map) && !/Teil 2/.test(map), map.slice(0, 220));
  if (shots) await p.screenshot({ path: path.join(shots, label + "-map.png") });
  await p.click(".story-map button:has-text('Go on')"); await p.waitForSelector(".study, .study-body", { timeout: 6000 }).catch(() => {});
  const card = await p.evaluate(() => document.body.innerText); ok(label + " the session starts on the next line", /line 5 of 12|Zeile 5/.test(card) || await p.evaluate(() => [...document.querySelectorAll("*")].some((e) => e.shadowRoot && /Zeile 5/.test(e.shadowRoot.textContent))), card.slice(0, 160).replace(/\n/g, " "));
  await p.keyboard.press("Escape"); await p.waitForTimeout(300); if (await p.locator(".study").count()) await p.keyboard.press("Escape");
  await p.waitForSelector(".doors", { timeout: 5000 }).catch(() => {});
  // the mixed queue takes the story's new lines before the word cards
  const first = await p.evaluate(() => { const y = window.yuzu; const q = y.buildQueue ? y.buildQueue("", "decks") : null; return q ? q.filter((c) => c.state === "new").slice(0, 3).map((c) => c.source.split("::").pop()) : null; });
  ok(label + " story leads the new cards", first === null || /Kapitel 01/.test(first[0] ?? ""), JSON.stringify(first));
  const un = await p.evaluate(async () => { const y = window.yuzu; const ids = [...y.notes.keys()].slice(0, 2); for (const id of ids) { const n = y.notes.get(id); y.notes.set(id, { ...n, tags: [...n.tags, "needs-review::similar"], similarTo: "x" }); } const msg = await y.importCuration({ yuzu_curation: 1, untag: { "needs-review::similar": [ids[0], "nope"] } }); return { msg: String(msg), a: y.notes.get(ids[0]).tags.includes("needs-review::similar"), b: y.notes.get(ids[1]).tags.includes("needs-review::similar") }; });
  ok(label + " a deck file can clear the look-alike flag", !un.a && un.b && /1 review flag cleared/.test(un.msg), JSON.stringify(un));
  await p.click(".door >> nth=2"); await p.waitForSelector(".rd-home"); ok(label + " Read door opens the shelf", true);
  ok(label + " no errors", errs.length === 0, errs.slice(0, 2).join(" | ")); await c.close();
}
const bad = results.filter((r) => !r[1]); for (const r of results) if (!r[1]) console.log("FAIL", r[0], r[2]); console.log(`${results.length - bad.length}/${results.length} passed`); await b.close(); server.kill(); process.exit(bad.length ? 1 : 0);
