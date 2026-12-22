// 2.4: the timing controls in Settings, Daily study. The scheduler's timing is either the published standard or fitted to his
// own answers. Nothing here, and nothing that runs by itself, moves a card he has studied without a press that says so:
// both buttons first work out how many cards would move and by how much, then offer "new answers only" beside re-dating.
import { useState } from "react";
import { store, type RetimeMoves } from "../lib/store";
import type { CheckedFit } from "../scheduler/optimize";
import { AUTO_GATE } from "../scheduler/optimize";
import { Sheet } from "./kit";

const days = (d: number) => (d < 1 ? "under a day" : d < 1.5 ? "1 day" : `${Math.round(d).toLocaleString()} days`);
/** "1,240 of your 5,100 studied cards would get a new date: 800 later, 440 earlier, half of them by 3 days or less (the furthest by 40 days)." */
export function movesLine(m: RetimeMoves): string {
  if (!m.moved) return `None of your ${m.studied.toLocaleString()} studied cards would get a new date.`;
  return `${m.moved.toLocaleString()} of your ${m.studied.toLocaleString()} studied cards would get a new date: ${m.later.toLocaleString()} later, ${m.earlier.toLocaleString()} earlier, half of them by ${days(m.medianDays)} or less (the furthest by ${days(m.maxDays)}).`;
}

type Ask = { kind: "tune"; fit: CheckedFit; gain: number; moves: RetimeMoves } | { kind: "default"; moves: RetimeMoves };

export function TimingTune() {
  store.getVersion();
  const [msg, setMsg] = useState(""); const [ask, setAsk] = useState<Ask | null>(null); const [busy, setBusy] = useState(false);
  const t = store.timing();
  const tune = async () => { setMsg("Fitting…"); const p = await store.tunePlan(); if (!p.ok) { setMsg(p.message); return; } setMsg(""); setAsk({ kind: "tune", fit: p.fit, gain: p.gain, moves: p.moves }); };
  const back = async () => { setBusy(true); try { const p = await store.defaultPlan(); if (p.same) { setMsg("The standard timing is already in use. Nothing changed."); return; } setMsg(""); setAsk({ kind: "default", moves: p.moves }); } finally { setBusy(false); } };
  const done = async (redate: boolean) => { const a = ask; if (!a) return; setAsk(null); setBusy(true); try { setMsg(a.kind === "tune" ? await store.tuneApply(a.fit, redate) : await store.defaultApply(redate)); } finally { setBusy(false); } };
  const cancel = () => { setAsk(null); setMsg("Nothing changed."); };
  return (
    <div className="field" data-set="Timing|scheduler weights tune fit FSRS standard default history re-date">
      <label>Timing</label>
      <p className="small" style={{ margin: "0 0 6px" }} data-testid="timing-line">{store.timingLine()}</p>
      <div className="row">
        <button className="btn grow" disabled={!!store.fitting || busy} data-testid="timing-tune" onClick={tune}>{store.fitting ? `Fitting… ${Math.round(store.fitting.progress * 100)}%` : "Tune to my history"}</button>
        <button className="btn" disabled={!!store.fitting || busy || t.kind === "default"} data-testid="timing-default" onClick={back}>Back to default timing</button>
      </div>
      <p className="small muted" style={{ marginBottom: 0 }} data-testid="timing-msg">{msg || `Yuzu looks at this by itself once you have ${AUTO_GATE.days} days of history and ${AUTO_GATE.scored.toLocaleString()} spaced reviews, ${AUTO_GATE.long} of them after three weeks or more. A fit it makes then only changes the answers you give after it: no card you have studied is moved unless you press a button here and choose that.`}</p>
      {ask && (
        <Sheet title={ask.kind === "tune" ? "Tune the timing to your history?" : "Go back to the default timing?"} onClose={cancel} closeLabel="Cancel" testId="timing-ask">
          {ask.kind === "tune"
            ? <p>The fit predicts your answers {ask.gain.toFixed(1)}% better than the timing in use, on {ask.fit.held.n.toLocaleString()} reviews it was not shown. A card answered Good each time would get gaps of {ask.fit.ladder.after.join(", ")} days (now {ask.fit.ladder.before.join(", ")}).</p>
            : <p>The published FSRS-6 timing replaces the one fitted to your history.</p>}
          <p data-testid="timing-moves">{movesLine(ask.moves)}</p>
          <p className="small muted">"New answers only" moves no card: each card takes the new timing the next time you answer it. Re-dating cannot be undone, and it also drops the day-spreading from the cards it moves (break days, light days).</p>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <button className="btn primary grow" autoFocus data-testid="timing-new-only" onClick={() => done(false)}>Use for new answers only</button>
            <button className="btn grow" data-testid="timing-redate" onClick={() => done(true)}>{ask.kind === "tune" ? "Tune and re-date my cards" : "Re-date my cards too"}</button>
            <button className="btn" data-testid="timing-cancel" onClick={cancel}>Cancel</button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
