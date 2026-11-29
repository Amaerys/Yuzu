// The 1.9–1.10 features on a big collection: how long each takes, and whether anything throws.
import { chromium } from "playwright"; import { spawn } from "node:child_process";
const dir = process.argv[2]; const port = 4189;
const server = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1", "-d", "docs"], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 800));
const ctx = await chromium.launchPersistentContext(dir, { serviceWorkers: "block", viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
const page = ctx.pages()[0] ?? await ctx.newPage(); await (await ctx.newCDPSession(page)).send("Network.setCacheDisabled", { cacheDisabled: true });
await page.addInitScript("window.__name = (f) => f"); const errs: string[] = []; page.on("pageerror", (e) => errs.push(e.message));
await page.goto(`http://127.0.0.1:${port}/`); await page.waitForFunction(() => (window as any).yuzu?.loaded, null, { timeout: 120000 }); await page.waitForTimeout(1000);
const r = await page.evaluate(async () => {
  const y = (window as any).yuzu; const out: Record<string, any> = {}; const T = async (k: string, f: () => any) => { const t = performance.now(); try { const v = await f(); out[k] = [Math.round(performance.now() - t), typeof v === "object" ? JSON.stringify(v).slice(0, 80) : v]; } catch (e: any) { out[k] = ["THREW", e.message]; } };
  const all = [...y.notes.keys()]; const med = [...y.cards.values()].filter((c: any) => c.source.startsWith("Medicine")).map((c: any) => c.id);
  await T("findMatches 24k", () => y.findMatches(all, "troponin"));
  await T("findMatches regex", () => y.findMatches(all, "trop[a-z]+", { regex: true }));
  await T("practice weakest", () => y.practiceCards("Medicine", "weakest", 30).length);
  await T("practice random all", () => y.practiceCards("", "random", 30).length);
  await T("lineProgress story", () => y.lineProgress("German::Mephisto::Geschichte"));
  await T("lexicon", () => { y.warmLexicon(); return y.lexicon().size ?? Object.keys(y.lexicon()).length; });
  await T("queue all", () => y.queue("").length);
  await T("queue story", () => y.queue("German::Mephisto::Geschichte").length);
  await T("setDueDays 3000", () => y.setDueDays(med.slice(0, 3000), 3, 7));
  await T("undo bulk", () => y.undoBulkEdit?.());
  await T("hubStatus", () => !!y.hubStatus());
  await T("loopPacket", () => { const p = y.loopPacket(); return JSON.stringify(p).length; });
  await T("diagnose", () => y.diagnose().causes.length);
  return out;
});
console.log(JSON.stringify(r, null, 1));
// study the story deck: previous line shown, answer a few
await page.click("nav.tabs >> text=Library"); await page.waitForTimeout(800);
await page.evaluate(() => (window as any).yuzu.openOnToday?.("x")).catch(() => {});
console.log("errors", errs); await ctx.close(); server.kill();
