// 2.4: the line that stays up while the sync data was last seen written by a newer Yuzu than this one (store.newerYuzu; the
// data-format number in lib/sync.ts). This device then sends nothing, deletes nothing and merges nothing; studying goes on with
// what is here. The line is shown on Today and in Settings until a look at the sync data finds a format this Yuzu knows.
import { useState } from "react";
import { store } from "../lib/store";

export const NEWER_SUB = "Until then nothing is sent or changed from this device. You can keep studying here: your answers stay on this device and sync once it is updated.";

/** Ask the browser for a newer Yuzu now. The usual "New version ready" line with its Update button appears when one has come down. */
async function lookForUpdate(): Promise<string> {
  try {
    const reg = await (navigator as any).serviceWorker?.getRegistration?.();
    if (!reg) return "This copy of Yuzu cannot fetch an update by itself. Reload the page while online, then press Sync.";
    await reg.update();
    if (reg.installing || reg.waiting) return "A newer Yuzu has come down. Press Update on the line that appears, then Sync.";
    return "No newer Yuzu came down just now. Close Yuzu fully and open it again while online, then press Sync.";
  } catch { return "Could not look for an update (offline?). Try again when this device is online."; }
}

export function NewerYuzuLine({ where }: { where: "today" | "settings" }) {
  store.getVersion();
  const line = store.newerLine(); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  if (!line) return null;
  // In Settings the Sync button's own line already carries the sentence while that is the sync's last word: it is not said twice.
  const said = where === "settings" && store.syncStatus.state === "error" && store.syncStatus.message === line;
  return (
    <div className="card-box newer-yuzu" role="status" data-testid={`newer-yuzu-${where}`} style={{ marginBottom: 10, borderColor: "var(--warn, var(--yuzu))" }}>
      {!said && <div style={{ fontWeight: 700 }} data-testid="newer-yuzu-line">{line}</div>}
      <div className="small muted">{NEWER_SUB}</div>
      <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 8 }}>
        <button className="btn" disabled={busy} onClick={async () => { setBusy(true); setMsg(await lookForUpdate()); setBusy(false); }}>Look for the update</button>
        <button className="btn" disabled={store.syncStatus.state === "syncing"} onClick={() => { store.sync().catch(() => {}); }}>Sync</button>
      </div>
      {msg && <div className="small" style={{ marginTop: 6 }} aria-live="polite">{msg}</div>}
    </div>
  );
}
