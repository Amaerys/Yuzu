// Upgrade test: a collection made and studied in the old build is opened by the new one at the same address. Nothing may be lost or
// changed: every note, card, schedule and review identical; the copy before the update is made; settings survive.
// Usage: node tools/probes/upgrade.mjs <oldDocsDir> <newDocsDir> <workDir>
import { chromium } from "playwright"; import { spawn, execSync } from "node:child_process"; import fs from "node:fs"; import path from "node:path";
const [oldDir, newDir, work] = process.argv.slice(2); const site = path.join(work, "site"); const prof = path.join(work, "profile"); fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(site, { recursive: true });
const put = (from) => { fs.rmSync(site, { recursive: true, force: true }); execSync(`cp -r "${from}" "${site}"`); };
put(oldDir); const server = spawn("python3", ["-m", "http.server", "4358", "--bind", "127.0.0.1", "-d", site], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const results = []; const ok = (n, c, x = "") => results.push([n, !!c, typeof x === "string" ? x : JSON.stringify(x)]); const U = "http://127.0.0.1:4358/";
const launch = async () => { const ctx = await chromium.launchPersistentContext(prof, { serviceWorkers: "block", viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }); const p = ctx.pages()[0] ?? (await ctx.newPage()); const errs = []; p.on("pageerror", (e) => errs.push(e.message)); await (await ctx.newCDPSession(p)).send("Network.setCacheDisabled", { cacheDisabled: true }); await p.goto(U); await p.waitForFunction(() => window.yuzu?.loaded, null, { timeout: 60000 }); return { ctx, p, errs }; };
const snap = (p) => p.evaluate(async () => { const y = window.yuzu; const h = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
  const cards = [...y.cards.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).map((c) => [c.id, c.nid, c.state, c.suspended, c.flag, c.due, c.stability, c.difficulty, c.reps, c.lapses, c.lastReview, c.source].join("|")).join("\n");
  const notes = [...y.notes.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).map((n) => n.id + "|" + n.fields.join("¦") + "|" + [...n.tags].sort().join(",")).join("\n");
  const revs = y.reviews.map((r) => [r.cid, r.ts, r.rating ?? r.g, r.durationMs].join("|")).join("\n"); const s = y.settings;
  return { version: document.documentElement.innerHTML.match(/1\.1\d\.\d/)?.[0], cards: y.cards.size, notes: y.notes.size, reviews: y.reviews.length, hc: await h(cards), hn: await h(notes), hr: await h(revs), newPerDay: s.newPerDay, deckOpts: JSON.stringify(s.deckOpts), queue: y.queue("").length, hooks: Object.keys(y.hooks ?? {}).length }; });
let a = await launch();
await a.p.evaluate(async () => { const y = window.yuzu;
  await y.importPack({ yuzu_pack: 1, id: "up-med", name: "Med", category: "Medicine::Cardio", cards: Array.from({ length: 300 }, (_, i) => ({ id: "m" + i, type: i % 3 ? "basic" : "cloze", front: "Frage " + i, back: "Antwort " + i, text: `Satz ${i} hat eine {{c1::Lücke}} und {{c2::noch eine}}.`, extra: "x" })) });
  for (let ch = 1; ch <= 4; ch++) await y.importPack({ yuzu_pack: 1, id: "up-st" + ch, name: "K" + ch, category: `German::Mephisto::Geschichte::Reich I · Der Schwarzwald::Kapitel 0${ch} · Probe`, ordered: true, prevLine: true, lang: "de-DE", cards: Array.from({ length: 12 }, (_, i) => ({ id: "l" + i, type: "cloze", text: `Kapitel ${ch} Zeile ${i + 1}: {{c1::Wort}}.`, extra: "line" })) });
  await y.saveSettings({ newPerDay: 37 }); await y.setDeckOpts("Medicine::Cardio", { newPerDay: 9 });
  let n = 0; for (const c of [...y.cards.values()]) { if (n++ % 3 === 0) await y.answer(c.id, (n % 4) + 1, 4000 + n); if (n % 41 === 0) await y.setSuspended(c.id, true); if (n % 53 === 0) await y.setFlag(c.id, 1); }
  const nid = [...y.notes.keys()][5]; if (y.setHook) await y.setHook(nid, "my own hook"); });
await a.p.waitForTimeout(2500); const before = await snap(a.p); ok("made and studied in the old build (" + before.version + ")", !!before.version && before.reviews > 100, before); await a.ctx.close();
put(newDir); a = await launch(); await a.p.waitForTimeout(1500); const after = await snap(a.p);
ok("the new build (" + after.version + ") opens the same collection", !!after.version && after.version !== before.version, after.version);
for (const k of ["cards", "notes", "reviews", "hc", "hn", "hr", "newPerDay", "deckOpts", "hooks"]) ok(`unchanged after the update: ${({ hc: "every card's schedule", hn: "every note's text and tags", hr: "the review history", deckOpts: "deck options", hooks: "my hooks" })[k] ?? k}`, before[k] === after[k], `${before[k]} -> ${after[k]}`);
await a.p.waitForFunction(() => !!window.yuzu.updateCopy, null, { timeout: 60000 }).catch(() => {}); const copy = await a.p.evaluate(async () => { const y = window.yuzu; const b = await y.updateCopyBlob(); const j = b ? JSON.parse(await b.text()) : null; return { info: y.updateCopy, cards: j ? (j.cards?.length ?? Object.keys(j.cards ?? {}).length) : 0, reviews: j ? (j.reviews?.length ?? 0) : 0 }; });
ok("the copy kept before the update holds everything", copy.info && copy.cards === before.cards && copy.reviews === before.reviews, copy);
for (const t of ["Library", "Read", "Progress", "Settings", "Today"]) { await a.p.click(`nav.tabs button:has-text("${t}")`); await a.p.waitForTimeout(350); }
const door = await a.p.textContent(".door >> nth=1").catch(() => ""); ok("the story picks up where 1.12 left it", /Kapitel 0[1-4]/.test(door) && /line \d+ of 48/.test(door), door);
await a.p.evaluate(() => window.yuzu.saveSettings({ newPerDay: 999 })); await a.p.waitForTimeout(200);
await a.p.evaluate(() => window.dispatchEvent(new CustomEvent("yuzu-study"))); await a.p.waitForSelector(".study"); const st = a.p.locator(".study .btn.primary.block"); if (await st.count()) await st.first().click(); await a.p.waitForTimeout(400);
for (let i = 0; i < 6; i++) { const cc = a.p.locator(".chapter-card"); if (await cc.count()) await cc.tap().catch(() => {}); await a.p.keyboard.press("Space"); await a.p.waitForTimeout(120); await a.p.keyboard.press("3"); await a.p.waitForTimeout(250); const rw = a.p.locator(".reward-card button"); if (await rw.count()) await rw.tap(); }
const more = await a.p.evaluate(() => window.yuzu.reviews.length); ok("studying carries on in 1.13", more >= before.reviews + 5, `${before.reviews} -> ${more}`);
ok("no errors after the update", a.errs.length === 0, a.errs.slice(0, 3).join(" | ")); await a.ctx.close();
// and back: the saved copy restores into a fresh 1.13
const bad = results.filter((r) => !r[1]); for (const r of results) if (!r[1]) console.log("FAIL", r[0], "::", String(r[2]).slice(0, 500)); console.log(`${results.length - bad.length}/${results.length} passed`); server.kill(); process.exit(bad.length ? 1 : 0);
