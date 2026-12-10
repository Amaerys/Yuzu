// 1.13 gestures on a phone-sized touch screen: swiping between tabs, swiping Library rows, the quick action wheel,
// the session-end tally, accent-blind search, and importing several deck files at once.
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path"; import os from "node:os";
const shots = process.argv[2]; if (shots) fs.mkdirSync(shots, { recursive: true });
const server = spawn("python3", ["-m", "http.server", "4349", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const results = []; const ok = (n, c, x = "") => results.push([n, !!c, x]);
const c = await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, serviceWorkers: "block" }); const p = await c.newPage();
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
const cdp = await c.newCDPSession(p);
const touch = async (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
const swipe = async (x0, y0, x1, y1, steps = 8, hold = 0) => { await touch("touchStart", x0, y0); if (hold) await p.waitForTimeout(hold); for (let i = 1; i <= steps; i++) { await touch("touchMove", x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps); await p.waitForTimeout(16); } await touch("touchEnd"); await p.waitForTimeout(350); };
const tabNow = () => p.evaluate(() => document.querySelector("nav.tabs button.on, nav.tabs button[aria-current]")?.textContent?.trim() ?? "");
await c.addInitScript(() => { try { if (!sessionStorage.getItem("w0")) localStorage.setItem("yuzu-wheel", "1"); } catch {} });
await p.goto("http://127.0.0.1:4349/"); await p.waitForFunction(() => window.yuzu?.loaded);
await p.evaluate(async () => { const y = window.yuzu;
  await y.importPack({ yuzu_pack: 1, id: "g-words", name: "Words", category: "Probe::Words", cards: [{ id: "a", type: "basic", front: "schön", back: "beautiful" }, { id: "b", type: "basic", front: "die Straße", back: "the street" }, { id: "c", type: "basic", front: "das Herz", back: "the heart" }, { id: "d", type: "basic", front: "der Kreislauf und das Herz", back: "circulation and the heart" }] });
  await y.saveSettings({}); });
await p.click('nav.tabs button:has-text("Library")'); await p.click('nav.tabs button:has-text("Today")'); await p.waitForTimeout(300);
const t0 = await tabNow();
// ---- tabs
await swipe(330, 500, 90, 510); const t1 = await tabNow(); ok("swipe left goes to the next tab", t0 !== t1 && /Library/i.test(t1), `${t0} -> ${t1}`);
await swipe(90, 40, 330, 44); const t2 = await tabNow(); ok("swipe right goes back", /Today/i.test(t2), t2);
await swipe(90, 500, 330, 505); ok("no tab before the first one", /Today/i.test(await tabNow()));
await swipe(200, 300, 215, 640); ok("a downward swipe changes nothing", /Today/i.test(await tabNow()));
await swipe(10, 500, 260, 505); ok("a swipe from the screen edge is left to the phone", /Today/i.test(await tabNow()));
// a deck row has its own swipe: right starts studying it
await p.click('nav.tabs button:has-text("Library")'); await p.waitForSelector(".tree-row"); { const r = await p.locator(".tree-row >> nth=0").boundingBox(); await swipe(90, r.y + r.height / 2, 330, r.y + r.height / 2); ok("swiping a deck row right studies it", (await p.locator(".study").count()) === 1); await p.locator('.study button[aria-label="Close"]').click(); await p.waitForTimeout(300); }
// ---- search and Library rows
await p.click('nav.tabs button:has-text("Library")'); await p.waitForSelector('input[type=search]');
await p.fill('input[type=search]', "schon"); await p.waitForSelector(".list-row"); ok("search without the umlaut finds schön", /schön/.test(await p.textContent(".list-row >> nth=0")));
await p.fill('input[type=search]', "strasse"); await p.waitForTimeout(400); ok("strasse finds Straße", /Straße/.test((await p.locator(".list-row").allTextContents()).join("|")));
await p.fill('input[type=search]', "herz -kreislauf"); await p.waitForTimeout(400); const rows = await p.locator(".list-row").allTextContents(); ok("a minus word leaves notes out", rows.length === 1 && /das Herz/.test(rows[0]), rows.join("|"));
const box = await p.locator(".list-row >> nth=0").boundingBox(); const ry = box.y + box.height / 2;
await touch("touchStart", 120, ry); for (let i = 1; i <= 6; i++) { await touch("touchMove", 120 + i * 20, ry); await p.waitForTimeout(16); }
const tip = await p.locator(".kit-swipe-tip").textContent().catch(() => ""); if (shots) await p.screenshot({ path: path.join(shots, "row-swipe.png") }); await touch("touchEnd"); await p.waitForTimeout(400);
ok("row swipe shows what it will do", /Flag/.test(tip), tip);
ok("swipe right flags the card", await p.evaluate(() => [...window.yuzu.cards.values()].some((c) => c.flag)));
ok("the row did not open a preview", !(await p.locator(".sheet, [role=dialog]").count()));
{ const b2 = await p.locator(".list-row >> nth=0").boundingBox(); const y2 = b2.y + b2.height / 2; await swipe(300, y2, 150, y2); }  ok("swipe left pauses the card", await p.evaluate(() => [...window.yuzu.cards.values()].some((c) => c.suspended)));
ok("still on Library after row swipes", /Library/i.test(await tabNow()));
await p.evaluate(async () => { const y = window.yuzu; for (const c of [...y.cards.values()]) { if (c.suspended) await y.setSuspended(c.id, false); if (c.flag) await y.setFlag(c.id, 0); } });
// ---- study: the wheel and the end tally
await p.fill('input[type=search]', ""); await p.click('nav.tabs button:has-text("Today")'); await p.waitForTimeout(200);
await p.evaluate(() => window.dispatchEvent(new CustomEvent("yuzu-study"))); await p.waitForSelector(".study");
const start = p.locator(".study .btn.primary.block"); if (await start.count()) await start.first().click();
await p.waitForSelector(".study-body .card-host, .study-body"); await p.waitForTimeout(300);
await touch("touchStart", 206, 700); await p.waitForTimeout(750);
ok("holding the card opens the wheel", (await p.locator(".wheel .wheel-item").count()) === 6);
if (shots) await p.screenshot({ path: path.join(shots, "wheel.png") });
const fb = await p.locator('[data-wheel="flag"]').boundingBox(); const fx = fb.x + fb.width / 2, fy = fb.y + fb.height / 2;
for (let i = 1; i <= 6; i++) { await touch("touchMove", 206 + ((fx - 206) * i) / 6, 700 + ((fy - 700) * i) / 6); await p.waitForTimeout(16); }
ok("sliding to an action lights it", (await p.locator(".wheel-item.hot").getAttribute("data-wheel").catch(() => "")) === "flag");
await touch("touchEnd"); await p.waitForTimeout(300);
ok("letting go on Flag flags the card and closes the wheel", !(await p.locator(".wheel").count()) && await p.evaluate(() => [...window.yuzu.cards.values()].filter((c) => c.flag).length === 1));
await touch("touchStart", 206, 700); await p.waitForTimeout(750); await touch("touchEnd"); await p.waitForTimeout(500);
ok("a still finger lifted leaves the wheel open for a tap", (await p.locator(".wheel").count()) === 1);
await p.locator('[data-wheel="more"]').tap(); await p.waitForTimeout(250); ok("More opens the full card menu", (await p.locator('.menu[role=menu]').count()) === 1);
await p.keyboard.press("Escape"); await p.waitForTimeout(300); ok("Escape closes the menu, not the session", (await p.locator(".study").count()) === 1 && !(await p.locator(".menu[role=menu]").count()));
for (let i = 0; i < 12 && !(await p.locator(".done").count()); i++) { await p.keyboard.press("Space"); await p.waitForTimeout(120); await p.keyboard.press(i % 2 ? "3" : "4"); await p.waitForTimeout(220); }
ok("the session end shows how the answers fell", (await p.locator('[data-testid="end-tally"]').count()) === 1, await p.evaluate(() => document.body.innerText.slice(0, 300)));
if (shots) await p.screenshot({ path: path.join(shots, "session-end.png") });
await p.click(".done .btn.primary:has-text('Done')").catch(() => {}); await p.waitForTimeout(300);
// ---- several deck files in one go
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yz-")); const mk = (name, body) => { const f = path.join(dir, name); fs.writeFileSync(f, JSON.stringify(body)); return f; };
const files = [
  mk("zz-cleanup.curation.json", { yuzu_curation: 1, suspend: [] }),
  mk("stage-2.curation.json", { yuzu_curation: 1, packs: [{ yuzu_pack: 1, id: "g-two", name: "Two", category: "Probe::Two", cards: [{ id: "t1", type: "basic", front: "zwei", back: "two" }] }] }),
  mk("stage-1.curation.json", { yuzu_curation: 1, packs: [{ yuzu_pack: 1, id: "g-one", name: "One", category: "Probe::One", cards: [{ id: "o1", type: "basic", front: "eins", back: "one" }] }] }),
  mk("broken.json", { hello: 1 }),
];
await p.click('nav.tabs button:has-text("Settings")'); await p.waitForTimeout(300);
const input = p.locator('input[type=file][multiple]').first(); ok("the file picker takes several files", (await input.count()) === 1);
if (await input.count()) { await input.setInputFiles(files); await p.waitForSelector('[data-testid="import-result"]', { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(600);
  const res = await p.locator('[data-testid="import-result"]').textContent().catch(() => ""); const lines = res.split("\n").filter(Boolean);
  ok("each file reports on its own line", lines.length >= 4, res);
  ok("stage 1 runs before stage 2", res.indexOf("stage-1") >= 0 && res.indexOf("stage-1") < res.indexOf("stage-2"), res);
  ok("a bad file is marked and the others still go in", /✗[^\n]*broken/.test(res) && await p.evaluate(() => { const s = [...window.yuzu.cards.values()].map((c) => c.source); return s.some((x) => x.includes("Probe::One")) && s.some((x) => x.includes("Probe::Two")); }), res);
  if (shots) await p.screenshot({ path: path.join(shots, "multi-import.png") }); }
ok("no errors", errs.length === 0, errs.slice(0, 2).join(" | "));
const bad = results.filter((r) => !r[1]); for (const r of results) if (!r[1]) console.log("FAIL", r[0], "::", r[2]); console.log(`${results.length - bad.length}/${results.length} passed`); await b.close(); server.kill(); process.exit(bad.length ? 1 : 0);
