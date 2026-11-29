import { chromium } from "playwright"; import { spawn } from "node:child_process";
const dir = process.argv[2]; const port = 4189;
const server = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 800));
const ctx = await chromium.launchPersistentContext(dir, { serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
const page = ctx.pages()[0] ?? await ctx.newPage(); await (await ctx.newCDPSession(page)).send("Network.setCacheDisabled", { cacheDisabled: true });
await page.goto(`http://127.0.0.1:${port}/`); await page.waitForFunction(() => (window as any).yuzu?.loaded, null, { timeout: 120000 }); await page.waitForTimeout(1500);
for (let i = 0; i < 3; i++) {
  const t = await page.evaluate(async () => { const t0 = performance.now(); (document.querySelector("nav.tabs") as HTMLElement).querySelectorAll("button,a").forEach((b) => { if (/Library/.test((b as HTMLElement).innerText)) (b as HTMLElement).click(); }); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))); return performance.now() - t0; });
  const pure = await page.evaluate(() => { const y = (window as any).yuzu; const t0 = performance.now(); y.tree(); const a = performance.now() - t0; const t1 = performance.now(); y.tree("systems"); return [a, performance.now() - t1]; });
  console.log("library paint", Math.round(t), "ms; tree()", pure.map(Math.round));
  await page.click("nav.tabs >> text=Today"); await page.waitForTimeout(500);
}
await page.click("nav.tabs >> text=Library"); await page.waitForTimeout(500);
const cdp = await ctx.newCDPSession(page); await cdp.send("Profiler.enable"); await page.click("nav.tabs >> text=Today"); await page.waitForTimeout(400); await cdp.send("Profiler.start");
await page.click("nav.tabs >> text=Library"); await page.waitForTimeout(400); const { profile } = await cdp.send("Profiler.stop") as any;
const self = new Map<string, number>(); const dt = profile.timeDeltas; const byId = new Map(profile.nodes.map((n: any) => [n.id, n]));
profile.samples.forEach((id: number, i: number) => { const n: any = byId.get(id); const k = `${n.callFrame.functionName || "(anon)"}:${n.callFrame.lineNumber}:${n.callFrame.columnNumber}:${n.callFrame.url.split("/").pop()}`; self.set(k, (self.get(k) ?? 0) + (dt[i] ?? 0) / 1000); });
console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => `${Math.round(v)}ms ${k}`).join("\n"));
await ctx.close(); server.kill();
