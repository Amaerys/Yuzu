import { whenIdle } from "./lib/busywork";
import { logError } from "./lib/errlog";
import { setHiddenFields } from "./lib/render";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App";
import { store } from "./lib/store";
import * as db from "./lib/db";
import * as fsrs from "./scheduler/fsrs";

import { applyTheme } from "./ui/sfx";
import { claimTab } from "./lib/tabs";
import { takeSignInReturn } from "./lib/google";
import { startFitWindow } from "./lib/fitwindow";
import { startLogoPlay } from "./lib/logoplay.js";
import { markSolo, soloClass } from "./ui/solo";
// Back from Google's sign-in page: keep the token and wipe it from the address before anything is drawn or logged.
store.signInReturn = takeSignInReturn();
// Another tab took over: this copy stops (it reloads into the "open elsewhere" screen, so nothing stale can be written).
const lost = () => { store.handedOff(); };
// Ask the browser to keep Yuzu's storage: without it, a phone short of space may clear the cards of anyone who studies
// without Google sync (friends using Yuzu on their own phone). Chrome grants it to installed apps; asking again is harmless.
const keepStorage = () => { try { void navigator.storage?.persist?.().catch(() => {}); } catch { /* fine */ } };
const start = () => store.load().then(() => { keepStorage(); applyTheme(store.settings.theme); setHiddenFields(store.settings.hiddenFields ?? []); return markSolo(); }).catch(() => { /* shown by the recovery screen */ });
store.startAfterTakeover = start; store.lostTab = lost;
claimTab(lost).then((r) => { if (r === "mine") start(); else store.setTabBusy(true); });
try { document.documentElement.dataset.effects = localStorage.getItem("yuzu-effects") === "off" ? "off" : "on"; } catch { /* fine */ }
let quickThemed = false; // 2.18: a session may open on the ready cards before the library is in: the theme and the hidden fields are set for it
store.subscribe(() => { if (!store.loaded && store.quick && !quickThemed) { quickThemed = true; applyTheme(store.settings.theme); setHiddenFields(store.settings.hiddenFields ?? []); }
  if (store.loaded) soloClass(); if (store.loaded) setHiddenFields(store.settings.hiddenFields ?? []); if (store.loaded && document.documentElement.dataset.theme !== store.settings.theme) applyTheme(store.settings.theme); });
createRoot(document.getElementById("root")!).render(<App />);
(window as any).yuzu = store; (store as any)._db = db; (store as any)._fsrs = fsrs; // for debugging from the console and the tests

// Last-resort reporting: anything uncaught is remembered for Settings → Diagnostics.
const remember = (where: string, e: unknown) => {
  const message = (e as any)?.message ?? String(e);
  import("./lib/db").then((db) => db.setMeta("lastError", { at: Date.now(), where, message }).catch(() => {})).catch(() => {});
  logError(where, e);
  if (!/ResizeObserver loop|Script error\.?$/.test(message)) store.noteError(where, e).catch(() => {}); // counted for the weekly packet (Settings → Weekly review)
};
window.addEventListener("error", (e) => remember("error", e.error ?? e.message));
window.addEventListener("unhandledrejection", (e) => remember("promise", e.reason));

// 2.10.1: the start page counts its tries when its own files do not arrive. Half a minute of running without a miss starts the count again.
setTimeout(() => { try { if (!(window as any).yuzuMiss) sessionStorage.removeItem("yuzu-retry"); } catch { /* private mode */ } }, 30000);
startFitWindow(); // 2.4.1: a window bigger than its screen (Steam Deck Gaming Mode) is fitted, or made full screen on the next press
let askedUpdate = false; // this page's own Update button was pressed
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", async () => {
    try {
      const reg = await navigator.serviceWorker.register("./sw.js");
      const notify = () => {
        const w = reg.waiting;
        if (!w) return;
        window.dispatchEvent(new CustomEvent("yuzu:update", { detail: () => { askedUpdate = true; w.postMessage({ type: "SKIP_WAITING" }); } }));
      };
      if (reg.waiting) notify();
      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        nw?.addEventListener("statechange", () => { if (nw.state === "installed" && navigator.serviceWorker.controller) notify(); });
      });
      // Reload only when an *update* takes over, never on the very first install (that would reload the page
      // under the user while they are importing, and lose the import).
      const hadController = !!navigator.serviceWorker.controller;
      let reloading = false;
      // (an import or other long job still running waits: the reload comes once it ends; 2.1: so does the last answer's save,
      // and a page opened with a hard reload, which has no controller, still reloads when its own Update button was pressed)
      navigator.serviceWorker.addEventListener("controllerchange", () => { if ((hadController || askedUpdate) && !reloading) { reloading = true; whenIdle(() => { void Promise.resolve(store.flushWrites()).catch(() => {}).then(() => location.reload()); }); } });
      // 2.1: a window left open for days never looked for a new version. Look when it comes back into view, at most once an hour.
      let lookedAt = Date.now();
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && Date.now() - lookedAt > 3600000) { lookedAt = Date.now(); reg.update().catch(() => {}); } });
    } catch (e) { console.warn("sw", e); }
  });
}

// App-icon badge (Badging API, where the system supports it): how many cards are due right now.
function updateBadge() {
  const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  if (!store.loaded || !nav.setAppBadge) return;
  const now = Date.now(); let n = 0; for (const c of store.cards.values()) if (!c.suspended && c.state !== "new" && c.due <= now) n++;
  (n ? nav.setAppBadge(n) : nav.clearAppBadge?.())?.catch(() => {});
}
setInterval(updateBadge, 5 * 60000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") updateBadge(); });
// The logo plays its act; the name stands only on Today, so it goes to the top of the page.
startLogoPlay({ home: () => {}, atHome: () => true });
