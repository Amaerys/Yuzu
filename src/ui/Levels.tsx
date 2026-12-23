// 2.7: how far you are in each level (A1 … C2) of a deck that is played in order. One strip on Today per such deck; a tap
// opens the numbers. Before, the level showed only as a small bar inside a session, so "where am I in German" had no answer
// on the screen the app opens on.
import { Art } from "./Art";
import { useState } from "react";
import { Sheet } from "./kit";
import { store, type LevelProgress } from "../lib/store";

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
/** 0 < x < 1% still shows as a sliver, so the first lines of a level are seen. */
const width = (a: number, b: number) => (a <= 0 || b <= 0 ? "0%" : `${Math.max(2, Math.min(100, (a / b) * 100)).toFixed(1)}%`);

export function LevelStrips() {
  const [open, setOpen] = useState<string | null>(null);
  let list: LevelProgress[] = []; try { list = store.levelProgress(); } catch { /* the strip is a nicety: Today still opens */ }
  if (!list.length) return null;
  const shown = open ? list.find((p) => p.deck === open) : undefined;
  return (
    <>
      {list.map((p) => { const cur = p.levels.find((l) => l.level === p.current) ?? p.levels[0]; const say = p.finished ? `${p.title}: every line started` : `${p.title}: level ${p.current}, ${pct(cur.started, cur.lines)}% of its lines started`;
        return (
          <button key={p.deck} className="level-strip" data-testid="level-strip" onClick={() => setOpen(p.deck)} aria-label={say + ". Open the numbers"}>
            <span className="ls-head"><Art k={/^de/i.test(p.lang || "") ? "de" : "graduate"} size={24} /><span className="door-k">{p.title}</span><b>{p.finished ? "All levels" : p.current}</b><span className="small muted num">{p.finished ? "every line started" : `${pct(cur.started, cur.lines)}%`}</span></span>
            <span className="ls-track" aria-hidden="true">{p.levels.map((l) => (
              <span key={l.level} className={"ls" + (!p.finished && l.level === p.current ? " cur" : "") + (l.started >= l.lines ? " full" : "")} style={{ flexGrow: Math.max(l.lines / p.lines, 0.08) }}>
                <span className="ls-bar"><i style={{ width: width(l.started, l.lines) }} /></span><em className="small">{l.level}</em>
              </span>))}</span>
          </button>); })}
      {shown && (
        <Sheet title={shown.title} onClose={() => setOpen(null)} testId="level-sheet">
          <p className="small muted" style={{ marginTop: 0 }}>{shown.finished ? "Every line of this deck is started." : `Next is line ${shown.line.toLocaleString()} of ${shown.lines.toLocaleString()}, in ${shown.current}.`}</p>
          <table className="level-table num">
            <thead><tr><th>Level</th><th>Started</th><th>Settled</th><th>Lines</th></tr></thead>
            <tbody>{shown.levels.map((l) => (
              <tr key={l.level} className={!shown.finished && l.level === shown.current ? "cur" : ""}>
                <th>{l.level}</th><td>{l.started.toLocaleString()} <span className="muted">· {pct(l.started, l.lines)}%</span></td><td>{l.settled.toLocaleString()} <span className="muted">· {pct(l.settled, l.lines)}%</span></td><td>{l.lines.toLocaleString()}</td>
              </tr>))}</tbody>
          </table>
          <p className="small muted">Started: you have seen the line. Settled: you answered it and it now comes back three weeks or more apart.</p>
        </Sheet>)}
    </>
  );
}
