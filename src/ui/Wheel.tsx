// The quick action wheel (1.13): hold the card with a finger and up to six actions open around it. Slide to one and let
// go, or let go first and tap one. Everything on the wheel is also in the card menu (⋯), so nothing depends on it.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { buzz } from "./kit";

export interface WheelItem { key: string; label: string; icon?: ReactNode; danger?: boolean; run: () => void }

const R = 92; // px from the finger to an action

export function Wheel({ at, items, onClose }: { at: { x: number; y: number }; items: WheelItem[]; onClose: () => void }) {
  // Keep the whole ring on screen.
  const cx = Math.max(R + 50, Math.min(innerWidth - R - 50, at.x)); const cy = Math.max(R + 44, Math.min(innerHeight - R - 44, at.y));
  const n = items.length; const pos = items.map((_, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return { x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) }; });
  const [hot, setHot] = useState(-1); const hotRef = useRef(-1); const moved = useRef(false); const born = useRef(Date.now());
  const run = (i: number) => { onClose(); items[i]?.run(); };
  useEffect(() => {
    const pick = (x: number, y: number) => {
      if (Math.hypot(x - at.x, y - at.y) > 12) moved.current = true;
      let best = -1, bd = 56; pos.forEach((p, i) => { const d = Math.hypot(x - p.x, y - p.y); if (d < bd) { bd = d; best = i; } });
      if (best !== hotRef.current) { hotRef.current = best; setHot(best); if (best >= 0) buzz(6); }
    };
    const tm = (e: TouchEvent) => { const t = e.touches[0]; if (!t) return; if (e.cancelable) e.preventDefault(); pick(t.clientX, t.clientY); };
    const te = () => { if (hotRef.current >= 0) run(hotRef.current); else if (moved.current) onClose(); /* a still finger lifted: the wheel stays for a tap */ };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener("touchmove", tm, { passive: false }); window.addEventListener("touchend", te); window.addEventListener("touchcancel", onClose); window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("touchmove", tm); window.removeEventListener("touchend", te); window.removeEventListener("touchcancel", onClose); window.removeEventListener("keydown", key, true); };
  }, []);
  return (
    <div className="wheel" role="menu" aria-label="Quick actions" onClick={(e) => { if (e.target === e.currentTarget && Date.now() - born.current > 400) onClose(); }} onContextMenu={(e) => e.preventDefault()}>
      <span className="wheel-hub" style={{ left: cx, top: cy }} aria-hidden="true" />
      {items.map((it, i) => (
        <button key={it.key} role="menuitem" data-wheel={it.key} className={"wheel-item" + (hot === i ? " hot" : "") + (it.danger ? " danger" : "")} style={{ left: pos[i].x, top: pos[i].y }} onClick={() => run(i)}>
          {it.icon}<span>{it.label}</span>
        </button>
      ))}
    </div>
  );
}
