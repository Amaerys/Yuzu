// Hold a deck → Send to Claude (1.12.0): the deck's cards as a file Claude can read — straight to Drive (Yuzu → claude,
// in parts) when Google is connected, or as one file to attach in a chat. Claude sends back a curation file.
import { useMemo, useState } from "react";
import { store } from "../lib/store";
import { savedToken } from "../lib/google";
import { deckFileName, splitParts } from "../lib/deckexport";
import { Sheet, snackbar } from "./kit";

export function SendDeck({ path, onClose }: { path: string; onClose: () => void }) {
  const name = path.split("::").pop() ?? path;
  const [request, setRequest] = useState(""); const [busy, setBusy] = useState(false); const [done, setDone] = useState<{ names: string[]; count: number } | null>(null);
  // 2.1: built once when the sheet opens, not again on every letter typed in the request box (a big deck made typing lag)
  const { data, parts } = useMemo(() => { const data = store.deckExport(path); return { data, parts: splitParts(data.cards).length }; }, [path]);
  const google = !!savedToken();
  async function toDrive() {
    if (busy) return;
    setBusy(true);
    try { setDone(await store.sendDeckToDrive(path, request)); }
    catch (e: any) { snackbar(`Couldn't send to Drive: ${e?.message ?? e}`); } finally { setBusy(false); }
  }
  async function asFile() {
    const d = store.deckExport(path, request); const fname = deckFileName(path, new Date());
    const file = new File([JSON.stringify(d, null, 1)], fname, { type: "application/json" });
    try { if ((navigator as any).canShare?.({ files: [file] }) && window.matchMedia?.("(pointer: coarse)").matches) { await navigator.share({ files: [file], title: `Yuzu deck: ${name}`, text: request || "Please improve this Yuzu deck and send back a curation file." }); onClose(); return; } } catch (e: any) { if (e?.name === "AbortError") return; }
    const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = fname; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    snackbar(`Saved ${fname}. Attach it in a chat with Claude.`); onClose();
  }
  const say = done ? `Read ${done.names.length === 1 ? done.names[0] : `the ${done.names.length} files starting ${done.names[0].replace(/-p01\.json$/, "")}`} from my Yuzu claude folder on Drive${request.trim() ? ` and ${request.trim()}` : ""}.` : "";
  return (
    <Sheet title={`Send “${name}” to Claude`} label="Send to Claude" onClose={onClose} dirty={!!request && !done} testId="send-deck">
      {done ? (<>
        <p style={{ margin: "4px 0 8px" }}><b>{done.count.toLocaleString()} card{done.count === 1 ? "" : "s"}</b> sent to Drive (Yuzu → claude){done.names.length > 1 ? `, in ${done.names.length} files` : ""}.</p>
        <p className="small muted" style={{ margin: "0 0 6px" }}>Now tell Claude:</p>
        <div className="card-box" style={{ userSelect: "text" }} data-testid="send-deck-say">{say}</div>
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <button className="btn primary" onClick={async () => { try { await navigator.clipboard.writeText(say); snackbar("Copied"); } catch { snackbar("Select the text and copy it"); } }}>Copy</button>
          <button className="btn" onClick={onClose}>Done</button>
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>Claude's changes come back as a file: it shows up in your Inbox after a sync, or import it in Settings → Import. Nothing changes until you accept it.</p>
      </>) : (<>
        <p className="small muted" style={{ margin: "2px 0 10px" }}>{data.count.toLocaleString()} card{data.count === 1 ? "" : "s"}, with everything inside this deck.{data.count > 600 ? " That's a lot for one go: a smaller deck inside it comes back faster and better." : ""}</p>
        <div className="field"><label htmlFor="send-deck-req" className="small">What should Claude do? (optional)</label>
          <textarea id="send-deck-req" rows={2} maxLength={1000} value={request} placeholder="e.g. add diagrams where they help; split the long cards" onChange={(e) => setRequest(e.target.value)} /></div>
        <div className="row wrap" style={{ gap: 8, marginTop: 4 }}>
          {google && <button className="btn primary" disabled={busy || !data.count} onClick={toDrive} data-testid="send-deck-drive">{busy ? "Sending…" : `To Drive${parts > 1 ? ` (${parts} files)` : ""}`}</button>}
          <button className={"btn" + (google ? "" : " primary")} disabled={busy || !data.count} onClick={asFile} data-testid="send-deck-file">As a file</button>
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>{google ? "To Drive: Claude reads it from your Drive, nothing to attach. As a file: attach it in a chat yourself." : "Connect Google (Settings → Google) to send it straight to Drive."} Pictures and sounds stay in Yuzu; the file names them.</p>
      </>)}
    </Sheet>
  );
}
