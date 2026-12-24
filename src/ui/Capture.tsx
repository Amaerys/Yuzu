// Quick capture: a thought or a photo saved in a few seconds. It waits in Drive's outbox; nothing in Yuzu turns it into a
// card by itself (2.4: the words say so; they used to promise "on its way to Claude" with no Claude step set up).
import { useEffect, useState } from "react";
import { readDraft, clearDraft } from "../lib/draft";
import { useDraft } from "./useDraft";
import { store } from "../lib/store";
import { IconClose } from "./icons";
import { shrinkImage } from "./Occlusion";
import { FileButton, Sheet, snackbar } from "./kit";

export function CaptureSheet({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState(() => { const d = readDraft<string>("capture"); return typeof d === "string" ? d : ""; }); const [image, setImage] = useState(""); const [busy, setBusy] = useState(false);
  useDraft("capture", text, !!text.trim()); // 2.14.3: what was typed and not yet captured survives a reload (the photo does not)
  const close = () => { clearDraft("capture"); onClose(); };
  useEffect(() => { store.refreshOutbox().catch(() => {}); }, []);
  store.getVersion(); const waiting = store.captures.filter((c) => !c.sent).length;
  return (
    <Sheet title="Capture" closeLabel="Close capture" onClose={close} dirty={!!text.trim() || !!image} discard="Discard this capture?" style={{ maxHeight: "92vh", overflow: "auto" }}>
      <p className="small muted" style={{ marginTop: 4 }}>Something you want as a card but can't make one for now. Write it or take a photo. It is kept here and, with Google connected, in Drive's outbox (My Apps › Yuzu). Yuzu does not turn it into a card by itself: make the card later, or have Claude read the outbox and send cards back to your Inbox if you have set that up.</p>
      <textarea className="typeans" rows={3} aria-label="Capture text" placeholder="What did you just learn or get wrong?" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="row" style={{ gap: 8, marginTop: 8, alignItems: "center", flexWrap: "wrap" }}>
        <FileButton label={image ? "Change photo" : "Add photo"} inputLabel="Photo" accept="image/*" capture="environment" onFile={async (f) => { setBusy(true); try { setImage(await shrinkImage(f, 1400)); } catch { snackbar("That file couldn't be read as a picture"); } finally { setBusy(false); } }} />
        {image && <img src={image} alt="" style={{ height: 48, borderRadius: 6 }} />}
        <span className="grow" />
        <button className="btn primary" disabled={busy || (!text.trim() && !image)} onClick={async () => { await store.addCapture({ text, image: image || undefined }); setText(""); setImage(""); snackbar(store.syncBackend() === "drive" ? "Captured: kept in Drive's outbox" : "Captured"); }}>Save</button>
      </div>
      {store.captures.length > 0 && <>
        <h2 style={{ marginTop: 14 }}>Captured</h2>
        {store.captures.slice(0, 8).map((c) => <div key={c.id} className="row small" style={{ gap: 8, margin: "6px 0", alignItems: "center" }}>
          {c.image && <img src={c.image} alt="" style={{ height: 32, borderRadius: 4 }} />}
          <span className="grow" style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.text || "(photo)"}{c.source !== "yuzu" ? ` · from ${c.source}` : ""}</span>
          <span className="chip">{c.sent ? "in Drive" : "waiting"}</span>
          <button className="icon-btn" aria-label="Remove capture" onClick={() => store.removeCapture(c.id)}><IconClose /></button>
        </div>)}
        {waiting > 0 && <p className="small muted" style={{ marginBottom: 0 }}>{waiting} waiting for Google to be connected.</p>}
      </>}
      {store.outboxCaptures.length > 0 && <>
        <h2 style={{ marginTop: 14 }}>In Drive's outbox from your other devices</h2>
        {store.outboxCaptures.slice(0, 8).map((c) => <div key={c.id} className="row small" style={{ gap: 8, margin: "6px 0", alignItems: "center" }}>
          <span className="grow" style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.text || (c.image ? "(photo)" : "(capture)")}{c.source && c.source !== "yuzu" ? ` · from ${c.source}` : ""}</span>
          <span className="chip">{c.device ? `kept on ${c.device}` : "in Drive"}</span>
        </div>)}
      </>}
    </Sheet>
  );
}
