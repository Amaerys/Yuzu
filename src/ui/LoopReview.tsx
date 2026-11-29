// Claude's weekly review (1.11.0, the weekly Claude loop): the short version on top, the full report folded underneath.
// The review is outside input, already cut to the limits by parseReview; an answer's action is a button that does nothing
// until tapped, checks it still fits, and keeps an Undo. "Not now" sets an answer aside (synced, so other devices agree).
import { useState } from "react";
import { store } from "../lib/store";
import { savedToken } from "../lib/google";
import { actionLabel, type LoopAnswer, type LoopReview } from "../lib/claudeloop";
import { Sheet, snackbar } from "./kit";

const dmy = (iso: string) => iso.split("-").reverse().join("/");
const STATUS: Record<string, string> = { followed: "followed", "not-followed": "not followed", worked: "worked", "did-not-work": "didn't work", "too-early": "too early to tell" };

export function LoopReviewSheet({ review, onClose }: { review: LoopReview; onClose: () => void }) {
  store.getVersion(); const r = review; const done = store.settings.loopDone?.[r.week.start] ?? {};
  const [busy, setBusy] = useState<string | null>(null); const [undos, setUndos] = useState<Record<string, () => Promise<void>>>({});
  async function act(a: LoopAnswer) {
    if (!a.action) return; setBusy(a.q);
    try { const x = await store.loopAct(r.week.start, a.q, a.action); snackbar(x.message, x.undo ? async () => { await x.undo!(); await store.loopMark(r.week.start, a.q, "dismissed"); } : undefined); if (x.undo) setUndos((u) => ({ ...u, [a.q]: x.undo! })); }
    catch (e: any) { snackbar(e?.message ?? String(e)); } finally { setBusy(null); }
  }
  async function undo(q: string) { const f = undos[q]; if (!f) return; setBusy(q); try { await f(); const u = { ...undos }; delete u[q]; setUndos(u); const all = { ...(store.settings.loopDone ?? {}) }; const wk = { ...(all[r.week.start] ?? {}) }; delete wk[q]; all[r.week.start] = wk; await store.saveSettings({ loopDone: all }); snackbar("Undone"); } finally { setBusy(null); } }
  return (
    <Sheet title={r.kind === "month" ? "Claude's month review" : "Claude's week review"} label="Claude's review" onClose={onClose} style={{ maxHeight: "92vh", overflow: "auto" }}>
      <div className="loop-review" data-testid="loop-review">
        <p className="small muted" style={{ margin: "2px 0 8px" }}>{dmy(r.week.start)} – {dmy(r.week.end)}{r.writtenAt ? ` · written ${new Date(r.writtenAt).toLocaleDateString("en-GB")}` : ""}</p>
        <div className="row loop-head" style={{ gap: 12, alignItems: "center" }}>
          {r.score && <div className="loop-score" data-hint={`Score|${r.score.why || "Claude's score for the week, 0–100."}`}><b>{r.score.value}</b><span>/100</span></div>}
          <p className="grow" style={{ margin: 0, fontWeight: 600 }}>{r.headline || "Your week"}</p>
        </div>
        {r.sections.map((s, i) => <section key={i}><h3>{s.title}</h3><ul>{s.lines.map((l, j) => <li key={j}>{l}</li>)}</ul></section>)}
        {r.focus.length > 0 && <section><h3>For next week</h3><ol>{r.focus.map((l, j) => <li key={j}>{l}</li>)}</ol></section>}
        {r.answers.length > 0 && <section><h3>Your questions</h3>
          {r.answers.map((a) => { const st = done[a.q]; return (
            <div key={a.q} className={"card-box loop-answer" + (st ? " settled" : "")} data-q={a.q}>
              <p style={{ margin: 0 }}>{a.text}</p>
              {a.action && <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                {st === "done" ? <><span className="chip yuzu">✓ {actionLabel(a.action)}</span>{undos[a.q] && <button className="btn" disabled={busy === a.q} onClick={() => undo(a.q)}>Undo</button>}</>
                  : st === "dismissed" ? <span className="chip">Set aside</span>
                  : <><button className="btn primary" disabled={busy === a.q} onClick={() => act(a)} data-testid="loop-act">{actionLabel(a.action)}</button><button className="btn" disabled={busy === a.q} onClick={() => store.loopMark(r.week.start, a.q, "dismissed")}>Not now</button></>}
              </div>}
            </div>); })}
        </section>}
        {r.followUps.length > 0 && <section><h3>Last week's advice</h3><ul>{r.followUps.map((f, j) => <li key={j}>{f.text}{f.status && <span className="small muted"> — {STATUS[f.status] ?? f.status}</span>}</li>)}</ul></section>}
        {r.needsYou.length > 0 && <section><h3>Needs you</h3><ul>{r.needsYou.map((l, j) => <li key={j}>{l}</li>)}</ul></section>}
        {r.shipped.length > 0 && <section><h3>Fixed in the app</h3><ul>{r.shipped.map((s, j) => <li key={j}><b>{s.version}</b>: {s.what}</li>)}</ul></section>}
        {r.full.length > 0 && <details className="more-today" style={{ marginTop: 12 }}><summary><span className="grow">Full report</span></summary>{r.full.map((s, i) => <section key={i}><h3>{s.title}</h3><ul>{s.lines.map((l, j) => <li key={j}>{l}</li>)}</ul></section>)}</details>}
        {r.dropped > 0 && <p className="small muted" style={{ marginTop: 10 }}>{r.dropped} suggestion{r.dropped === 1 ? "" : "s"} asked for something Yuzu doesn't let a review change, so {r.dropped === 1 ? "it shows" : "they show"} as text only.</p>}
      </div>
    </Sheet>
  );
}

/** Settings → Weekly review: the switch, your question for Claude, Send now, and the reviews so far. */
export function LoopSettings() {
  const s = store.settings; store.getVersion();
  const [note, setNote] = useState(s.loopNote ?? ""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false); const [open, setOpen] = useState<LoopReview | null>(null);
  const google = !!savedToken();
  return (<>
    {open && <LoopReviewSheet review={open} onClose={() => setOpen(null)} />}
    <label className="row small" style={{ margin: "8px 0" }}><input type="checkbox" checked={s.claudeLoop} onChange={(e) => store.saveSettings({ claudeLoop: e.target.checked })} data-testid="loop-on" /> Send Claude a weekly packet and show its review</label>
    <p className="small muted" style={{ margin: "0 0 8px" }}>Each week Yuzu writes your numbers to Drive (My Apps → Yuzu → claude): reviews and recall by deck, the cards you keep forgetting, the ones you marked to improve, and any app errors. On Friday a scheduled Claude task reads it and writes a review back. Suggestions change nothing until you tap them, and each keeps an Undo. {google ? "" : "Needs Google (above)."}</p>
    {s.claudeLoop && <>
      <div className="field"><label htmlFor="loop-note" className="small">A question for this week's review (optional)</label>
        <textarea id="loop-note" rows={2} maxLength={1000} value={note} placeholder="e.g. Why is Renal so hard to keep?" onChange={(e) => setNote(e.target.value)} onBlur={() => { if (note !== (s.loopNote ?? "")) store.saveSettings({ loopNote: note }); }} /></div>
      <div className="row" style={{ gap: 8, alignItems: "center" }}>
        <button className="btn" disabled={busy} onClick={async () => { setBusy(true); if (note !== (s.loopNote ?? "")) await store.saveSettings({ loopNote: note }); setMsg(await store.loopTick(true)); setBusy(false); }} data-testid="loop-send">{busy ? "Sending…" : "Send now"}</button>
        <span className="small muted grow">{msg}</span>
      </div>
      {store.loopReviews.length > 0 && <div style={{ marginTop: 10 }}>{store.loopReviews.slice(0, 8).map((r) => { const n = store.loopOpen(r); return (
        <button key={r.week.start} className="stack" style={{ "--spine": "var(--sky)", marginBottom: 6, width: "100%" } as any} onClick={() => setOpen(r)}>
          <span className="name">{dmy(r.week.start)}{r.score ? ` · ${r.score.value}/100` : ""}<div className="meta">{r.headline || "Review"}{n ? ` · ${n} suggestion${n === 1 ? "" : "s"} waiting` : ""}</div></span>
        </button>); })}</div>}
    </>}
  </>);
}
