// 2.3: the step before a study session (see lib/behind.ts). With nothing to look at (sync off, offline, just synced, Google
// would need a tap) the session opens in the same tick, exactly as before. Otherwise one look of at most 2.5 seconds; only when
// another device has synced since this one last did, one question: "Sync first" (Enter, pad A) or "Study now" (Esc, pad B).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { store } from "../lib/store";
import { whyNoLook, lookBehind, behindLine, waitForSync, syncFirst, type BehindStore } from "../lib/behind";
import { Sheet, snackbar } from "./kit";

type Phase =
  | { k: "look"; text: string }
  | { k: "ask"; line: string }
  | { k: "sync" };
/** A sync that was already running when the session was asked for is waited for this long, then the session starts. */
const RUNNING_MS = 4000;
/** Nothing is shown for a look this short (most are): no flicker on a good connection. */
const QUIET_MS = 400;

/**
 * `start(scope)` instead of opening the session directly; `open(scope, fresh)` is called exactly once per start, at once when no
 * look is needed. `fresh`: a sync just ran for this start (a session saved earlier is then built anew). `node` goes into the screen.
 */
export function useStudyGate<S>(open: (scope: S, fresh: boolean) => void): { start: (scope: S) => void; cancel: () => void; node: ReactNode; busy: boolean } {
  const [phase, setPhase] = useState<Phase | null>(null);
  const syncAt = useRef(0); const run = useRef(0); const scopeRef = useRef<S | null>(null); const openRef = useRef(open); openRef.current = open;
  const [shown, setShown] = useState(false); // the "looking" line, after QUIET_MS
  useEffect(() => { if (phase?.k !== "look") { setShown(false); return; } const t = setTimeout(() => setShown(true), QUIET_MS); return () => clearTimeout(t); }, [phase?.k]);
  useEffect(() => () => { run.current++; }, []);
  const bs: BehindStore = store;

  /** End this start: the session opens. */
  const go = (id: number, fresh = false) => { if (id !== run.current) return; run.current++; const s = scopeRef.current; scopeRef.current = null; setPhase(null); if (s !== null) openRef.current(s, fresh); };

  const lookRun = useRef(0);
  const start = (scope: S) => {
    // a second press while a look is under way: the newer wish, the same look (a held Enter on a slow line asked once per repeat)
    if (lookRun.current !== 0 && lookRun.current === run.current) { scopeRef.current = scope; return; }
    const id = ++run.current; scopeRef.current = scope;
    const why = whyNoLook(bs);
    if (why && why !== "syncing") { go(id); return; }
    lookRun.current = id;
    void (async () => { try {
      if (why === "syncing") {
        setPhase({ k: "look", text: "Finishing the sync…" });
        const ended = await waitForSync(bs, RUNNING_MS);
        go(id, ended && store.syncStatus.state === "ok"); return;
      }
      setPhase({ k: "look", text: "Checking your other device…" });
      const look = await lookBehind(bs);
      if (id !== run.current) return;
      if (look.state === "syncing") { const ended = await waitForSync(bs, RUNNING_MS); go(id, ended && store.syncStatus.state === "ok"); return; }
      if (look.state !== "behind") { go(id); return; }
      setPhase({ k: "ask", line: behindLine(look, store.settings.deviceName) });
    } finally { if (lookRun.current === id) lookRun.current = 0; } })();
  };
  // While the question is up, this device's own sync in the background may catch up: the question is then answered.
  useEffect(() => {
    if (phase?.k !== "ask") return; const since = Date.now();
    const iv = setInterval(() => { const st = store.syncStatus; if (st.state === "ok" && st.at >= since) go(run.current, true); }, 600);
    return () => clearInterval(iv);
  }, [phase?.k]);

  const syncNow = () => {
    const id = run.current; syncAt.current = Date.now(); setPhase({ k: "sync" });
    void syncFirst(bs).then((r) => {
      if (id !== run.current) return; // "Study now" was pressed meanwhile: the sync goes on behind the session
      if (!r.ok) snackbar(`The sync did not work${r.message ? ` (${r.message.replace(/[.\s]+$/, "").slice(0, 120)})` : ""}. Starting with what is on this device.`);
      go(id, r.ok);
    });
  };
  const studyNow = () => { if (phase?.k === "sync" && Date.now() - syncAt.current < 600) return; go(run.current); };
  // While it syncs, "Study now" is the one button: it takes the focus the pressed button left behind (Enter and pad A press it).
  const nowBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (phase?.k === "sync") nowBtn.current?.focus({ preventScroll: true }); }, [phase?.k]);

  let node: ReactNode = null;
  if (phase?.k === "look") node = shown ? <div className="toast row sync-gate-look" role="status" data-testid="sync-gate-look">{phase.text}</div> : null;
  else if (phase) {
    const syncing = phase.k === "sync";
    node = (
      <Sheet title={syncing ? "Syncing…" : "Sync first?"} onClose={studyNow} closeLabel="Study now" className="sync-gate" testId="sync-gate">
        {syncing
          ? <p className="sync-gate-line" role="status" aria-live="polite">{store.syncStatus.state === "syncing" && store.syncStatus.message ? store.syncStatus.message : "Syncing…"} The session starts as soon as it is done.</p>
          : <><p className="sync-gate-line" data-testid="sync-gate-line">{phase.line}</p><p className="small muted sync-gate-sub">This device has not picked that up yet. Syncing first means you don't get cards you already did there.</p></>}
        <div className="row sync-gate-btns">
          {!syncing && <button className="btn primary grow" autoFocus data-testid="sync-gate-sync" onClick={syncNow}>Sync first</button>}
          <button ref={nowBtn} className={"btn" + (syncing ? " grow" : "")} data-testid="sync-gate-now" onClick={studyNow}>Study now</button>
        </div>
        <p className="small muted sync-gate-keys">{syncing ? "Esc or B: study now, the sync goes on" : "Enter or A: sync first · Esc or B: study now · turn this off in Settings → Sync settings"}</p>
      </Sheet>
    );
  }
  /** Drop a start that is still being looked at or asked about (another session was opened directly). */
  const cancel = () => { run.current++; scopeRef.current = null; setPhase(null); };
  return { start, cancel, node, busy: phase !== null };
}
/** Would a session asked for right now be looked at first? (No request; the same test `start` makes.) */
export function studyLookWanted(): boolean { const w = whyNoLook(store); return w === null || w === "syncing"; }
