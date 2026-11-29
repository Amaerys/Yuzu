import { chromium } from "playwright"; import { spawn } from "node:child_process";
const [dir, out] = process.argv.slice(2); const port = 4189;
const server = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 800));
const ctx = await chromium.launchPersistentContext(dir, { serviceWorkers: "block", timezoneId: "Asia/Riyadh" });
const page = ctx.pages()[0] ?? await ctx.newPage(); await (await ctx.newCDPSession(page)).send("Network.clearBrowserCache"); const errs: string[] = []; page.on("pageerror", (e) => errs.push(e.message));
for (const [name, w, h] of [["phone", 412, 915], ["tablet", 800, 1280], ["desktop", 1440, 900]] as const) {
  await page.setViewportSize({ width: w, height: h }); await page.goto(`http://127.0.0.1:${port}/`); await page.waitForFunction(() => (window as any).yuzu?.loaded, null, { timeout: 120000 }); await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/calm-${name}.png`, fullPage: true });
  if (name === "phone") { await page.click("[data-testid=calm-more] summary"); await page.waitForTimeout(500); await page.screenshot({ path: `${out}/calm-phone-more.png`, fullPage: true }); await page.click("[data-testid=calm-more] summary"); }
}
console.log("errors", errs); await ctx.close(); server.kill();
