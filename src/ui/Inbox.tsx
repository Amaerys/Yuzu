// Inbox: packs (and curation files) that arrived in the inbox folder of the sync (Drive, or the GitHub repository).
// Nothing is added until the user reviews the cards and taps Add. A whole pack can be removed later.
import { Art } from "./Art";
import { confirmSheet } from "./kit";
import { useState } from "react";
import { fmtDate, fmtDateTime } from "../lib/dates";
import { store } from "../lib/store";
import { IconClose } from "./icons";
import { useBack } from "./useBack";
import { parsePack, describeInvalid, countOf } from "../import/pack";
import { str, strTags } from "../lib/coerce";
import { mapClozes } from "../lib/cloze";

const clean = (s: unknown) => mapClozes(str(s), (a) => `[${a}]`).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

function Review({ sha, onDone }: { sha: string; onDone: (result?: string) => void }) {
  const e = store.inbox.find((x) => x.sha === sha);
  const [dropped, setDropped] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  /* 2.2: what a deck file would change, worked out on a copy before it is applied */
  const [look, setLook] = useState<string[] | null>(null);
  if (!e) return null;
  // 2.1: a file that isn't the shape of a pack (no object at all, a name that isn't text, an empty option) is shown, not crashed on
  const p: any = e.pack && typeof e.pack === "object" ? e.pack : {};
  const title = str(p.name) || e.file;
  // 2.1: a failed Add no longer leaves the buttons greyed out for good, and what happened is said on the Inbox list afterwards
  const run = async (job: () => Promise<string | void>, failed: string) => {
    if (busy) return; setBusy(true); setMsg("");
    try { const r = await job(); onDone(typeof r === "string" ? r : undefined); }
    catch (err: any) { setMsg(`${failed}: ${err?.message ?? String(err)}`); }
    finally { setBusy(false); }
  };
  if (p.yuzu_curation === 1) {
    return (
      <div className="card-box">
        <b>{title}</b>
        <p className="small muted">A curation file: {Array.isArray(p.merges) ? p.merges.length : 0} merges, {Object.keys(p.decks && typeof p.decks === "object" ? p.decks : {}).length} category rules, {Object.values(p.tags && typeof p.tags === "object" ? p.tags : {}).reduce((a: number, v: any) => a + (Array.isArray(v) ? v.length : 0), 0).toLocaleString()} tag additions.</p>
        {look ? <ul className="imp-lines" data-testid="inbox-look">{look.map((l, i) => <li key={i}>{l}</li>)}</ul>
          : <p><button className="chip" disabled={busy} onClick={async () => { setLook(["Looking…"]); try { const [v] = await store.previewImports([{ name: title, json: e.pack }]); setLook([...v.lines, ...v.warn]); } catch (err: any) { setLook([`Yuzu could not look inside: ${err?.message ?? String(err)}`]); } }}>What will it change?</button></p>}
        <div className="row"><button className="btn primary grow" disabled={busy} onClick={() => run(() => store.acceptInbox(sha, "all"), "Could not apply it")}>{busy ? "Applying…" : "Apply"}</button><button className="btn" disabled={busy} onClick={() => run(async () => { await store.dismissInbox(sha); }, "Could not discard it")}>Discard</button></div>
        {msg && <p className="small">{msg}</p>}
      </div>
    );
  }
  const cards: any[] = Array.isArray(p.cards) ? p.cards : [];
  const keep = cards.length - dropped.size;
  // Broken cards are named before Add (they used to be called duplicates afterwards).
  const broken = (() => { try { return parsePack(p, []).invalid; } catch { return []; } })(); const brokenAt = new Set(broken.map((b) => b.index));
  return (
    <>
      <div className="card-box">
        <b>{title}</b>
        <div className="small muted">{countOf(cards.length, "card")} → {str(p.category) || "Medicine::Inbox"}{strTags(p.tags).length ? ` · ${strTags(p.tags).filter((t) => !t.startsWith("auto::")).join(", ")}` : ""}</div>
        {broken.length > 0 && <p className="small" style={{ marginBottom: 0 }}><b>{countOf(broken.length, "card")} will be left out as broken:</b> {describeInvalid(broken)}.</p>}
        <p className="small muted" style={{ marginBottom: 0 }}>Tap a card to drop it. Nothing is added until you tap Add.</p>
      </div>
      {cards.map((c, i) => (
        <button key={i} className="list-row" style={{ width: "100%", textAlign: "left", opacity: dropped.has(i) ? 0.4 : 1, flexDirection: "column", alignItems: "stretch", gap: 2 }} onClick={() => { const d = new Set(dropped); d.has(i) ? d.delete(i) : d.add(i); setDropped(d); }}>
          <span style={{ whiteSpace: "normal" }}>{dropped.has(i) ? "✗ " : ""}{brokenAt.has(i) ? "broken · " : ""}{clean(c?.text ?? c?.front ?? c?.question ?? (Array.isArray(c?.masks) ? `${str(c.front) || "Image"} (image occlusion, ${countOf(c.masks.length, "box", "boxes")})` : ""))}</span>
          {(c?.back || c?.extra || Array.isArray(c?.options) || Array.isArray(c?.masks)) && <span className="small muted" style={{ whiteSpace: "normal" }}>{clean(c.back ?? c.extra ?? (Array.isArray(c.options) ? c.options.map((o: any, i: number) => (typeof o === "string" ? (i === c.answer || String.fromCharCode(65 + i) === c.answer ? "✓ " : "") + o : (o?.correct ? "✓ " : "") + str(o?.text))).join(" · ") : (Array.isArray(c.masks) ? c.masks : []).map((m: any) => str(m?.label)).filter(Boolean).join(" · "))).slice(0, 160)}</span>}
        </button>
      ))}
      <div className="row" style={{ marginTop: 12, position: "sticky", bottom: "calc(76px + var(--safe-b))", background: "var(--ink)", padding: "8px 0" }}>
        <button className="btn primary grow" disabled={busy || keep === 0} onClick={() => run(() => store.acceptInbox(sha, cards.map((_, i) => i).filter((i) => !dropped.has(i))), "Could not add the pack")}>{busy ? "Adding…" : <>Add {countOf(keep, "card")}</>}</button>
        <button className="btn" disabled={busy} onClick={() => run(async () => { await store.dismissInbox(sha); }, "Could not discard it")}>Discard pack</button>
      </div>
      {msg && <p className="small" role="status">{msg}</p>}
    </>
  );
}

/** Inbox files that aren't a pack Yuzu can read (cut short, not JSON): said plainly, with the text to look at and a Remove. */
function BadFiles() {
  const [show, setShow] = useState<string | null>(null); const n = store.inboxBad.length;
  return <div className="card-box wp04-bad" style={{ margin: "10px 0" }}>
    <b>{n} file{n === 1 ? "" : "s"} in your inbox couldn't be read</b>
    <div className="small muted">Usually a pack Claude cut short. Ask Claude to send it again, then remove this one.</div>
    {store.inboxBad.map((f) => <div key={f.sha}>
      <div className="list-row"><span className="t">{f.file}<span className="small muted"> · {f.why}{f.size ? ` · ${f.size.toLocaleString()} bytes` : ""}</span></span>
        <button className="chip" aria-expanded={show === f.sha} onClick={() => setShow(show === f.sha ? null : f.sha)}>{show === f.sha ? "Hide text" : "Show text"}</button>
        <button className="chip" onClick={async () => { if (await confirmSheet({ title: `Remove “${f.file}”?`, sub: "It is deleted from the inbox folder on every device. Nothing in your collection changes.", yes: "Remove file" })) await store.removeBadInbox(f.sha); }}>Remove</button></div>
      {show === f.sha && <pre className="wp04-bad-text small">{f.text || "(empty)"}</pre>}
    </div>)}
  </div>;
}

export function Inbox({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  store.getVersion();
  useBack(true, () => (open ? setOpen(null) : onClose()));
  if (open) return <div className="screen"><div className="row"><h1 className="grow" style={{ margin: 0 }}>Review pack</h1><button className="icon-btn" aria-label="Back" onClick={() => setOpen(null)}><IconClose /></button></div><Review sha={open} onDone={(r) => { if (r) setMsg(r); setOpen(null); }} /></div>;
  return (
    <div className="screen">
      <div className="row"><h1 className="grow" style={{ margin: 0 }}>Inbox</h1><button className="icon-btn" aria-label="Close inbox" onClick={onClose}><IconClose /></button></div>
      <p className="small muted">Packs that you or Claude put in the <b>inbox</b> folder {store.syncBackend() === "drive" ? <>on Drive (My Apps › Yuzu › collection › inbox)</> : <>of your sync repository</>}. Review each one before it joins your collection.</p>
      {store.inbox.length === 0 && <div className="empty"><Art k="note" size={48} block />Nothing waiting. A pack put in the inbox folder shows here after the next sync.</div>}
      {store.inbox.map((e) => (
        <button key={e.sha} className="tree-row" style={{ width: "100%", textAlign: "left" }} onClick={() => setOpen(e.sha)}>
          <span className="name">{str(e.pack?.name) || e.file}</span>
          <span className="small muted">{e.pack?.yuzu_curation ? "curation" : countOf(Array.isArray(e.pack?.cards) ? e.pack.cards.length : 0, "card")}</span>
        </button>
      ))}
      {store.inboxBad.length > 0 && <BadFiles />}
      {store.packLog.length > 0 && (
        <>
          <h2>Added packs</h2>
          {store.packLog.map((p) => (
            <div key={p.id + p.at} className="list-row"><span className="t">{p.name} · {countOf(p.noteIds.length, "note")} · {fmtDate(p.at)}</span><button className="chip" onClick={async () => { if (await confirmSheet({ title: `Remove “${p.name}”?`, sub: `All ${countOf(p.noteIds.length, "note")}, their cards and review history go with it.`, yes: "Remove pack" })) setMsg(`Removed ${await store.removePack(p.id)} cards.`); }}>Remove</button></div>
          ))}
        </>
      )}
      {msg && <p className="small" role="status">{msg}</p>}
      <UndoLast onDone={setMsg} />
    </div>
  );
}
/** 2.2: a file accepted here can be taken back like one chosen in Settings (the last import only). */
function UndoLast({ onDone }: { onDone: (msg: string) => void }) {
  const [working, setWorking] = useState(false);
  const u = store.importUndo; if (!u) return null;
  const undo = async () => {
    if (!(await confirmSheet({ title: "Undo the last import?", sub: `${u.name}, ${fmtDateTime(u.doneAt)}. What it added is removed and what it changed goes back to how it was. Cards you have studied or changed in any way since are kept.${store.syncConfigured() ? " Yuzu syncs first, so that what you did on another device since is kept too." : ""}`, yes: "Undo import" }))) return;
    setWorking(true);
    try { onDone(await store.undoImport()); } catch (err: any) { onDone("The import was not undone. " + (err?.message ?? String(err))); } finally { setWorking(false); }
  };
  return <div className="imp-undo"><span className="small grow">Last import: {u.name}, {fmtDateTime(u.doneAt)}.</span><button className="btn" disabled={working} onClick={undo}>{working ? "Undoing…" : "Undo import"}</button></div>;
}
