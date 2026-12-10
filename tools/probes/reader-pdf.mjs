// The PDF reader end to end. Makes its own 12-page test PDF with the browser, then: open, pages drawn only near the
// screen, text layer, page count, End/Home, thumbnails, find, dark pages, fit, place kept. Usage: node tools/probes/reader-pdf.mjs <work dir> [shots dir]
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path";
const [dir, shots] = process.argv.slice(2); if (shots) fs.mkdirSync(shots, { recursive: true });
const b = await chromium.launch(); const file = path.join(dir, "probe.pdf");
{ const p = await b.newPage(); await p.setContent(`<html><body style="font:16px Georgia">${Array.from({ length: 12 }, (_, i) => `<div style="page-break-after:always"><h1>Kapitel ${i + 1}</h1>${`<p>Der Patient auf Seite ${i + 1} klagt über Schmerzen. ${i === 7 ? "Hier steht das Wort Zitronenfalter." : ""} Die Untersuchung ist unauffällig.</p>`.repeat(6)}</div>`).join("")}</body></html>`); await p.pdf({ path: file, format: "A4", outline: true, tagged: true }); await p.close(); }
const server = spawn("python3", ["-m", "http.server", "4346", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const results = []; const ok = (name, cond, extra = "") => results.push([name, !!cond, extra]);
for (const [label, vp] of [["phone", { width: 412, height: 915, isMobile: true, hasTouch: true }], ["desktop", { width: 1440, height: 900 }]]) {
  const c = await b.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.isMobile, hasTouch: !!vp.hasTouch, serviceWorkers: "block" }); const p = await c.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/accounts\.google|Failed to load resource/.test(m.text())) errs.push(m.text()); });
  const reqs = []; p.on("request", (r) => reqs.push(r.url()));
  await p.goto("http://127.0.0.1:4346/"); await p.waitForFunction(() => window.yuzu?.loaded);
  ok(label + " PDF code not loaded at start", !reqs.some((u) => /pdf\.worker|PdfView/.test(u)));
  await p.click('nav.tabs button:has-text("Read")'); await p.waitForSelector(".rd-home"); ok(label + " PDF code not loaded by the shelf", !reqs.some((u) => /pdf\.worker|PdfView/.test(u)));
  const t0 = Date.now(); await p.setInputFiles(".rd-add input", [file]); await p.waitForSelector(".rd-pdf .rd-page canvas", { timeout: 20000 }); const openMs = Date.now() - t0;
  ok(label + " opens and draws a page", true, openMs + " ms"); console.log(label, "PDF open to first page:", openMs, "ms");
  await p.waitForFunction(() => /of 12/.test(document.querySelector(".rd-title span")?.textContent ?? "")); ok(label + " 12 pages", true);
  await p.waitForTimeout(600); const drawn = await p.locator(".rd-page canvas").count(); ok(label + " only nearby pages hold a canvas", drawn >= 1 && drawn <= 6, String(drawn));
  ok(label + " text layer has the words", await p.evaluate(() => /Kapitel 1/.test(document.querySelector(".rd-page .textLayer")?.textContent ?? "")));
  ok(label + " page fits the width", await p.evaluate(() => { const pg = document.querySelector(".rd-page").getBoundingClientRect(); return pg.width <= window.innerWidth + 1 && pg.width > Math.min(window.innerWidth, 1100) * 0.8; }));
  await p.keyboard.press("End"); await p.waitForFunction(() => /page 12 of 12/.test(document.querySelector(".rd-title span")?.textContent ?? ""), null, { timeout: 5000 }).catch(() => {}); ok(label + " End goes to the last page", /page 12 of 12/.test(await p.textContent(".rd-title span")), await p.textContent(".rd-title span"));
  await p.keyboard.press("Home"); await p.waitForTimeout(250); ok(label + " Home goes to page 1", /page 1 of 12/.test(await p.textContent(".rd-title span")));
  await p.keyboard.press("s"); await p.waitForSelector(".rd-thumbgrid button canvas", { timeout: 8000 }); ok(label + " thumbnails draw", (await p.locator(".rd-thumbgrid button").count()) === 12); await p.click(".rd-thumbgrid button >> nth=4"); await p.waitForTimeout(300); ok(label + " a thumbnail jumps to its page", /page 5 of 12/.test(await p.textContent(".rd-title span")), await p.textContent(".rd-title span"));
  await p.keyboard.press("t"); await p.waitForTimeout(300); const toc = await p.locator(".rd-panel .rd-list button").count(); ok(label + " contents from the PDF's bookmarks", toc >= 12, String(toc)); await p.keyboard.press("Escape");
  await p.keyboard.press("Control+f"); await p.fill(".rd-find input", "Zitronenfalter"); await p.waitForFunction(() => /page 8/.test(document.querySelector(".rd-find .muted")?.textContent ?? ""), null, { timeout: 8000 }).catch(() => {}); ok(label + " find lands on page 8", /page 8 · 1 of 1/.test(await p.textContent(".rd-find .muted")), await p.textContent(".rd-find .muted"));
  await p.waitForTimeout(400); ok(label + " shows page 8", /page 8 of 12/.test(await p.textContent(".rd-title span")), await p.textContent(".rd-title span")); await p.keyboard.press("Escape");
  await p.keyboard.press("i"); ok(label + " dark pages", await p.evaluate(() => document.querySelector(".rd-pdf").classList.contains("invert"))); await p.keyboard.press("i");
  await p.keyboard.press("+"); await p.waitForTimeout(500); ok(label + " zoom keeps the page", /page 8 of 12 · 120%/.test(await p.textContent(".rd-title span")), await p.textContent(".rd-title span")); await p.keyboard.press("0");
  if (shots) await p.screenshot({ path: path.join(shots, label + "-pdf.png") });
  await p.waitForTimeout(300); await p.keyboard.press("Escape"); await p.waitForSelector(".rd-home"); ok(label + " shelf shows progress", /% read/.test(await p.textContent(".rd-tile")), await p.textContent(".rd-tile"));
  await p.click(".rd-continue"); await p.waitForSelector(".rd-pdf .rd-page canvas"); await p.waitForTimeout(500); ok(label + " reopens on the same page", /page 8 of 12/.test(await p.textContent(".rd-title span")), await p.textContent(".rd-title span"));
  if (label === "phone") { const cdp = await c.newCDPSession(p); await p.keyboard.press("0"); await p.waitForTimeout(300); const pts = (d) => [{ x: 206 - d, y: 450, id: 0 }, { x: 206 + d, y: 450, id: 1 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts(40) }); for (const d of [50, 60, 70, 80]) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pts(d) }); await p.waitForTimeout(20); }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await p.waitForTimeout(600); const t = await p.textContent(".rd-title span"); ok(label + " two fingers zoom the page", /· 200%/.test(t), t); await p.keyboard.press("0"); await p.waitForTimeout(300); }
  if (label === "desktop") { await p.keyboard.press("0"); await p.keyboard.press("d"); await p.waitForTimeout(700);
    const two = await p.evaluate(() => { const a = document.querySelector('[data-page="0"]').getBoundingClientRect(), b = document.querySelector('[data-page="1"]').getBoundingClientRect(); return { sameRow: Math.abs(a.top - b.top) < 2, beside: b.left >= a.right, fits: b.right <= innerWidth, drawn: document.querySelectorAll(".rd-page canvas").length }; });
    const title = await p.textContent(".rd-title span");
    ok(label + " two pages sit side by side like a book", two.sameRow && two.beside && two.fits && two.drawn >= 2, JSON.stringify(two)); ok(label + " the book view keeps the page", /page [78] of 12/.test(title), title);
    if (shots) await p.screenshot({ path: path.join(shots, "desktop-pdf-two.png") }); await p.keyboard.press("d"); await p.waitForTimeout(300); }
  await p.keyboard.press("Escape"); await p.waitForSelector(".rd-home"); ok(label + " no errors", errs.length === 0, errs.slice(0, 3).join(" | ")); await c.close();
}
const bad = results.filter((r) => !r[1]); for (const r of results) if (!r[1]) console.log("FAIL", r[0], r[2]); console.log(`${results.length - bad.length}/${results.length} passed`); await b.close(); server.kill(); process.exit(bad.length ? 1 : 0);
