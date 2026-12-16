// A plain-text problem report (2.0): what Claude needs to find a bug, without card text, names, tokens or addresses.
import { readErrors } from "./errlog";
import { speedLine } from "./perfmon";
import { store } from "./store";
declare const __VERSION__: string;

export async function problemReport(extra = ""): Promise<string> {
  const L: string[] = [`Yuzu ${__VERSION__} problem report, ${new Date().toISOString()}`];
  try { L.push(`Browser: ${navigator.userAgent}`); } catch { /* fine */ }
  try { L.push(`Screen: ${innerWidth}×${innerHeight} at ${devicePixelRatio}x, ${matchMedia("(pointer: coarse)").matches ? "touch" : "mouse"}, ${matchMedia("(display-mode: standalone)").matches ? "installed app" : "browser tab"}, ${navigator.onLine ? "online" : "offline"}`); } catch { /* fine */ }
  try { const e = await navigator.storage?.estimate?.(); const p = await navigator.storage?.persisted?.(); L.push(`Storage: ${e?.usage !== undefined ? Math.round(e.usage / 1048576) + " MB used" : "?"}${e?.quota ? ` of ${(e.quota / 1073741824).toFixed(1)} GB` : ""}, protected: ${p ? "yes" : "no"}`); } catch { /* fine */ }
  try { L.push(`Collection: ${store.notes.size} notes, ${store.cards.size} cards (${[...store.cards.values()].filter((c) => c.suspended).length} paused), ${store.reviews.length} reviews, ${store.media.size} media files`); } catch { /* fine */ }
  try { L.push(`Sync: ${store.syncBackend()}${store.syncConfigured() ? "" : " (not set up)"}`); } catch { /* fine */ }
  try { const v = (k: string) => localStorage.getItem(k) ?? "default"; L.push(`Language: German voice ${v("yuzu-voice-de")}, speed ${v("yuzu-voice-speed")}, dictation ${v("yuzu-dictation")}, speakers ${v("yuzu-saybtn")}, colours ${v("yuzu-gender")}`); } catch { /* fine */ }
  try { L.push(`Speech: ${typeof speechSynthesis === "undefined" ? "none" : speechSynthesis.getVoices().length + " voices"}`); } catch { /* fine */ }
  try { const sp = speedLine(); if (sp) L.push(`Speed: ${sp}`); } catch { /* fine */ }
  try { if (store.loadNotes.length) L.push(`On load: ${store.loadNotes.join("; ")}`); } catch { /* fine */ }
  if (extra) L.push(`What happened: ${extra}`);
  const errs = readErrors(); L.push("", errs.length ? `Last ${errs.length} problems (newest first):` : "No problems logged.");
  for (const e of errs) L.push(`- ${new Date(e.at).toISOString()} [${e.where}${e.v && e.v !== __VERSION__ ? ", " + e.v : ""}] ${e.message}${e.stack ? "\n    " + e.stack.split("\n").slice(1, 4).join("\n    ") : ""}`);
  return L.join("\n");
}

/** Copies the report; where the clipboard is refused, saves it as a file instead. Returns what happened. */
export async function copyReport(extra = ""): Promise<"copied" | "saved"> {
  const text = await problemReport(extra);
  try { await navigator.clipboard.writeText(text); return "copied"; } catch { /* no clipboard: a file */ }
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" })); a.download = `yuzu-report-${Date.now()}.txt`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return "saved";
}
