import { readingStats } from "../lib/story";
import { store } from "../lib/store";
import { confirmSheet, Sheet } from "./kit";
import { fmtDate } from "../lib/dates";
import { DAY } from "../scheduler/fsrs";
import { systemColor } from "./theme";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBack } from "./useBack";
import { Recap } from "./Recap";
import { DiagnoseSheet } from "./Diagnose";
import { heatWeeks } from "../lib/heat";
import { hourStats } from "../lib/hours";

/** What each mastery label means, with the stability thresholds from Settings. */
function masteryHint(k: string) {
  const t = store.settings.mastery;
  return ({ learning: `Learning|Seen, but stability under ${t.developing} days — still fragile.`, developing: `Developing|Stability ${t.developing}–${t.mastered} days: recall holds for weeks.`, mastered: `Mastered|Stability ${t.mastered}–${t.durable} days: recall holds for months.`, durable: `Durable|Stability over ${t.durable} days: you'd likely still know it in a quarter of a year without review.` } as Record<string, string>)[k] ?? "";
}
const MASTERY: { key: "durable" | "mastered" | "developing" | "learning"; label: string; color: string }[] = [
  { key: "durable", label: "durable", color: "var(--yuzu)" }, { key: "mastered", label: "mastered", color: "var(--orange)" },
  { key: "developing", label: "developing", color: "var(--orange-dark)" }, { key: "learning", label: "learning", color: "var(--again)" },
];

/**
 * The data version, but changing at most once every `ms`: costly summaries (Areas, "known right now") follow every answer,
 * sync and Drive pull while Progress is open, without recomputing over 146k cards on each of a burst of changes.
 */
export function useSettledVersion(ms = 2000) {
  const v = store.getVersion(); const [key, setKey] = useState(v); const at = useRef(Date.now());
  useEffect(() => { if (v === key) return; const t = setTimeout(() => { at.current = Date.now(); setKey(v); }, Math.max(0, at.current + ms - Date.now())); return () => clearTimeout(t); }, [v, key, ms]);
  return key;
}

function Calibration() {
  store.getVersion(); const v = store.getDataVersion(); // recompute on data changes only
  const rows = useMemo(() => store.calibration(), [v]);
  if (!rows.length) return null;
  const W = 320, H = 150, pad = 34, right = 18, top = 20; // room on the right for "100%", and for the axis titles below and left
  const x = (p: number) => pad + p * (W - pad - right), y = (p: number) => H - pad - p * (H - pad - top);
  return (
    <div className="card-box">
      <div className="small muted" style={{ marginBottom: 6 }}>Predicted recall (horizontal) vs what actually happened (vertical). Dots on the line = the scheduler knows your memory.</div>
      <svg className="calib" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Calibration: predicted recall against actual recall">
        <line x1={x(0)} y1={y(0)} x2={x(1)} y2={y(1)} stroke="var(--line)" strokeDasharray="2 4" strokeWidth={2} shapeRendering="crispEdges" />
        <line x1={x(0)} y1={y(0)} x2={x(1)} y2={y(0)} stroke="var(--line)" /><line x1={x(0)} y1={y(0)} x2={x(0)} y2={y(1)} stroke="var(--line)" />
        {[0, 0.5, 1].map((t) => <text key={t} x={x(t)} y={H - pad + 14} fontSize="10" fill="var(--muted)" textAnchor="middle" style={{ fontFamily: "var(--px)" }}>{t * 100}%</text>)}
        <text x={x(0.5)} y={H - 3} fontSize="10" fill="var(--text)" textAnchor="middle">predicted recall</text>
        <text x={pad + 4} y={11} fontSize="10" fill="var(--text)">actual recall</text>
        {[0.5, 1].map((t) => <text key={t} x={pad - 3} y={y(t) + 3} fontSize="10" fill="var(--muted)" textAnchor="end" style={{ fontFamily: "var(--px)" }}>{t * 100}%</text>)}
        {rows.map((r) => { const h = 2 + Math.round(Math.min(4, Math.log10(r.n + 1) * 1.6)); return <rect key={r.bucket} data-hint={`Predicted ${r.bucket}|You remembered ${Math.round(r.observed * 100)}% of ${r.n.toLocaleString()} reviews the scheduler expected ${Math.round(r.predicted * 100)}% for. On the dotted line = it knows your memory.`} x={Math.round(x(r.predicted)) - h} y={Math.round(y(r.observed)) - h} width={h * 2} height={h * 2} fill="var(--orange)" shapeRendering="crispEdges"><title>{r.bucket}: predicted {(r.predicted * 100).toFixed(0)}%, observed {(r.observed * 100).toFixed(0)}% ({r.n} reviews)</title></rect>; })}
      </svg>
      <div className="small muted">{store.settings.fit ? `FSRS-6 weights fitted ${fmtDate(store.settings.fit.at)} on ${store.settings.fit.n.toLocaleString()} reviews.` : "Using default FSRS-6 weights; tuning to your history runs automatically once there is enough (Settings → Studying)."}</div>
    </div>
  );
}

export function Progress({ onBoss }: { onBoss?: (path: string, view: "systems", name: string) => void }) {
  store.getVersion(); const v = store.getDataVersion(); // recompute on data changes only
  const d = useMemo(() => derive(), [v]);
  return <ProgressView {...d} onBoss={onBoss} />;
}

function derive() {
  const stats = store.stats();
  const counts = store.stateCounts();
  const now = Date.now();
  const start = store.dayStart(now);
  // Last 12 weeks heatmap of reviews per study day: one column per week (Sunday to Saturday), this week last.
  const heat = heatWeeks(start, store.reviews);
  // Retention over last 30 days: share of non-Again ratings on review cards.
  let ok = 0, all = 0;
  for (const r of store.reviews) if (r.ts > now - 30 * DAY && r.state === "review") { all++; if (r.rating > 1) ok++; }
  const retention = all ? Math.round((ok / all) * 100) : null;
  // The last 7 days (today and the 6 before, whole days) vs the 7 days before them: reviews, minutes, recall.
  const wk = (from: number, to: number) => { let n = 0, ms = 0, okk = 0, rv = 0; for (const r of store.reviews) if (r.ts >= from && r.ts < to) { n++; ms += Math.min(r.durationMs || 0, 120000); if (r.state === "review") { rv++; if (r.rating > 1) okk++; } } return { n, mins: Math.round(ms / 60000), recall: rv ? Math.round((okk / rv) * 100) : null }; };
  const week = wk(start - 6 * DAY, now + 1), lastWeek = wk(start - 13 * DAY, start - 6 * DAY);
  const mastery = store.masteryBySystem(now);
  const systems = [...mastery].map(([name, m]) => ({ name, total: m.total, learned: m.total - m.unseen })).sort((a, b) => b.learned - a.learned || b.total - a.total);
  return { stats, counts, heat, retention, systems, mastery, now, week, lastWeek };
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const HEAT = ["var(--ink-3)", "color-mix(in srgb, var(--orange) 45%, var(--ink-3))", "var(--orange)", "var(--yuzu)"];

function Heatmap({ heat }: { heat: ReturnType<typeof heatWeeks> }) {
  return (
    <div className="card-box heat-box">
      <div className="heat-wrap">
        <span />{heat.months.map((m, i) => <span key={i} className="heat-month">{m}</span>)}
        {WEEKDAYS.map((d, r) => <span key={d} className="heat-day" style={{ gridRow: r + 2, gridColumn: 1 }}>{r % 2 === 0 ? d : ""}</span>)}
        {heat.days.map((d, i) => d && <i key={i} style={{ gridRow: (i % 7) + 2, gridColumn: Math.floor(i / 7) + 2, background: HEAT[d.level] }} aria-label={`${fmtDate(d.at)}: ${d.n} reviews`} data-hint={`${WEEKDAYS[i % 7]} ${fmtDate(d.at)}|${d.n.toLocaleString()} review${d.n === 1 ? "" : "s"}${d.n ? ` · ${d.mins < 1 ? "under a minute" : d.mins + " min"}` : ""}`} />)}
      </div>
      <div className="heat-legend small muted"><span>Reviews a day:</span>{heat.legend.map(([l, t]) => <span key={l} className="row" style={{ gap: 4 }}><i style={{ background: HEAT[l] }} />{t}</span>)}</div>
    </div>
  );
}

function ProgressView({ stats, counts, heat, retention, systems, mastery, week, lastWeek, onBoss }: ReturnType<typeof derive> & { onBoss?: (path: string, view: "systems", name: string) => void }) {
  return (
    <div className="screen progress-screen">
      <h1>Progress</h1>
      <div className="progress-cols">
      <div className="progress-main">
      <Areas />
      <RecapButton />
      {systems.length > 0 && (<><h2>Systems</h2>
        <div className="row small muted" style={{ gap: 10, flexWrap: "wrap", marginBottom: 6 }}>{MASTERY.map((m) => <span key={m.key} className="row" style={{ gap: 4 }} data-hint={masteryHint(m.key)}><i style={{ width: 10, height: 10, borderRadius: 2, background: m.color, display: "inline-block" }} />{m.label}</span>)}<span>(from memory stability, among cards you have seen)</span></div>
        {systems.map((s) => { const m = mastery.get(s.name); const seen = m ? m.total - m.unseen : 0; return (
          <div key={s.name} className="list-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 6 }}>
            <div className="row sys-head"><i style={{ width: 10, height: 10, borderRadius: 3, background: systemColor(s.name), display: "inline-block" }} /><span className="t">{s.name}</span>{store.settings.bosses[`systems:${s.name}`]?.passed && <span className="chip yuzu" data-hint="Boss beaten|You passed this system's boss fight (85% or more without hints).">Boss beaten</span>}{m?.secs != null && <span className="small muted">{m.secs.toFixed(0)} s/card</span>}<span className="small muted">{seen.toLocaleString()} / {s.total.toLocaleString()} seen</span>{onBoss && (m?.mastered ?? 0) + (m?.durable ?? 0) >= 10 && <button className="chip boss-chip" onClick={() => onBoss(s.name, "systems", s.name)}>Boss</button>}</div>
            <div className="mastery-bar">{m && MASTERY.map((k) => <i key={k.key} style={{ width: `${(m[k.key] / Math.max(1, seen)) * 100}%`, background: k.color }} />)}</div>
            {m && seen > 0 && <div className="small muted">{MASTERY.filter((k) => m[k.key]).map((k) => `${m[k.key]} ${k.label}`).join(" · ")}</div>}
          </div>); })}</>)}
      <div style={{ height: 14 }} />
      <Mastered />
      </div>
      <div className="progress-side">
      <div className="stat-grid">
        {store.settings.showStreak && <div className="stat"><b>{stats.streak}</b><span>day streak</span></div>}
        <div className="stat"><b>{retention === null ? "–" : retention + "%"}</b><span>retention, 30 days</span></div>
        <div className="stat"><b>{store.reviews.length.toLocaleString()}</b><span>reviews all time</span></div>
      </div>
      {(() => { const r = readingStats(); if (!r.month && !r.finished && !r.open) return null; return (
        <div className="card-box" style={{ marginTop: 12 }} data-testid="reading-stats"><b>Reading</b> <span className="small muted">on this device</span>
          <div className="stat-grid" style={{ marginTop: 8 }}>
            <div className="stat"><b>{r.today}</b><span>min today</span></div>
            <div className="stat"><b>{r.week}</b><span>min, 7 days</span></div>
            <div className="stat"><b>{r.month}</b><span>min, 30 days</span></div>
            <div className="stat"><b>{r.streak}</b><span>{r.streak === 1 ? "day" : "days"} in a row</span></div>
            <div className="stat"><b>{r.finished}</b><span>finished</span></div>
            <div className="stat"><b>{r.open}</b><span>under way</span></div>
          </div>
        </div>); })()}
      <div className="card-box" style={{ marginTop: 12 }}>
        <b>Last 7 days</b>
        <div className="small muted" style={{ marginTop: 4 }}>{week.n.toLocaleString()} reviews in {week.mins < 1 && week.n ? "under a minute" : `${week.mins} min`}{week.recall !== null ? `, ${week.recall}% recalled` : ""}. {lastWeek.n ? `The 7 days before: ${lastWeek.n.toLocaleString()} in ${lastWeek.mins} min${lastWeek.recall !== null ? `, ${lastWeek.recall}%` : ""}.` : "No reviews in the 7 days before."}</div>
      </div>
      <BestHours />
      <h2>Last 12 weeks</h2>
      <Heatmap heat={heat} />
      <h2>Cards</h2>
      <div className="card-box">
        <div className="row small" style={{ gap: 14, flexWrap: "wrap" }}>
          <span className="c-new">{counts.new.toLocaleString()} new</span>
          <span className="c-learn">{(counts.learning + counts.relearning).toLocaleString()} learning</span>
          <span className="c-due">{counts.review.toLocaleString()} learned</span>
          <span className="muted">{counts.suspended.toLocaleString()} paused</span>
          {store.mastery.log.length > 0 && <span style={{ color: "var(--yuzu)" }}>{store.mastery.log.length.toLocaleString()} mastered &amp; retired</span>}
        </div>
      </div>
      </div><div className="pcol">
      <h2>Is the scheduler calibrated?</h2>
      <Calibration />
      </div>
      </div>
    </div>
  );
}

const yrs = (d: number) => `${(d / 365.25).toFixed(d < 3650 ? 1 : 0)} y`;
/** Retiring cards: reviewed only every 5+ years (interval at the last review) → offered here; >20 years → retired on their own. Both go to the log. */
function Mastered() {
  store.getVersion(); const v = store.getDataVersion(); // recompute on data changes only
  const cands = useMemo(() => store.masteryCandidates(), [v]);
  const log = store.mastery.log;
  const [open, setOpen] = useState<"list" | "log" | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const monthAgo = Date.now() - 30 * 86400000;
  const byYou = log.filter((e) => e.by === "you").length, auto = log.length - byYou, recent = log.filter((e) => e.at > monthAgo).length;
  const ask = (store.settings.retireAskYears ?? 5) * 365.25;
  const nearing = useMemo(() => { const now = Date.now(); let n = 0; for (const c of store.cards.values()) { const d = store.intervalDays(c); if (d > ask / 2 && d <= ask && c.due > now && !c.suspended) n++; } return n; }, [v, ask]); // due cards are being reviewed again: not close
  if (!cands.length && !log.length && !nearing) return null;
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const shownLog = [...log].reverse().filter((e) => !q || (e.front + " " + e.back + " " + e.deck).toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="card-box" style={{ marginBottom: 14 }}>
      <b>Mastered</b>
      <div className="stat-grid" style={{ marginTop: 8 }}>
        <div className="stat"><b>{log.length.toLocaleString()}</b><span>retired ({byYou.toLocaleString()} by you, {auto.toLocaleString()} auto)</span></div>
        <div className="stat"><b>{recent.toLocaleString()}</b><span>in the last 30 days</span></div>
        <div className="stat"><b>{nearing.toLocaleString()}</b><span>getting close (reviewed every {Math.round(ask / 365.25 / 2 * 10) / 10}–{Math.round(ask / 365.25)} y)</span></div>
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 8 }}>
        {cands.length > 0 && <button className="btn primary" onClick={() => { setSel(new Set(cands.map((c) => c.id))); setOpen("list"); }}>{cands.length.toLocaleString()} ready to retire</button>}
        {log.length > 0 && <button className="btn" onClick={() => setOpen("log")}>Log · {log.length.toLocaleString()}</button>}
      </div>
      <p className="small muted" style={{ margin: "8px 0 0" }}>Reviewed only every {store.settings.retireAskYears ?? 5}+ year{(store.settings.retireAskYears ?? 5) === 1 ? "" : "s"} (the gap the scheduler set at the last review): you decide here. {store.settings.retireAutoYears ? `More than ${store.settings.retireAutoYears} years: retired automatically.` : "Nothing is retired automatically."} Change both in Settings → Studying. “I've mastered this” in a card's ⋯ menu retires it right away. Retired cards are deleted (their pictures too) and kept in the log.</p>
      {open === "list" && (
        <Sheet title={`${cands.length.toLocaleString()} cards reviewed only every ${store.settings.retireAskYears ?? 5}+ year${(store.settings.retireAskYears ?? 5) === 1 ? "" : "s"}`} onClose={() => setOpen(null)} style={{ maxHeight: "85vh", overflow: "auto" }}>
          <p className="small muted">Ticked cards are retired: deleted, with their question and answer kept in the Mastered log. “Keep studying” takes them off this list for good.</p>
          <div className="row" style={{ gap: 8, margin: "6px 0" }}>
            <button className="btn" onClick={() => setSel(new Set(cands.map((c) => c.id)))}>All</button>
            <button className="btn" onClick={() => setSel(new Set())}>None</button>
          </div>
          <ul className="retire-list" style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {cands.slice(0, 500).map((c) => { const t = store.cardText(c); return (
              <li key={c.id} style={{ padding: "8px 0", borderBottom: "1px dashed var(--line)" }}>
                <label className="row" style={{ alignItems: "flex-start", gap: 10 }}>
                  <input type="checkbox" checked={sel.has(c.id)} onChange={() => toggle(c.id)} style={{ marginTop: 4 }} />
                  <span className="grow"><span className="small muted">{c.source.split("::").slice(-2).join(" › ")} · every {yrs(store.intervalDays(c))}{c.due > Date.now() ? `, next in ${yrs((c.due - Date.now()) / DAY)}` : ", due now"} · {c.reps} reviews{c.lapses ? `, ${c.lapses} lapses` : ""}</span><br />{t.front || "(no text)"}{t.back ? <><br /><span className="muted">→ {t.back}</span></> : null}</span>
                </label>
              </li>); })}
            {cands.length > 500 && <li className="small muted">… and {(cands.length - 500).toLocaleString()} more (“All” includes them)</li>}
          </ul>
          <div className="row" style={{ gap: 8, marginTop: 10, position: "sticky", bottom: 0, background: "var(--ink-2)", paddingTop: 8 }}>
            <button className="btn primary grow" disabled={!sel.size} onClick={async () => { if (!(await confirmSheet({ title: `Retire ${sel.size.toLocaleString()} card${sel.size === 1 ? "" : "s"} as mastered?`, sub: "They are deleted; the Mastered log keeps what they said.", yes: "Mark mastered" }))) return; await store.masterCards([...sel], "you"); setSel(new Set()); setOpen(null); }}>Mark mastered ({sel.size.toLocaleString()})</button>
            <button className="btn grow" disabled={!sel.size} onClick={async () => { await store.keepCards([...sel]); setSel(new Set()); setOpen(null); }}>Keep studying</button>
          </div>
        </Sheet>
      )}
      {open === "log" && (
        <Sheet title={`Mastered log · ${log.length.toLocaleString()} cards`} onClose={() => setOpen(null)} style={{ maxHeight: "85vh", overflow: "auto" }}>
          <input type="search" aria-label="Search the log" placeholder="Search the log" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: "100%", margin: "8px 0", background: "var(--ink-3)", color: "var(--text)", border: "2px solid var(--line)", padding: "8px 10px", font: "inherit" }} />
          <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {shownLog.slice(0, 300).map((e) => (
              <li key={e.id + e.at} style={{ padding: "8px 0", borderBottom: "1px dashed var(--line)" }}>
                <span className="small muted">{fmtDate(e.at)} · {e.by === "auto" ? "retired automatically" : "marked by you"} · {e.deck.split("::").slice(-2).join(" › ")} · was reviewed every {yrs(e.intervalDays)} · {e.reps} reviews{e.lapses ? `, ${e.lapses} lapses` : ""}{e.firstReview ? ` · learning since ${fmtDate(e.firstReview)}` : ""}</span><br />
                {e.front}{e.back ? <><br /><span className="muted">→ {e.back}</span></> : null}
              </li>))}
            {shownLog.length > 300 && <li className="small muted">… {(shownLog.length - 300).toLocaleString()} more — search to narrow</li>}
          </ul>
        </Sheet>
      )}
    </div>
  );
}

/** Recap entry + "known right now" (the sum of every learned card's recall probability). */
function RecapButton() {
  const [open, setOpen] = useState(false); const [why, setWhy] = useState(false);
  const v = useSettledVersion(); const k = useMemo(() => store.knowledgeNow(), [v]);
  return (<>
    {why && <DiagnoseSheet onClose={() => setWhy(false)} />}
    <div className="card-box row" style={{ gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
      <span className="grow" data-hint="Known right now|The sum of every seen card's predicted recall today (learned and still in learning steps), from your own forgetting curves — the expected number of cards you'd get right if all were asked now."><b className="kit-num" style={{ fontSize: 20 }}>{k.known.toLocaleString()}</b><span className="small muted" style={{ display: "block", marginTop: 4 }}>cards you'd likely recall right now, of {k.of.toLocaleString()} seen</span></span>
      <button className="btn" onClick={() => setWhy(true)} data-hint="Why so many reviews?|What drives your daily load, biggest first, worked out from your own reviews — with a fix for each.">Workload</button>
      <button className="btn primary" onClick={() => setOpen(true)}>Recap</button>
    </div>
    {open && <Recap onClose={() => setOpen(false)} />}
  </>);
}

/** Your top-level decks side by side: what's due, what's left to start, how well you recall it and how much is mastered. */
function Areas() {
  const v = useSettledVersion(); const all = useMemo(() => store.areaStats(), [v]); const [more, setMore] = useState(false);
  if (all.length < 2) return null; const rows = more ? all : all.slice(0, 8);
  return (<>
    <h2 style={{ marginTop: 0 }}>Areas</h2>
    <div className="areas" role="table" aria-label="Areas side by side">
      <div className="area-row head" role="row"><span role="columnheader">Area</span><span role="columnheader" data-hint="Due|Cards due by the end of today, including ones still in learning steps.">Due</span><span role="columnheader" data-hint="New|Cards not started yet.">New left</span><span role="columnheader" data-hint="Recall|Share of reviews (not first sight) answered Hard, Good or Easy in the last 30 days.">Recall</span><span role="columnheader" data-hint="Mastered|Learned cards with a memory of at least the 'mastered' days in Settings.">Mastered</span></div>
      {rows.map((a) => { const pm = a.learned ? Math.round((a.mastered / a.total) * 100) : 0; const pl = Math.round((a.learned / a.total) * 100); return (
        <div className="area-row" role="row" key={a.name}>
          <span role="cell"><b>{a.name}</b><br /><span className="small muted">{a.total.toLocaleString()} cards · {a.minutes30} min in 30 days</span>
            <span className="area-bar" data-hint={`${a.name}|${a.learned.toLocaleString()} of ${a.total.toLocaleString()} cards started, ${a.mastered.toLocaleString()} mastered.`}><i style={{ width: pm + "%" }} className="m" /><i style={{ width: Math.max(0, pl - pm) + "%" }} className="l" /></span></span>
          <span role="cell" className="num">{a.due.toLocaleString()}</span>
          <span role="cell" className="num">{a.fresh.toLocaleString()}</span>
          <span role="cell" className="num">{a.recall === null ? "–" : a.recall + "%"}</span>
          <span role="cell" className="num">{pm}%</span>
        </div>); })}
    </div>
    <p className="small muted" style={{ margin: "6px 0 14px" }}>{all.length > 8 && <button className="btn" style={{ marginRight: 8 }} onClick={() => setMore(!more)}>{more ? "Show fewer" : `All ${all.length} areas`}</button>}Bar: mastered (solid) and started (faint) out of each area's cards.</p>
  </>);
}

/** Reviews and recall by hour of day (60 days), with the best two-hour window. */
function BestHours() {
  const { hours, best } = useMemo(() => hourStats(store.reviews), [store.reviews.length]);
  const max = Math.max(1, ...hours.map((h) => h.n)); if (hours.every((h) => !h.n)) return null;
  const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;
  return (
    <div className="card-box best-hours" style={{ marginTop: 12 }} data-testid="best-hours" data-hint="By hour of day|Bars: how many answers you gave in that hour over the last 60 days. Colour: the share you recalled (hours with at least 10 answers).">
      <b>When you study best</b>
      <div className="small muted" style={{ marginTop: 4 }}>{best ? `${hh(best.from)}–${hh(best.to)}: ${best.recall}% recalled (${best.n.toLocaleString()} answers, last 60 days)` : "A few more days of reviews and your best hours show here."}</div>
      <div className="hours" aria-label="Answers by hour of day">{hours.map((h) => <i key={h.hour} title={`${hh(h.hour)} · ${h.n} answers${h.recall !== null ? ` · ${h.recall}% recalled` : ""}`} className={best && (h.hour === best.from || h.hour === (best.from + 1) % 24) ? "best" : ""} style={{ height: `${Math.max(2, (h.n / max) * 100)}%`, opacity: h.recall === null ? 0.35 : 0.45 + Math.max(0, h.recall - 60) / 80 }} />)}</div>
      <div className="row small muted" style={{ justifyContent: "space-between" }}><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
    </div>
  );
}
