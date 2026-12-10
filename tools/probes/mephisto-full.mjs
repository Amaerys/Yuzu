// The whole current Mephisto hand-over (seven deck files + the realm colours file) imported in one pick, on a phone-sized
// screen: does it all go in, how long does each screen take, does the story start where it should.
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path";
const dir = process.argv[2] || "/home/claude"; const shots = process.argv[3]; if (shots) fs.mkdirSync(shots, { recursive: true });
const files = ["mephisto-lesesaal-kafka-zimmer", "mephisto-stage5-all", "mephisto-medizin-beispiele", "mephisto-cleanup-lookalikes", "mephisto-lueckensaetze", "mephisto-lernpakete", "mephisto-cleanup-teil-c", "mephisto-realm-look"].map((f) => path.join(dir, f + ".curation.json"));
const server = spawn("python3", ["-m", "http.server", "4354", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const results = []; const ok = (n, c, x = "") => results.push([n, !!c, typeof x === "string" ? x : JSON.stringify(x)]); const times = {};
const c = await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, serviceWorkers: "block" }); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
const cdp = await c.newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 }); // a mid-range phone, roughly
await p.goto("http://127.0.0.1:4354/"); await p.waitForFunction(() => window.yuzu?.loaded);
// The story's main chapters live in the owner's app, not in these files: stand-ins of the same shape (one ordered pack per chapter).
await p.evaluate(async () => { const y = window.yuzu; const realms = ["Reich I · Der Schwarzwald", "Reich II · Prag, 1912", "Reich III · Das Studierzimmer", "Reich IV · Berlin, 1923", "Reich V · Das Anatomische Theater"]; let ch = 0;
  for (const r of realms) for (let k = 0; k < 8; k++) { ch++; const cat = `German::Mephisto::Geschichte::${r}::Kapitel ${String(ch).padStart(2, "0")} · Probe`; await y.importPack({ yuzu_pack: 1, id: "base-" + ch, name: "Kapitel " + ch, category: cat, ordered: true, prevLine: true, lang: "de-DE", cards: Array.from({ length: 10 }, (_, i) => ({ id: "l" + i, type: "cloze", text: `Kapitel ${ch}, Zeile ${i + 1}: Die {{c1::Straße}} ist leer.`, extra: `Chapter ${ch}, line ${i + 1}.` })) }); } });
await p.click('nav.tabs button:has-text("Settings")'); await p.waitForTimeout(300);
let t = Date.now(); await p.locator('input[type=file][multiple]').first().setInputFiles(files);
await p.waitForFunction((n) => (document.querySelector('[data-testid="import-result"]')?.textContent ?? "").split("\n").filter((l) => /^[✓✗]/.test(l.trim())).length >= n, files.length, { timeout: 600000 });
times.importAll = Date.now() - t; const res = await p.locator('[data-testid="import-result"]').textContent();
ok("all eight files go in with one pick", (res.match(/✓/g) ?? []).length === 8 && !/✗/.test(res), res.slice(0, 900));
const n = await p.evaluate(() => ({ cards: window.yuzu.cards.size, notes: window.yuzu.notes.size })); ok("about eight thousand cards arrive", n.cards > 7500, n);
const tab = async (name, sel) => { const t0 = Date.now(); await p.click(`nav.tabs button:has-text("${name}")`); await p.waitForSelector(sel); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); return Date.now() - t0; };
times.library = await tab("Library", ".tree-row"); times.today = await tab("Today", ".doors"); times.progress = await tab("Progress", ".progress-screen"); times.read = await tab("Read", ".rd-home"); times.today2 = await tab("Today", ".doors");
const door = await p.textContent(".door >> nth=1"); ok("the Story door points at chapter 1, line 1", /Kapitel 01/.test(door) && /line 1 of/.test(door), door);
const order = await p.evaluate(() => { const y = window.yuzu; const o = y.lineOrder("German::Mephisto::Geschichte", true).nids; const deck = new Map(); for (const c of y.cards.values()) if (!deck.has(c.nid)) deck.set(c.nid, c.source.split("::").pop()); const seq = []; for (const id of o) { const d = deck.get(id); if (seq[seq.length - 1] !== d) seq.push(d); } return seq.map((x) => x.split(" · ")[0]); });
ok("one story: every chapter once, in order, each bonus chapter right after its chapter", order.length === new Set(order).size && order.indexOf("Kapitel 08b") === order.indexOf("Kapitel 08") + 1 && order.indexOf("Kapitel 16b") === order.indexOf("Kapitel 16") + 1 && order.indexOf("Kapitel 39b") > order.indexOf("Kapitel 39") && order[0] === "Kapitel 01", order.join(" "));
t = Date.now(); await p.click(".door >> nth=1"); await p.waitForSelector(".story-gate"); await p.click(".story-gate button:has-text('Map')"); await p.waitForSelector(".story-map"); times.map = Date.now() - t;
const map = await p.evaluate(() => ({ realms: [...document.querySelectorAll(".map-realm")].map((e) => e.textContent), chapters: document.querySelectorAll(".map-list li").length, closed: document.querySelectorAll(".map-list li.locked").length }));
ok("the map lists the five realms and keeps unreached chapters closed", map.realms.length === 5 && map.chapters >= 45 && map.closed >= map.chapters - 2, map); if (shots) await p.screenshot({ path: path.join(shots, "full-map.png") });
t = Date.now(); await p.click(".story-map button:has-text('Go on')"); await p.waitForSelector(".study"); const st = p.locator(".study .btn.primary.block"); if (await st.count()) await st.first().click(); await p.waitForSelector(".chapter-card, .study-body .card-host"); times.studyStart = Date.now() - t;
const ch = await p.locator(".chapter-card").textContent().catch(() => ""); const bg = await p.locator(".chapter-card").evaluate((e) => getComputedStyle(e).backgroundColor).catch(() => "");
ok("the first session opens with Reich I's title in its own colours", /Reich I/.test(ch) && bg === "rgb(16, 26, 20)", ch + " " + bg); if (shots) await p.screenshot({ path: path.join(shots, "full-chapter.png") });
await p.locator(".chapter-card").tap().catch(() => {}); await p.waitForTimeout(300); if (shots) await p.screenshot({ path: path.join(shots, "full-card.png") });
const ans = []; for (let i = 0; i < 12; i++) { const t0 = Date.now(); await p.keyboard.press("Space"); await p.waitForTimeout(60); const mcq = p.locator(".mcq button").first(); if (await mcq.count() && !(await p.locator(".answer-bar button").count())) await mcq.tap().catch(() => {}); await p.keyboard.press("3"); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); ans.push(Date.now() - t0 - 60); await p.waitForTimeout(120); const rw = p.locator(".reward-card button"); if (await rw.count()) await rw.tap(); const cc = p.locator(".chapter-card"); if (await cc.count()) await cc.tap().catch(() => {}); }
times.answerMedian = ans.sort((a, b2) => a - b2)[Math.floor(ans.length / 2)]; times.answerWorst = ans[ans.length - 1];
await p.locator('.study button[aria-label="Close"]').click().catch(() => {}); await p.waitForTimeout(300);
const seq = await p.evaluate(() => { const y = window.yuzu; const seen = [...y.cards.values()].filter((c) => c.reps > 0).map((c) => c.source); return { n: seen.length, story: seen.filter((s) => /Mephisto::Geschichte/.test(s)).length, decks: [...new Set(seen.map((s) => s.split("::").slice(-1)[0]))].slice(0, 4) }; });
ok("the day's first new cards are the story's first lines", seq.story >= Math.min(seq.n, 8) && seq.n >= 8 && seq.decks[0].startsWith("Kapitel 01"), seq);
await p.click('nav.tabs button:has-text("Library")'); await p.waitForSelector('input[type=search]'); t = Date.now(); await p.fill('input[type=search]', "strasse"); await p.waitForSelector(".list-row", { timeout: 20000 }).catch(() => {}); times.search = Date.now() - t;
ok("search finds Straße without the ß", /Straße|Strasse/i.test((await p.locator(".list-row").first().textContent().catch(() => "")) ?? ""), await p.locator(".list-row").first().textContent().catch(() => ""));
await p.fill('input[type=search]', ""); await p.click('nav.tabs button:has-text("Read")'); await p.waitForSelector(".rd-home"); await p.evaluate(() => document.querySelectorAll(".rd-group").forEach((d) => { d.open = true; }));
t = Date.now(); await p.locator(".rd-open", { hasText: "Mephisto · Geschichte" }).first().click(); await p.waitForSelector(".rd-view"); times.readerOpen = Date.now() - t;
const txt = await p.locator(".rd-view").textContent(); ok("the reader shows only the lines studied so far", /more lines? open as you study/.test(txt), txt.slice(0, 200)); if (shots) await p.screenshot({ path: path.join(shots, "full-reader.png") });
await p.keyboard.press("Escape");
await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
t = Date.now(); await p.reload(); await p.waitForFunction(() => window.yuzu?.loaded); await p.waitForSelector(".doors, .screen"); times.coldOpenNoThrottle = Date.now() - t;
const slow = Object.entries(times).filter(([k, v]) => (k === "importAll" ? v > 240000 : k === "coldOpenNoThrottle" ? v > 4000 : k.startsWith("answer") ? v > 700 : v > 3500));
ok("nothing is slow (4x slowed-down processor)", slow.length === 0, times);
ok("no errors", errs.length === 0, errs.slice(0, 3).join(" | "));
console.log("times ms:", JSON.stringify(times)); console.log("cards:", JSON.stringify(n));
const bad = results.filter((r) => !r[1]); for (const r of results) if (!r[1]) console.log("FAIL", r[0], "::", String(r[2]).slice(0, 700)); console.log(`${results.length - bad.length}/${results.length} passed`); await b.close(); server.kill(); process.exit(bad.length ? 1 : 0);
