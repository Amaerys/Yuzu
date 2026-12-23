// 2.9: your own Today. The parts between the goal at the top and "More" at the bottom can be put in your order, and any of
// them hidden. Kept on this device (a phone and a wide monitor want different pages). Nothing is lost by hiding: the part
// comes back with one tick, and "Back to the usual" restores the order Yuzu ships with.
import { useState } from "react";
import { Sheet } from "./kit";

export const TODAY_PARTS = ["doors", "levels", "rings", "countdowns", "tips", "pinned"] as const;
export type TodayPart = (typeof TODAY_PARTS)[number];
const NAMES: Record<TodayPart, string> = { doors: "Cards, Story, Read", levels: "Where you are in your levels", rings: "Today's rings", countdowns: "Exam countdowns", tips: "Tips for today", pinned: "Pinned decks" };
export interface TodayArr { order: TodayPart[]; hide: TodayPart[] }
const KEY = "yuzu-today-arr";
const usual = (): TodayArr => ({ order: [...TODAY_PARTS], hide: [] });
/** What is stored, made whole: every part once, unknown names dropped, new parts added at the end. */
export function cleanArr(x: unknown): TodayArr {
  const known = (v: unknown): v is TodayPart => typeof v === "string" && (TODAY_PARTS as readonly string[]).includes(v);
  const o = x && typeof x === "object" ? (x as Record<string, unknown>) : {}; const order: TodayPart[] = [];
  for (const v of Array.isArray(o.order) ? o.order : []) if (known(v) && !order.includes(v)) order.push(v);
  for (const p of TODAY_PARTS) if (!order.includes(p)) order.push(p);
  const hide: TodayPart[] = []; for (const v of Array.isArray(o.hide) ? o.hide : []) if (known(v) && !hide.includes(v)) hide.push(v);
  return { order, hide };
}
export function loadArr(): TodayArr { try { const raw = localStorage.getItem(KEY); return raw ? cleanArr(JSON.parse(raw)) : usual(); } catch { return usual(); } }
function saveArr(a: TodayArr) { try { localStorage.setItem(KEY, JSON.stringify(a)); } catch { /* this visit only */ } }

export function ArrangeToday({ value, onChange, onClose }: { value: TodayArr; onChange: (a: TodayArr) => void; onClose: () => void }) {
  const [a, setA] = useState(value);
  const set = (next: TodayArr) => { setA(next); saveArr(next); onChange(next); };
  const move = (i: number, d: -1 | 1) => { const j = i + d; if (j < 0 || j >= a.order.length) return; const order = [...a.order]; [order[i], order[j]] = [order[j], order[i]]; set({ ...a, order }); };
  const show = (p: TodayPart, on: boolean) => set({ ...a, hide: on ? a.hide.filter((x) => x !== p) : [...a.hide, p] });
  const changed = a.hide.length > 0 || a.order.some((p, i) => p !== TODAY_PARTS[i]);
  return (
    <Sheet title="Arrange Today" onClose={onClose} testId="today-arrange-sheet">
      <p className="small muted" style={{ marginTop: 0 }}>The goal stays on top and More at the bottom. Kept on this device.</p>
      <ol className="arr-list">{a.order.map((p, i) => { const on = !a.hide.includes(p); return (
        <li key={p} className={"arr-row" + (on ? "" : " off")} data-part={p}>
          <label className="row grow" style={{ margin: 0 }}><input type="checkbox" checked={on} onChange={(e) => show(p, e.target.checked)} aria-label={`Show ${NAMES[p]}`} /><span className="grow">{NAMES[p]}</span></label>
          <button type="button" className="btn arr-btn" disabled={i === 0} aria-label={`Move ${NAMES[p]} up`} onClick={() => move(i, -1)}>▲</button>
          <button type="button" className="btn arr-btn" disabled={i === a.order.length - 1} aria-label={`Move ${NAMES[p]} down`} onClick={() => move(i, 1)}>▼</button>
        </li>); })}</ol>
      <div className="row" style={{ marginTop: 12 }}><button className="btn primary grow" onClick={onClose}>Done</button>{changed && <button className="btn" data-testid="today-arrange-reset" onClick={() => set(usual())}>Back to the usual</button>}</div>
    </Sheet>
  );
}
