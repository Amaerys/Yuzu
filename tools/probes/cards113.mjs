// 1.13 cards and story: type the answer on a gap card, listening cards, the chapter title screen, remembered story
// choices on the map, the Advanced switch in Settings, and reading places travelling through the settings.
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path";
const shots = process.argv[2]; if (shots) fs.mkdirSync(shots, { recursive: true });
const server = spawn("python3", ["-m", "http.server", "4351", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const results = []; const ok = (n, c, x = "") => results.push([n, !!c, x]);
const c = await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
await c.addInitScript(() => { window.__said = []; const S = window.speechSynthesis; if (S) { S.speak = (u) => { window.__said.push(u.text); setTimeout(() => u.onend && u.onend({}), 30); }; } });
const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
await p.goto("http://127.0.0.1:4351/"); await p.waitForFunction(() => window.yuzu?.loaded);
const begin = async (pathName) => { await p.evaluate((d) => window.yuzu.__probeStudy?.(d), pathName); };
await p.evaluate(async () => { const y = window.yuzu;
  await y.importPack({ yuzu_pack: 1, id: "c-gap", name: "Gaps", category: "Probe::Gaps", lang: "de-DE", cards: [{ id: "g1", type: "cloze", text: "Der {{c1::Wald}} ist still.", extra: "The forest is quiet." }] });
  await y.importPack({ yuzu_pack: 1, id: "c-ear", name: "Ear", category: "Probe::Ear", lang: "de-DE", cards: [{ id: "e1", type: "cloze", text: "Die {{c1::Nacht}} ist lang.", extra: "The night is long." }] });
  await y.importPack({ yuzu_pack: 1, id: "c-story", name: "Story", category: "Probe::Mephisto::Geschichte", ordered: true, lang: "de-DE", cards: [
    { id: "s1", type: "cloze", category: "Probe::Mephisto::Geschichte::Reich I::Kapitel 01 · Der Anfang", text: "Es war {{c1::einmal}}.", extra: "Once upon a time." },
    { id: "s2", type: "mcq", category: "Probe::Mephisto::Geschichte::Reich I::Kapitel 01 · Der Anfang", question: "Was sagen Sie?", options: ["Guten Abend.", "Gute Nacht."], answer: 0 },
    { id: "s3", type: "cloze", category: "Probe::Mephisto::Geschichte::Reich I::Kapitel 01 · Der Anfang", text: "Dann kam der {{c1::Morgen}}.", extra: "Then came the morning." }] });
  await y.setDeckOpts("Probe::Gaps", { typeAnswer: true }); await y.setDeckOpts("Probe::Ear", { listen: true }); });
const study = async (deck) => { await p.click('nav.tabs button:has-text("Today")'); await p.waitForTimeout(200);
  await p.evaluate(async (d) => { const y = window.yuzu; for (const c of [...y.cards.values()]) { const want = !c.source.startsWith(d); if (c.suspended !== want) await y.setSuspended(c.id, want); } }, deck);
  await p.evaluate(() => window.dispatchEvent(new CustomEvent("yuzu-study"))); await p.waitForSelector(".study"); const st = p.locator(".study .btn.primary.block"); if (await st.count()) await st.first().click(); await p.waitForTimeout(400); };
const leave = async () => { await p.locator('.study button[aria-label="Close"]').click().catch(() => {}); await p.waitForTimeout(300); };
// ---- type the answer on a gap card
await study("Probe::Gaps");
ok("a gap card asks for a typed answer", (await p.locator("input.typeans").count()) === 1);
if (await p.locator("input.typeans").count()) { await p.fill("input.typeans", "wald"); await p.keyboard.press("Enter"); await p.waitForTimeout(300); const r = await p.locator(".typed-res").textContent().catch(() => ""); ok("the typed gap is checked", /✓|correct|right/i.test(r) || (await p.locator(".typed-res .chip.ok").count()) === 1, r); if (shots) await p.screenshot({ path: path.join(shots, "typed-gap.png") }); }
await leave();
// ---- listening card
await study("Probe::Ear"); await p.waitForTimeout(500);
ok("a listening card hides the text", (await p.locator('[data-testid="listen-panel"]').count()) === 1 && (await p.locator(".study-body[data-listen]").count()) === 1);
const said = await p.evaluate(() => window.__said); ok("…and reads the whole line aloud", said.some((t) => /Nacht ist lang/.test(t)), JSON.stringify(said));
if (shots) await p.screenshot({ path: path.join(shots, "listening.png") });
await p.locator('.listen-panel button:has-text("Show the text")').tap(); await p.waitForTimeout(200); ok("Show the text brings the card back", (await p.locator(".study-body[data-listen]").count()) === 0);
await leave();
// ---- chapter title screen and a remembered choice
await study("Probe::Mephisto::Geschichte");
ok("a new chapter opens with its title screen", (await p.locator('[data-testid="chapter-card"]').count()) === 1, await p.locator(".chapter-card").textContent().catch(() => ""));
const ch = await p.locator(".chapter-card").textContent().catch(() => ""); ok("…naming realm, chapter and title", /Reich I/.test(ch) && /Kapitel 01/.test(ch) && /Der Anfang/.test(ch), ch);
if (shots) await p.screenshot({ path: path.join(shots, "chapter.png") });
await p.locator(".chapter-card").tap(); await p.waitForTimeout(300); ok("a tap moves on to the card", (await p.locator(".chapter-card").count()) === 0);
await p.keyboard.press("Space"); await p.waitForTimeout(200); await p.keyboard.press("3"); await p.waitForTimeout(500);
ok("the title screen shows once per chapter", (await p.locator(".chapter-card").count()) === 0);
const opt = p.locator(".mcq button", { hasText: "Gute Nacht." }); if (await opt.count()) { await opt.tap(); await p.waitForTimeout(400); }
const saidMap = await p.evaluate(() => Object.values(window.yuzu.settings.storySaid ?? {})); ok("the choice is remembered", saidMap.length === 1 && saidMap[0].t === "Gute Nacht." && saidMap[0].ok === false, JSON.stringify(saidMap));
await p.keyboard.press("1"); await p.waitForTimeout(300); await leave();
await p.evaluate(async () => { const y = window.yuzu; for (const c of [...y.cards.values()]) if (c.suspended) await y.setSuspended(c.id, false); });
await p.click('nav.tabs button:has-text("Library")'); await p.click('nav.tabs button:has-text("Today")'); await p.waitForSelector(".doors"); await p.click(".door >> nth=1"); await p.waitForSelector(".story-gate"); await p.click(".story-gate button:has-text('Map')"); await p.waitForSelector(".story-map");
ok("the story map shows what was said", /You said: “Gute Nacht.” ✗/.test(await p.textContent(".story-map")), (await p.textContent(".story-map")).slice(0, 200));
if (shots) await p.screenshot({ path: path.join(shots, "map-said.png") });
await p.click(".story-map button:has-text('Close')"); await p.waitForTimeout(200);
// ---- Settings: advanced folded away
await p.evaluate(() => localStorage.setItem("yuzu-adv", "0")); await p.click('nav.tabs button:has-text("Library")'); await p.click('nav.tabs button:has-text("Settings")'); await p.waitForSelector('[data-testid="adv-toggle"]');
const vis = () => p.evaluate(() => ["s-diag", "s-media", "s-look", "s-study", "s-import", "s-sync"].map((id) => { const e = document.getElementById(id); return e ? getComputedStyle(e).display !== "none" : null; }));
const v0 = await vis(); ok("advanced sections are folded away, the everyday ones stay", v0[0] === false && v0[1] === false && v0[2] && v0[3] && v0[4] && v0[5], JSON.stringify(v0));
if (shots) await p.screenshot({ path: path.join(shots, "settings-simple.png"), fullPage: true });
await p.locator('[data-testid="adv-toggle"] input').check(); await p.waitForTimeout(200); const v1 = await vis(); ok("the switch brings them back", v1[0] && v1[1], JSON.stringify(v1));
// ---- reading places travel with the settings
const sync = await p.evaluate(async () => { const y = window.yuzu; localStorage.setItem("yuzu-reader", JSON.stringify({ places: { bookA: { sec: 3, frac: 0.5, pct: 40, at: 1000, title: "A" } } }));
  await y.saveSettings({ reader: { bookA: { sec: 7, frac: 0.25, pct: 80, at: Date.now(), title: "A" }, bookB: { sec: 1, frac: 0, pct: 10, at: Date.now(), title: "B" } } }); return true; });
await p.click('nav.tabs button:has-text("Read")'); await p.waitForSelector(".rd-home"); await p.waitForTimeout(400);
const loc = await p.evaluate(() => JSON.parse(localStorage.getItem("yuzu-reader")).places); ok("a newer place from another device is taken", sync && loc.bookA?.sec === 7 && loc.bookB?.sec === 1, JSON.stringify(loc));
await p.evaluate(() => { const v = JSON.parse(localStorage.getItem("yuzu-reader")); v.places.bookC = { sec: 2, frac: 0.1234567, pct: 22, at: Date.now() + 5000, title: "C" }; localStorage.setItem("yuzu-reader", JSON.stringify(v)); document.dispatchEvent(new Event("visibilitychange")); });
await p.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }); await p.waitForTimeout(400);
const out = await p.evaluate(() => window.yuzu.settings.reader); ok("this device's place goes out with the settings", out.bookC?.sec === 2 && out.bookA?.sec === 7, JSON.stringify(out));
ok("no errors", errs.length === 0, errs.slice(0, 2).join(" | "));
const bad = results.filter((r) => !r[1]); for (const r of results) if (!r[1]) console.log("FAIL", r[0], "::", r[2]); console.log(`${results.length - bad.length}/${results.length} passed`); await b.close(); server.kill(); process.exit(bad.length ? 1 : 0);
