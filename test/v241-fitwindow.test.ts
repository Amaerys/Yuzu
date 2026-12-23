// 2.4.1: a window bigger than its screen (Steam Deck Gaming Mode) is fitted, or made full screen on the next press.
import { test } from "node:test";
import assert from "node:assert/strict";
import { oversize, shrink, desktopLinux, handheld, startFitWindow, FIT_TIP, FIT_STUCK } from "../src/lib/fitwindow";
import { smallScreen } from "../src/ui/sfx";

const DECK = { width: 1280, height: 800, availWidth: 1280, availHeight: 800 };
const UA_DECK = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

test("a window is too big only from 4% over its screen", () => {
  assert.equal(oversize({ outerWidth: 1280, outerHeight: 800, screen: DECK }), false);
  assert.equal(oversize({ outerWidth: 1290, outerHeight: 820, screen: DECK }), false); // borders and shadows
  assert.equal(oversize({ outerWidth: 1280, outerHeight: 1396, screen: DECK }), true); // half of a 2560 x 1440 monitor
  assert.equal(oversize({ outerWidth: 2560, outerHeight: 1400, screen: DECK }), true);
  assert.equal(oversize({ outerWidth: 0, outerHeight: 0, screen: DECK }), false);
  assert.equal(oversize({ outerWidth: 900, outerHeight: 700, screen: { width: 0, height: 0 } }), false);
});
test("the shrink is what makes the photo: a 1280 x 1396 window on the Deck is shown at 57%, 734 wide", () => {
  const k = shrink({ outerWidth: 1280, outerHeight: 1396, screen: DECK });
  assert.ok(Math.abs(k - 800 / 1396) < 1e-9); assert.equal(Math.round(1280 * k), 734);
  // a touch at 95% of the screen's height lands at 54% of the unshrunk window: the Update bar cannot be reached, More is hit
  assert.equal(Math.round((0.95 * 800) / 1396 * 100), 54);
  assert.equal(shrink({ outerWidth: 1000, outerHeight: 700, screen: DECK }), 1);
});
test("where each step may run", () => {
  assert.equal(desktopLinux(UA_DECK, "Linux x86_64"), true);
  assert.equal(desktopLinux("Mozilla/5.0 (Linux; Android 14; SM-S918B)", "Linux armv81"), false);
  assert.equal(desktopLinux("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)", "Linux x86_64"), false);
  assert.equal(desktopLinux("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Win32"), false);
  assert.equal(handheld("Mozilla/5.0 (Linux; Android 14; SM-S918B)"), true); assert.equal(handheld(UA_DECK), false);
});
test("the Deck's own screen keeps its own text size; a monitor, a phone and a HiDPI laptop do not", () => {
  assert.equal(smallScreen(1280, 800, 1, "Linux x86_64", UA_DECK), true);
  assert.equal(smallScreen(2560, 1440, 1, "Linux x86_64", UA_DECK), false);
  assert.equal(smallScreen(412, 915, 2.6, "Linux armv81", "Mozilla/5.0 (Linux; Android 14)"), false);
  assert.equal(smallScreen(1280, 800, 2, "Linux x86_64", UA_DECK), false);
  assert.equal(smallScreen(1280, 800, 1, "Win32", "Mozilla/5.0 (Windows NT 10.0)"), false);
});

// ---- a small stand-in for the browser window ---------------------------------------------------------------------------------
function fake(opts: { ua?: string; platform?: string; outer: [number, number]; resizeWorks?: boolean; fullWorks?: boolean | "stillBig" | "reject" }) {
  const timers: { at: number; f: () => void; id: number }[] = []; let now = 0, ids = 0;
  const listeners = new Map<string, Set<{ f: (e: any) => void; capture: boolean }>>();
  const on = (t: string, f: any, c?: any) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t)!.add({ f, capture: c === true || !!c?.capture }); };
  const off = (t: string, f: any) => { for (const l of listeners.get(t) ?? []) if (l.f === f) listeners.get(t)!.delete(l); };
  const fire = (t: string, e: any = {}) => { const ev = { type: t, isTrusted: true, stopped: false, prevented: false, stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; }, ...e }; for (const l of [...(listeners.get(t) ?? [])]) l.f(ev); return ev; };
  const body: any = { children: [] as any[], appendChild(el: any) { this.children.push(el); el.parent = this; } };
  const mk = () => { const el: any = { attrs: {} as Record<string, string>, children: [] as any[], textContent: "", setAttribute(k: string, v: string) { this.attrs[k] = v; }, appendChild(c: any) { this.children.push(c); }, addEventListener() {}, remove() { const i = body.children.indexOf(this); if (i >= 0) body.children.splice(i, 1); } }; return el; };
  const calls = { resizeTo: [] as number[][], moveTo: [] as number[][], full: 0 };
  const doc: any = { readyState: "complete", body, fullscreenElement: null, createElement: mk, addEventListener: on, removeEventListener: off,
    documentElement: { requestFullscreen() { calls.full++; if (opts.fullWorks === "reject" || !opts.fullWorks) return Promise.reject(new Error("no")); doc.fullscreenElement = doc.documentElement; if (opts.fullWorks !== "stillBig") { w.outerWidth = 1280; w.outerHeight = 800; } return Promise.resolve(); } } };
  const w: any = { outerWidth: opts.outer[0], outerHeight: opts.outer[1], screen: { ...DECK, addEventListener() {} }, document: doc,
    navigator: { userAgent: opts.ua ?? UA_DECK, platform: opts.platform ?? "Linux x86_64" },
    addEventListener: on, removeEventListener: off,
    setTimeout(f: () => void, ms: number) { timers.push({ at: now + ms, f, id: ++ids }); return ids; }, clearTimeout(id: number) { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
    moveTo(x: number, y: number) { calls.moveTo.push([x, y]); }, resizeTo(x: number, y: number) { calls.resizeTo.push([x, y]); if (opts.resizeWorks) { w.outerWidth = x; w.outerHeight = y; } } };
  const tick = () => new Promise<void>((r) => setImmediate(r));
  const run = async (ms: number) => { const end = now + ms; await tick(); for (;;) { timers.sort((a, b) => a.at - b.at); const t = timers[0]; if (!t || t.at > end) break; timers.shift(); now = t.at; t.f(); await tick(); } now = end; await tick(); };
  const bar = () => body.children.find((c: any) => c.attrs["data-testid"] === "fit-window");
  return { w, calls, fire, run, bar, doc };
}

test("a window that fits is left alone: no resize, no bar, presses pass", async () => {
  const f = fake({ outer: [1280, 800] }); startFitWindow(f.w); await f.run(2000);
  assert.equal(f.calls.resizeTo.length, 0); assert.equal(f.bar(), undefined);
  assert.equal(f.fire("click").stopped, false);
});
test("an installed app's window is resized to the screen with no press, and nothing else shows", async () => {
  const f = fake({ outer: [1280, 1396], resizeWorks: true }); startFitWindow(f.w); await f.run(2000);
  assert.deepEqual(f.calls.resizeTo, [[1280, 800]]); assert.deepEqual(f.calls.moveTo, [[0, 0]]);
  assert.equal(f.bar(), undefined); assert.equal(f.calls.full, 0); assert.equal(f.fire("click").stopped, false);
});
test("when the resize is not taken, the next tap goes full screen and is not passed on to the shrunk page", async () => {
  const f = fake({ outer: [1280, 1396], fullWorks: true }); startFitWindow(f.w); await f.run(1000);
  assert.equal(f.bar()?.textContent, FIT_TIP);
  assert.match(f.bar().attrs.style, /font:700 35px/); // 20 px on the glass at a 57% shrink
  const up = f.fire("pointerup"); assert.equal(up.stopped, true); assert.equal(f.calls.full, 1);
  await f.run(1500);
  assert.equal(f.bar(), undefined, "fits now: the bar is gone");
  assert.equal(f.fire("click").stopped, false, "and presses pass again");
});
test("a controller's made-up key press is not swallowed and does not ask for full screen (the browser would refuse it)", async () => {
  const f = fake({ outer: [1280, 1396], fullWorks: true }); startFitWindow(f.w); await f.run(1000);
  const ev = f.fire("keydown", { isTrusted: false, key: " " }); assert.equal(ev.stopped, false); assert.equal(f.calls.full, 0);
  assert.equal(f.fire("keydown", { key: "Shift" }).stopped, false); // a modifier alone is no press
});
test("full screen that leaves the window too big, or is refused three times over, ends in the plain advice and stops swallowing", async () => {
  const a = fake({ outer: [1280, 1396], fullWorks: "stillBig" }); startFitWindow(a.w); await a.run(1000);
  a.fire("pointerup"); await a.run(1500);
  assert.match(a.bar().textContent, /could not be fitted/); assert.equal(a.fire("click").stopped, false);
  const b = fake({ outer: [1280, 1396], fullWorks: "reject" }); startFitWindow(b.w); await b.run(1000);
  for (let i = 0; i < 6; i++) { b.fire("pointerup"); await b.run(50); }
  assert.ok(b.bar().textContent.startsWith(FIT_STUCK)); assert.equal(b.fire("click").stopped, false);
});
test("coming back from a monitor: the window grows again while open, and is fitted again", async () => {
  const f = fake({ outer: [1280, 800], resizeWorks: true }); startFitWindow(f.w); await f.run(1000);
  f.w.outerWidth = 2560; f.w.outerHeight = 1400; f.fire("resize"); await f.run(1500);
  assert.deepEqual(f.calls.resizeTo.at(-1), [1280, 800]); assert.equal(f.bar(), undefined);
});
test("off Linux only the gentle resize is tried; on a phone nothing at all", async () => {
  const win = fake({ outer: [3000, 1200], ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", platform: "Win32" }); startFitWindow(win.w); await win.run(2000);
  assert.equal(win.calls.resizeTo.length, 1); assert.equal(win.bar(), undefined); assert.equal(win.fire("click").stopped, false);
  const ph = fake({ outer: [3000, 1200], ua: "Mozilla/5.0 (Linux; Android 14; SM-S918B)", platform: "Linux armv81" }); startFitWindow(ph.w); await ph.run(2000);
  assert.equal(ph.calls.resizeTo.length, 0); assert.equal(ph.bar(), undefined);
});
