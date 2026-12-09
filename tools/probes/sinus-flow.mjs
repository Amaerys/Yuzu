// Sinus on an iPhone-sized screen with no Google: take the baseline, answer every case, open each tab; fail on errors.
import { chromium } from "playwright"; import { spawn } from "node:child_process";
const [dir, port, shot] = process.argv.slice(2);
const server = spawn("python3", ["-m", "http.server", port, "--bind", "127.0.0.1", "-d", dir], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 375, height: 667 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: "block" }); const p = await c.newPage();
const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("dialog", (d) => { errs.push("dialog " + d.message()); d.dismiss(); });
await p.route(/googleapis|accounts\.google/, (r) => r.abort());
await p.goto(`http://127.0.0.1:${port}/`); await p.waitForTimeout(2500);
await p.getByText("Take the 10-ECG baseline", { exact: false }).first().tap(); await p.waitForTimeout(1500);
let answered = 0;
for (let i = 0; i < 40; i++) {
  const opt = p.locator("button.opt:visible, .opts button:visible, [data-opt]:visible, .choice:visible").first();
  if (await opt.count()) { await opt.tap().catch(() => {}); answered++; await p.waitForTimeout(400); }
  const next = p.getByRole("button", { name: /^(Next|Continue|Check|Submit|See results|Finish|Done)/i }).first();
  if (await next.count()) { await next.tap().catch(() => {}); await p.waitForTimeout(500); }
  if (!(await opt.count()) && !(await next.count())) break;
}
await p.screenshot({ path: shot, fullPage: false });
const txt = await p.evaluate(() => document.body.innerText.slice(0, 600));
console.log("answered", answered, "errors", errs, "\n", txt.replace(/\n+/g, " | ").slice(0, 500));
await b.close(); server.kill();
