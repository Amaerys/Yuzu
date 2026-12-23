// One person, one phone (23/12/2026): Yuzu for a friend, without Google.
// solo() is true for someone who opened Yuzu with nothing in it on or after this version and has not connected any sync. A device that
// already holds cards is never marked, so nothing changes there; connecting Google or GitHub ends it. Everything that only fits the
// owner's set-up (his other apps, shifts, Claude's inbox, Drive wording) hides behind solo(): text here, the rest by html.solo in
// css/zz-solo.css. The mark is a device key in localStorage: it is not part of the settings, a backup or a sync.
import { useState } from "react";
import { store } from "../lib/store";
import { confirmSheet, snackbar } from "./kit";

const KEY = "yuzu-solo";
let marked: boolean | null = null;
const read = () => { if (marked === null) { try { marked = localStorage.getItem(KEY) === "1"; } catch { marked = false; } } return marked; };
/** Signs that this device is part of a synced set-up, whatever its sign-in says today: shifts read from Drive, or Citrus planning
 *  its time. Both travel with the settings, so a backup restored on a new device brings them along. */
const ownSetUp = () => { const s = store.settings as any; return Object.keys(s?.google?.rota ?? {}).length > 0 || !!s?.citrusPlans; };
export function solo(): boolean {
  if (!read()) return false;
  // 2.5: once a sync was ever connected here, or the settings show a synced set-up, the mark goes for good. (It used to come back
  // whenever Google's sign-in lapsed, which is weekly for some accounts: a device with data would then have looked new again.)
  if (store.googleSignedIn() || store.syncConfigured() || ownSetUp()) { marked = false; try { localStorage.removeItem(KEY); } catch { /* this visit only */ } return false; }
  return true;
}
/** Called once the collection is read: an empty Yuzu with no sync is someone new. */
export async function markSolo(): Promise<void> {
  if (!read() && !store.cards.size && !store.notes.size && !store.reviews.length && !store.googleSignedIn() && !store.syncConfigured()) {
    marked = true; try { localStorage.setItem(KEY, "1"); } catch { /* this visit only */ }
    // "sent to Claude to rewrite" means nothing here: a card that keeps being forgotten asks instead
    if (store.settings.leechAction === "claude") await store.saveSettings({ leechAction: "ask" });
  }
  soloClass();
}
export function soloClass(): void { try { const on = solo(), c = document.documentElement.classList; if (c.contains("solo") !== on) c.toggle("solo", on); } catch { /* no page (tests) */ } }

export const isIos = () => typeof navigator !== "undefined" && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
export const isInstalled = () => { try { return matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true; } catch { return false; } };

/** Every file leaves through here. An iPhone gets its share sheet (Save to Files, AirDrop, WhatsApp): a plain download inside a Home Screen
 *  app opens a page that cannot be closed. A file that took long to make needs a fresh tap for that sheet, so Yuzu asks for one.
 *  Returns false when the person closed the sheet without saving. */
export async function saveFile(blob: Blob, name: string): Promise<boolean> {
  if (isIos() && typeof navigator.canShare === "function") {
    const tries: [string, string][] = [[name, blob.type || "application/octet-stream"]]; if (/json/.test(blob.type)) tries.push([name + ".txt", "text/plain"]); // a file type the phone will not share goes as plain text
    for (const [n, type] of tries) {
      const file = new File([blob], n, { type }); if (!navigator.canShare({ files: [file] })) continue;
      for (let i = 0; i < 2; i++) {
        try { await navigator.share({ files: [file] }); return true; }
        catch (e: any) {
          if (e?.name === "AbortError") return false;
          if (i || e?.name !== "NotAllowedError" || !(await confirmSheet({ title: "Your file is ready", sub: name, yes: "Save it", danger: false }))) { if (e?.name === "NotAllowedError" && !i) return false; break; }
        }
      }
    }
  }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 120000);
  return true;
}
export const backupName = (kind = "backup") => `yuzu-${kind}-${new Date().toLocaleDateString("en-GB").replace(/\//g, "-")}.json`;
/** A full backup, saved as a file and remembered as the last one. */
export async function saveBackup(onProgress?: (f: number) => void): Promise<boolean> {
  const blob = await store.backupBlob(false, onProgress); const ok = await saveFile(blob, backupName());
  if (ok) { try { localStorage.setItem("yuzu-last-backup", String(Date.now())); } catch { /* fine */ } } return ok;
}

/** An iPhone's Home Screen app has its own storage: what is done in Safari does not move into it. So: install first, then add cards. */
export function mustInstall(): boolean { try { return solo() && isIos() && !isInstalled() && sessionStorage.getItem("yuzu-web") !== "1"; } catch { return false; } }
export function InstallCard({ onWeb }: { onWeb: () => void }) {
  return <div className="card-box install-card" data-testid="install-card">
    <div style={{ fontWeight: 700, marginBottom: 6 }}>First: put Yuzu on your Home Screen</div>
    <ol className="small" style={{ margin: "0 0 8px", paddingLeft: 20 }}>
      <li>Tap <b>Share</b> (the square with an arrow). No Share button? Tap <b>•••</b> first.</li>
      <li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
      <li>Open Yuzu from its new icon and add your cards there.</li>
    </ol>
    <p className="small muted" style={{ margin: "0 0 10px" }}>Do this before you add cards: what you add in the browser does not move into the app. The app also works without internet.</p>
    <button className="btn" onClick={() => { try { sessionStorage.setItem("yuzu-web", "1"); } catch { /* asks again next time */ } onWeb(); }}>Use Yuzu in the browser instead</button>
  </div>;
}

/** Settings, top: a backup in place of the Google button. */
export function SoloTop() {
  const [pct, setPct] = useState<number | null>(null);
  let at = 0; try { at = Number(localStorage.getItem("yuzu-last-backup") ?? 0); } catch { /* fine */ }
  return <div className="sync-top" data-testid="solo-top">
    <button className="btn primary" disabled={pct !== null || !store.cards.size} onClick={async () => { setPct(0); try { if (await saveBackup((f) => setPct(Math.round(f * 100)))) snackbar("Backup saved. Keep it somewhere safe."); } catch (e: any) { snackbar("Backup failed: " + (e?.message ?? e)); } finally { setPct(null); } }}>{pct === null ? "Save a backup" : `Backing up… ${pct}%`}</button>
    <span className="small sync-line">{at ? `Last backup ${new Date(at).toLocaleDateString("en-GB")}` : "Your cards are on this device only"}</span>
  </div>;
}
