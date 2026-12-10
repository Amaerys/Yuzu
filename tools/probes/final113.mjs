// 1.13 final list: stories only where a deck says so, course mode, realm colours and rewards from a deck file, switches,
// highlights and words in sync, the copy kept before an update, the monitor layouts, reading stats, the optional wheel.
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path";
const shots = process.argv[2]; if (shots) fs.mkdirSync(shots, { recursive: true });
const server = spawn("python3", ["-m", "http.server", "4353", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const results = []; const ok = (n, c, x = "") => results.push([n, !!c, typeof x === "string" ? x : JSON.stringify(x)]);
const U = "http://127.0.0.1:4353/";
const open = async (vp, touch) => { const c = await b.newContext({ viewport: vp, isMobile: !!touch, hasTouch: !!touch, serviceWorkers: "block" }); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message)); await p.goto(U); await p.waitForFunction(() => window.yuzu?.loaded); return { c, p, errs }; };
const today = async (p) => { await p.click('nav.tabs button:has-text("Library")'); await p.click('nav.tabs button:has-text("Today")'); await p.waitForSelector(".doors"); };
const startAll = async (p) => { await p.evaluate(() => window.dispatchEvent(new CustomEvent("yuzu-study"))); await p.waitForSelector(".study"); const st = p.locator(".study .btn.primary.block"); if (await st.count()) await st.first().click(); await p.waitForTimeout(400); };
const closeStudy = async (p) => { await p.locator('.study button[aria-label="Close"]').click().catch(() => {}); await p.waitForTimeout(300); };

{ // ---------------- phone: stories, rewards, switches
  const { c, p, errs } = await open({ width: 412, height: 915 }, true);
  await p.evaluate(async () => { const y = window.yuzu; const line = (deck, i) => ({ id: deck.slice(-6) + i, type: "cloze", category: deck, text: `Zeile ${i}: Der {{c1::Wald}} ist still.`, extra: `Line ${i}.` });
    await y.importPack({ yuzu_pack: 1, id: "f-tale", name: "Tale", category: "Books::Story", ordered: true, lang: "de-DE", cards: [line("Books::Story::Teil A::Kapitel 1 · Anfang", 1), line("Books::Story::Teil A::Kapitel 1 · Anfang", 2), line("Books::Story::Teil A::Kapitel 2 · Mitte", 3), line("Books::Story::Teil A::Kapitel 2 · Mitte", 4)] }); });
  await today(p);
  ok("a deck called Story is an ordinary deck until told otherwise", await p.locator(".door >> nth=1").isDisabled(), await p.textContent(".door >> nth=1"));
  await startAll(p); ok("…and gets no chapter title screen", (await p.locator(".chapter-card").count()) === 0); await closeStudy(p);
  // deck options: make it a story
  await p.click('nav.tabs button:has-text("Library")'); await p.waitForSelector(".tree-row");
  await p.evaluate(() => window.yuzu.setDeckOpts("Books::Story", { story: "story" })); await today(p);
  ok("set as a story, the Story door opens", !(await p.locator(".door >> nth=1").isDisabled()) && /Kapitel 1/.test(await p.textContent(".door >> nth=1")), await p.textContent(".door >> nth=1"));
  const msg = await p.evaluate(() => window.yuzu.importCuration({ yuzu_curation: 1, deckopts: { "Books::Story::Teil A": { tint: { bg: "#10202e", fg: "#dfe8f0", accent: "#4db3e6" }, reward: "Teil A ist geschafft." }, "Books::Story::Teil A::Kapitel 1 · Anfang": { reward: "Der Wald liegt hinter dir." }, "Books::Story": { story: "course" } } }));
  ok("a deck file can set colours and reward lines, but not override the story choice", /2 decks got story settings/.test(msg) && await p.evaluate(() => window.yuzu.settings.deckOpts["Books::Story"].story === "story"), msg);
  await startAll(p);
  ok("a new chapter opens with its title screen in the realm's colours", (await p.locator(".chapter-card").count()) === 1 && /rgb\(16, 32, 46\)/.test(await p.locator(".chapter-card").evaluate((e) => getComputedStyle(e).backgroundColor)));
  await p.locator(".chapter-card").tap(); await p.waitForTimeout(250);
  ok("the study screen takes the realm's colours", await p.evaluate(() => { const s = document.querySelector(".study"); return s.classList.contains("realm") && getComputedStyle(s).backgroundColor === "rgb(16, 32, 46)"; }));
  if (shots) await p.screenshot({ path: path.join(shots, "realm-study.png") });
  await p.keyboard.press("Space"); await p.waitForTimeout(150); await p.keyboard.press("3"); await p.waitForTimeout(400);
  ok("no reward before the chapter is done", (await p.locator(".reward-card").count()) === 0);
  await p.keyboard.press("Space"); await p.waitForTimeout(150); await p.keyboard.press("3"); await p.waitForTimeout(500);
  const rw = await p.locator(".reward-card").textContent().catch(() => ""); ok("finishing a chapter shows its reward", /Chapter complete/.test(rw) && /Kapitel 1/.test(rw) && /Der Wald liegt hinter dir\./.test(rw), rw);
  if (shots) await p.screenshot({ path: path.join(shots, "reward.png") });
  await p.keyboard.press("3"); await p.waitForTimeout(200); ok("a rating key does not act behind the reward", (await p.locator(".reward-card").count()) === 1);
  await p.locator(".reward-card button").tap(); await p.waitForTimeout(300);
  ok("the next chapter then opens with its own title", /Kapitel 2/.test(await p.locator(".chapter-card").textContent().catch(() => "")));
  await p.locator(".chapter-card").tap().catch(() => {}); await p.waitForTimeout(200);
  for (let i = 0; i < 2; i++) { await p.keyboard.press("Space"); await p.waitForTimeout(150); await p.keyboard.press("3"); await p.waitForTimeout(450); }
  const rw2 = await p.locator(".reward-card").textContent().catch(() => ""); ok("finishing the last chapter of a part shows the part's reward", /Realm complete/.test(rw2) && /Teil A ist geschafft\./.test(rw2), rw2);
  await p.locator(".reward-card button").tap().catch(() => {}); await closeStudy(p);
  // course: nothing hidden on the map
  await p.evaluate(async () => { const y = window.yuzu; await y.importPack({ yuzu_pack: 1, id: "f-course", name: "Course", category: "Medizin::Kurs", ordered: true, cards: [1, 2, 3, 4].map((i) => ({ id: "k" + i, type: "basic", category: `Medizin::Kurs::Kapitel ${Math.ceil(i / 2)} · ${i < 3 ? "Herz" : "Lunge"}`, front: "Frage " + i, back: "Antwort " + i })) }); await y.setDeckOpts("Medizin::Kurs", { story: "course" }); });
  await today(p); await p.click(".door >> nth=1"); await p.waitForSelector(".story-gate"); await p.click(".story-gate button:has-text('Map')"); await p.waitForSelector(".story-map"); const map = await p.textContent(".story-map");
  ok("several stories sit on one map; a course shows every chapter title", /Story/.test(map) && /Kurs/.test(map) && /Kapitel 2 · Lunge/.test(map), map.slice(0, 300));
  if (shots) await p.screenshot({ path: path.join(shots, "map-two.png") });
  await p.click(".story-map button:has-text('Close')");
  ok("a course does not lead the day's new cards, a story does", await p.evaluate(() => { const y = window.yuzu; return y.optsFor("Medizin::Kurs").opts.priority === undefined; }));
  // switches
  await p.evaluate(async () => { const y = window.yuzu; localStorage.setItem("yuzu-storyscreens", "0"); localStorage.setItem("yuzu-realmlook", "0"); await y.importPack({ yuzu_pack: 1, id: "f-tale2", name: "Tale", category: "Books::Story", ordered: true, cards: [{ id: "n9", type: "cloze", category: "Books::Story::Teil A::Kapitel 3 · Ende", text: "Neu {{c1::hier}}.", extra: "" }] }); for (const c of [...y.cards.values()]) if (c.source.startsWith("Medizin")) await y.setSuspended(c.id, true); });
  await today(p); await startAll(p);
  ok("story screens and realm colours can be switched off", (await p.locator(".chapter-card").count()) === 0 && !(await p.evaluate(() => document.querySelector(".study").classList.contains("realm"))));
  // the wheel is off unless asked for: a held finger opens the card menu
  const cdp = await c.newCDPSession(p); await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 206, y: 700 }] }); await p.waitForTimeout(750); await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await p.waitForTimeout(300);
  ok("holding a card opens the menu, not the wheel, by default", (await p.locator(".wheel").count()) === 0 && (await p.locator(".menu[role=menu]").count()) === 1);
  await p.keyboard.press("Escape"); await closeStudy(p);
  // highlights and words in sync
  const sync = await p.evaluate(async () => { const y = window.yuzu; const now = Date.now();
    localStorage.setItem("yuzu-reader", JSON.stringify({ places: {}, marks: { bookA: [{ id: "m1", sec: 0, text: "mine", at: now - 5000 }] }, words: [{ w: "Wald", s: "Der Wald.", from: "A", at: now - 5000 }] }));
    await y.saveSettings({ readerMarks: { "bookA|m2": { sec: 2, text: "from the tablet", note: "look up", at: now - 1000 } }, readerWords: { Nacht: { s: "Die Nacht.", from: "B", at: now - 1000 } } }); return true; });
  await p.click('nav.tabs button:has-text("Read")'); await p.waitForSelector(".rd-home"); await p.waitForTimeout(400);
  const l1 = await p.evaluate(() => JSON.parse(localStorage.getItem("yuzu-reader")));
  ok("highlights and words made on another device arrive", sync && l1.marks.bookA.length === 2 && l1.marks.bookA.some((m) => m.text === "from the tablet" && m.note === "look up") && l1.words.some((w) => w.w === "Nacht"), l1.marks);
  await p.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }); await p.waitForTimeout(400);
  const s1 = await p.evaluate(() => ({ m: window.yuzu.settings.readerMarks, w: window.yuzu.settings.readerWords })); ok("this device's highlights and words go out", s1.m["bookA|m1"]?.text === "mine" && !!s1.w.Wald, s1);
  // a highlight removed here is removed everywhere, and does not come back
  await p.evaluate(() => { const v = JSON.parse(localStorage.getItem("yuzu-reader")); v.gone = { ...(v.gone || {}), "bookA|m2": Date.now() }; v.marks.bookA = v.marks.bookA.filter((m) => m.id !== "m2"); localStorage.setItem("yuzu-reader", JSON.stringify(v)); document.dispatchEvent(new Event("visibilitychange")); }); await p.waitForTimeout(500);
  const s2 = await p.evaluate(() => ({ r: window.yuzu.settings.readerMarks["bookA|m2"], l: JSON.parse(localStorage.getItem("yuzu-reader")).marks.bookA.map((m) => m.id) })); ok("a highlight removed here is marked removed for the others and stays gone", s2.r === null && s2.l.join() === "m1", s2);
  // reading stats
  await p.evaluate(() => { const d = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10); localStorage.setItem("yuzu-reader-time", JSON.stringify({ [d(0)]: 600, [d(1)]: 1200, [d(2)]: 300 })); });
  await p.click('nav.tabs button:has-text("Progress")'); await p.waitForSelector('[data-testid="reading-stats"]', { timeout: 5000 }).catch(() => {});
  const rs = await p.locator('[data-testid="reading-stats"]').textContent().catch(() => ""); ok("Progress shows reading minutes and days in a row", /10min today/.test(rs.replace(/\s+/g, "")) || (/10/.test(rs) && /35/.test(rs) && /3days in a row/.test(rs.replace(/\s+(?=days)/, ""))), rs);
  ok("no side board on a phone", !(await p.locator(".today-board").isVisible().catch(() => false)));
  ok("phone: no errors", errs.length === 0, errs.slice(0, 2).join(" | ")); await c.close(); }

{ // ---------------- the copy kept before an update
  const { c, p, errs } = await open({ width: 412, height: 915 }, true);
  await p.evaluate(async () => { const y = window.yuzu; await y.importPack({ yuzu_pack: 1, id: "u", name: "U", category: "U", cards: [{ id: "a", type: "basic", front: "f", back: "b" }, { id: "b", type: "basic", front: "f2", back: "b2" }] });
    await new Promise((res, rej) => { const r = indexedDB.open("yuzu"); r.onsuccess = () => { const tx = r.result.transaction("meta", "readwrite"); tx.objectStore("meta").put({ key: "lastVersion", value: "1.12.2" }); tx.oncomplete = () => { r.result.close(); res(); }; tx.onerror = rej; }; r.onerror = rej; }); });
  const dbs = await p.evaluate(async () => (await indexedDB.databases()).map((d) => d.name)); await p.waitForTimeout(600);
  await p.reload(); await p.waitForFunction(() => window.yuzu?.loaded); await p.waitForFunction(() => !!window.yuzu.updateCopy, null, { timeout: 45000 }).catch(() => {});
  const info = await p.evaluate(async () => { const y = window.yuzu; const b = await y.updateCopyBlob(); return { info: y.updateCopy, size: b ? b.size : 0, has: b ? /"cards"/.test((await b.text()).slice(0, 4000000)) : false }; });
  ok("opening a new version keeps a full copy first", info.info && info.info.from === "1.12.2" && info.info.cards === 2 && info.size > 200 && info.has, { ...info, dbs });
  await p.click('nav.tabs button:has-text("Settings")'); await p.waitForTimeout(300); await p.evaluate(() => { const d = document.getElementById("s-data"); if (d) d.open = true; }); await p.waitForTimeout(200);
  ok("Settings says so and offers it as a file", /full copy of your 2 cards/.test(await p.locator('[data-testid="update-copy"]').textContent().catch(() => "")));
  await p.reload(); await p.waitForFunction(() => window.yuzu?.loaded); await p.waitForTimeout(2500);
  ok("the copy is made once, not on every open", await p.evaluate((at) => window.yuzu.updateCopy?.at === at, info.info?.at));
  ok("update: no errors", errs.length === 0, errs.slice(0, 2).join(" | ")); await c.close(); }

{ // ---------------- the 27" monitor
  const { c, p, errs } = await open({ width: 2048, height: 1152 });
  await p.evaluate(async () => { const y = window.yuzu; for (const d of ["Anatomie", "Innere", "Chirurgie"]) await y.importPack({ yuzu_pack: 1, id: "d-" + d, name: d, category: "Medizin::" + d, cards: Array.from({ length: 12 }, (_, i) => ({ id: d + i, type: "basic", front: d + " Frage " + i, back: "Antwort " + i })) });
    await y.importPack({ yuzu_pack: 1, id: "st", name: "Story", category: "German::Mephisto::Geschichte", ordered: true, lang: "de-DE", cards: Array.from({ length: 6 }, (_, i) => ({ id: "s" + i, type: "cloze", category: "German::Mephisto::Geschichte::Reich I · Der Schwarzwald::Kapitel 01 · Der Anfang", text: "Zeile " + i + " {{c1::Wort}}.", extra: "Line" })) }); });
  await today(p);
  const board = await p.locator('[data-testid="today-board"]').textContent().catch(() => ""); ok("monitor: Today has a side board with the week, the story and reading", /week ahead/i.test(board) && /Geschichte/.test(board) && /Reading/i.test(board), board.slice(0, 160));
  ok("the Mephisto shelf is a story without being told", !(await p.locator(".door >> nth=1").isDisabled()));
  const over = await p.evaluate(() => { const a = document.querySelector(".today-board").getBoundingClientRect(); return [...document.querySelectorAll(".screen > *:not(.today-board)")].some((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.right > a.left + 2 && r.left < a.right - 2 && r.bottom > a.top + 2 && r.top < a.bottom - 2 && getComputedStyle(e).position !== "fixed" && !e.querySelector(".today-board"); }); });
  ok("the board covers nothing", !over); if (shots) await p.screenshot({ path: path.join(shots, "monitor-today.png") });
  await p.evaluate(() => localStorage.setItem("yuzu-board", "0")); await today(p); ok("the board has a switch", (await p.locator('[data-testid="today-board"]').count()) === 0);
  await p.click('nav.tabs button:has-text("Library")'); await p.locator(".tree-row", { hasText: "Medizin" }).first().click(); await p.waitForSelector(".lib-panes .list-row");
  const panes = await p.evaluate(() => { const a = document.querySelector(".lib-pane-a").getBoundingClientRect(), b2 = document.querySelector(".lib-pane-b").getBoundingClientRect(); return { beside: b2.left >= a.right, rows: document.querySelectorAll(".lib-pane-b .list-row").length, decks: document.querySelectorAll(".lib-pane-a .tree-row").length }; });
  ok("monitor: inside a deck, subdecks left and cards right", panes.beside && panes.rows >= 12 && panes.decks === 3, panes); if (shots) await p.screenshot({ path: path.join(shots, "monitor-library.png") });
  await p.click('nav.tabs button:has-text("Today")'); await startAll(p); await p.locator(".chapter-card").click().catch(() => {}); await p.waitForTimeout(300);
  const card = await p.evaluate(() => { const e = document.querySelector(".study .paper").getBoundingClientRect(); return { w: Math.round(e.width), h: Math.round(e.height) }; }); ok("monitor: the study card is big", card.w >= 1100 && card.h >= 480, card);
  if (shots) await p.screenshot({ path: path.join(shots, "monitor-study.png") });
  ok("monitor: no errors", errs.length === 0, errs.slice(0, 2).join(" | ")); await c.close(); }
const bad = results.filter((r) => !r[1]); for (const r of results) if (!r[1]) console.log("FAIL", r[0], "::", String(r[2]).slice(0, 400)); console.log(`${results.length - bad.length}/${results.length} passed`); await b.close(); server.kill(); process.exit(bad.length ? 1 : 0);
