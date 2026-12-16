// What every play panel on a card shares (scenes, pictures, benches, drills): its keys come before the study screen's,
// and its taps stay inside it. Kept apart so a panel's chunk does not pull in another's.
import { useEffect, useRef } from "react";
/** Keys for a panel: taken before the study screen sees them (so 1–9 pick here and Space does not flip the card mid-scene). */
export function useKeys(active: boolean, handler: (e: KeyboardEvent) => boolean) {
  const ref = useRef(handler); ref.current = handler;
  useEffect(() => { if (!active) return; const h = (e: KeyboardEvent) => { if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector(".sheet-backdrop, [role=dialog]")) return; const t = e.target as HTMLElement | null; if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && (t as HTMLInputElement).type !== "range" && e.key !== "Enter") return; if (ref.current(e)) { e.preventDefault(); e.stopImmediatePropagation(); } };
    window.addEventListener("keydown", h, true); return () => window.removeEventListener("keydown", h, true); }, [active]);
}
/** Touches and clicks inside a panel stay inside it (no card flip, no swipe grade, no hold menu while dragging a slider). */
export const keepInside = { onClick: (e: React.SyntheticEvent) => e.stopPropagation(), onTouchStart: (e: React.SyntheticEvent) => e.stopPropagation(), onTouchMove: (e: React.SyntheticEvent) => e.stopPropagation(), onTouchEnd: (e: React.SyntheticEvent) => e.stopPropagation(), onPointerDown: (e: React.SyntheticEvent) => e.stopPropagation(), onContextMenu: (e: React.SyntheticEvent) => e.stopPropagation() };
