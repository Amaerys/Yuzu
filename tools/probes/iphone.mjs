// iPhone-sized beta probe (Chromium emulating iPhone, no Google): every reachable screen, overflow, tiny targets,
// inputs that make Safari zoom (<16px), fixed bars without safe-area padding, a random-tap sweep, JS errors.
import { chromium } from "playwright"; import { spawn } from "node:child_process"; import fs from "node:fs";
const [dir, name, port, out, tapsArg] = process.argv.slice(2); const taps = Number(tapsArg ?? 150);
fs.mkdirSync(out, { recursive: true });
const server = spawn("python3", ["-m", "http.server", port, "--bind", "127.0.0.1", "-d", dir], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const browser = await chromium.launch(); const report = { app: name, errors: [], screens: [], issues: {} };
const add = (k, v) => { (report.issues[k] ??= new Set()).add(v); };
for (const [label, w, h] of [["iphone15", 393, 852], ["iphoneSE", 375, 667]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: UA, timezoneId: "Asia/Riyadh", locale: "en-GB", serviceWorkers: "block" });
  await ctx.addInitScript("window.__name = (f) => f");
  const page = await ctx.newPage();
  page.on("pageerror", (e) => report.errors.push(`${label} pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|ERR_|favicon|net::/.test(m.text())) report.errors.push(`${label} console: ${m.text().slice(0, 200)}`); });
  page.on("dialog", (d) => { report.errors.push(`${label} dialog: ${d.message().slice(0, 100)}`); d.dismiss().catch(() => {}); });
  await page.route(/googleapis|accounts\.google|gstatic/, (r) => r.abort());
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" }); await page.waitForTimeout(2500);
  const audit = async (where) => {
    const r = await page.evaluate(() => {
      const vw = innerWidth, o = { overflow: [], tiny: [], zoomInputs: [], text: [], fixedNoSafe: [] };
      if (document.documentElement.scrollWidth > vw + 1) o.overflow.push(`page ${document.documentElement.scrollWidth}px`);
      const vis = (e) => { const b = e.getBoundingClientRect(); const s = getComputedStyle(e); return b.width > 0 && b.height > 0 && s.visibility !== "hidden" && s.display !== "none" && b.bottom > 0 && b.top < innerHeight * 3; };
      const lab = (e) => (e.getAttribute("aria-label") || e.textContent || e.className || e.tagName).toString().trim().replace(/\s+/g, " ").slice(0, 40);
      for (const e of document.querySelectorAll("body *")) {
        if (!vis(e)) continue; const b = e.getBoundingClientRect();
        if (b.right > vw + 2 && getComputedStyle(e).position !== "fixed") { let p = e.parentElement, clipped = false; while (p) { const ov = getComputedStyle(p).overflowX; if (ov === "auto" || ov === "scroll" || ov === "hidden") { clipped = true; break; } p = p.parentElement; } if (!clipped) o.overflow.push(lab(e)); }
      }
      for (const e of document.querySelectorAll("button, a[href], [role=button], [role=tab], input[type=checkbox], input[type=radio], select, summary")) { if (!vis(e)) continue; const b = e.getBoundingClientRect(); if ((b.width < 30 || b.height < 30) && !e.closest("[aria-hidden=true]")) o.tiny.push(`${lab(e)} ${Math.round(b.width)}x${Math.round(b.height)}`); }
      for (const e of document.querySelectorAll("input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=color]), textarea, select")) { if (!vis(e)) continue; const fs = parseFloat(getComputedStyle(e).fontSize); if (fs < 16) o.zoomInputs.push(`${e.getAttribute("aria-label") || e.name || e.placeholder || e.id || e.type} ${fs}px`); }
      const t = document.body.innerText; for (const bad of ["undefined", "NaN", "[object Object]", "null "]) if (t.includes(bad)) o.text.push(bad);
      for (const e of document.querySelectorAll("body *")) { const s = getComputedStyle(e); if (s.position !== "fixed" || !vis(e)) continue; const b = e.getBoundingClientRect(); if (b.bottom >= innerHeight - 2 && b.height < 200 && parseFloat(s.paddingBottom) < 1 && parseFloat(s.bottom) < 1) o.fixedNoSafe.push(lab(e)); }
      return o;
    });
    for (const [k, list] of Object.entries(r)) for (const v of list.slice(0, 12)) add(k, `${label}/${where}: ${v}`);
  };
  await audit("start"); await page.screenshot({ path: `${out}/${label}-start.png` });
  // screens: tabs / nav buttons
  const navs = await page.evaluate(() => { const els = [...document.querySelectorAll("nav button, nav a, [role=tablist] [role=tab], .tabs button, .tabbar button, .bottom-nav button, footer nav button")]; return els.filter((e) => e.getBoundingClientRect().width > 0).map((e, i) => { e.setAttribute("data-probe-nav", String(i)); return (e.getAttribute("aria-label") || e.textContent || "").trim().replace(/\s+/g, " ").slice(0, 24) || `#${i}`; }); });
  for (const [i, n] of navs.entries()) {
    try { await page.locator(`[data-probe-nav="${i}"]`).click({ timeout: 3000 }); await page.waitForTimeout(700); await audit(n); report.screens.push(`${label}:${n}`); await page.screenshot({ path: `${out}/${label}-${String(i).padStart(2, "0")}-${n.replace(/[^\w]+/g, "_").slice(0, 20)}.png`, fullPage: label === "iphone15" }); } catch (e) { add("navFail", `${label}: ${n}`); }
  }
  if (label === "iphone15") {
    // random taps (seeded)
    let s = 7; const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let k = 0; k < taps; k++) {
      const n = await page.evaluate(() => { const els = [...document.querySelectorAll("button:not([disabled]), [role=button], summary, a[href^='#'], [role=tab], input[type=checkbox]")].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && b.top >= 0 && b.bottom <= innerHeight && !/delete|remove|erase|wipe|reset|sign|connect|google|drive|export|download|share|import|clear all|log out/i.test((e.textContent || "") + (e.getAttribute("aria-label") || "")); }); els.forEach((e, i) => e.setAttribute("data-probe-tap", String(i))); return els.length; });
      if (!n) { await page.keyboard.press("Escape"); continue; }
      const i = Math.floor(rnd() * n); try { await page.locator(`[data-probe-tap="${i}"]`).first().tap({ timeout: 1500 }); } catch { /* moved */ }
      await page.waitForTimeout(120); if (k % 25 === 24) { await audit(`tap${k}`); await page.keyboard.press("Escape").catch(() => {}); }
    }
    await page.screenshot({ path: `${out}/${label}-after-taps.png` });
  }
  await ctx.close();
}
await browser.close(); server.kill();
const issues = Object.fromEntries(Object.entries(report.issues).map(([k, v]) => [k, [...v]]));
fs.writeFileSync(`${out}/report.json`, JSON.stringify({ ...report, issues }, null, 1));
console.log(name, "errors:", report.errors.length, "screens:", report.screens.length, Object.entries(issues).map(([k, v]) => `${k}:${v.length}`).join(" "));
