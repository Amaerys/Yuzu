// Seconds spent in the reader per day (this device); Today and Progress show the minutes. (2.6: in a file of its own, shared by every reading view.)
import { useEffect, type RefObject } from "react";
export const today = () => new Date().toISOString().slice(0, 10);
export function addReading(sec: number) { try { const all = JSON.parse(localStorage.getItem("yuzu-reader-time") || "{}"); const d = today(); all[d] = (all[d] ?? 0) + sec; const keep = Object.keys(all).sort().slice(-60); localStorage.setItem("yuzu-reader-time", JSON.stringify(Object.fromEntries(keep.map((k) => [k, all[k]])))); } catch { /* not counted */ } }
/** Count the time while a text is open and used: the last touch, key, turn or spoken line is less than 90 seconds ago. */
export function useReadingTime(root: RefObject<HTMLElement | null>, alive: RefObject<number>) {
  useEffect(() => {
    const el = root.current; const touch = () => { alive.current = Date.now(); }; touch();
    const tick = setInterval(() => { if (document.visibilityState === "visible" && Date.now() - alive.current < 90_000) addReading(15); }, 15_000);
    el?.addEventListener("scroll", touch, { passive: true, capture: true }); el?.addEventListener("pointerdown", touch, { passive: true }); window.addEventListener("keydown", touch, true); window.addEventListener("yuzu-read", touch);
    return () => { clearInterval(tick); el?.removeEventListener("scroll", touch, true); el?.removeEventListener("pointerdown", touch); window.removeEventListener("keydown", touch, true); window.removeEventListener("yuzu-read", touch); };
  }, []);
}
