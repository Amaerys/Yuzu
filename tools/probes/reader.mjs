// The Read tab end to end: shelf, a text file, an EPUB (with a script inside that must not run), a story from an ordered
// pack, place kept across reopening, find, look, palette. Usage: node tools/probes/reader.mjs <dir with probe.epub, probe.txt> [shots dir]
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path";
const [dir, shots] = process.argv.slice(2); if (shots) fs.mkdirSync(shots, { recursive: true });
const server = spawn("python3", ["-m", "http.server", "4344", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const results = []; const ok = (name, cond, extra = "") => { results.push([name, !!cond, extra]); };
for (const [label, vp] of [["phone", { width: 412, height: 915, isMobile: true, hasTouch: true }], ["desktop", { width: 1440, height: 900 }]]) {
  const c = await b.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.isMobile, hasTouch: !!vp.hasTouch, serviceWorkers: "block" }); const p = await c.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/accounts\.google|Failed to load resource/.test(m.text())) errs.push(m.text()); });
  await p.goto("http://127.0.0.1:4344/"); await p.waitForFunction(() => window.yuzu?.loaded);
  await p.evaluate(async () => { await window.yuzu.importPack({ yuzu_pack: 1, id: "probe-story", name: "Probe story", category: "Probe::Mephisto::Geschichte::Kapitel 01", ordered: true, prevLine: true, lang: "de-DE", cards: Array.from({ length: 12 }, (_, i) => ({ id: "l" + i, type: "cloze", seq: i + 1, text: `Zeile ${i + 1}: Der {{c1::Hund}} bellt laut.`, extra: `Line ${i + 1}: The dog barks loudly.` })) }); const y = window.yuzu; let k = 0; for (const card of [...y.cards.values()]) if (card.source.startsWith("Probe::") && k++ < 5) y.cards.set(card.id, { ...card, state: "review", reps: 2 }); y.structureVersion++; });
  await p.click('nav.tabs button:has-text("Read")'); await p.waitForSelector(".rd-home");
  ok(label + " shelf opens", await p.isVisible("h1:has-text('Read')"));
  await p.setInputFiles(".rd-add input", [path.join(dir, "probe.txt"), path.join(dir, "probe.epub")]); await p.waitForSelector(".rd-tile >> text=Probe Book, .rd-tile >> text=probe", { timeout: 8000 }).catch(() => {});
  await p.waitForFunction(() => document.querySelectorAll(".rd-tile").length >= 3, null, { timeout: 8000 }).catch(() => {});
  ok(label + " two books and the story on the shelf", (await p.locator(".rd-tile").count()) >= 3, String(await p.locator(".rd-tile").count()));
  if (shots) await p.screenshot({ path: path.join(shots, label + "-shelf.png") });
  // EPUB
  await p.click(".rd-open:has(.k-epub)"); await p.waitForSelector(".rd-view .rd-text section");
  ok(label + " epub title from the book", (await p.textContent(".rd-title b"))?.includes("Probe Book"));
  ok(label + " epub two chapters", (await p.locator(".rd-text section").count()) === 2);
  ok(label + " script in the book did not run", await p.evaluate(() => window.BAD === undefined && !document.querySelector(".rd-text script") && !document.querySelector(".rd-text [onclick]")));
  await p.evaluate(() => { const s = document.querySelector(".rd-scroll"); s.scrollTop = s.scrollHeight * 0.6; }); await p.waitForTimeout(350);
  const pct1 = await p.evaluate(() => JSON.parse(localStorage.getItem("yuzu-reader")).places); const id = Object.keys(pct1)[0];
  ok(label + " place saved", pct1[id]?.pct > 40, JSON.stringify(pct1[id]));
  await p.keyboard.press("Control+f"); await p.fill(".rd-find input", "Zitronenfalter"); await p.waitForTimeout(250);
  ok(label + " find: one hit", (await p.textContent(".rd-find .muted"))?.trim() === "1 of 1", await p.textContent(".rd-find .muted"));
  await p.keyboard.press("Escape"); await p.keyboard.press("t"); ok(label + " contents lists chapters", (await p.locator(".rd-panel .rd-list button").count()) === 2); await p.click(".rd-panel .rd-list button >> nth=1"); await p.waitForTimeout(200);
  ok(label + " contents jumps", (await p.textContent(".rd-title span"))?.includes("Zweites Kapitel"), await p.textContent(".rd-title span"));
  await p.keyboard.press("a"); await p.locator(".rd-panel input[type=range]").first().fill("26"); ok(label + " text size applies", await p.evaluate(() => getComputedStyle(document.querySelector(".rd-text")).fontSize === "26px"));
  await p.click("text=Edit all settings as text…"); const txt = await p.inputValue(".rd-prefs"); ok(label + " settings as text", /size = 26/.test(txt) && /paper = theme/.test(txt));
  await p.fill(".rd-prefs", txt.replace("paper = theme", "paper = sepia").replace("size = 26", "size = 20")); await p.click("button:has-text('Apply')"); ok(label + " text settings apply", await p.evaluate(() => getComputedStyle(document.querySelector(".rd-view")).backgroundColor === "rgb(244, 236, 216)" && getComputedStyle(document.querySelector(".rd-text")).fontSize === "20px"));
  if (shots) await p.screenshot({ path: path.join(shots, label + "-epub.png") });
  await p.keyboard.press("Escape"); await p.keyboard.press("Control+k"); await p.fill(".rd-cmd input", "erstes"); await p.keyboard.press("Enter"); await p.waitForTimeout(200);
  ok(label + " palette goes to a chapter", (await p.textContent(".rd-title span"))?.includes("Erstes Kapitel"), await p.textContent(".rd-title span"));
  await p.evaluate(() => { const s = document.querySelector(".rd-scroll"); s.scrollTop = s.scrollHeight * 0.5; }); await p.waitForTimeout(300);
  const topText = () => p.evaluate(() => Math.round(document.querySelector(".rd-scroll").scrollTop));
  const before = await topText();
  await p.keyboard.press("Escape"); await p.waitForSelector(".rd-home"); await p.click(".rd-continue"); await p.waitForSelector(".rd-view .rd-text section"); await p.waitForTimeout(300);
  const after = await topText(); ok(label + " reopens at the same place", Math.abs(after - before) <= 24, `${before} → ${after}`);
  await p.keyboard.press("Escape"); await p.waitForSelector(".rd-home");
  // text file
  await p.click(".rd-open:has(.k-text)"); await p.waitForSelector(".rd-view .rd-text section"); ok(label + " text file cut into two chapters", (await p.locator(".rd-text section").count()) === 2, String(await p.locator(".rd-text section").count()));
  await p.keyboard.press("Escape"); await p.waitForSelector(".rd-home");
  // story: only the studied lines, a tap opens the card's back
  await p.click(".rd-open:has(.k-story)"); await p.waitForSelector(".rd-view .rd-line"); const lines = await p.locator(".rd-line").count();
  ok(label + " story shows only studied lines", lines === 5, String(lines)); ok(label + " story says how many are closed", (await p.textContent(".rd-locked"))?.includes("7 more lines"));
  await p.locator(".rd-line").first().click(); ok(label + " tapping a line opens its translation", (await p.textContent(".rd-back"))?.includes("The dog barks"), await p.textContent(".rd-back").catch(() => "none"));
  if (shots) await p.screenshot({ path: path.join(shots, label + "-story.png") });
  await p.keyboard.press("Escape"); await p.waitForSelector(".rd-home"); await p.click('nav.tabs button:has-text("Today")'); ok(label + " back to Today", await p.isVisible("nav.tabs"));
  ok(label + " no errors", errs.length === 0, errs.slice(0, 3).join(" | ")); await c.close();
}
const bad = results.filter((r) => !r[1]); for (const r of results) console.log(r[1] ? "ok  " : "FAIL", r[0], r[1] ? "" : r[2]); console.log(`${results.length - bad.length}/${results.length} passed`); await b.close(); server.kill(); process.exit(bad.length ? 1 : 0);
