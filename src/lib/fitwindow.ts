// 2.4.1: a window that is bigger than its screen.
// In the Steam Deck's Gaming Mode nothing fits a window to the screen. An installed Yuzu that was last sized on a monitor opens
// at that size, the whole picture is shrunk until it fits (so the text is tiny and the wide layout shows), and a touch lands
// where the unshrunk window would be, so the lower part cannot be pressed at all. Two steps, the gentle one first:
//   1. ask for a window the size of the screen. An installed app's own window may do that with no press (a browser tab may not,
//      and there the call is simply ignored);
//   2. on Linux, if the window is still too big, the next tap, click or key makes Yuzu full screen, which is the screen's size.
//      That press is not passed on: while the picture is shrunk it would land on the wrong button.
// Nothing here runs on a phone or tablet, and nothing happens while the window fits.

export type FitEnv = { outerWidth: number; outerHeight: number; screen: { width: number; height: number; availWidth?: number; availHeight?: number; availLeft?: number; availTop?: number } };
/** A window counts as too big from 4% over the screen (window borders and shadows stay under that). */
export const OVER = 1.04;
export function oversize(e: FitEnv): boolean {
  const s = e.screen; if (!s || !(s.width > 0) || !(s.height > 0) || !(e.outerWidth > 0) || !(e.outerHeight > 0)) return false;
  return e.outerWidth > s.width * OVER || e.outerHeight > s.height * OVER;
}
/** How far the picture is shrunk to fit the screen (1: not at all). */
export function shrink(e: FitEnv): number { return oversize(e) ? Math.min(1, e.screen.width / e.outerWidth, e.screen.height / e.outerHeight) : 1; }
/** A Linux desktop (the Deck), not Android or ChromeOS: the only place where the full-screen step is taken. */
export function desktopLinux(ua: string, platform: string): boolean { return /Linux/i.test(platform || ua) && !/Android|CrOS/i.test(ua); }
export function handheld(ua: string): boolean { return /Android|iPhone|iPad|iPod/i.test(ua); }

export const FIT_TIP = "Yuzu's window is bigger than this screen. Tap anywhere, click or press a key to fit it.";
export const FIT_STUCK = "Yuzu's window is bigger than this screen and could not be fitted from here. Open Yuzu once in Desktop Mode on this screen, then close it.";
const PRESSES = ["pointerup", "touchend", "mousedown", "click", "keydown"] as const;

/** Start watching. Returns a function that stops it (for tests). */
export function startFitWindow(w: Window = window): () => void {
  const nav: any = (w as any).navigator ?? {}; const ua: string = nav.userAgent || "";
  if (!(w as any).screen || handheld(ua)) return () => {};
  const linux = desktopLinux(ua, nav.platform || ""); const doc = w.document;
  let asks = 0, armed = false, stuck = false, fails = 0, bar: HTMLElement | null = null, later = 0, stopped = false;
  const env = (): FitEnv => ({ outerWidth: w.outerWidth, outerHeight: w.outerHeight, screen: (w as any).screen });
  const full = () => !!doc.fullscreenElement;
  const show = (text: string, close: boolean) => {
    const k = 1 / shrink(env());
    if (!bar) { bar = doc.createElement("div"); bar.setAttribute("role", "status"); bar.setAttribute("data-testid", "fit-window"); (doc.body ?? doc.documentElement).appendChild(bar); }
    bar.textContent = text;
    bar.setAttribute("style", `position:fixed;left:0;top:0;right:0;z-index:2147483000;padding:${Math.round(14 * k)}px ${Math.round(18 * k)}px;font:700 ${Math.round(20 * k)}px/1.3 system-ui,sans-serif;background:#ff7a1a;color:#15120d;text-align:left;pointer-events:${close ? "auto" : "none"}`);
    if (close) { const x = doc.createElement("button"); x.textContent = "Close"; x.setAttribute("style", `margin-left:${Math.round(14 * k)}px;font:inherit;padding:${Math.round(4 * k)}px ${Math.round(12 * k)}px`); x.addEventListener("click", hide); bar.appendChild(x); }
  };
  const hide = () => { bar?.remove(); bar = null; };
  const disarm = () => { if (armed) { armed = false; for (const t of PRESSES) w.removeEventListener(t, press, true); } fails = 0; };
  const giveUp = () => { disarm(); stuck = true; show(FIT_STUCK, true); };
  const settle = () => { if (stopped) return; if (!oversize(env())) { disarm(); hide(); stuck = false; asks = 0; } else if (full()) giveUp(); };
  function press(ev: Event) {
    if (!armed || !ev.isTrusted) return;
    if (!oversize(env())) { settle(); return; }
    if (full()) { giveUp(); return; }
    if (ev.type === "keydown" && /^(Shift|Control|Alt|Meta|AltGraph|CapsLock)$/.test((ev as KeyboardEvent).key)) return;
    ev.stopPropagation(); if (ev.type === "click" || ev.type === "keydown" || ev.type === "touchend") ev.preventDefault();
    let p: Promise<void> | undefined;
    try { p = doc.documentElement.requestFullscreen?.({ navigationUI: "hide" }) as Promise<void> | undefined; } catch { p = undefined; }
    if (!p) { if (ev.type === "click" || ev.type === "keydown") giveUp(); return; }
    p.then(() => { w.setTimeout(settle, 700); }).catch(() => { if (++fails >= 6 && armed && !full()) giveUp(); }); // about three presses that the browser would not take
  }
  const arm = () => { if (armed || stuck) return; armed = true; fails = 0; for (const t of PRESSES) w.addEventListener(t, press, true); show(FIT_TIP, false); };
  const ask = () => {
    if (asks >= 4 || full()) return; asks++; const s: any = (w as any).screen;
    try { w.moveTo(s.availLeft ?? 0, s.availTop ?? 0); w.resizeTo(s.availWidth || s.width, s.availHeight || s.height); } catch { /* not allowed here: the next step covers it */ }
  };
  const check = () => {
    if (stopped) return;
    if (!oversize(env())) { settle(); return; }
    ask();
    w.setTimeout(() => { if (stopped) return; if (!oversize(env())) settle(); else if (full()) giveUp(); else if (linux) arm(); }, 450);
  };
  const soon = () => { w.clearTimeout(later); later = w.setTimeout(check, 200) as unknown as number; };
  w.addEventListener("resize", soon); doc.addEventListener("fullscreenchange", soon);
  try { (w as any).screen.addEventListener?.("change", soon); } catch { /* older browsers */ }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", check, { once: true }); else check();
  return () => { stopped = true; w.clearTimeout(later); disarm(); hide(); w.removeEventListener("resize", soon); doc.removeEventListener("fullscreenchange", soon); };
}
