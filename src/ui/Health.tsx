// Deck health check (2.0): a read of one deck (or everything) for exact duplicates, cards that would show nothing and missing
// media, each with one fix that the existing tools can undo (merges: Similar cards › merged; pauses: the snackbar or Library).
import { useEffect, useState } from "react";
import { store } from "../lib/store";
import { noteTitle } from "../lib/render";
import { checkHealth, type Health as Report } from "../lib/health";
import { IconClose } from "./icons";
import { useBack } from "./useBack";
import { confirmSheet, snackbar } from "./kit";

const titleOf = (nid: string) => { const n = store.notes.get(nid); return n ? noteTitle(n, store.notetypeFor(n)) || "(empty card)" : "(gone)"; };

export function HealthCheck({ path, onClose }: { path: string; onClose: () => void }) {
  useBack(true, onClose);
  const [r, setR] = useState<Report | null>(null); const [busy, setBusy] = useState(""); const [run, setRun] = useState(0);
  useEffect(() => { let off = false; setR(null); (async () => {
    await store.mediaReady.catch(() => {}); await new Promise((res) => setTimeout(res, 30));
    const by = new Map<string, typeof store.cards extends Map<string, infer C> ? C[] : never>();
    for (const c of path ? store.cardsIn(path, "decks") : store.cards.values()) { const l = by.get(c.nid); if (l) l.push(c); else by.set(c.nid, [c]); }
    const notes = [...by.keys()].map((id) => store.notes.get(id)).filter((n): n is NonNullable<typeof n> => !!n);
    const out = checkHealth(notes, (id) => by.get(id) ?? [], (n) => store.notetypeFor(n), (name) => store.media.has(name));
    if (!off) setR(out);
  })(); return () => { off = true; }; }, [path, run]);
  const name = path ? path.split("::").pop() : "All decks";
  const dupeCount = r ? r.dupes.reduce((a, g) => a + g.length - 1, 0) : 0;
  const emptyCards = r ? r.empty.flatMap((e) => store.cardsOfNote(e.nid)).filter((c) => !c.suspended) : [];
  async function mergeAll() {
    if (!r || !(await confirmSheet({ title: `Merge ${dupeCount.toLocaleString()} duplicate${dupeCount === 1 ? "" : "s"}?`, sub: "Each copy joins the one you can still study (of those, the one with the most reviews): tags are combined and the stronger history wins. Library › Similar cards › merged can undo each one.", yes: "Merge them", danger: false }))) return;
    let i = 0;
    try { for (const g of r.dupes) for (const drop of g.slice(1)) { setBusy(`Merging ${i + 1} of ${dupeCount}`); await store.mergeNotes(g[0], drop); i++; } snackbar(`Merged ${i.toLocaleString()} duplicate${i === 1 ? "" : "s"}`); }
    catch (e: any) { snackbar(`Stopped after ${i.toLocaleString()} of ${dupeCount.toLocaleString()}: ${e?.message ?? String(e)}`); }
    finally { setBusy(""); setRun((x) => x + 1); }
  }
  async function pauseEmpty() {
    const ids = emptyCards.map((c) => c.id); if (!ids.length) return;
    await store.bulk(ids, { suspended: true }); snackbar(`Paused ${ids.length.toLocaleString()} blank card${ids.length === 1 ? "" : "s"}`, async () => { await store.bulk(ids, { suspended: false }); setRun((x) => x + 1); }); setRun((x) => x + 1);
  }
  const fine = r && !r.dupes.length && !emptyCards.length && !r.media.length;
  return (
    <div className="screen health" data-testid="health">
      <div className="row"><h1 className="grow" style={{ margin: 0 }}>Check {name}</h1><button className="icon-btn" aria-label="Close the check" onClick={onClose}><IconClose /></button></div>
      {!r ? <p className="small muted" role="status">Reading every card…</p> : <>
        <p className="small muted" role="status">{r.notes.toLocaleString()} notes and {r.cards.toLocaleString()} cards read. {fine ? "Everything looks right." : "Nothing changes until you tap a fix."}</p>
        {busy && <p className="small" role="status">{busy}</p>}
        <section className="card-box health-part">
          <h2>Exact duplicates <span className="chip">{dupeCount.toLocaleString()}</span></h2>
          {r.dupes.length ? <>
            <p className="small muted">The same text in every field, more than once. Near matches are under Library › Similar cards.</p>
            <ul className="small health-list">{r.dupes.slice(0, 40).map((g) => <li key={g[0]}>{titleOf(g[0])} <span className="muted">×{g.length}</span></li>)}{r.dupes.length > 40 && <li className="muted">and {r.dupes.length - 40} more</li>}</ul>
            <button className="btn primary" disabled={!!busy} onClick={mergeAll}>Merge the copies</button>
          </> : <p className="small muted">None.</p>}
        </section>
        <section className="card-box health-part">
          <h2>Blank cards <span className="chip">{emptyCards.length.toLocaleString()}</span></h2>
          {r.empty.length ? <>
            <p className="small muted">These would show an empty front. Pausing keeps them and their history; edit one to bring it back.</p>
            <ul className="small health-list">{r.empty.slice(0, 40).map((e) => <li key={e.nid}>{titleOf(e.nid)} <span className="muted">· {e.why}</span></li>)}{r.empty.length > 40 && <li className="muted">and {r.empty.length - 40} more</li>}</ul>
            {emptyCards.length > 0 && <button className="btn" disabled={!!busy} onClick={pauseEmpty}>Pause the blank cards</button>}
          </> : <p className="small muted">None.</p>}
        </section>
        <section className="card-box health-part">
          <h2>Missing pictures and sounds <span className="chip">{r.media.length.toLocaleString()}</span></h2>
          {r.media.length ? <>
            <p className="small muted">Files these cards use that aren't on this device. Settings › Media brings them in from Anki or Drive.</p>
            <ul className="small health-list">{r.media.slice(0, 40).map((m) => <li key={m.name}><b className="health-file" data-testid="health-file">{m.name}</b> <span className="muted">· {m.notes.length} card{m.notes.length === 1 ? "" : "s"}, e.g. {titleOf(m.notes[0])}</span></li>)}{r.media.length > 40 && <li className="muted">and {r.media.length - 40} more</li>}</ul>
          </> : <p className="small muted">None.</p>}
        </section>
        <button className="btn ghost block" onClick={() => setRun((x) => x + 1)}>Check again</button>
      </>}
    </div>
  );
}
