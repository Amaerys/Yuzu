import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs";
const [file, out] = process.argv.slice(2); fs.mkdirSync(out, { recursive: true });
const cur = JSON.parse(fs.readFileSync(file, "utf8"));
const server = spawn("python3", ["-m", "http.server", "4340", "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: "block" }); const p = await c.newPage();
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
await p.goto("http://127.0.0.1:4340/"); await p.waitForFunction(() => window.yuzu?.loaded);
const msg = await p.evaluate(async (cur) => { const y = window.yuzu; await y.saveSettings({ newPerDay: 99, burySiblings: false });
  const m = await y.importCuration(cur);
  await y.importPack({ yuzu_pack: 1, id: "edits-preview", category: "Preview::Edits", cards: cur.edits.map((e, i) => ({ id: "e" + i, type: "basic", front: e.fields["0"], back: e.fields["1"] })) });
  return m + " | notes " + y.notes.size + " cards " + y.cards.size; }, cur);
console.log(msg);
await p.click("nav.tabs >> text=Library"); await p.click("nav.tabs >> text=Today"); await p.waitForTimeout(400);
await p.locator(".calm-hero .btn.primary").click(); await p.waitForTimeout(600);
for (let i = 0; i < 20; i++) {
  const show = p.getByRole("button", { name: /Show answer/i }).first(); if (!(await show.count())) break;
  await show.click(); await p.waitForTimeout(350); await p.screenshot({ path: `${out}/card-${String(i).padStart(2, "0")}.png` });
  const good = p.getByRole("button", { name: /^Good/i }).first(); if (await good.count()) await good.click(); else await p.keyboard.press("3"); await p.waitForTimeout(350);
}
console.log("errors", errs); await b.close(); server.kill();
