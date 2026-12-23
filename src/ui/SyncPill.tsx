import { useState } from "react";
import { store } from "../lib/store";
import { topButton } from "../lib/quiet.js";
import { snackbar } from "./kit";

/** The button at the top, the same words and the same press in every Citrus app: "Sign in" when signed out, a round arrow that syncs when signed in. */
export function SyncPill() {
  const [busy, setBusy] = useState(false);
  const github = store.syncBackend() !== "drive" && store.syncConfigured(), before = store.googleSignedIn();
  const t = topButton({ signedIn: github || store.googleConnected(), syncing: store.syncStatus.state === "syncing" });
  const word = busy && t.act === "signin" ? "Opening Google…" : t.word;
  const press = async () => {
    if (navigator.onLine === false) { snackbar("You are offline. Everything is safe on this device."); return; }
    if (t.act === "sync") { store.sync("manual").catch(() => {}); return; }
    if (t.act !== "signin") return;
    setBusy(true); try { await store.googleConnect(); } catch (e: any) { snackbar(e?.message ?? String(e)); } finally { setBusy(false); }
  };
  return <button type="button" className={"chip sync-pill" + (word === "Sign in" && before ? " yuzu" : "")} data-testid="sync-pill" aria-label={t.act === "signin" ? "Sign in to Google" : word || "Sync now"} disabled={busy || (!t.act && word !== "Offline")} onClick={press}>
    {word || <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 3v6h-6" /></svg>}
  </button>;
}
