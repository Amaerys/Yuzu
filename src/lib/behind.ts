// 2.3: "Sync first?" before a study session. He studies on two devices; a session started on the one that has not yet pulled
// the other's answers shows cards he already did there. Before the first card, Yuzu takes one cheap look at what the other
// devices left (store.peekRemote: one request) and, only when something is waiting, asks once: sync first, or study now.
// It never stands in the way: no look when sync is off, when offline, right after a sync, when Google would need a tap, or
// while an import runs; a look that takes too long or fails just lets the session start, and is not tried again for a while.
import { savedToken, tokenValid, keepsSignedIn, renewSilently } from "./google";
import { isBusy } from "./busywork";

/** What this module needs of the store (the tests hand in a real Store; this keeps the module free of a cycle). */
export interface BehindStore {
  settings: { deviceName?: string; sync: { ask?: boolean } };
  syncStatus: { state: "idle" | "syncing" | "ok" | "error" | "off"; message: string; at: number };
  syncConfigured(): boolean; syncBackend(): "drive" | "github";
  peekRemote(signal?: AbortSignal): Promise<{ updatedAt: number; device?: string; seen: number; newer?: boolean } | "same" | null>;
  /** 2.4: set while the sync data was last seen written by a newer Yuzu than this one (the store keeps it; see store.newerYuzu). */
  newerYuzu?: unknown;
  sync(reason?: string): Promise<void>;
}
export type Skip = "turned off" | "sync off" | "offline" | "just synced" | "needs a tap" | "import running" | "look failed lately" | "newer Yuzu there";
export type Look =
  | { state: "skip"; why: Skip }
  /** a sync is running right now: wait for it (waitForSync), then start */
  | { state: "syncing" }
  | { state: "same" }
  /** another device has synced since this one last did: who (the name that device gave itself) and when, where the remote says */
  | { state: "behind"; device?: string; at?: number }
  /** 2.4: the other device runs a newer Yuzu (a higher data-format number). Not "behind": syncing first cannot help, this device
   *  neither pulls nor pushes until it is updated. The session starts on what is here; Today and Settings carry the line that says so. */
  | { state: "newer" }
  /** the look took too long or failed: the session starts */
  | { state: "unknown"; why: "timeout" | "error" };

export const LOOK_MS = 2500;
/** A sync this recent (or a look that found nothing new) makes another look pointless. */
export const FRESH_MS = 2 * 60000;
/** After a look that timed out or failed, session starts are left alone this long (a weak connection must not cost 2.5 s each time). */
export const QUIET_MS = 10 * 60000;
let quietUntil = 0, sameAt = -Infinity;
/** (tests) */
export function forgetLooks() { quietUntil = 0; sameAt = -Infinity; }

const online = () => typeof navigator === "undefined" || (navigator as any).onLine !== false;

/** Why no look is taken right now, without any request. Null: take one. */
export function whyNoLook(store: BehindStore, now = Date.now()): Skip | "syncing" | null {
  if (store.settings.sync.ask === false) return "turned off";
  if (!store.syncConfigured()) return "sync off";
  if (store.newerYuzu) return "newer Yuzu there"; // 2.4: known already, nothing to ask and nothing to look at before a session
  if (!online()) return "offline";
  if (isBusy()) return "import running";
  const st = store.syncStatus;
  if (st.state === "syncing") return "syncing";
  if (st.state === "ok" && now - st.at < FRESH_MS) return "just synced";
  if (now - sameAt < FRESH_MS) return "just synced";
  if (now < quietUntil) return "look failed lately";
  // Google's hour-long pass has run out and this device does not renew it by itself: only a tap on Google could look.
  if (store.syncBackend() === "drive" && !tokenValid() && !(savedToken() && keepsSignedIn())) return "needs a tap";
  return null;
}

/** One look, at most `timeoutMs` long. Never throws. */
export async function lookBehind(store: BehindStore, opts: { timeoutMs?: number; now?: number } = {}): Promise<Look> {
  const now = opts.now ?? Date.now(); const began = Date.now(); const why = whyNoLook(store, now);
  if (why === "syncing") return { state: "syncing" };
  if (why === "newer Yuzu there") return { state: "newer" };
  if (why) return { state: "skip", why };
  const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Look>((done) => { timer = setTimeout(() => done({ state: "unknown", why: "timeout" }), opts.timeoutMs ?? LOOK_MS); });
  const look = (async (): Promise<Look> => {
    try {
      if (store.syncBackend() === "drive" && !tokenValid() && !(await renewSilently())) return { state: "skip", why: "needs a tap" };
      const r = await store.peekRemote(ctl?.signal);
      if (r !== "same" && r !== null && r.newer) return { state: "newer" }; // 2.4: its own state, never "behind"
      if (r === "same" || r === null || r.updatedAt === r.seen) return { state: "same" };
      const st = store.syncStatus; if (st.state === "syncing") return { state: "syncing" }; if (st.state === "ok" && st.at >= began) return { state: "same" };
      return { state: "behind", device: r.device, at: r.updatedAt };
    } catch { return { state: "unknown", why: "error" }; }
  })();
  const res = await Promise.race([look, late]);
  clearTimeout(timer);
  if (res.state === "unknown") { quietUntil = now + QUIET_MS; try { ctl?.abort(); } catch { /* nothing to stop */ } }
  else if (res.state === "same") sameAt = now;
  return res;
}

/** "Phone synced 20 minutes ago." Says only what the remote told: no name when the name is this device's own or missing, no time when the time cannot be right. */
export function behindLine(look: { device?: string; at?: number }, myDevice = "", now = Date.now()): string {
  const d = (look.device ?? "").trim(); const mine = myDevice.trim().toLowerCase();
  const who = d && d.toLowerCase() !== mine && d.toLowerCase() !== "device" ? d.slice(0, 40) : "Another device";
  const ago = agoText(look.at, now);
  return ago ? `${who} synced ${ago}.` : `${who} has synced since this one last did.`;
}
/** "just now", "20 minutes ago", "about 3 hours ago", "yesterday", "4 days ago"; "" when the time is missing, ahead of this clock or absurdly old. */
export function agoText(at: number | undefined, now = Date.now()): string {
  if (!at || !Number.isFinite(at)) return "";
  const ms = now - at; if (ms < -2 * 60000 || ms > 400 * 86400000) return "";
  const min = Math.round(ms / 60000);
  if (min < 2) return "just now";
  if (min < 90) return `${min} minutes ago`;
  const h = Math.round(min / 60); if (h < 24) return `about ${h} hours ago`;
  const days = Math.round(h / 24); return days <= 1 ? "yesterday" : `${days} days ago`;
}

/** Wait for the sync that is running, at most `ms`. True: it ended in that time. */
export async function waitForSync(store: BehindStore, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (store.syncStatus.state === "syncing") { if (Date.now() >= until) return false; await new Promise<void>((r) => setTimeout(r, 100)); }
  return true;
}

/** "Sync first": a full sync, as the Sync now button does. Never throws; `message` is the sync's own line when it did not work. */
export async function syncFirst(store: BehindStore): Promise<{ ok: boolean; message: string }> {
  const from = Date.now();
  try { await store.sync("manual"); } catch (e: any) { return { ok: false, message: String(e?.message ?? e) }; }
  await waitForSync(store, 10 * 60000); // (another tab held the sync, or it was already running: its end is this one's end)
  const st = store.syncStatus;
  if (st.state === "ok" && st.at >= from - 1000) { sameAt = Date.now(); return { ok: true, message: st.message }; }
  return { ok: false, message: st.state === "error" || st.at >= from ? st.message : "the sync did not start" };
}
