// Testers in roles on the 1.13 build: a new user with an empty app, a reader, and a saboteur feeding it broken things.
// (The heavy studier is tools/probes/beta.ts on the seeded 24,000-note profile.) Every finding is printed.
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path"; import os from "node:os";
const rd = process.argv[2]; const shots = process.argv[3]; if (shots) fs.mkdirSync(shots, { recursive: true });
const server = spawn("python3", ["-m", "http.server", "4357", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const results = []; const ok = (n, c, x = "") => results.push([n, !!c, typeof x === "string" ? x : JSON.stringify(x)]);
const U = "http://127.0.0.1:4357/"; const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "yz-roles-")); const file = (name, body) => { const f = path.join(tmp, name); fs.writeFileSync(f, typeof body === "string" ? body : JSON.stringify(body)); return f; };
const open = async (vp, touch) => { const c = await b.newContext({ viewport: vp, isMobile: !!touch, hasTouch: !!touch, serviceWorkers: "block" }); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("dialog", (d) => d.dismiss().catch(() => {})); await p.goto(U); await p.waitForFunction(() => window.yuzu?.loaded); return { c, p, errs }; };
const broken = (p) => p.evaluate(() => { const out = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const t = n.textContent ?? ""; if (/\b(undefined|NaN|null|Infinity)\b|\[object Object\]/.test(t) && !n.parentElement?.closest("pre,code,textarea,.card-host,script,style")) out.push(t.trim().slice(0, 60)); } const vw = innerWidth; const wide = Math.max(document.documentElement.scrollWidth, document.documentElement.clientWidth) - vw; if (wide > 1) out.push("sideways scroll " + wide + "px"); return out; });
const tabs = ["Today", "Library", "Read", "Progress", "Settings"];

{ // ---------------- the new user: nothing in the app yet
  const { c, p, errs } = await open({ width: 412, height: 915 }, true);
  for (const t of tabs) { await p.click(`nav.tabs button:has-text("${t}")`); await p.waitForTimeout(350); const bad = await broken(p); ok(`new user: ${t} reads cleanly when empty`, bad.length === 0, bad); if (shots) await p.screenshot({ path: path.join(shots, "new-" + t.toLowerCase() + ".png") }); }
  await p.click('nav.tabs button:has-text("Today")'); await p.waitForTimeout(300);
  const doors = await p.locator(".door").count(); const first = await p.evaluate(() => document.body.innerText.slice(0, 500));
  ok("new user: Today says what to do first", /import|add|first card|deck/i.test(first), first.replace(/\n/g, " | ").slice(0, 300));
  ok("new user: no dead Story door confusion", doors === 0 || await p.locator(".door >> nth=1").isDisabled(), String(doors));
  // brings in a small deck by file
  const pack = file("first.json", { yuzu_pack: 1, id: "first", name: "First words", category: "Deutsch::Erste Wörter", lang: "de-DE", cards: ["Haus|house", "Baum|tree", "Wasser|water", "Brot|bread", "Tür|door"].map((x, i) => ({ id: "w" + i, type: "basic", front: x.split("|")[0], back: x.split("|")[1] })) });
  await p.click('nav.tabs button:has-text("Settings")'); await p.waitForTimeout(300); await p.locator('input[type=file][multiple]').first().setInputFiles([pack]); await p.waitForSelector('[data-testid="import-result"]', { timeout: 15000 }).catch(() => {});
  const msg = await p.locator('[data-testid="import-result"]').textContent().catch(() => ""); ok("new user: a card file goes in and says how many cards", /5 cards added/.test(msg), msg);
  await p.click('nav.tabs button:has-text("Today")'); await p.waitForTimeout(300); await p.locator(".hero button:has-text('Study'), .door >> nth=0").first().click(); await p.waitForSelector(".study");
  const st = p.locator(".study .btn.primary.block"); if (await st.count()) await st.first().click(); await p.waitForTimeout(300);
  ok("new user: an ordinary deck shows no story screens", (await p.locator(".chapter-card, .reward-card").count()) === 0);
  for (let i = 0; i < 5; i++) { await p.locator(".study-body").tap({ position: { x: 150, y: 120 } }); await p.waitForTimeout(150); await p.locator(".answer-bar button").nth(2).tap().catch(() => {}); await p.waitForTimeout(250); }
  const end = await p.locator(".done").textContent().catch(() => ""); ok("new user: five taps and five ratings finish the session with a summary", /5\s*cards/.test(end.replace(/\s+/g, " ")) && (await p.locator('[data-testid="end-tally"]').count()) === 1, end.slice(0, 160));
  if (shots) await p.screenshot({ path: path.join(shots, "new-end.png") });
  ok("new user: no errors", errs.length === 0, errs.slice(0, 2).join(" | ")); await c.close(); }

{ // ---------------- the reader
  const { c, p, errs } = await open({ width: 412, height: 915 }, true);
  await p.click('nav.tabs button:has-text("Read")'); await p.waitForSelector(".rd-home");
  const txt = file("Der Sandmann.txt", "Der Sandmann\n\nKapitel 1\n\n" + Array.from({ length: 40 }, (_, i) => `Nathanael schrieb an Lothar einen langen Brief über den Abend Nummer ${i + 1}, an dem der alte Advokat ins Haus kam.`).join("\n\n") + "\n\nKapitel 2\n\n" + Array.from({ length: 40 }, (_, i) => `Clara antwortete ruhig und freundlich auf den Brief Nummer ${i + 1} und bat ihn, die dunklen Gedanken zu lassen.`).join("\n\n"));
  await p.locator('.rd-home input[type=file]').first().setInputFiles([txt]); await p.waitForSelector(".rd-view", { timeout: 15000 });
  ok("reader: a text file opens straight away", /Sandmann/.test(await p.locator(".rd-title").textContent()));
  await p.evaluate(() => { const el = document.querySelector(".rd-text p:nth-of-type(3)") ?? document.querySelectorAll(".rd-text p")[2]; const r = document.createRange(); const t = el.firstChild; r.setStart(t, 0); r.setEnd(t, Math.min(9, t.textContent.length)); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new Event("selectionchange")); }); await p.waitForTimeout(500);
  const bar = p.locator(".rd-selbar"); ok("reader: selecting text offers Highlight, Note and Make card", (await bar.count()) === 1 && /Highlight/.test(await bar.textContent().catch(() => "")) && /Make card/.test(await bar.textContent().catch(() => "")), await bar.textContent().catch(() => "none"));
  if (await bar.count()) { await bar.locator("button:has-text('Make card')").dispatchEvent("pointerdown"); await p.waitForTimeout(700); }
  const made = await p.evaluate(() => [...window.yuzu.cards.values()].filter((c) => c.source.startsWith("Reading")).length); ok("reader: Make card makes a gap card in one tap", made === 1, String(made));
  await p.locator(".rd-scroll").evaluate((e) => e.scrollTo(0, e.scrollHeight * 0.6)); await p.waitForTimeout(900); await p.keyboard.press("Escape"); await p.waitForSelector(".rd-home");
  ok("reader: the shelf shows progress and the cards made", /66% read|6\d%/.test(await p.locator(".rd-home").textContent()) && (await p.locator('[data-testid="rd-made"]').count()) === 1, await p.locator(".rd-home").textContent().then((t) => t.slice(0, 200)));
  if (shots) await p.screenshot({ path: path.join(shots, "reader-shelf.png") });
  await p.locator(".rd-continue, .rd-open").first().click(); await p.waitForSelector(".rd-view"); await p.waitForTimeout(700);
  const at = await p.locator(".rd-scroll").evaluate((e) => e.scrollTop / Math.max(1, e.scrollHeight)); ok("reader: reopening lands where it was left", at > 0.4 && at < 0.75, String(at));
  // pinch makes the text bigger
  const size0 = await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".rd-text")).fontSize)); const cdp = await c.newCDPSession(p); const pts = (d) => [{ x: 206 - d, y: 450, id: 0 }, { x: 206 + d, y: 450, id: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts(40) }); for (const d of [48, 56, 60]) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pts(d) }); await p.waitForTimeout(20); } await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await p.waitForTimeout(400);
  const size1 = await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".rd-text")).fontSize)); ok("reader: two fingers make the text bigger and it stays", size1 > size0 * 1.3 && size1 < size0 * 1.7, `${size0} -> ${size1}`);
  await p.keyboard.press("Escape"); await p.waitForSelector(".rd-home"); await p.locator('[data-testid="rd-made"] button').click(); await p.waitForSelector(".study", { timeout: 8000 }).catch(() => {});
  ok("reader: Study them opens the card made while reading", (await p.locator(".study").count()) === 1);
  ok("reader: no errors", errs.length === 0, errs.slice(0, 2).join(" | ")); await c.close(); }

{ // ---------------- the saboteur
  const { c, p, errs } = await open({ width: 412, height: 915 }, true);
  await p.evaluate(async () => { await window.yuzu.importPack({ yuzu_pack: 1, id: "keep", name: "Keep", category: "Keep", cards: Array.from({ length: 6 }, (_, i) => ({ id: "k" + i, type: "basic", front: "Q" + i, back: "A" + i })) }); });
  const count = () => p.evaluate(() => window.yuzu.cards.size);
  const junk = [file("cut.json", '{"yuzu_curation":1,"packs":[{"yuzu_pack":1,"id":"x","cards":[{"id":"a","type":"basic","front":"f"'), file("empty.json", ""), file("array.json", "[1,2,3]"), file("wrong.json", { yuzu_curation: 1, deckopts: "nope", untag: 5, packs: "x", edits: [{ id: 7 }], suspend: { a: 1 }, decks: [1] }),
    file("evil.json", { yuzu_curation: 1, deckopts: { "Keep": { tint: { bg: "red;background:url(javascript:alert(1))", fg: "#fff", accent: "#000" }, reward: "<img src=x onerror=window.__pwned=1><script>window.__pwned=1</script>".repeat(40), story: "story" }, "__proto__": { story: "story" } }, packs: [{ yuzu_pack: 1, id: "evil", name: "<script>window.__pwned=1</script>", category: "Keep::<img src=x onerror=window.__pwned=1>", cards: [{ id: "e1", type: "cloze", text: "<img src=x onerror=window.__pwned=1> {{c1::<script>window.__pwned=1</script>ok}}", extra: "<iframe srcdoc='<script>parent.__pwned=1</script>'></iframe>" }] }] }),
    file("big.json", { yuzu_pack: 1, id: "big", name: "Big", category: "Keep::Big", cards: [{ id: "b1", type: "basic", front: "x".repeat(300000), back: "y" }] }), file("notjson.curation.json", "\u0000\u0001binary\u0002")];
  await p.click('nav.tabs button:has-text("Settings")'); await p.waitForTimeout(300); await p.locator('input[type=file][multiple]').first().setInputFiles(junk); await p.waitForFunction((n) => (document.querySelector('[data-testid="import-result"]')?.textContent ?? "").split("\n").filter((l) => /^[✓✗]/.test(l.trim())).length >= n, junk.length, { timeout: 30000 }).catch(() => {});
  const res = await p.locator('[data-testid="import-result"]').textContent().catch(() => ""); ok("saboteur: seven broken files each get a plain verdict and the app carries on", (res.match(/[✓✗]/g) ?? []).length === junk.length && (await count()) >= 6, res.slice(0, 700));
  ok("saboteur: the six good cards are untouched", await p.evaluate(() => [...window.yuzu.cards.values()].filter((c) => c.source === "Keep").length === 6));
  // the evil deck: study it, open the map, the reader; nothing may run
  await p.evaluate(() => window.dispatchEvent(new CustomEvent("yuzu-tab", { detail: 0 }))); await p.click('nav.tabs button:has-text("Today")'); await p.waitForTimeout(300);
  await p.evaluate(() => window.dispatchEvent(new CustomEvent("yuzu-study"))); await p.waitForSelector(".study", { timeout: 8000 }).catch(() => {}); const st = p.locator(".study .btn.primary.block"); if (await st.count()) await st.first().click(); await p.waitForTimeout(400);
  for (let i = 0; i < 9; i++) { await p.keyboard.press("Space"); await p.waitForTimeout(120); await p.keyboard.press("3"); await p.waitForTimeout(250); const rw = p.locator(".reward-card button"); if (await rw.count()) { if (shots) await p.screenshot({ path: path.join(shots, "sab-reward.png") }); await rw.tap(); } const ch = p.locator(".chapter-card"); if (await ch.count()) await ch.tap().catch(() => {}); }
  await p.locator('.study button[aria-label="Close"], .done button:has-text("Done")').first().click().catch(() => {}); await p.waitForTimeout(300);
  for (const t of tabs) { await p.click(`nav.tabs button:has-text("${t}")`).catch(() => {}); await p.waitForTimeout(300); }
  ok("saboteur: script in a deck file never runs (cards, deck names, reward text, colours)", !(await p.evaluate(() => window.__pwned)), await p.evaluate(() => JSON.stringify(window.yuzu.settings.deckOpts?.Keep ?? null)).then((x) => x.slice(0, 200)));
  ok("saboteur: a bad colour is refused, a long reward is cut", await p.evaluate(() => { const o = window.yuzu.settings.deckOpts?.Keep ?? {}; return !o.tint && (!o.reward || o.reward.length <= 600); }));
  // broken local storage for the reader, switches and places
  await p.evaluate(() => { localStorage.setItem("yuzu-reader", "{not json"); localStorage.setItem("yuzu-reader-time", "[]"); localStorage.setItem("yuzu-wheel", "maybe"); localStorage.setItem("yuzu-adv", "{}"); localStorage.setItem("yuzu-session", "{{{"); });
  await p.reload(); await p.waitForFunction(() => window.yuzu?.loaded, null, { timeout: 20000 }); for (const t of tabs) { await p.click(`nav.tabs button:has-text("${t}")`); await p.waitForTimeout(300); }
  ok("saboteur: damaged reader memory and switches do not stop the app", (await p.locator("nav.tabs").count()) === 1 && (await broken(p)).length === 0, await broken(p));
  await p.evaluate(() => { localStorage.setItem("yuzu-reader", JSON.stringify({ places: "x", marks: { a: "y", b: [{ id: 1 }, null] }, words: { w: 1 }, prefs: { size: "huge", mode: 7 }, gone: [] })); });
  await p.evaluate(() => window.yuzu.saveSettings({ reader: { a: "x", b: { sec: "NaN" }, c: null }, readerMarks: { "nokey": { text: 5 }, "a|b": null, "a|c": { sec: 1, text: "t", at: "soon" } }, readerWords: [1, 2], storySaid: { x: { t: 9 } } }));
  await p.click('nav.tabs button:has-text("Read")'); await p.waitForTimeout(500); await p.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }); await p.waitForTimeout(400);
  await p.click('nav.tabs button:has-text("Today")', { timeout: 4000 }).catch(() => {}); await p.waitForTimeout(200); await p.click('nav.tabs button:has-text("Read")', { timeout: 4000 }).catch(() => {}); await p.waitForTimeout(400);
  ok("saboteur: junk in the synced reader data is survived", (await p.locator(".rd-home").count()) === 1, errs.slice(-2).join(" | "));
  // rapid swipes and taps across tabs
  const cdp = await c.newCDPSession(p); for (let i = 0; i < 24; i++) { const l = i % 3 !== 0; await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: l ? 330 : 90, y: 40 + (i % 5) * 150 }] }); await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: l ? 200 : 220, y: 44 + (i % 5) * 150 }] }); await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: l ? 80 : 340, y: 46 + (i % 5) * 150 }] }); await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await p.waitForTimeout(30); }
  await p.waitForTimeout(500); if (await p.locator(".study").count()) await p.locator('.study button[aria-label="Close"]').click().catch(() => {});
  ok("saboteur: two dozen wild swipes leave a working app", (await p.locator("nav.tabs, .study, .rd-view").count()) >= 1);
  // a reload in the middle of a session picks it up, and no answer is lost or doubled
  await p.evaluate(async () => { for (const c of [...window.yuzu.cards.values()]) if (c.suspended) await window.yuzu.setSuspended(c.id, false); await window.yuzu.importPack({ yuzu_pack: 1, id: "mid", name: "Mid", category: "Mid", cards: Array.from({ length: 6 }, (_, i) => ({ id: "m" + i, type: "basic", front: "M" + i, back: "N" + i })) }); });
  await p.goto(U); await p.waitForFunction(() => window.yuzu?.loaded); await p.evaluate(() => window.dispatchEvent(new CustomEvent("yuzu-study"))); await p.waitForSelector(".study"); const st2 = p.locator(".study .btn.primary.block"); if (await st2.count()) await st2.first().click(); await p.waitForTimeout(300);
  await p.keyboard.press("Space"); await p.waitForTimeout(120); await p.keyboard.press("3"); await p.waitForTimeout(300); await p.keyboard.press("Space"); await p.waitForTimeout(120); await p.keyboard.press("3"); await p.waitForTimeout(100);
  const before = await p.evaluate(() => window.yuzu.reviews.length); await p.reload(); await p.waitForFunction(() => window.yuzu?.loaded); await p.waitForTimeout(800);
  const after = await p.evaluate(() => window.yuzu.reviews.length); ok("saboteur: a reload mid-session keeps every answer exactly once", after === before && before >= 2, `${before} -> ${after}`);
  ok("saboteur: no errors anywhere", errs.length === 0, errs.slice(0, 3).join(" | ")); await c.close(); }

const bad = results.filter((r) => !r[1]); for (const r of results) if (!r[1]) console.log("FAIL", r[0], "::", String(r[2]).slice(0, 500)); console.log(`${results.length - bad.length}/${results.length} passed`); await b.close(); server.kill(); process.exit(bad.length ? 1 : 0);
