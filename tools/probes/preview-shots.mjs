// Screenshots of chosen cards (front and answer side). Usage: node tools/probes/preview-shots.mjs <cards.json> <outDir> [light]
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs";
const [file, out, mode] = process.argv.slice(2); fs.mkdirSync(out, { recursive: true }); const cards = JSON.parse(fs.readFileSync(file, "utf8"));
const server = spawn("python3", ["-m", "http.server", "4383", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, serviceWorkers: "block", colorScheme: mode === "light" ? "light" : "dark" });
const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
await p.goto("http://127.0.0.1:4383/"); await p.waitForFunction(() => window.yuzu && window.yuzu.notes, null, { timeout: 30000 }); await p.waitForSelector("nav.tabs"); await p.waitForTimeout(2500);
const msg = await p.evaluate(async (cards) => { const y = window.yuzu; await y.saveSettings({ newPerDay: 999, burySiblings: false, autoGrade: false }); return await y.importPack({ yuzu_pack: 1, id: "preview", category: "Preview", ordered: true, lang: "de-DE", cards }); }, cards);
console.log(String(msg).slice(0, 160));
await p.click('nav.tabs button:has-text("Library")'); await p.click('nav.tabs button:has-text("Today")'); await p.waitForTimeout(500); await p.locator(".calm-hero .btn.primary").click(); await p.waitForTimeout(800);
for (let i = 0; i < cards.length + 4; i++) { const n = String(i).padStart(2, "0");
  await p.screenshot({ path: `${out}/${n}-q.png` });
  const show = p.getByRole("button", { name: /Show answer/i }).first(); const opt = p.locator(".mcq-opt").first();
  if (await show.count()) await show.click(); else if (await opt.count()) await opt.click(); else { console.log("stop at", i); break; }
  await p.waitForTimeout(450); await p.screenshot({ path: `${out}/${n}-a.png`, fullPage: false });
  const good = p.getByRole("button", { name: /^Good/i }).first(); const next = p.getByRole("button", { name: /^Next/i }).first();
  if (await good.count()) await good.click(); else if (await next.count()) await next.click(); else await p.keyboard.press("3"); await p.waitForTimeout(350); }
console.log("errors", errs.length, errs.slice(0, 2)); await b.close(); server.kill();
