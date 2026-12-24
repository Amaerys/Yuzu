import { Art } from "./Art";
import { SyncPill } from "./SyncPill";
import { TodayBoard, Doors } from "./Story";
import { lastRead } from "../lib/story";
import { slipSummary } from "../lib/endings";
import { LevelStrips } from "./Levels";
import { StoryOffer } from "./StorySwitch";
import { store, type View, type ExamStatus } from "../lib/store";
import { LoopReviewSheet } from "./LoopReview";
import type { LoopReview } from "../lib/claudeloop";
import type { Card } from "../lib/model";
import { YuzuMark, IconPlay } from "./icons";
import { DAY } from "../scheduler/fsrs";
import { systemColor } from "./theme";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ArrangeToday, loadArr, type TodayArr, type TodayPart } from "./TodayArrange";
import { ActionSheet, DragHandle, HoldRow, PullToSync, useDragReorder, snackbar, type SheetItem } from "./kit";
import { Recap } from "./Recap";
import { CaptureSheet } from "./Capture";
import { PracticeSheet } from "./Practice";
import { DiagnoseSheet } from "./Diagnose";
import { NewerYuzuLine } from "./NewerYuzu";
import { CardEditor } from "./CardEditor";
import { sendImproveToClaude } from "./Improve";
import { InstallCard, mustInstall, saveBackup, solo } from "./solo";
import { bossPool, BOSS_SIZE, BOSS_PASS } from "./Boss";

/** A yuzu cut in half, drawn on a 30×30 pixel grid: 8 segments fill (yellow; orange while partly done) toward the daily goal. */
export function YuzuGoal({ value, max, size = 150, center, sub }: { value: number; max: number; size?: number; center?: string | number; sub?: string }) {
  const frac = Math.min(1, max ? value / max : 0);
  const cells = useMemo(() => {
    const N = 30, c = 15, segs = 8, filled = frac * segs, out: [number, number, string][] = [];
    const hole = center !== undefined ? 7.2 : 2.6;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const dx = x + 0.5 - c, dy = y + 0.5 - c, r = Math.hypot(dx, dy);
      if (r > 14.6) continue;
      let col: string;
      if (r > 13.6) col = "#3a2a07";                        // outline
      else if (r > 12.4) col = r > 13.1 ? "#c9971c" : "#f2d34b"; // rind
      else if (r > 11.4) col = "#fff3c2";                    // pith ring
      else if (r < hole) col = r > hole - 1 ? "#fff3c2" : "#1a1508"; // centre (dark hole for the number)
      else {
        let a = Math.atan2(dx, -dy); if (a < 0) a += Math.PI * 2; // 0 at the top, clockwise
        const seg = Math.floor(a / (Math.PI * 2 / segs));
        const edge = Math.min(a % (Math.PI * 2 / segs), Math.PI * 2 / segs - (a % (Math.PI * 2 / segs))) * r;
        if (edge < 0.55) col = "#fff3c2";                    // membrane between segments
        else { const f = Math.max(0, Math.min(1, filled - seg)); col = f >= 1 ? "#f2d34b" : f > 0 ? "#ff7a1a" : "#3b3220"; if (f >= 1 && (x + y) % 7 === 0) col = "#e0b52f"; }
      }
      out.push([x, y, col]);
    }
    return out;
  }, [frac, center !== undefined]);
  const label = String(center ?? `${Math.round(frac * 100)}%`);
  const fs = label.length > 4 ? 2.4 : 4; // in grid units; 4 units = 20 px at 150 px size, so each font pixel is 2×2 screen pixels
  return (
    <svg width={size} height={size} viewBox="0 0 30 30" className="ring" shapeRendering="crispEdges" aria-label={`${value} of ${max} reviews today`}>
      {cells.map(([x, y, c], i) => <rect key={i} x={x} y={y} width={1} height={1} fill={c} />)}
      <text x={15} y={sub ? 15.6 : 17} textAnchor="middle" fontSize={fs} fill="#f1e9d6" style={{ fontFamily: "var(--px)" }}>{label}</text>{/* the hole is always dark */}
      {sub && <text x={15} y={19.4} textAnchor="middle" fontSize={2} fill="#a99e86" style={{ fontFamily: "var(--px)" }}>{sub}</text>}
    </svg>
  );
}

/** A small number ring (the calm Today): the arc shows how far along, the number sits inside. */
export function MiniRing({ value, max, label, hint, testid }: { value: number; max: number; label: string; hint?: string; testid?: string }) {
  const f = Math.max(0, Math.min(1, max ? value / max : 0)), r = 15, C = 2 * Math.PI * r;
  return (<div className="mini-ring" data-hint={hint} data-testid={testid}>
    <svg viewBox="0 0 36 36" width="56" height="56" aria-hidden="true"><circle cx="18" cy="18" r={r} className="track" /><circle cx="18" cy="18" r={r} className="arc" strokeDasharray={`${(f * C).toFixed(2)} ${C.toFixed(2)}`} transform="rotate(-90 18 18)" /></svg>
    <b>{value > 9999 ? Math.round(value / 1000) + "k" : value.toLocaleString()}</b><span>{label}</span>
  </div>);
}
/** Where the next cards come from: one or two decks by name ("Cardiovascular and Neurology"); more than that, the deck
 *  they share ("Specialties · 18 decks"), or "All your decks · 5 decks" when they share none. */
export function nextFrom(q: { source: string }[]): string {
  const leaf = (p: string) => (p.split("::").pop() || p).replace(/^\d+\s*·\s*/, "");
  const n = new Map<string, number>(); for (const c of q) n.set(c.source, (n.get(c.source) ?? 0) + 1);
  const paths = [...n].sort((a, b) => b[1] - a[1]).map((x) => x[0]); if (!paths.length) return "";
  if (paths.length <= 2) return paths.map(leaf).join(" and ");
  let common = paths[0].split("::"); for (const p of paths) { const s = p.split("::"); let i = 0; while (i < common.length && s[i] === common[i]) i++; common = common.slice(0, i); }
  return `${common.length ? leaf(common.join("::")) : "All your decks"} · ${paths.length} decks`;
}

type OnStudy = (path: string, view?: View, extra?: { only?: "all" | "due" | "new"; preset?: import("../lib/model").Card[]; title?: string; minutes?: number; practice?: boolean }) => void;
type Filter = "flagged" | "improve" | "suspended" | "leech" | "overfilled";
export function Today({ onStudy, onInbox, onSearch, onBoss, onFilter, onTab, onBrowse }: { /** 2.8: open a deck in the Library (the deck menu) */ onBrowse?: (view: View, path: string) => void; onStudy: OnStudy; onInbox?: () => void; onSearch?: (q: string) => void; onBoss?: (path: string, view: View, name: string) => void; onFilter?: (f: Filter) => void; onTab?: (t: "today" | "library" | "progress" | "settings") => void }) {
  store.getVersion(); // redraws on display changes too (sync chip, a sheet to open), but the numbers below only on data changes
  const [tick, setTick] = useState(0);
  const key = `${store.getDataVersion()}:${store.dayStart()}:${tick}:${Math.floor(Date.now() / 300000)}`; // and every 5 min: learning cards fall due
  const [fresh, setFresh] = useState(0);
  const d = useMemo(() => derivedSoon(key, () => setFresh((x) => x + 1)), [key, fresh]);
  // A learning step (or a review) falling due later today: one timer to the soonest, so "ready" and Study wake up by themselves.
  useEffect(() => { if (!d.nextDue) return; const t = setTimeout(() => setTick((x) => x + 1), Math.min(2 ** 31 - 1, Math.max(250, d.nextDue - Date.now() + 500))); return () => clearTimeout(t); }, [d.nextDue, tick]);
  useEffect(() => { const on = () => { if (document.visibilityState === "visible") setTick((x) => x + 1); }; document.addEventListener("visibilitychange", on); return () => document.removeEventListener("visibilitychange", on); }, []);
  return <TodayView {...d} onStudy={onStudy} onInbox={onInbox} onSearch={onSearch} onBoss={onBoss} onFilter={onFilter} onTab={onTab} onBrowse={onBrowse} />;
}

// The boss pool walks the collection, so its size is kept a minute per system (it changes slowly: stability ≥ 7 days).
const bossCounts = new Map<string, { at: number; n: number }>();
function bossCount(name: string, now: number) { const c = bossCounts.get(name); if (c && Math.abs(now - c.at) < 60000) return c.n; const n = bossPool(name, "systems").length; bossCounts.set(name, { at: now, n }); return n; }
// Today's numbers survive leaving the screen (a study session, another tab): coming back with nothing changed costs nothing.
let lastDerived: { key: string; d: ReturnType<typeof derive> } | null = null;
/** 2.17: Today's last numbers, for the start screen (ui/App.tsx). Numbers only: nothing of a card is kept here. */
export interface TodayLast { at: number; ready: number; review: number; learning: number; fresh: number; done: number }
const TODAY_LAST = "yuzu-today-last";
export function saveTodayLast(v: TodayLast): void { try { localStorage.setItem(TODAY_LAST, JSON.stringify(v)); } catch { /* no storage: the start screen shows the bar alone */ } }
export function loadTodayLast(now = Date.now()): TodayLast | null {
  try {
    const v = JSON.parse(localStorage.getItem(TODAY_LAST) ?? "null"); if (!v || typeof v !== "object") return null;
    const n = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0 && x < 1e7;
    if (typeof v.at !== "number" || now - v.at < 0 || now - v.at > 7 * 86400e3) return null; // older than a week says nothing about today
    return n(v.ready) && n(v.review) && n(v.learning) && n(v.fresh) && n(v.done) ? { at: v.at, ready: v.ready, review: v.review, learning: v.learning, fresh: v.fresh, done: v.done } : null;
  } catch { return null; }
}
function derived(key: string) { if (lastDerived?.key !== key) lastDerived = { key, d: derive() }; return lastDerived.d; }
/** 2.16: with a large library the count takes a moment (one pass over every card). Today then shows the numbers it last had at
 *  once and counts again right after; `done` redraws with the new ones. A small library is counted on the spot, as before. */
export const DERIVE_LATER_FROM = 20000;
let deriveTimer: ReturnType<typeof setTimeout> | undefined;
function derivedSoon(key: string, done: () => void) {
  if (lastDerived?.key === key) return lastDerived.d;
  if (!lastDerived || store.cards.size < DERIVE_LATER_FROM) return derived(key);
  clearTimeout(deriveTimer); deriveTimer = setTimeout(() => { deriveTimer = undefined; lastDerived = { key, d: derive() }; done(); }, 40);
  return lastDerived.d;
}

function derive() {
  const pins = store.settings.pins.map((p) => {
    const cards = store.cardsIn(p.path, p.view); const now = Date.now();
    const name = p.view === "smart" ? (store.settings.smart.find((s) => s.id === p.path)?.name ?? "Smart deck") : (p.path.split("::").pop() || "All");
    let due = 0, learn = 0, fresh = 0; // the hero's words: due = reviews due now, learning = steps due now, unseen = never studied
    for (const c of cards) { if (c.suspended) continue; if (c.state === "new") fresh++; else if (c.due <= now) { if (c.state === "review") due++; else learn++; } }
    return { ...p, name, due, learn, fresh };
  });
  const tree = store.tree();
  const stats = store.stats();
  const queue = store.queue("");
  const counts = store.stateCounts();
  const now = Date.now();
  // Reviews falling due each of the next 7 days; cards already overdue are counted apart (a backlog would flatten the chart).
  const day0 = store.dayStart(now); const forecast = [0, 0, 0, 0, 0, 0, 0]; let overdue = 0;
  // Also: what is due right now (for "held back"), and the next card that falls due later today (learning steps above all).
  let reviewNow = 0, learnNow = 0, laterLearn = 0, laterReview = 0, nextDue = 0; const end = day0 + DAY;
  for (const c of store.cards.values()) {
    if (c.suspended || c.state === "new") continue;
    if (c.due <= now) { if (c.state === "review") reviewNow++; else learnNow++; }
    else if (c.due < end) { if (c.state === "review") laterReview++; else laterLearn++; if (!nextDue || c.due < nextDue) nextDue = c.due; }
    if (c.state !== "review") continue;
    if (c.due < day0) { overdue++; continue; }
    const d = Math.floor((c.due - day0) / DAY); if (d < 7) forecast[d]++;
  }
  const maxF = Math.max(1, ...forecast);
  const top = tree.children.filter((c) => c.due + c.newCount + c.learning > 0).sort((a, b) => b.due - a.due).slice(0, 6);
  const missed = store.missedToday(now); const weakest = store.weakestSystem(now);
  // A boss fight worth offering: a system with 10+ well-learned cards that has not been beaten in the last 14 days.
  const mastery = store.masteryBySystem(now);
  // "ready" is the boss's own pool (well-learned = in review with stability ≥ 7 days), so the tip says what the fight will hold.
  const bossReady = [...mastery].filter(([name, m]) => m.mastered + m.durable >= 10 && (now - (store.settings.bosses[`systems:${name}`]?.at ?? 0)) > 14 * DAY).sort((a, b) => (b[1].mastered + b[1].durable) - (a[1].mastered + a[1].durable)).slice(0, 3).map(([name]) => ({ name, ready: bossCount(name, now) })).find((b) => b.ready >= 10) ?? null;
  const newLeft = store.newUnlimited(now) ? Infinity : Math.max(0, store.settings.newPerDay - store.newCountedToday(now));
  // reviews the daily cap keeps out of today's session
  const capped = store.settings.maxReviewsPerDay > 0 && reviewNow > Math.max(0, store.settings.maxReviewsPerDay - stats.today);
  return { pins, tree, stats, queue, counts, now, day0, forecast, maxF, overdue, top, missed, weakest, bossReady, reviewNow, learnNow, laterLearn, laterReview, nextDue, newLeft, capped };
}

function TodayView({ pins, tree, stats, queue, counts, now, day0, forecast, maxF, overdue, top, missed, weakest, bossReady, reviewNow, learnNow, laterLearn, laterReview, nextDue, newLeft, capped, onStudy, onInbox, onSearch, onBoss, onFilter, onTab, onBrowse }: ReturnType<typeof derive> & { onStudy: OnStudy; onInbox?: () => void; onSearch?: (q: string) => void; onBoss?: (path: string, view: View, name: string) => void; onFilter?: (f: Filter) => void; onBrowse?: (view: View, path: string) => void; onTab?: (t: "today" | "library" | "progress" | "settings") => void }) {
  // the headline counts what the session holds, so its parts add up to the number in the ring
  const parts = { review: 0, learning: 0, fresh: 0 }; for (const c of queue) { if (c.state === "new") parts.fresh++; else if (c.state === "review") parts.review++; else parts.learning++; }
  const held = Math.max(0, reviewNow + learnNow - parts.review - parts.learning); // due now (reviews + learning steps) but not in the session
  // 2.17: these few numbers are kept on the device, so the next start can show them while a large library is still being read
  useEffect(() => { saveTodayLast({ at: Date.now(), ready: queue.length, review: parts.review, learning: parts.learning, fresh: parts.fresh, done: stats.today }); }, [queue.length, parts.review, parts.learning, parts.fresh, stats.today]);
  const [q, setQ] = useState("");
  const [sheet, setSheet] = useState<{ title: string; sub?: string; items: SheetItem[] } | null>(null);
  const [loop, setLoop] = useState<LoopReview | null>(null); const [recap, setRecap] = useState(false); const [capture, setCapture] = useState(false); const [work, setWork] = useState(false); const [quick, setQuick] = useState(false);
  useEffect(() => { if (store.takePendingOpen("capture")) setCapture(true); if (store.takePendingOpen("workload")) setWork(true); if (store.takePendingOpen("add")) setQuick(true); });
  const [, setWeb] = useState(0);
  const openGroup = (id: string) => { onTab?.("settings"); let n = 0; const go = () => { const el = document.getElementById(id) as HTMLDetailsElement | null; if (el) { el.open = true; el.scrollIntoView({ block: "start" }); } else if (n++ < 40) setTimeout(go, 80); }; setTimeout(go, 60); /* the first visit loads Settings itself, which can take longer than one look */ };
  const fromCitrus = (() => { try { return sessionStorage.getItem("yuzu-from") === "citrus"; } catch { return false; } })();
  const pinList = useRef<HTMLDivElement>(null);
  const { handle } = useDragReorder({ listRef: pinList, onMove: (a, b) => { const p = [...store.settings.pins]; const [x] = p.splice(a, 1); p.splice(b, 0, x); store.saveSettings({ pins: p }); } });
  const unpin = (path: string, view: View) => { const before = store.settings.pins; store.saveSettings({ pins: before.filter((x) => !(x.path === path && x.view === view)) }); snackbar("Unpinned", () => store.saveSettings({ pins: before })); };
  const deckSheet = (title: string, path: string, view: View, due: number, fresh: number, pinned: boolean, sub?: string) => { const today = Math.min(fresh, newLeft); setSheet({ title, sub, items: [
    { label: "Study", onClick: () => onStudy(path, view), disabled: due + today === 0 },
    { label: `Due and learning only (${due.toLocaleString()})`, onClick: () => onStudy(path, view, { only: "due" }), disabled: !due },
    { label: `New only (${today.toLocaleString()} today)`, onClick: () => onStudy(path, view, { only: "new" }), disabled: !today },
    ...(view === "systems" && onBoss ? [{ label: "Boss fight", onClick: () => onBoss(path, view, path.split("::").pop() || path) }] : []),
    pinned ? { label: "Move to top", onClick: () => { const p = store.settings.pins.filter((x) => !(x.path === path && x.view === view)); store.saveSettings({ pins: [{ path, view }, ...p] }); } } : { label: "Pin to Today", onClick: () => store.saveSettings({ pins: [...store.settings.pins, { path, view }] }) },
    ...(() => { const miss = view === "decks" ? store.practiceCards(path, "missed", 30, view) : []; return miss.length ? [{ label: `Practise today's misses (${miss.length})`, hint: "doesn't change the schedule", onClick: () => onStudy(path, view, { preset: miss, practice: true, title: "Practice · today's misses" }) }] : []; })(),
    ...(onBrowse ? [{ label: "Open in Library", onClick: () => onBrowse(view, path) }] : []),
    ...(pinned ? [{ label: "Unpin", danger: true, onClick: () => unpin(path, view) }] : []),
  ] }); };
  const goalDone = stats.today >= stats.goal && stats.goal > 0;
  const action = (<>{queue.length > 0 ? <button className="btn primary" style={{ marginTop: 14 }} onClick={() => onStudy("")}><IconPlay /> Study</button>
                : missed.length > 0 ? <button className="btn primary" style={{ marginTop: 14 }} onClick={() => onStudy("", "decks", { preset: missed, title: "Missed today" })}><IconPlay /> Redo misses ({missed.length})</button>
                : counts.review + counts.learning + counts.relearning > 0 ? <button className="btn primary" style={{ marginTop: 14 }} onClick={() => { const drill = store.drillQueue(30); if (drill.length) onStudy("", "decks", { preset: drill, title: "Mixed drill" }); else snackbar("Nothing to drill yet"); }}><IconPlay /> Mixed drill</button>
                : <button className="btn primary" style={{ marginTop: 14 }} disabled><IconPlay /> Study</button>}
                {newLeft <= 0 && store.newWaiting("") && <button className="btn" style={{ marginTop: 14, marginLeft: 8 }} data-testid="keep-going" data-hint="Keep going|Today's new-card limit is used up. This lifts every limit for the rest of today on this device." onClick={() => { store.keepGoing(); snackbar("No limit for the rest of today"); }}>Keep going</button>}</>);
  const week = (<><h2>Next 7 days</h2>
          <p className="small muted" style={{ margin: "-4px 0 8px" }}>Reviews falling due each day, so you see heavy days coming.{overdue > 0 ? (overdue > Math.max(1, stats.goal) || capped ? <> Plus <b style={{ color: "var(--orange)" }}>{overdue.toLocaleString()} overdue</b>: about <b>{Math.ceil(overdue / 7).toLocaleString()} extra a day</b> clears them in a week.</> : <> Plus <b style={{ color: "var(--orange)" }}>{overdue.toLocaleString()} overdue</b>, already in today's session.</>) : null}</p>
          <div className="card-box forecast" style={{ height: 108 }}>
            {forecast.map((n, i) => (
              <div key={i} className={i === 0 ? "today" : ""} data-hint={`${i === 0 ? "Today" : new Date(day0 + i * DAY + 12 * 3600e3).toLocaleDateString(undefined, { weekday: "long" })}|${n.toLocaleString()} review${n === 1 ? "" : "s"} fall due${i === 0 && overdue ? `, plus ${overdue.toLocaleString()} overdue` : ""}.`}>
                <span className="small muted num">{n.toLocaleString()}</span>
                <i style={{ height: Math.max(3, (n / maxF) * 44) }} />
                <span className="small muted">{i === 0 ? "today" : new Date(day0 + i * DAY + 12 * 3600e3).toLocaleDateString(undefined, { weekday: "short" })}</span>
              </div>
            ))}
          </div></>);
  const pinned = pins.length > 0 && (<><h2>Pinned</h2>
            <div ref={pinList}>
            {pins.map((p, i) => (
              <div key={p.view + p.path} data-drag-item className="row" style={{ gap: 0, alignItems: "stretch" }}>
                <HoldRow className="stack grow" style={{ "--spine": p.view === "systems" ? systemColor(p.name) : "var(--orange)", marginBottom: 8 } as any} onTap={() => onStudy(p.path, p.view)} onHold={() => deckSheet(p.name, p.path, p.view, p.due + p.learn, p.fresh, true)}>
                  <span className="name">{p.name}<div className="meta">{p.due.toLocaleString()} due{p.learn ? ` · ${p.learn.toLocaleString()} learning` : ""} · {p.fresh.toLocaleString()} unseen</div></span>
                  <span className="muted"><IconPlay /></span>
                </HoldRow>
                {pins.length > 1 && <DragHandle {...handle(i, p.name, pins.length)} />}
              </div>
            ))}</div></>);
  const cats = top.length > 0 && (<><h2>By category</h2>
            {top.map((c) => (
              <HoldRow key={c.path} className="stack" style={{ "--spine": "var(--yuzu)" } as any} onTap={() => onStudy(c.path)} onHold={() => deckSheet(c.name, c.path, "decks", c.due, c.newCount, store.settings.pins.some((x) => x.path === c.path && x.view === "decks"))}>
                <span className="name">{c.name}<div className="meta">{(c.reviewDue ?? 0).toLocaleString()} due{c.learningDue ? ` · ${c.learningDue.toLocaleString()} learning` : c.learning ? ` · ${c.learning.toLocaleString()} learning later` : ""} · {c.newCount.toLocaleString()} unseen</div></span>
                <span className="muted"><IconPlay /></span>
              </HoldRow>
            ))}</>);
  const search = onSearch && <form className="field" style={{ margin: "12px 0 0" }} onSubmit={(e) => { e.preventDefault(); if (q.trim()) onSearch(q.trim()); }}><input type="search" aria-label="Search all cards and tags" placeholder="Search all cards and tags" value={q} onChange={(e) => setQ(e.target.value)} /></form>;
  const calm = store.settings.todayLayout !== "full";
  const newDone = store.reviewedToday(now).newCards; const noLimit = store.newUnlimited(now);
  const mins = queue.length ? store.minutesFor(queue.length) : 0;
  const [moreOpen, setMoreOpen] = useState(() => { try { return localStorage.getItem("yuzu-calm-more") === "open"; } catch { return false; } });
  const [arr, setArr] = useState<TodayArr>(loadArr); const [arranging, setArranging] = useState(false);
  return (
    <div className="screen">
      <PullToSync enabled={store.syncConfigured()} onSync={() => store.sync()} />
      <TodayBoard week={forecast} overdue={overdue} onStudy={(root) => onStudy(store.playRoot(root) ?? root)} onRead={() => { const r = lastRead(); try { if (r) sessionStorage.setItem("yuzu-reader-open", r.id); } catch { /* fine */ } onTab?.("read" as any); }} />
      {sheet && <ActionSheet title={sheet.title} sub={sheet.sub} items={sheet.items} onClose={() => setSheet(null)} />}
      {capture && <CaptureSheet onClose={() => setCapture(false)} />}
      {work && <DiagnoseSheet onClose={() => setWork(false)} />}
      {quick && <CardEditor onClose={() => setQuick(false)} />}
      {loop && <LoopReviewSheet review={loop} onClose={() => setLoop(null)} />}
      {recap && <Recap initial={new Date().getDate() <= 7 ? "last-month" : "month"} onClose={() => setRecap(false)} />}
      <div className="brand">{fromCitrus && <a className="chip back-citrus" href={citrusHref()} aria-label="Back to Citrus" onClick={() => { try { sessionStorage.removeItem("yuzu-from"); sessionStorage.removeItem("yuzu-from-url"); } catch { /* fine */ } }}>← Citrus</a>}<button type="button" data-lp="logo" aria-label="Play the Yuzu logo"><YuzuMark size={32} /></button><h1><button type="button" data-lp="name" aria-label="Yuzu, home"><span>Yuzu</span></button></h1><div className="grow" /><button className="chip" aria-label="Quick add a card" onClick={() => setQuick(true)}>＋ Card</button><button className="chip" aria-label="Capture" onClick={() => setCapture(true)}>＋ Capture</button>{!solo() && <SyncPill />}
        {store.syncConfigured() && <button type="button" className={"chip sync-chip" + (store.syncStatus.state === "error" || (store.syncStatus.state !== "syncing" && store.syncWaitsForTap()) ? " warn" : " yuzu")} aria-label={`Sync: ${store.syncStatus.message || "ready"}. Press to sync now.`} data-hint={`Sync|${store.syncStatus.message || "Ready"}. Tap to sync now, or pull the page down.`} onClick={() => store.sync()}>{store.syncStatus.state === "syncing" ? "syncing…" : store.syncStatus.state === "error" ? "sync failed" : store.syncWaitsForTap() ? "tap to sync" : store.hasUnsynced() ? "unsynced" : "synced"}</button>}
      </div>
      <NewerYuzuLine where="today" />
      {store.inbox.length > 0 && onInbox && <button className="card-box row" style={{ width: "100%", textAlign: "left", marginBottom: 10, borderColor: "var(--yuzu)" }} onClick={onInbox}><span className="grow"><b>{store.inbox.length} new pack{store.inbox.length === 1 ? "" : "s"} from Claude</b><div className="small muted">Review the cards before they join your collection</div></span><span className="chip yuzu">Review</span></button>}
      {store.inbox.length === 0 && store.inboxBad.length > 0 && onInbox && <button className="card-box row" style={{ width: "100%", textAlign: "left", marginBottom: 10 }} onClick={onInbox}><span className="grow"><b>{store.inboxBad.length} file{store.inboxBad.length === 1 ? "" : "s"} in your inbox couldn't be read</b><div className="small muted">{store.inboxBad.map((f) => f.file).join(", ")}</div></span><span className="chip">Look</span></button>}
      {store.cards.size === 0 && mustInstall() ? <InstallCard onWeb={() => setWeb((n) => n + 1)} /> : store.cards.size === 0 && solo() ? (
        <div className="card-box today-empty"><div style={{ fontWeight: 700, marginBottom: 6 }}>Nothing to study yet</div><div className="muted small">Add a deck file that someone gave you, bring in your Anki decks (their review history comes along), or write your first card.</div>
          <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 10 }}>
            {onTab && <button className="btn primary grow" data-testid="solo-add" onClick={() => openGroup("s-import")}>Add a deck</button>}
            <button className="btn grow" onClick={() => setQuick(true)}>Write a card</button>
          </div>
          {onTab && <p className="small muted" style={{ margin: "12px 0 0" }}>Already use Yuzu on another device? <button className="chip" onClick={() => openGroup("s-google")}>Connect it</button></p>}</div>
      ) : store.cards.size === 0 ? (
        <div className="card-box today-empty"><div style={{ fontWeight: 700, marginBottom: 6 }}>Nothing to study yet</div><div className="muted small">{store.inbox.length > 0 ? "Claude's pack is waiting: review it and its cards join your collection. Or bring in your Anki collection (review history comes with it, so nothing starts over), or write a card yourself." : "Bring in your Anki collection (review history comes with it, so nothing starts over), or write your first card."}</div>
          <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 10 }}>
            {store.inbox.length > 0 && onInbox && <button className="btn primary grow" onClick={onInbox}>Review the pack</button>}
            {onTab && <button className={"btn grow" + (store.inbox.length ? "" : " primary")} onClick={() => openGroup("s-import")}>Import from Anki</button>}
            <button className="btn grow" onClick={() => setQuick(true)}>Write a card</button>
          </div></div>
      ) :         calm ? (
        <div className="today-cols calm"><div className="col-main">
          <div className={"hero calm-hero" + (goalDone ? " goal-done" : "")}>
            <span data-hint={`Goal yuzu|${stats.today} of today's ${stats.goal} reviews done; the segments fill toward the goal. The number in the middle: ${queue.length} cards ready now.`}><YuzuGoal value={stats.today} max={stats.goal} size={150} center={queue.length} sub="ready" /></span>
            <div>
              {queue.length === 0 ? <div className="lead"><b className="all-done">All done for today.</b>{(() => { const n = laterLearn + laterReview; if (!n) return null; const at = new Date(nextDue).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); return <> {n === 1 ? "1 card comes" : `${n.toLocaleString()} cards come`} back at <b>{at}</b>.</>; })()}</div>
                : <div className="lead" data-testid="next-up"><span className="small muted next-label">Next up</span><br /><b>{nextFrom(queue)}</b><br /><span className="muted" data-testid="next-count">{queue.length.toLocaleString()} card{queue.length === 1 ? "" : "s"}{/* 2.4: what the number is made of, so "21 ready" and "1 due" on one screen agree */ parts.fresh > 0 && parts.review + parts.learning > 0 ? `: ${(parts.review + parts.learning).toLocaleString()} due, ${parts.fresh.toLocaleString()} new` : parts.fresh > 0 ? ", all new" : ""} · about {mins} min</span></div>}
              {action}
            </div>
          </div>
          {/* 2.9: these parts come in your order, and the ones you hid are left out (Arrange this page, at the bottom) */}
          {(() => { const part: Record<TodayPart, React.ReactNode> = {
            doors: <Doors ready={queue.length} mins={mins} onCards={() => onStudy("")} onStory={(root) => onStudy(store.playRoot(root) ?? root) /* 2.4: a story inside a deck that is played in order goes on in that deck's order (the door used to play the story lines alone and skip the exercises between them) */} onRead={(id) => { try { if (id) sessionStorage.setItem("yuzu-reader-open", id); } catch { /* opens the shelf */ } onTab?.("read" as any); }} />,
            levels: <><LevelStrips /><StoryOffer /></>,
            rings: <div className="rings" data-testid="today-rings">
            <MiniRing value={stats.today} max={stats.goal} label="done today" hint={`Goal|${stats.today} of ${stats.goal} reviews today.`} />
            <MiniRing value={parts.review + parts.learning} max={Math.max(1, queue.length)} label="due" hint={`Due|${parts.review.toLocaleString()} due and ${parts.learning.toLocaleString()} learning in today's session${held ? `; ${held.toLocaleString()} more wait for another day` : ""}.`} />
            <MiniRing value={newDone} max={noLimit ? Math.max(1, newDone) : Math.max(1, store.settings.newPerDay)} label="started today" hint={noLimit ? `Started today|${newDone} new cards started today, with no limit. Cards you have not started yet are counted in the Library and on Progress.` : `Started today|${newDone} of today's ${store.settings.newPerDay} new cards started. Cards you have not started yet are counted in the Library and on Progress.`} />
            {store.settings.showStreak && <MiniRing value={stats.streak} max={7} label="streak" hint="Streak|Days in a row with at least one review." />}
          </div>,
            countdowns: <Countdowns onStudy={onStudy} />,
            tips: <Coach calm missed={missed} weakest={weakest} bossReady={bossReady} overdue={overdue} newLeft={newLeft} onStudy={onStudy} onBoss={onBoss} onFilter={onFilter} onRecap={() => setRecap(true)} onTab={onTab} onLoop={setLoop} />,
            pinned: pinned || null,
          }; return arr.order.filter((k) => !arr.hide.includes(k)).map((k) => <Fragment key={k}>{part[k]}</Fragment>); })()}
          <details className="more-today calm-more" open={moreOpen} data-testid="calm-more" onToggle={(e) => { const o = (e.target as HTMLDetailsElement).open; setMoreOpen(o); try { localStorage.setItem("yuzu-calm-more", o ? "open" : "closed"); } catch { /* fine */ } }}>
            <summary><span className="grow">More</span><span className="small muted">search · the week ahead · categories · more ways to study</span></summary>
            {moreOpen && <>{search}<div style={{ height: 6 }} />{week}<Coach rest missed={missed} weakest={weakest} bossReady={bossReady} overdue={overdue} newLeft={newLeft} onStudy={onStudy} onBoss={onBoss} onFilter={onFilter} onRecap={() => setRecap(true)} onTab={onTab} onLoop={setLoop} /><MoreForToday onStudy={onStudy} />{cats}</>}
          </details>
          {!moreOpen && <MoreForToday onStudy={onStudy} hidden />}
          <p className="small" style={{ textAlign: "center", margin: "14px 0 0" }}><button className="link-btn" data-testid="today-arrange" onClick={() => setArranging(true)}>Arrange this page</button></p>
          {arranging && <ArrangeToday value={arr} onChange={setArr} onClose={() => setArranging(false)} />}
        </div></div>
        ) : (
        <div className="today-cols"><div className="col-main">
          <div className={"hero" + (goalDone ? " goal-done" : "")}>
            <span data-hint={`Goal yuzu|${stats.today} of today's ${stats.goal} reviews done; the segments fill toward the goal. The number in the middle: ${queue.length} cards ready now.`}><YuzuGoal value={stats.today} max={stats.goal} size={150} center={queue.length} sub="ready" /></span>
            <div>
              {queue.length === 0 ? <div className="lead"><b className="all-done">All done for today.</b>{(() => { const n = laterLearn + laterReview; if (!n) return null; const at = new Date(nextDue).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); const what = `${n.toLocaleString()} ${laterReview ? "" : "learning "}card${n === 1 ? "" : "s"}`; return n === 1 ? <> {what} comes back at <b>{at}</b>.</> : <> {what} come back later today, the first at <b>{at}</b>.</>; })()}{held > 0 && <span className="muted"> {held.toLocaleString()} more wait for another day.</span>}</div> : <div className="lead"><b data-hint="Ready|Everything this session would hold: due reviews, cards in learning steps and today's new cards.">{queue.length.toLocaleString()} cards</b> ready: <span data-hint="Due|Learned cards whose recall is predicted to have dropped to your target — review them today.">{parts.review.toLocaleString()} due</span>, <span data-hint="Learning|Cards in their first short steps (minutes) or relearning after a lapse.">{parts.learning.toLocaleString()} learning</span> and <span data-hint={`New|Cards you haven't seen; up to ${store.settings.newPerDay} a day (Settings → Studying).`}>{parts.fresh.toLocaleString()} new</span> for today.{held > 0 && <span className="muted" data-hint={`Held back|${held.toLocaleString()} more are due but wait for another day: a card whose sibling (another card of the same note) is in today's session waits, and so does anything past your daily cap (Settings → Studying).`}> {held.toLocaleString()} more wait for another day.</span>}</div>}
              <div className="lead" style={{ marginTop: 6 }}>{goalDone && <span className="goal-star" aria-hidden="true">★</span>}Goal <b>{stats.today} / {stats.goal}</b>{goalDone ? <b className="goal-reached"> — reached!</b> : ""}</div>
              {action}
            </div>
          </div>
          <LevelStrips /><StoryOffer />
          <div className="stat-grid">
{store.settings.showStreak &&             <div className="stat" data-hint={`Streak|Days in a row with at least one review. ${store.settings.restDays === 1 ? "1 rest day a week doesn't" : `${store.settings.restDays} rest days a week don't`} break it.`}><b>{stats.streak}</b><span>day streak</span></div>}
            <div className="stat" data-hint="Reviews today|Every answer counts, including Again and repeats."><b>{stats.today}</b><span>reviews today</span></div>
            {store.mastery.log.length > 0 && <div className="stat" data-hint="Mastered|Cards retired because the scheduler spaced their reviews years apart. Their details are in Progress → Mastered → Log."><b>{store.mastery.log.length.toLocaleString()}</b><span>mastered</span></div>}
            <div className="stat" data-hint="Learned|Cards in review: past their learning steps, with a real interval."><b>{counts.review.toLocaleString()}</b><span>cards learned</span></div>
          </div>
          {search}
          <Countdowns onStudy={onStudy} />
          <Coach missed={missed} weakest={weakest} bossReady={bossReady} overdue={overdue} newLeft={newLeft} onStudy={onStudy} onBoss={onBoss} onFilter={onFilter} onRecap={() => setRecap(true)} onTab={onTab} onLoop={setLoop} />
          <MoreForToday onStudy={onStudy} />
          </div><div className="col-side">
          {week}
          {pinned}
          {cats}
        </div></div>
      )}
    </div>
  );
}

/**
 * Coach (from Orange 8.2.0): up to four soft suggestions that wait for a tap and can be dismissed for the day.
 * Nothing changes until you choose it; anything that moves cards can be undone.
 */
/** The picture for a tip, by the first word of its id. A tip without one stays plain. */
const TIP_ART: Record<string, string> = { postnight: "moon", night: "moon", tmrw: "moon", citrus: "lemon", loop: "chart", next: "graduate", recap: "star", postpone: "calendar", boss: "swords", endings: "letters", missed: "repeat", weak: "target" };
function Coach({ missed, weakest, bossReady, overdue, newLeft, onStudy, onBoss, onFilter, onRecap, onTab, calm, rest, onLoop }: { onLoop: (r: LoopReview) => void; /** the calm Today: the first three, titled "Needs you" */ calm?: boolean; /** the calm Today's More: the ones after the first three */ rest?: boolean; onTab?: (t: any) => void; missed: Card[]; weakest: { name: string; retention: number; n: number } | null; bossReady: { name: string; ready: number } | null; overdue: number; newLeft: number; onStudy: OnStudy; onBoss?: (path: string, view: View, name: string) => void; onFilter?: (f: Filter) => void; onRecap: () => void }) {
  const today = store.isoToday(new Date(store.dayStart())); // the study day (starts at the rollover hour, 04:00 by default), not the calendar day
  const [saved, setSaved] = useState<{ day: string; ids: string[] }>(() => { try { const x = JSON.parse(localStorage.getItem("yuzu-coach") ?? "{}"); return { day: String(x.day ?? ""), ids: Array.isArray(x.ids) ? x.ids : [] }; } catch { return { day: "", ids: [] }; } });
  const gone = saved.day === today ? saved.ids : []; // a new study day brings the tips back, even with Today left open
  const dismiss = (id: string) => { const next = { day: today, ids: [...gone, id] }; setSaved(next); try { localStorage.setItem("yuzu-coach", JSON.stringify(next)); } catch { /* fine */ } };
  // 2.16: no "N cards look overfilled" tip any more. It counted every imported deck's long answers (4,280 on a library of
  // 190,000) and read as if something had been done to the cards. The Library's Overfilled filter still lists them.
  const marked = store.improveList().length;
  const lastMonth = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1).getTime(), thisMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const recapReady = new Date().getDate() <= 7 && store.reviews.some((r) => r.ts >= lastMonth && r.ts < thisMonth);
  let lastBackup = 0; try { lastBackup = Number(localStorage.getItem("yuzu-last-backup") ?? 0); } catch { /* fine */ }
  type Tip = { id: string; spine: string; title: string; meta: string; act: () => void; why: string };
  const tips: Tip[] = [];
  // The rota, from Google Calendar: a night shift tonight or tomorrow changes what's sensible today.
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
  const todayIso = iso(new Date()), tmrwIso = iso(tomorrow);
  const sh = store.shiftOn(todayIso), shT = store.shiftOn(tmrwIso);
  const tonight = sh?.kind === "night", tmrwNight = shT?.kind === "night";
  const citrus = store.planToday();
  if (citrus.length) tips.push({ id: "citrus-" + citrus[0].start, spine: "var(--yuzu)", title: `Citrus ${citrus[0].accepted ? "planned" : "suggests"} ${citrus[0].minutes ? `${citrus[0].minutes} min` : "a session"}${citrus[0].start ? ` at ${citrus[0].start}` : ""}`, meta: citrus.length > 1 ? `and ${citrus.length - 1} more block${citrus.length > 2 ? "s" : ""} today — start when it suits` : "From today's plan in Citrus Maxima — start when it suits", act: () => onStudy("", "decks", citrus[0].minutes ? { minutes: citrus[0].minutes } : undefined), why: "Citrus|Citrus Maxima, your scheduler, reads what every app needs and writes a plan for the day to Drive. Yuzu reads it back." });
  if (sh?.afterNight && sh.kind !== "night") tips.push({ id: "postnight", spine: "var(--night, #5b6cff)", title: "Off the night shift — a light day", meta: "Fewer cards land today; sleep first, then 10 minutes keeps the streak", act: () => onStudy("", "decks", { title: "After the night", minutes: 10 }), why: "Rota|From Opus, else Citrus Maxima or the schedule file on Drive." });
  else if (tonight) tips.push({ id: "night", spine: "var(--night, #5b6cff)", title: "Night shift tonight — a short session now", meta: "Today and tomorrow are light days in the scheduler; 10 minutes keeps the streak", act: () => onStudy("", "decks", { title: "Before the shift", minutes: 10 }), why: "Rota|From Opus, else Citrus Maxima or the schedule file on Drive. Night shifts make the day and the morning after light, so fewer cards land there." });
  else if (tmrwNight) tips.push({ id: "tmrw", spine: "var(--night, #5b6cff)", title: "Night shift tomorrow — do the full session today", meta: `Tomorrow is a light day; ${overdue ? `clear the ${overdue.toLocaleString()} overdue ` : "get ahead "}now`, act: () => onStudy(""), why: "Rota|From Opus, else Citrus Maxima or the schedule file on Drive." });
  if (store.googleStatus.state === "error" && /tap/i.test(store.googleStatus.message)) tips.push({ id: "google", spine: "var(--amber)", title: "Sign in to Google", meta: "One tap, then Yuzu syncs by itself again", act: () => { store.googleConnect().catch(() => {}); }, why: "Google|One sign-in counts for all your Citrus apps on this device. Your cards are safe here meanwhile." });
  const lr = store.settings.claudeLoop ? store.loopLatest() : null;
  if (lr && Date.now() - new Date(lr.week.end + "T12:00:00").getTime() < 9 * DAY) { const n = store.loopOpen(lr); tips.push({ id: "loop-" + lr.week.start + "-" + n, spine: "var(--sky)", title: `Claude's week review${lr.score ? ` · ${lr.score.value}/100` : ""}`, meta: (lr.headline || "Your week, read by Claude") + (n ? ` · ${n} suggestion${n === 1 ? "" : "s"} to look at` : ""), act: () => onLoop(lr), why: "Weekly review|Claude reads the week's packet (numbers, hard cards, errors) every Friday and writes this back. Nothing changes until you tap a suggestion." }); }
  const next = store.settings.newPerDay > 0 ? store.learnNext() : null;
  // Today's new-card limit used up: the tip says it's for tomorrow, and a tap is an explicit "10 more today" past the limit.
  const extra = () => store.cardsIn(next!.name, "systems").filter((c) => !c.suspended && c.state === "new").sort((a, b) => a.due - b.due || a.created - b.created).slice(0, 10);
  if (next && newLeft <= 0) tips.push({ id: "next-" + next.name, spine: systemColor(next.name), title: next.started ? `Tomorrow: finish ${next.name}` : `Tomorrow: start ${next.name}`, meta: `Today's ${store.settings.newPerDay === 1 ? "new card is" : `${store.settings.newPerDay.toLocaleString()} new cards are`} in — tap to learn 10 more from it today`, act: () => onStudy(next.name, "systems", { preset: extra(), title: `10 more: ${next.name}` }), why: "Learn next|A teacher's rule: one system at a time. Today's new-card limit is used up, so this goes first tomorrow; a tap adds 10 more today, past the limit." });
  else if (next) tips.push({ id: "next-" + next.name, spine: systemColor(next.name), title: next.started ? `Next: finish ${next.name}` : `Next: start ${next.name}`, meta: next.started ? `${next.seen.toLocaleString()} of ${next.total.toLocaleString()} seen — finish a system before opening another` : `${next.total.toLocaleString()} cards, the biggest system you haven't started`, act: () => onStudy(next.name, "systems", { only: "new", title: `New: ${next.name}` }), why: "Learn next|A teacher's rule: one system at a time. Half-finished systems come first (closest to done first), then the biggest untouched one. New cards from it, today's limit still applies." });
  if (recapReady) tips.push({ id: "recap", spine: "var(--orange)", title: `Your ${new Date(lastMonth).toLocaleString(undefined, { month: "long" })} recap is ready`, meta: "Persona, best day, nemesis card — and a share card", act: onRecap, why: "Recap|A look back at last month from your real reviews." });
  if (overdue >= 50 || store.tree().due >= Math.max(150, store.settings.dailyGoal * 2)) tips.push({ id: "why-" + today, spine: "var(--amber)", title: "Why so many reviews?", meta: "What's driving your load, biggest first, with a fix for each", why: "Ranked from your own reviews: backlog, new-card pace, leeches, target recall, days off, tuning.", act: () => store.openOnToday("workload") });
  if (overdue >= 50) tips.push({ id: "postpone", spine: "var(--clay)", title: `${overdue.toLocaleString()} cards overdue — spread them over a week`, meta: "The most fragile stay first; sturdy ones wait. Undo anytime.", act: async () => { const r = await store.postponeOverdue(7); if (r) snackbar(`${r.moved.toLocaleString()} cards spread over 7 days`, r.undo); }, why: "Postpone|A big backlog makes every day feel impossible. This moves overdue cards with long, stable memories later and keeps the fragile ones first (FSRS Helper's postpone, simplified)." });
  if (bossReady && onBoss) tips.push({ id: "boss", spine: "var(--yuzu)", title: `Boss fight: ${bossReady.name}`, meta: `${bossReady.ready.toLocaleString()} well-learned cards — ${bossReady.ready > BOSS_SIZE ? `${BOSS_SIZE} at random` : `all ${bossReady.ready} in random order`}, no hints, ${Math.round(BOSS_PASS * 100)}% to pass`, act: () => onBoss(bossReady.name, "systems", bossReady.name), why: "Boss fight|Mixed, cumulative testing on cards you already know — it shows what really stuck." });
  { const sl = slipSummary(14); const drill = sl.cards.map((id) => store.cards.get(id)).filter((c): c is NonNullable<typeof c> => !!c && !c.suspended).slice(0, 20);
    if (sl.total >= 3 && drill.length >= 2) tips.push({ id: "endings-" + todayIso, spine: "var(--sky)", title: "Drill your article and ending slips", meta: sl.top.slice(0, 3).map((t) => `${t.label} ×${t.n}`).join(" · ") + ` · ${drill.length} cards`, act: () => onStudy("", "decks", { preset: drill, title: "Ending drill" }), why: "Ending tracker|The articles and endings you typed wrong in the last two weeks, from typed answers and dictation." }); }
  if (missed.length >= 3) tips.push({ id: "missed", spine: "var(--clay)", title: "Redo today's misses", meta: `${missed.length} cards you got wrong today, once more while they're fresh`, act: () => onStudy("", "decks", { preset: missed, title: "Missed today" }), why: "Same-day retry|A missed card retried before the day ends is recalled clearly better later (Quantum Country's retry experiment)." });
  if (weakest) tips.push({ id: "weak", spine: systemColor(weakest.name), title: `${weakest.name} is slipping`, meta: `${Math.round(weakest.retention * 100)}% recalled this week over ${weakest.n} reviews — a focused session helps`, act: () => onStudy(weakest.name, "systems"), why: "Slipping|This system's recall this week is clearly below your target." });
  if (marked >= 5) tips.push({ id: "send", spine: "var(--sky)", title: `Send ${marked} cards to Claude`, meta: "Marked “needs improving” — get them back rewritten or split", act: async () => { const m = await sendImproveToClaude(); if (m) snackbar(m); }, why: "Improve|Claude rewrites them keeping your review history and pictures." });
  if (!store.syncConfigured() && Date.now() - lastBackup > (solo() ? 14 : 30) * DAY && (store.cards.size > 100 || (solo() && store.reviews.length >= 30))) tips.push({ id: "backup", spine: "var(--line)", title: lastBackup ? "No backup in 30 days" : "No backup yet", meta: "Save one file with your cards, progress and settings (not pictures, sounds or books)", act: async () => { snackbar("Preparing the backup file…"); await saveBackup(); }, why: "Backup|Without sync, this device holds your only copy." });
  const live = tips.filter((t) => !gone.includes(t.id));
  const shown = calm ? live.slice(0, 3) : rest ? live.slice(3) : live.slice(0, 4);
  if (!shown.length) return null;
  return (<>
    <h2>{calm ? "Needs you" : rest ? "More suggestions" : "Worth a few minutes"}</h2>
    {shown.map((t) => (
      <div key={t.id} className="row coach-row" style={{ gap: 0, alignItems: "stretch" }}>
        <button className="stack grow" style={{ "--spine": t.spine, marginBottom: 8 } as any} data-hint={t.why} onClick={t.act}><Art k={TIP_ART[t.id.replace(/-.*$/, "")] ?? ""} size={28} /><span className="name">{t.title}<div className="meta">{t.meta}</div></span><span className="muted"><IconPlay /></span></button>
        <button className="coach-x" aria-label={`Dismiss: ${t.title}`} onClick={() => dismiss(t.id)}>✕</button>
      </div>))}
  </>);
}

/** Where ← Citrus goes: the Citrus page that opened Yuzu (remembered from the deep link), else Citrus Maxima's home. */
function citrusHref() { let u = ""; try { u = sessionStorage.getItem("yuzu-from-url") ?? ""; } catch { /* fine */ } return (u || "https://citrus.citrusgrove.dev/") + "?from=yuzu"; }
const dmy = (iso: string) => iso.split("-").reverse().join("/");
/** The new-card line of an exam countdown, from the exam's real share of the daily limit (store.examStatus). */
function examLine(e: ExamStatus): string {
  const limit = store.settings.newPerDay; const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
  if (e.unseen === 0) return "All new cards are in; the rest is review.";
  if (e.tooLate) return `Too late for the ${plural(e.unseen, "new card")}: review the weakest 30 instead.`;
  const gets = `It gets about ${e.share} of your ${limit} new cards a day (they are shared across your decks in turn)`;
  if (e.lastNewIn === null) return `Needs ${e.needPerDay} new cards a day. ${gets}, so the last would come in more than a year from now.`;
  const before = e.daysLeft - e.lastNewIn;
  if (e.onTrack) return `${gets}: the last come in on ${dmy(e.finishOn!)}, ${plural(before, "day")} before the exam.`;
  const stillNew = before > 0 ? 0 : Math.max(0, e.unseen - e.share * Math.max(0, e.daysLeft));
  return `Needs ${e.needPerDay} new cards a day. ${gets}: the last come in on ${dmy(e.finishOn!)}${before > 0 ? `, only ${plural(before, "day")} before the exam` : `, after the exam${stillNew ? ` (about ${stillNew.toLocaleString()} will still be new on the day)` : ""}`}.${e.needPerDay <= limit ? " Starting each day with “Study this” gives it the whole limit." : ""}`;
}
/** Exam countdowns: days left, what's introduced, the new cards a day it needs, and drills on what you'd forget. Plus the mixed-system drill. */
function Countdowns({ onStudy }: { onStudy: OnStudy }) {
  const today = store.isoToday(); const v = store.getVersion();
  const list = useMemo(() => (store.settings.deadlines ?? []).filter((d) => d.date >= today).sort((a, b) => (a.date < b.date ? -1 : 1)).map((d) => ({ d, e: store.examStatus(d, Date.now(), { setTo: true }) })), [v, today]); // replays the new-card turns: once per change, not per render
  return (<>
    {list.map(({ d, e }) => { const pct = Math.round(e.coverage * 100); return (
      <div key={d.id} className="card-box" style={{ marginTop: 10 }}>
        <div className="row"><b className="grow">{d.name}</b><span className={"chip" + (e.onTrack ? " yuzu" : " orange")}>{e.daysLeft === 0 ? "today" : e.daysLeft === 1 ? "tomorrow" : `${e.daysLeft} days`}</span></div>
        <div className="small muted" style={{ margin: "4px 0 6px" }}>{dmy(d.date)} · {e.total.toLocaleString()} cards in scope</div>
        <div className="bar" style={{ height: 8, background: "var(--line, #8883)", borderRadius: 4 }}><div style={{ width: pct + "%", height: "100%", background: "var(--yuzu, #f08a24)", borderRadius: 4 }} /></div>
        <p className="small" style={{ margin: "8px 0 4px" }}>{pct}% introduced{e.unseen ? ` · ${e.unseen.toLocaleString()} still new` : " · everything seen"}{e.predicted !== null ? ` · you'd recall about ${Math.round(e.predicted * 100)}% on the day if you stopped reviewing now` : ""}.</p>
        <p className="small" style={{ margin: "0 0 8px", color: e.onTrack ? undefined : "var(--again)" }}>{examLine(e)}</p>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <button className="btn grow" onClick={() => onStudy(d.path, d.view)}>Study this</button>
          <button className="btn grow" disabled={!e.seen} onClick={() => onStudy(d.path, d.view, { preset: store.examWeakest(d), title: d.name + " · weakest" })}>Weakest 30</button>
          {!e.onTrack && e.setTo !== null && <button className="btn grow" data-hint={`New cards a day: ${e.setTo}|The limit is for all your decks: at ${e.setTo} a day this exam gets enough of them in turn.`} onClick={async () => { await store.saveSettings({ newPerDay: e.setTo! }); snackbar(`New cards a day: ${e.setTo} (all decks)`); }}>Set {e.setTo} a day</button>}
        </div>
      </div>); })}
  </>);
}

/** "More for today" (Citrus 2.x: the home screen stays short): the extra ways to study, folded under one line. */
function MoreForToday({ onStudy, hidden }: { onStudy: OnStudy; /** only the sheet a deep link asked for (the calm Today's More is closed) */ hidden?: boolean }) {
  const [practice, setPractice] = useState(false); const today = store.isoToday();
  useEffect(() => { if (store.takePendingOpen("practice")) setPractice(true); });
  const [open, setOpen] = useState(() => { try { return localStorage.getItem("yuzu-more-today") === "open"; } catch { return false; } });
  const drill = useMemo(() => (hidden ? [] : store.drillQueue(30)), [store.cards.size, store.reviews.length, today, hidden]); const systems = store.drillSystems(drill);
  // the fold hides when there is little to drill, but a sheet asked for (Citrus's do=practice) still opens
  if (hidden || (systems < 2 && drill.length < 5)) return practice ? <PracticeSheet onClose={() => setPractice(false)} /> : null;
  return (<>
    {practice && <PracticeSheet onClose={() => setPractice(false)} />}
    <details className="more-today" open={open} onToggle={(e) => { const o = (e.target as HTMLDetailsElement).open; setOpen(o); try { localStorage.setItem("yuzu-more-today", o ? "open" : "closed"); } catch { /* fine */ } }}>
      <summary><span className="grow">More for today</span><span className="small muted">{systems >= 2 ? "mixed drill · " : ""}practice with Claude</span></summary>
      {systems >= 2 && <button className="card-box row" style={{ width: "100%", textAlign: "left", marginTop: 10 }} onClick={() => onStudy("", "decks", { preset: drill, title: "Mixed drill" })}><span className="grow"><b>Mixed drill</b><br /><span className="small muted">{drill.length} cards from {systems} systems, taken in turns — due and shakiest first. Switching topics is harder and sticks better.</span></span><IconPlay /></button>}
      {drill.length >= 5 && <button className="card-box row" style={{ width: "100%", textAlign: "left", marginTop: 10 }} onClick={() => setPractice(true)}><span className="grow"><b>Practice with Claude</b><br /><span className="small muted">An oral exam, a patient case or a teach-back built from the cards you're weakest on.</span></span></button>}
    </details>
  </>);
}
