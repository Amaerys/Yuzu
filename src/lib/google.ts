// Google for the Citrus apps: one Google Cloud project, the same sign-in as Citrus Maxima and Orange — the Google
// Identity Services "token client". A tap opens Google's window once; afterwards a renewal (`prompt: ""`) goes through
// without any screen while you're signed in to Google in this browser. Phones only let that window open from a tap,
// so renewals happen on taps (Sync now, pull to sync, Connect), never in the background. No backend, no secret, no
// redirect URIs: the client only needs this app's origin among its authorised JavaScript origins. The one-hour token
// lives in localStorage on this device only.
// 2.2, "stay signed in": when Yuzu's Worker holds the client's secret (/api/google says ready), sign-in uses Google's
// authorization-code flow instead and the Worker hands back, next to the hour-long token, a locked "keep" blob (the
// refresh token, encrypted; worker/google.ts). The blob lives in localStorage beside the token; sending it back to the
// Worker gets a fresh token without any window, so sync no longer waits for a tap every hour. Without the secret, or
// when the Worker can't be reached, everything below works exactly as before.
//
// Drive layout — Citrus's (claude/drive-layout.md): folders are found by their citrusApp tag first (ANCHORS below), these old paths are the fallback:
//   My Apps/Rotas/                    the department's schedule files (read; Citrus Maxima/Rotas too, where Orange looks)
//   My Apps/hub/yuzu/status.json      Yuzu's "where I am" for Citrus (written)
//   My Apps/hub/citrus/plan.json      Citrus's plan: blocks per app and the shift of each day (read)
//   My Apps/Yuzu/collection/          the card collection (sync)      My Apps/Yuzu/media/   images and sounds (master copy)

import { tapSignIn, signInReturn, signOutShared, quietToken, sharedOn as sharedMark, SAY, type SharedKey } from "./quiet.js";

export const HUB_ROOT = "My Apps";
/** The shared "Citrus apps" web client (a public id). */
export const DEFAULT_CLIENT_ID = "753489712404-ra7ahu34gjl305b4ss1765idmqg7am5s.apps.googleusercontent.com";
export const SCOPE = "https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/userinfo.email";
const GIS = "https://accounts.google.com/gsi/client";
const TOKEN_KEY = "yuzu-google";
export interface GoogleToken { access: string; expires: number; email?: string; scope: string }

export class GoogleError extends Error { constructor(message: string, public status = 0, public auth = false, public retryable = false) { super(message); } }

// ---------------------------------------------------------------- token
export function savedToken(): GoogleToken | null { try { const t = JSON.parse(localStorage.getItem(TOKEN_KEY) || "null"); return t && (t.access || t.email) ? t : null; } catch { return null; } }
export function tokenValid(t = savedToken(), now = Date.now()): boolean { return !!t?.access && t.expires - now > 60000; }
export function forgetToken() { try { localStorage.removeItem(TOKEN_KEY); } catch { /* fine */ } }
function saveToken(t: GoogleToken) { try { localStorage.setItem(TOKEN_KEY, JSON.stringify(t)); } catch { /* fine */ } }
/** Keep who is signed in, drop the expired token (the Settings row then says "Reconnect"). */
export function expireToken() { const t = savedToken(); if (t) saveToken({ ...t, access: "", expires: 0 }); }

// ---------------------------------------------------------------- sign-in (GIS token client)
declare global { interface Window { google?: any } }
let gisLoading: Promise<void> | null = null;
/** Load Google's sign-in script (preloaded at start-up when signed in, so a tap can open the window straight away). */
export function loadGis(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new GoogleError("No browser."));
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gisLoading) return gisLoading;
  gisLoading = new Promise((res, rej) => {
    const s = document.createElement("script"); s.src = GIS; s.async = true;
    s.onload = () => res(); s.onerror = () => { gisLoading = null; rej(new GoogleError("Couldn't load Google sign-in. Are you online?", 0, false, true)); };
    document.head.appendChild(s);
  });
  return gisLoading;
}
/** Whether this moment is inside a tap (only then may Google's window open on a phone). */
export const inTap = () => (typeof navigator !== "undefined" && (navigator as any).userActivation ? !!(navigator as any).userActivation.isActive : true);

// ---- what happened last, for Settings → Google and Diagnostics (a sign-in that fails on one device is otherwise a mystery)
const EVENT_KEY = "yuzu-google-event";
export function lastSignInEvent(): { at: number; what: string } | null { try { return JSON.parse(localStorage.getItem(EVENT_KEY) || "null"); } catch { return null; } }
function noteEvent(what: string) { try { localStorage.setItem(EVENT_KEY, JSON.stringify({ at: Date.now(), what })); } catch { /* fine */ } }

// ---- two ways to sign in (Sudachi 1.4 / Mephisto 13.11, claude/cloud-model.md "Sign-in")
// "window": Google's own small window (the token client). It must open inside the tap, so the client is built at start-up
//   and the tap calls it straight away; awaiting Google's script inside the tap is what made the browser block the window
//   on a device that had never signed in (the Steam Deck, 18/11/2026).
// "page": this page goes to Google and comes back with the token in the address. For browsers that block or lose the
//   window (the Steam Deck's, some installed apps). Chosen by the owner in Settings, or automatically once the window
//   failed on this device. Needs https://yuzu.citrusgrove.dev/ under "Authorized redirect URIs" of the shared client.
const MODE_KEY = "yuzu-google-mode"; const BACK_KEY = "yuzu-google-back";
export type SignInMode = "window" | "page";
export function signInMode(): SignInMode { try { return localStorage.getItem(MODE_KEY) === "page" ? "page" : "window"; } catch { return "window"; } }
export function setSignInMode(m: SignInMode) { try { localStorage.setItem(MODE_KEY, m); } catch { /* fine */ } }
export const returnAddress = () => location.origin + location.pathname.replace(/index\.html$/, "");

type Pending = { resolve: (t: GoogleToken) => void; reject: (e: GoogleError) => void };
let client: any = null; let clientFor = ""; let pending: Pending | null = null; let closeGrace: ReturnType<typeof setTimeout> | undefined;
let codeClient: any = null; let codeFor = "";
const late: ((t: GoogleToken) => void)[] = [];
/** A token that arrived after the caller had given up (Google said "window closed" first): the store hears about it here. */
export function onLateToken(fn: (t: GoogleToken) => void) { late.push(fn); if (undelivered) { const t = undelivered; undelivered = null; setTimeout(() => { try { fn(t); } catch { /* fine */ } }, 0); } }
/** 2.2: a sign-in that finished before the store was listening (the page came back from Google while the cards were still loading) is handed over once it does. */
let undelivered: GoogleToken | null = null;
function tell(t: GoogleToken) { if (!late.length) { undelivered = t; return; } for (const fn of late) { try { fn(t); } catch { /* fine */ } } }
function keepToken(r: any): GoogleToken {
  const prev = savedToken();
  const t: GoogleToken = { access: r.access_token, expires: Date.now() + (Number(r.expires_in) || 3600) * 1000, scope: r.scope || SCOPE, email: prev?.email };
  saveToken(t); return t;
}
const driveAllowed = (r: any) => String(r.scope || "").split(/\s+/).includes("https://www.googleapis.com/auth/drive");
const NO_DRIVE = "Google signed you in but did not allow Drive. Tap Connect again and tick the box for Google Drive.";
/** Load Google's script and build the token client once, so a later tap opens the window at once (call at start-up). */
export async function prepareSignIn(clientId: string): Promise<boolean> {
  if (!clientId) return false;
  startKeeping(clientId);
  await loadGis();
  if (keepOn(clientId) && !(codeClient && codeFor === clientId)) buildCodeClient(clientId);
  if (client && clientFor === clientId) return true;
  client = window.google.accounts.oauth2.initTokenClient({
    client_id: clientId, scope: SCOPE, include_granted_scopes: true,
    callback: (r: any) => {
      // kept even when Google reported "window closed" first: on phones and installed apps the closing can be seen before
      // the answer arrives (Sudachi's sign-in loop of 18/11/2026)
      const p = pending; pending = null; clearTimeout(closeGrace);
      noteEvent(r?.error ? `window: ${r.error}` : "window: token");
      if (r?.error) { p?.reject(new GoogleError(/interaction|login_required|consent/.test(r.error) ? "Google needs you to sign in again." : `Google sign-in: ${r.error_description || r.error}`, 401, true)); return; }
      if (!r?.access_token) { p?.reject(new GoogleError("Google sent no sign-in. Tap Connect again.", 0, true)); return; }
      if (r.scope && !driveAllowed(r)) { p?.reject(new GoogleError(NO_DRIVE, 403, true)); return; }
      const t = keepToken(r); dropStaleKeep();
      if (p) p.resolve(t); else tell(t);
    },
    error_callback: windowFailed,
  });
  clientFor = clientId; return true;
}
/** Google's window did not open, or closed without an answer (the same for the token window and, 2.2, the code window). */
function windowFailed(e: any) {
  const type = e?.type || "error"; noteEvent(`window: ${type}`);
  if (!pending) return;
  if (type === "popup_closed") { // wait a little for an answer that is still on its way; never open a second window
    const p = pending; clearTimeout(closeGrace);
    closeGrace = setTimeout(() => { if (pending !== p) return; pending = null; setSignInMode("page");
      p.reject(new GoogleError("Google's window closed without its answer. Tap Connect once more: this time Google opens in this page and comes back here.", 0, true)); }, 8000);
    return;
  }
  const p = pending; pending = null;
  if (type === "popup_failed_to_open") setSignInMode("page"); // this browser blocks the window: use the page from now on
  p.reject(new GoogleError(type === "popup_failed_to_open" ? "This browser blocked Google's window. Tap Connect again: Google will open in this page and come back here." : `Google sign-in: ${e?.message || type}`, 0, true));
}
/** 2.2: the same window, asking for a code that Yuzu's Worker swaps for the token and the keep blob (only while the Worker is ready for this client). */
function buildCodeClient(clientId: string) {
  const prev = savedToken();
  codeClient = window.google.accounts.oauth2.initCodeClient({
    client_id: clientId, scope: SCOPE, include_granted_scopes: true, ux_mode: "popup", ...(prev?.email ? { login_hint: prev.email } : {}),
    callback: (r: any) => {
      const p = pending; pending = null; clearTimeout(closeGrace);
      noteEvent(r?.error ? `window: ${r.error}` : "window: code");
      if (r?.error) { p?.reject(new GoogleError(r.error === "access_denied" ? "Google sign-in was cancelled." : `Google sign-in: ${r.error_description || r.error}`, 401, true)); return; }
      if (!r?.code) { p?.reject(new GoogleError("Google sent no sign-in. Tap Connect again.", 0, true)); return; }
      if (r.scope && !driveAllowed(r)) { p?.reject(new GoogleError(NO_DRIVE, 403, true)); return; }
      redeem(r.code, "window").then((t) => { if (p) p.resolve(t); else tell(t); }, (e) => { if (p) p.reject(e); else failed(e?.message ?? "Google sign-in didn't finish. Tap Connect again."); });
    },
    error_callback: windowFailed,
  });
  codeFor = clientId;
}
/**
 * Get a token. Call from a tap. `renew`: the account already agreed, so Google answers without asking (a window flashes
 * and closes); otherwise it shows the account chooser and the consent screen. In "page" mode the page leaves for Google.
 */
export function signIn(clientId: string, { renew = false } = {}): Promise<GoogleToken> {
  if (familySignIn(clientId)) return tapSignIn({ clientId, scope: SCOPE, hint: savedToken()?.email ?? "" }).then(keepShared, (e) => {
    const m = e?.message ?? "Google sign-in didn't finish. Tap Sign in again.";
    throw new GoogleError(m !== SAY.offline && fellBack() ? m + EARLIER : m, 401, true);
  });
  if (!clientId) return Promise.reject(new GoogleError("No Google client ID (Settings → Google → advanced)."));
  if (signInMode() === "page") return signInPage(clientId, { renew });
  const prev = savedToken();
  const ask = () => new Promise<GoogleToken>((resolve, reject) => {
    if (pending) pending.reject(new GoogleError("Sign-in started again.", 0, true));
    pending = { resolve, reject }; clearTimeout(closeGrace); noteEvent("window: opening");
    // 2.2: with the Worker ready, the window asks for a code (it always shows Google's consent: that is what makes Google hand out a sign-in that lasts)
    if (keepOn(clientId)) { try { if (!(codeClient && codeFor === clientId)) buildCodeClient(clientId); codeClient.requestCode(); return; } catch { codeClient = null; /* Google's script has no code window here: the hour-long sign-in below still works */ } }
    client.requestAccessToken({ prompt: renew ? "" : "consent", ...(prev?.email ? { hint: prev.email, login_hint: prev.email } : {}) }); // synchronous: keeps the tap's permission to open a window
  });
  if (client && clientFor === clientId) return ask();
  return prepareSignIn(clientId).then(ask); // not ready yet (offline at start, or a new client id): may be blocked; then the page is used next time
}

/** Leave for Google's sign-in page; Yuzu opens again with the token in the address (`takeSignInReturn`). */
export function signInPage(clientId: string, { renew = false } = {}): Promise<GoogleToken> {
  const state = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
  const kept = keepOn(clientId); // 2.2: come back with a code for the Worker instead of a token (offline access; consent every time, or Google keeps nothing)
  try { localStorage.setItem(BACK_KEY, JSON.stringify({ state, at: Date.now(), search: location.search, ...(kept ? { code: true, redirect: returnAddress() } : {}) })); } catch { /* fine */ }
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: returnAddress(), response_type: kept ? "code" : "token", scope: SCOPE, include_granted_scopes: "true", state });
  if (kept) { q.set("access_type", "offline"); q.set("prompt", "consent"); }
  else if (!renew) q.set("prompt", "consent");
  const prev = savedToken(); if (prev?.email) q.set("login_hint", prev.email);
  noteEvent("page: away to Google");
  location.assign("https://accounts.google.com/o/oauth2/v2/auth?" + q);
  return new Promise(() => { /* the page is leaving */ });
}
/**
 * At start-up, before the first screen: if Google just sent us back, keep the token and wipe it from the address.
 * → null (nothing came back) | { ok: true } | { ok: false, message }. An answer this device didn't ask for is ignored.
 */
export function takeSignInReturn(): null | { ok: boolean; message?: string } {
  if (typeof location === "undefined") return null;
  if (sharedReturn()) { // the family's sign-in (quiet.js): it takes the answer off the address at once and the store hears of the token like a late one
    void signInReturn({ email: savedToken()?.email ?? "" }).then((r) => {
      if (r?.ok && r.key) { proved(); tell(keepShared(r.key)); }
      else if (r) { const m = r.message ?? "Google sign-in didn't finish. Tap Sign in again."; failed(fellBack() ? m + EARLIER : m); }
    });
    return null;
  }
  unfinished(); // the family's sign-in left for Google and never came back with an answer
  const viaCode = takeCodeReturn(); if (viaCode !== undefined) return viaCode;
  const h = location.hash || ""; if (!/[#&](access_token|error)=/.test(h)) return null;
  const r = Object.fromEntries(new URLSearchParams(h.slice(1)));
  let back: { state: string; at: number; search?: string } | null = null;
  try { back = JSON.parse(localStorage.getItem(BACK_KEY) || "null"); localStorage.removeItem(BACK_KEY); } catch { /* fine */ }
  try { history.replaceState(null, "", location.pathname + (back?.search ?? "")); } catch { /* fine */ }
  if (!back || back.state !== r.state || Date.now() - back.at > 30 * 60000) { noteEvent("page: answer not asked for (ignored)"); return { ok: false, message: "That Google answer wasn't for this sign-in. Tap Connect again." }; }
  if (r.error) { noteEvent(`page: ${r.error}`); return { ok: false, message: r.error === "access_denied" ? "Google sign-in was cancelled." : `Google sign-in: ${r.error}` }; }
  if (!driveAllowed(r)) { noteEvent("page: Drive not allowed"); return { ok: false, message: NO_DRIVE }; }
  keepToken(r); dropStaleKeep(); noteEvent("page: token"); return { ok: true };
}
/**
 * 2.2: back from Google's page with a code in the address (`?code=…&state=…`). Only an answer this device asked for in
 * code mode is taken; anything else in the address (a deep link) is left alone (→ undefined). The code is swapped by the
 * Worker in the background; the store hears of the token like a late one (onLateToken), so this returns null meanwhile.
 */
function takeCodeReturn(): undefined | null | { ok: boolean; message?: string } {
  const qs = location.search || ""; if (!/[?&](code|error)=/.test(qs) || !/[?&]state=/.test(qs)) return undefined;
  let back: { state: string; at: number; search?: string; code?: boolean; redirect?: string } | null = null;
  try { back = JSON.parse(localStorage.getItem(BACK_KEY) || "null"); } catch { /* fine */ }
  if (!back?.code) return undefined;
  const r = Object.fromEntries(new URLSearchParams(qs.slice(1)));
  // Only the answer to a sign-in this device began in the last half hour is taken. A sign-in left unfinished long ago, or
  // an address whose `state` is not ours (some other link with ?code=…&state=…), is left exactly as it is.
  if (!(Date.now() - back.at <= 30 * 60000)) { try { localStorage.removeItem(BACK_KEY); } catch { /* fine */ } return undefined; }
  if (back.state !== r.state) return undefined;
  try { localStorage.removeItem(BACK_KEY); } catch { /* fine */ }
  try { history.replaceState(null, "", location.pathname + (back.search ?? "")); } catch { /* fine */ }
  if (r.error || !r.code) { noteEvent(`page: ${r.error || "no code"}`); return { ok: false, message: r.error === "access_denied" ? "Google sign-in was cancelled." : `Google sign-in: ${r.error || "no answer"}` }; }
  if (r.scope && !driveAllowed(r)) { noteEvent("page: Drive not allowed"); return { ok: false, message: NO_DRIVE }; }
  noteEvent("page: code");
  // (the note "Google gave nothing to keep" stays when that is how it ended; a failure is told to the store, which shows it where a failed return shows)
  redeem(r.code, "page", back.redirect || returnAddress()).then((t) => { if (keepBlob()) noteEvent("page: token"); tell(t); }, (e) => { const m = e?.message ?? "Google sign-in didn't finish. Tap Connect again."; noteEvent(`page: ${m}`); failed(m); });
  return null;
}
export function signOut() {
  const t = savedToken(); if (family(DEFAULT_CLIENT_ID)) signOutShared(t?.access ? { access_token: t.access } : null); // for every Citrus app, and at Google
  try { if (t?.access && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(t.access, () => {}); } catch { /* fine */ }
  // 2.2: the kept sign-in ends too: the blob is forgotten here and Google is told to end the grant (through the Worker, which alone can open the blob)
  const keep = keepBlob(); forgetKeep(); clearTimeout(renewTimer);
  if (keep && typeof fetch !== "undefined") { try { void fetch(API + "/revoke", { method: "POST", cache: "no-store", keepalive: true, headers: API_HEADERS, body: JSON.stringify({ keep }), signal: within(8000) }).catch(() => {}); } catch { /* fine */ } }
  forgetToken();
}

// ---------------------------------------------------------------- one sign-in for all the Citrus apps (quiet.js, the same file in every app; worker/suite.ts)
/** On Yuzu's own address, with the family's client. Elsewhere (a test, a client id of his own) everything below works as before. */
export const familySignIn = (clientId: string) => family(clientId) && !earlierWay();
// 2.12: Yuzu's own sign-in (Google's window, kept by the Worker) works today, so it stays as the way back until the family's
// has finished once on this device. The family's sends the page to Google; when that does not come back with an answer
// (Google does not know this address yet, the service is away, the screen was closed), the next taps for a day use Yuzu's own.
const EARLIER_KEY = "yuzu-signin-earlier", PROVED_KEY = "yuzu-shared-proved", EARLIER_FOR = 24 * 3600000;
const EARLIER = " The next tap uses Yuzu's earlier sign-in.";
const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const backState = (): string => { try { const b = JSON.parse(lsGet("citrus.signin.back") || "null"); return typeof b?.state === "string" ? b.state : ""; } catch { return ""; } };
/** The family's sign-in has finished on this device at least once, from Yuzu's own page. */
export const sharedProved = (): boolean => lsGet(PROVED_KEY) === "1";
function proved() { try { localStorage.setItem(PROVED_KEY, "1"); localStorage.removeItem(EARLIER_KEY); } catch { /* fine */ } }
/** Taps use Yuzu's own earlier sign-in for now. */
export function earlierWay(now = Date.now()): boolean {
  try { const j = JSON.parse(lsGet(EARLIER_KEY) || "null"); return !!j && Number.isFinite(j.at) && now - j.at < EARLIER_FOR && now >= j.at - 60000; } catch { return false; }
}
/** The family's sign-in did not finish. → true when taps now go the earlier way (never once it has been proved here). */
function fellBack(): boolean {
  if (sharedProved() || !family(DEFAULT_CLIENT_ID)) return false;
  try { localStorage.setItem(EARLIER_KEY, JSON.stringify({ at: Date.now(), state: backState() })); noteEvent("shared: did not finish (the earlier sign-in for a day)"); return true; } catch { return false; }
}
/** At the start: a sign-in that left for Google and never came back with an answer (seen once for each try). */
function unfinished() {
  if (!family(DEFAULT_CLIENT_ID) || sharedProved()) return;
  const st = backState(); if (!st) return;
  let seen = ""; try { seen = JSON.parse(lsGet(EARLIER_KEY) || "null")?.state ?? ""; } catch { /* fine */ }
  if (seen !== st) fellBack();
}
const family = (clientId: string) => clientId === DEFAULT_CLIENT_ID && typeof location !== "undefined" && location.hostname === "yuzu.citrusgrove.dev";
/** Another Citrus app, or Yuzu, is signed in on this device: the next hour comes without a tap. */
const sharedOn = () => family(DEFAULT_CLIENT_ID) && sharedMark();
function keepShared(k: SharedKey): GoogleToken {
  dropStaleKeep(); // one lasting sign-in, not two
  const t: GoogleToken = { access: k.access_token, expires: k.exp, scope: SCOPE, email: k.email || savedToken()?.email }; saveToken(t); noteEvent("shared: signed in"); renewFails = 0; renewFailedAt = 0; scheduleRenew(); return t;
}
/** Is the answer in the address the one the shared sign-in asked for? */
function sharedReturn(): boolean {
  if (!family(DEFAULT_CLIENT_ID)) return false;
  try { const b = JSON.parse(localStorage.getItem("citrus.signin.back") || "null"), st = new URLSearchParams(location.search).get("state") ?? new URLSearchParams(location.hash.slice(1)).get("state"); return !!b?.state && b.state === st; } catch { return false; }
}

// ---------------------------------------------------------------- stay signed in (2.2)
const KEEP_KEY = "yuzu-google-keep", READY_KEY = "yuzu-google-keep-ready";
const API = "/api/google";
const API_HEADERS = { "content-type": "application/json", "X-Requested-With": "XmlHttpRequest" };
/** Renew this long before the hour is up, so a sync never meets a lapsed token while the app is open. */
export const RENEW_EARLY = 5 * 60000;
/** The locked sign-in this device keeps (only Yuzu's Worker can open it). null: none, the hourly tap applies. */
export function keepBlob(): string | null { try { return localStorage.getItem(KEEP_KEY) || null; } catch { return null; } }
/** Whether this device stays signed in by itself (for the Settings row). */
export const keepsSignedIn = (): boolean => !!keepBlob() || sharedOn();
function saveKeep(b: string) { try { localStorage.setItem(KEEP_KEY, b); localStorage.removeItem(NOKEEP_KEY); } catch { /* fine */ } }
/** 2.4.2: when Google last signed this device in through the Worker but handed out nothing to keep (asking again at once would only show its screen again). */
const NOKEEP_KEY = "yuzu-google-nokeep";
export const NOKEEP_WAIT = 24 * 3600000;
function noteNoKeep() { try { localStorage.setItem(NOKEEP_KEY, String(Date.now())); } catch { /* fine */ } }
function forgetKeep() { try { localStorage.removeItem(KEEP_KEY); } catch { /* fine */ } }
/** A sign-in that brought no new blob ends the kept one: otherwise the old blob (perhaps another account's) would renew itself back in an hour later. */
function dropStaleKeep() { if (keepBlob()) { forgetKeep(); clearTimeout(renewTimer); renewTimer = undefined; } }
/** How long the app waits for its Worker: the ready check, a renewal (shorter inside a tap, so Google's window can still open after it), the code exchange. */
export const WAIT = { ready: 4000, renew: 4000, renewInTap: 2500, token: 15000 };
/** A signal that gives up after `ms` (browsers without AbortSignal.timeout get the same from a controller). */
function within(ms: number): AbortSignal | undefined {
  try {
    if (typeof AbortSignal !== "undefined" && typeof (AbortSignal as any).timeout === "function") return (AbortSignal as any).timeout(ms);
    if (typeof AbortController !== "undefined") { const c = new AbortController(); const t = setTimeout(() => c.abort(), ms); (t as any)?.unref?.(); return c.signal; }
  } catch { /* no signal: `timed` still ends the wait */ }
  return undefined;
}
/** `p`, or a rejection after `ms`: a request that hangs (a captive Wi-Fi, a stalled connection) must never leave a sync or a tap waiting for ever. */
function timed<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => { const t = setTimeout(() => reject(new Error("timeout")), ms + 250); (t as any)?.unref?.(); p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); }); });
}
/** A sign-in that failed after Yuzu had already come back from Google (the code could not be swapped): told to the store, kept until it listens. */
const failedFns: ((message: string) => void)[] = []; let unfailed: string | null = null;
export function onSignInFailed(fn: (message: string) => void) { failedFns.push(fn); if (unfailed !== null) { const m = unfailed; unfailed = null; setTimeout(() => { try { fn(m); } catch { /* fine */ } }, 0); } }
function failed(message: string) { if (!failedFns.length) { unfailed = message; return; } for (const fn of failedFns) { try { fn(message); } catch { /* fine */ } } }
/** The client id the Worker keeps sign-ins for, from the last look ("" = it has no secret: the feature is off). Remembered, so a tap straight after start-up knows. */
let keepClientMem: string | null = null;
export function keepClient(): string { if (keepClientMem !== null) return keepClientMem; try { return localStorage.getItem(READY_KEY) || ""; } catch { return ""; } }
function setKeepClient(id: string) { keepClientMem = id; try { if (id) localStorage.setItem(READY_KEY, id); else localStorage.removeItem(READY_KEY); } catch { /* fine */ } }
/** Whether sign-in for this client goes through the Worker (the code flow) on this device. */
export const keepOn = (clientId: string): boolean => !!clientId && keepClient() === clientId;
/**
 * 2.4.2: a device signed in the hour-long way gets the sign-in that lasts on its next press of Sync, not only once its hour is
 * up: the Worker keeps sign-ins for this client, this device holds none, and Google did not decline to hand one out in the last day.
 */
export function keepWanted(clientId: string, now = Date.now()): boolean {
  if (!keepOn(clientId) || keepBlob() || sharedOn()) return false;
  let at = 0; try { at = Number(localStorage.getItem(NOKEEP_KEY)) || 0; } catch { /* fine */ }
  return !(at > 0 && now - at < NOKEEP_WAIT);
}
/** 2.4.2: an app left open asked the Worker once, at start, and never again: a secret added later was not noticed until the app
 *  was closed and opened. Now a device with nothing kept asks again when it comes back into view, at most this often. */
export const KEEP_RECHECK = 5 * 60000;
let keepCheckedAt = 0;
export function recheckKeepDue(hasKeep: boolean, checkedAt: number, now = Date.now()): boolean { return !hasKeep && now - checkedAt >= KEEP_RECHECK; }
/** Ask the Worker whether it holds the secret. Unreachable (offline, or the page isn't served by the Worker): the last answer stands. */
export async function checkKeep(): Promise<string> {
  keepCheckedAt = Date.now();
  try {
    const r = await timed(fetch(API, { cache: "no-store", signal: within(WAIT.ready) }), WAIT.ready); if (!r.ok) return keepClient();
    const j = await timed(r.json(), WAIT.ready);
    if (typeof j?.ready === "boolean") { setKeepClient(j.ready && typeof j.client_id === "string" ? j.client_id : ""); if (!j.ready) dropStaleKeep(); /* the secret was taken out: the blob opens nothing now, and "tap to sync" shows again */ }
  } catch { /* the last answer stands */ }
  return keepClient();
}
/** Swap Google's code for the token (and the keep blob) through the Worker. `flow` says how the code came: Google's window, or the page that came back. */
async function redeem(code: string, flow: "window" | "page", redirect_uri?: string): Promise<GoogleToken> {
  let j: any = null;
  try { const r = await timed(fetch(API + "/token", { method: "POST", cache: "no-store", headers: API_HEADERS, body: JSON.stringify(flow === "page" ? { code, flow, redirect_uri } : { code, flow }), signal: within(WAIT.token) }), WAIT.token); j = await timed(r.json().catch(() => null), WAIT.token); }
  catch { throw new GoogleError("Yuzu couldn't finish the Google sign-in: the connection dropped or took too long. Tap Connect again.", 0, true, true); }
  if ((j?.status === "ok" || j?.status === "nokeep") && j.access_token) {
    if (j.scope && !driveAllowed(j)) throw new GoogleError(NO_DRIVE, 403, true);
    if (typeof j.keep === "string" && j.keep) saveKeep(j.keep);
    else { dropStaleKeep(); noteNoKeep(); noteEvent("kept: Google gave nothing to keep (the hour-long sign-in works as before)"); }
    const t = keepToken(j); renewFails = 0; renewFailedAt = 0; scheduleRenew(); return t;
  }
  if (j?.status === "off") { setKeepClient(""); dropStaleKeep(); } // the secret was taken out: the next tap signs in the old way
  if (j?.why === "busy") throw new GoogleError("Too many sign-ins just now. Wait a minute, then tap Connect again.", 429, true, true);
  // Google did not accept the window's code for this client: the page way names its address outright, so use that from now on
  if (flow === "window" && j?.why === "redirect_uri_mismatch") { setSignInMode("page"); noteEvent("kept: the window's sign-in was not accepted (page from now on)"); throw new GoogleError("Google didn't accept that sign-in window. Tap Connect again: Google will open in this page and come back here.", 0, true); }
  throw new GoogleError("Google sign-in didn't finish. Tap Connect again.", 0, true);
}
/** What to do about renewing: `now` (the token has lapsed or is about to), otherwise in how many ms (null: nothing to renew with). */
export function renewPlan(t: GoogleToken | null, hasKeep: boolean, now = Date.now()): { now: boolean; inMs: number | null } {
  if (!hasKeep) return { now: false, inMs: null };
  const left = t?.access ? t.expires - now : 0;
  return left <= RENEW_EARLY ? { now: true, inMs: 0 } : { now: false, inMs: left - RENEW_EARLY };
}
let renewing: Promise<GoogleToken | null> | null = null; let renewTimer: ReturnType<typeof setTimeout> | undefined; let renewFailedAt = 0; let renewedAt = 0;
/** Failed renewals in a row (the clock waits longer after each) and whether somebody is waiting for the one under way. */
let renewFails = 0; let renewWanted = false;
const renewed: ((t: GoogleToken, byCaller: boolean) => void)[] = [];
/**
 * Told when a lapsed sign-in was renewed without a tap (the store then clears "needs a tap" and lets the waiting sync run).
 * Not a new sign-in: nothing about where Yuzu syncs changes. `byCaller`: a sync or a Drive call asked for this renewal and
 * carries on by itself, so no extra sync is needed for it.
 */
export function onRenewed(fn: (t: GoogleToken, byCaller: boolean) => void) { renewed.push(fn); }
/**
 * A fresh token through the Worker, without any window. → the token, or null when there is nothing kept, the device is
 * offline, the Worker can't be reached or takes too long, or Google wants a new sign-in (then the blob is forgotten and
 * the tap flow applies). It always settles. Calls made at the same time share one request; after a failure it waits half
 * a minute before asking again, so the tap that follows goes straight to Google's window.
 */
export function renewSilently(): Promise<GoogleToken | null> { return renewNow(true); }
function renewNow(byCaller: boolean): Promise<GoogleToken | null> {
  if (renewing) { if (byCaller) renewWanted = true; return renewing; }
  const keep = keepBlob(); if ((!keep && !sharedOn()) || typeof fetch === "undefined") return Promise.resolve(null);
  if (typeof navigator !== "undefined" && navigator.onLine === false) return Promise.resolve(null);
  if (Date.now() - renewFailedAt < 30000) return Promise.resolve(null);
  const lapsed = !tokenValid(); renewWanted = byCaller;
  const act = typeof navigator !== "undefined" ? (navigator as any).userActivation : null;
  const ms = act?.isActive ? WAIT.renewInTap : WAIT.renew;
  const fail = () => { renewFailedAt = Date.now(); renewFails++; return null; };
  const renewedNow = (t: GoogleToken) => { renewFailedAt = 0; renewFails = 0; renewedAt = Date.now(); scheduleRenew(); if (lapsed) { const by = renewWanted; for (const fn of renewed) { try { fn(t, by); } catch { /* fine */ } } } return t; };
  renewing = (async () => {
    try {
      if (!keep) { // no blob of its own: the family's sign-in hands out the next hour
        const k = await timed(quietToken({ clientId: DEFAULT_CLIENT_ID, scope: SCOPE, hint: savedToken()?.email ?? "", narrow: true }), 20000); // narrow: the service only, never Google's hidden frame
        if (!k) return fail(); noteEvent("shared: renewed");
        const t: GoogleToken = { access: k.access_token, expires: k.exp, scope: SCOPE, email: k.email || savedToken()?.email }; saveToken(t); return renewedNow(t);
      }
      const r = await timed(fetch(API + "/refresh", { method: "POST", cache: "no-store", headers: API_HEADERS, body: JSON.stringify({ keep }), signal: within(ms) }), ms);
      const j: any = await timed(r.json().catch(() => null), ms);
      if (keepBlob() !== keep) return null; // signed out (or signed in afresh) meanwhile: this answer is for nobody
      if (j?.status === "ok" && j.access_token) {
        // a token Google gave for a minute or less can't be used (and would have the clock renew in a loop): counts as a failure
        if ((Number(j.expires_in) || 3600) * 1000 <= 2 * 60000) { noteEvent("kept: Google's answer was too short-lived to use"); return fail(); }
        if (typeof j.keep === "string" && j.keep) saveKeep(j.keep);
        const t = keepToken(j); renewFailedAt = 0; renewFails = 0; renewedAt = Date.now(); noteEvent("kept: renewed"); scheduleRenew();
        if (lapsed) { const by = renewWanted; for (const fn of renewed) { try { fn(t, by); } catch { /* fine */ } } }
        return t;
      }
      if (j?.status === "signin") { forgetKeep(); renewFails = 0; noteEvent("kept: Google asks for a new sign-in"); return null; } // access removed, unused for months, older than 180 days, or the 7 days of a project in testing
      if (j?.status === "off") { setKeepClient(""); forgetKeep(); renewFails = 0; noteEvent("kept: switched off"); return null; } // the secret was taken out: back to the tap, and nothing asks again
      return fail();
    } catch { return fail(); }
    finally { renewing = null; renewWanted = false; }
  })();
  return renewing;
}
/** For the tests: forget the pause after a failure and the count of failures. */
export function resetRenewState() { renewFailedAt = 0; renewFails = 0; renewedAt = 0; clearTimeout(renewTimer); renewTimer = undefined; unfailed = null; }
/** How long the clock waits after `fails` failed renewals in a row: a minute, then twice as long each time, up to a quarter of an hour. */
export const renewRetryMs = (fails: number): number => Math.min(15 * 60000, 60000 * 2 ** Math.max(0, Math.min(10, fails - 1)));
/** Renew now when due, otherwise set the clock for five minutes before the hour is up. */
function scheduleRenew() {
  clearTimeout(renewTimer); renewTimer = undefined;
  const plan = renewPlan(savedToken(), keepsSignedIn() && !!savedToken()); if (plan.inMs === null) return;
  const again = (ms: number) => { renewTimer = setTimeout(scheduleRenew, Math.min(ms, 2 ** 31 - 1)); (renewTimer as any)?.unref?.(); };
  if (!plan.now) { again(plan.inMs + 1000); return; }
  if (Date.now() - renewedAt < 60000) { again(60000); return; } // just renewed and already due again (a very short token): never in a tight loop
  void renewNow(false).then((t) => { if (!t && keepsSignedIn()) again(renewRetryMs(renewFails)); }); // offline or the Worker out of reach: look again in a minute, then less and less often
}
let keeping = false;
/** Told after each look at the Worker (the Settings button's wording follows it). */
const keepLooked: (() => void)[] = [];
export function onKeepLooked(fn: () => void) { keepLooked.push(fn); }
/** Once, at start-up: ask the Worker whether it keeps sign-ins, renew a lapsed one, and keep renewing while the app is open or comes back into view. */
function startKeeping(clientId: string) {
  if (keeping || typeof window === "undefined" || typeof document === "undefined") return; keeping = true;
  const ask = () => { void checkKeep().then(() => { try { if (keepOn(clientId) && window.google?.accounts?.oauth2 && !(codeClient && codeFor === clientId)) buildCodeClient(clientId); } catch { /* built on the tap instead */ } for (const fn of keepLooked) { try { fn(); } catch { /* fine */ } } }); };
  ask();
  const look = () => { if (document.visibilityState === "hidden") return; scheduleRenew(); if (recheckKeepDue(keepsSignedIn(), keepCheckedAt)) ask(); };
  document.addEventListener("visibilitychange", look); window.addEventListener("online", look); window.addEventListener("focus", look);
  scheduleRenew();
}
/** The account's email, for the Settings row and the hint on the next sign-in. */
export async function whoAmI(): Promise<string> { try { const r = await gfetch("https://www.googleapis.com/oauth2/v3/userinfo"); const email = (await r.json())?.email ?? ""; const t = savedToken(); if (t && email) saveToken({ ...t, email }); return email; } catch { return savedToken()?.email ?? ""; } }

// ---------------------------------------------------------------- calls
/** Authenticated fetch with plain-word errors and retries; a 401 clears the saved token so the UI asks for a tap. */
let retryScale = 1;
/** Tests only: shrink the backoff waits (the waits themselves are what keeps a phone's sync alive on a bad connection). */
export function setRetryScale(x: number) { retryScale = x; }
export async function gfetch(url: string, init: RequestInit = {}, token = savedToken(), tries = 6): Promise<Response> {
  // 2.2: a lapsed token is renewed first when this device keeps its sign-in (no window, no tap)
  if (!tokenValid(token) && token && keepsSignedIn()) { const t = await renewSilently(); if (t) token = t; }
  let renewedHere = false;
  if (!token?.access) throw new GoogleError("Not connected to Google.", 401, true);
  if (typeof navigator !== "undefined" && navigator.onLine === false) throw new GoogleError("You're offline. Nothing is lost; Yuzu carries on when you're back online.", 0, false, true);
  let res: Response; let m = "";
  const wait = (attempt: number) => new Promise((r) => setTimeout(r, Math.min(16000, 800 * 2 ** attempt) * (0.75 + Math.random() * 0.5) * retryScale));
  for (let attempt = 0; ; attempt++) {
    // A phone's connection drops mid-request now and then (and when the app goes to the background): retry for ~25 s.
    try { res = await fetch(url, { ...init, cache: "no-store", headers: { ...(init.headers as any), Authorization: `Bearer ${token!.access}` } }); }
    catch (e: any) { if (attempt < tries - 1) { await wait(attempt); continue; } throw new GoogleError(`Google couldn't be reached — the connection dropped (${e?.message ?? "offline"}). Nothing is lost; Yuzu carries on from where it stopped.`, 0, false, true); }
    m = "";
    // 2.2: Google refused the token (ended early, or the clock is off): one renewal, then the same call again
    if (res.status === 401 && !renewedHere && keepBlob()) { renewedHere = true; renewFailedAt = 0; const t = await renewSilently(); if (t && t.access !== token!.access) { token = t; continue; } }
    if (res.status === 403 || res.status === 429) { try { const j = await res.clone().json(); m = j?.error?.message ?? ""; m += " " + (j?.error?.errors?.map((x: any) => x.reason).join(" ") ?? ""); } catch { /* no body */ } }
    // 2.1: a full Drive ("storageQuotaExceeded") is not a rate limit: no point waiting and trying again.
    const full = res.status === 403 && /storageQuotaExceeded|storage quota|teamDriveFileLimitExceeded/i.test(m);
    const slowDown = !full && (res.status === 429 || (res.status === 403 && /rate ?limit|ratelimit|userRateLimitExceeded|rateLimitExceeded|dailyLimitExceeded|quotaExceeded/i.test(m)));
    if ((slowDown || res.status >= 500) && attempt < 6) { await wait(attempt + 1); continue; }
    break;
  }
  if (res.ok || res.status === 404) return res;
  if (!m) { try { m = (await res.clone().json())?.error?.message ?? ""; } catch { /* no body */ } }
  if (res.status === 401 || (res.status === 403 && /insufficient|scope/i.test(m))) { expireToken(); throw new GoogleError("Google needs a tap to reconnect.", res.status, true); }
  if (res.status === 403 && /storageQuotaExceeded|storage quota|teamDriveFileLimitExceeded/i.test(m)) throw new GoogleError("Your Google Drive is full, so Yuzu can't save there. Free some space in Drive, then press Sync now. Your cards stay safe on this device.", 403);
  if (res.status === 403) throw /rate ?limit|ratelimit|userRateLimitExceeded|rateLimitExceeded|dailyLimitExceeded|quotaExceeded/i.test(m) ? new GoogleError("Google asked Yuzu to slow down; it carries on in a minute.", 403, false, true) : new GoogleError(`Google refused (403): ${m.trim() || "no permission"}.`, 403);
  if (res.status === 429 || res.status >= 500) throw new GoogleError(`Google is busy (${res.status}); Yuzu carries on in a minute.`, res.status, false, true);
  if (res.status === 412 || res.status === 409) throw new GoogleError("Drive changed while syncing.", res.status);
  throw new GoogleError(`Google ${res.status}: ${m || res.statusText}`, res.status);
}

// ---------------------------------------------------------------- Drive helpers (no app knowledge)
export const DRIVE = "https://www.googleapis.com/drive/v3", UPLOAD = "https://www.googleapis.com/upload/drive/v3";
export const FOLDER = "application/vnd.google-apps.folder", GSHEET = "application/vnd.google-apps.spreadsheet";
export const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export interface DriveFile { id: string; name: string; mimeType?: string; modifiedTime?: string; createdTime?: string; size?: number; md5?: string; props?: Record<string, string> }
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
const q = (p: Record<string, string>) => new URLSearchParams(p).toString();
export async function gjson(url: string, init?: RequestInit) { const r = await gfetch(url, init); return r.status === 404 ? null : r.status === 204 ? null : r.json(); }

export async function listFiles(o: { parent?: string | null; name?: string | null; folders?: boolean; pageSize?: number; all?: boolean; tag?: string }): Promise<DriveFile[]> {
  const parts = ["trashed = false"]; if (o.tag) parts.push(`appProperties has { key='citrusApp' and value='${esc(o.tag)}' }`); if (o.parent) parts.push(`'${esc(o.parent)}' in parents`); if (o.name) parts.push(`name = '${esc(o.name)}'`); if (o.folders) parts.push(`mimeType = '${FOLDER}'`);
  const out: DriveFile[] = []; let page: string | undefined;
  do {
    const j = await gjson(`${DRIVE}/files?${q({ q: parts.join(" and "), fields: "nextPageToken,files(id,name,mimeType,modifiedTime,createdTime,size,md5Checksum,appProperties)", pageSize: String(o.pageSize ?? (o.all ? 1000 : 100)), spaces: "drive", ...(page ? { pageToken: page } : {}) })}`);
    for (const f of j?.files ?? []) out.push({ id: f.id, name: f.name, mimeType: f.mimeType, modifiedTime: f.modifiedTime, createdTime: f.createdTime, size: Number(f.size) || 0, md5: f.md5Checksum, props: f.appProperties });
    page = o.all ? j?.nextPageToken : undefined;
  } while (page);
  return out;
}
/** A server-side copy of a Drive file into another folder (no bytes travel through this device). */
export async function copyFile(id: string, parent: string, name: string, props?: Record<string, string>): Promise<string> {
  const j = await gjson(`${DRIVE}/files/${encodeURIComponent(id)}/copy?fields=id`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, parents: [parent], ...(props ? { appProperties: props } : {}) }) }); return j.id;
}
/**
 * A create (POST) whose answer can be lost: Drive may have made the file although the phone never heard back, and a plain
 * retry makes a second one. So each create carries a client-made id (appProperties.yc); after a dropped connection the
 * folder is looked up for a file with that id before trying again, and the retry happens only when there is none.
 */
export const clientId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
async function createOnce(send: () => Promise<Response>, find: () => Promise<string | null>): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try { const r = await send(); const j = r.status === 404 ? null : await r.json(); if (!j?.id) throw new GoogleError("Drive did not return a file id."); return j.id; }
    catch (e) {
      if (!(e instanceof GoogleError) || !/couldn't be reached/.test(e.message) || attempt >= 5) throw e;
      await new Promise((r) => setTimeout(r, Math.min(16000, 800 * 2 ** attempt) * (0.75 + Math.random() * 0.5) * retryScale));
      const got = await find().catch(() => null); if (got) return got; // it was made after all: no second copy
    }
  }
}
const findMine = async (parent: string | null, name: string, yc: string, folders = false) => (await listFiles({ parent: parent ?? "root", name, folders })).find((f) => f.props?.yc === yc)?.id ?? null;
export async function createFolder(name: string, parent: string | null, tag?: string): Promise<string> {
  const yc = clientId(); const appProperties: Record<string, string> = tag ? { yc, citrusApp: tag } : { yc };
  return createOnce(() => gfetch(`${DRIVE}/files?fields=id`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, mimeType: FOLDER, appProperties, ...(parent ? { parents: [parent] } : {}) }) }, savedToken(), 1), () => findMine(parent, name, yc, true));
}
/** The folder at `path` under My Drive, created where missing; ids cached by path and re-checked only when a call about them fails. */
export async function ensureFolders(path: string[], cache: Record<string, string>): Promise<string> { return (await findFolders(path, cache, true))!; }
/** The folder at `path`, or null when it isn't there (with `create`, made where missing). */
// Folder ids from the cache are checked once per app session (one request for the deepest folder of a path vouches for the
// folders above it); until then every refresh spent a request per folder per call just to confirm ids it already had.
const verified = new Set<string>();
export function forgetVerified() { verified.clear(); }
/**
 * Citrus's Drive layout (claude/drive-layout.md, 17/11/2026): every app folder carries appProperties.citrusApp = "<id>" and
 * Citrus moves it into Citrus/… once every app that reads it finds it by that tag. So the first folder of each of these old
 * paths is found by its tag (oldest if several, checked once per app session), and only when nothing carries the tag does
 * Yuzu fall back to the old path, creating it there (tagged at once) if it is missing too. A tagged folder anywhere means a
 * path is never created, which is how twins would appear after a move. Yuzu never renames or moves these folders.
 */
export const ANCHORS: { path: string[]; tag: string }[] = [
  { path: [HUB_ROOT, "Yuzu"], tag: "yuzu-data" },        // collection/, media/, backups/, collection/inbox and outbox
  { path: [HUB_ROOT, "hub", "yuzu"], tag: "yuzu" },      // status.json
  { path: [HUB_ROOT, "hub", "citrus"], tag: "citrus" },  // plan.json (read)
  { path: [HUB_ROOT, "Rotas"], tag: "rotas" },           // the rota files (read)
];
const tagLooked = new Map<string, Promise<string | null>>(); // tag → its folder id this session (null: nothing carries it)
export function forgetTags() { tagLooked.clear(); }
/** The folder Citrus tagged `tag`: the oldest when there are several; null when none is tagged (yet). Errors are thrown, never read as "none". */
export function folderByTag(tag: string): Promise<string | null> {
  let p = tagLooked.get(tag);
  if (!p) { p = listFiles({ folders: true, tag }).then((f) => (f.length ? [...f].sort(byAge)[0].id : null)); p.catch(() => tagLooked.delete(tag)); tagLooked.set(tag, p); }
  return p;
}
export async function findFolders(path: string[], cache: Record<string, string>, create = false): Promise<string | null> {
  const full = path.join("/");
  const anchor = ANCHORS.find((a) => a.path.length <= path.length && a.path.every((n, i) => path[i] === n));
  let tagged: string | null = null;
  if (anchor) {
    const key = anchor.path.join("/"); tagged = await folderByTag(anchor.tag);
    if (tagged) {
      if (cache[key] !== tagged) { for (const k of Object.keys(cache)) if (k === key || k.startsWith(key + "/") || k.startsWith("?" + key)) delete cache[k]; cache[key] = tagged; } // found somewhere else (moved, or tagged after we cached the old path)
      verified.add(tagged); delete cache["?" + key];
    }
  }
  if (cache[full] && verified.has(cache[full])) return cache[full];
  if (cache[full]) { const ok = await gjson(`${DRIVE}/files/${encodeURIComponent(cache[full])}?fields=id,trashed`).then((f: any) => f && !f.trashed, () => false); if (ok) { verified.add(cache[full]); return cache[full]; } }
  // under a tagged folder the walk starts there: the old path above it (My Apps…) may be gone after Citrus's move
  let parent: string | null = tagged; let key = tagged ? anchor!.path.join("/") : "";
  for (const name of tagged ? path.slice(anchor!.path.length) : path) {
    key = key ? `${key}/${name}` : name; let id: string | null = cache[key] ?? null;
    if (id && !verified.has(id)) { const ok = await gjson(`${DRIVE}/files/${encodeURIComponent(id)}?fields=id,trashed`).then((f: any) => f && !f.trashed, () => false); if (!ok) { id = null; delete cache[key]; } else verified.add(id); }
    if (!id) {
      const miss = cache["?" + key]; // "not there" (looked up within the day, and the changes feed showed nothing made there since)
      if (!create && miss && Date.now() - Number(miss.split("|")[0]) < MISSING_MS) return null;
      const tagNow = anchor && key === anchor.path.join("/") ? anchor.tag : undefined; // the old path's own folder is made tagged at once
      id = await lookupFolder(parent, name, create, tagNow); if (!id) { cache["?" + key] = `${Date.now()}|${parent ?? "root"}|${name}`; return null; }
      delete cache["?" + key]; cache[key] = id; verified.add(id);
    }
    parent = id;
  }
  return parent;
}
const MISSING_MS = 86400000;
/** The changes feed showed `name` appear in folder `parent`: forget any "not there" kept for it. Returns whether one was. */
export function folderAppeared(cache: Record<string, string>, parent: string | undefined, name: string | undefined): boolean {
  let hit = false; if (!name) return false;
  for (const [k, v] of Object.entries(cache)) { if (k[0] !== "?") continue; const [, p, n] = v.split("|"); if (n === name && (p === parent || p === "root")) { delete cache[k]; hit = true; } }
  return hit;
}
// One lookup-or-create per folder at a time: the sync and the refresh both make "My Apps" on a fresh Drive, and without
// this each made its own (two "My Apps" folders, the apps' files split between them).
const inFlight = new Map<string, Promise<string | null>>();
function lookupFolder(parent: string | null, name: string, create: boolean, tag?: string): Promise<string | null> {
  const k = `${parent ?? "root"}/${name}/${create ? 1 : 0}`; const cur = inFlight.get(k); if (cur) return cur;
  const p = (async () => {
    const made = inFlight.get(`${parent ?? "root"}/${name}/1`); if (!create && made) return made; // a create in progress answers a lookup too
    let found = await listFiles({ parent: parent ?? "root", name, folders: true });
    if (!found.length && create) { await createFolder(name, parent, tag); found = await listFiles({ parent: parent ?? "root", name, folders: true }); } // listed again: another device may have made one at the same moment
    if (!found.length) return null;
    return found.length > 1 ? mergeTwins(found) : found[0].id;
  })().finally(() => inFlight.delete(k));
  inFlight.set(k, p); return p;
}
const byAge = (a: DriveFile, b: DriveFile) => ((a.createdTime ?? a.modifiedTime ?? "") < (b.createdTime ?? b.modifiedTime ?? "") ? -1 : (a.createdTime ?? a.modifiedTime ?? "") > (b.createdTime ?? b.modifiedTime ?? "") ? 1 : a.id < b.id ? -1 : 1);
/** Two folders of one name side by side: the oldest is kept (every device picks the same), the others' contents move into it and the empty twin goes to the bin. */
export async function mergeTwins(found: DriveFile[]): Promise<string> {
  const [keep, ...rest] = [...found].sort(byAge);
  for (const t of rest) {
    try {
      for (const c of await listFiles({ parent: t.id, all: true })) await gjson(`${DRIVE}/files/${encodeURIComponent(c.id)}?addParents=${encodeURIComponent(keep.id)}&removeParents=${encodeURIComponent(t.id)}&fields=id`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!(await listFiles({ parent: t.id })).length) await gjson(`${DRIVE}/files/${encodeURIComponent(t.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trashed: true }) });
    } catch { /* the next lookup tries again */ }
  }
  return keep.id;
}
// Partial downloads need Google to accept the Range header from a web page. If the first ranged read dies at the network level
// while a plain read of the same file works, the Range header is what's refused: remember that (a week) and read whole files.
const RB = "yuzu_range_broken"; let rangeVerified = false;
let rangeBrokenAt = (() => { try { return Number(localStorage.getItem(RB)) || 0; } catch { return 0; } })();
export function rangeSupported(): boolean { return !(rangeBrokenAt && Date.now() - rangeBrokenAt < 7 * 86400000); }
/** Tests: forget what was learned about partial downloads. */
export function resetRange() { rangeVerified = false; rangeBrokenAt = 0; try { localStorage.removeItem(RB); } catch { /* fine */ } }
/** A file's bytes (a Google Sheet as .xlsx); `range` [start, end] (inclusive) fetches only that slice. null when it's gone. */
export async function downloadBytes(f: DriveFile | string, range?: [number, number]): Promise<Uint8Array | null> {
  const file = typeof f === "string" ? { id: f } as DriveFile : f;
  const url = file.mimeType === GSHEET ? `${DRIVE}/files/${encodeURIComponent(file.id)}/export?mimeType=${encodeURIComponent(XLSX)}` : `${DRIVE}/files/${encodeURIComponent(file.id)}?alt=media`;
  const whole = async () => { const r = await gfetch(url); return r.status === 404 ? null : new Uint8Array(await r.arrayBuffer()); };
  const cut = (b: Uint8Array | null) => (b && range ? b.slice(range[0], range[1] + 1) : b);
  if (!range) return whole();
  if (!rangeSupported()) return cut(await whole());
  try {
    const r = await gfetch(url, { headers: { Range: `bytes=${range[0]}-${range[1]}` } }, savedToken(), rangeVerified ? 6 : 2); if (r.status === 404) return null;
    rangeVerified = true; const b = new Uint8Array(await r.arrayBuffer());
    return r.status === 200 && b.length > range[1] - range[0] + 1 ? b.slice(range[0], range[1] + 1) : b; // a server that ignored the Range
  } catch (e) {
    if (rangeVerified || !(e instanceof GoogleError) || !/couldn't be reached/.test(e.message)) throw e;
    const all = await whole(); // a real outage throws here and nothing is learned
    rangeBrokenAt = Date.now(); try { localStorage.setItem(RB, String(rangeBrokenAt)); } catch { /* fine */ }
    return cut(all);
  }
}
/** One metadata read (e.g. the manifest's appProperties) without downloading the file. */
export async function fileMeta(id: string, fields = "id,name,modifiedTime,trashed,appProperties"): Promise<any | null> { return gjson(`${DRIVE}/files/${encodeURIComponent(id)}?fields=${encodeURIComponent(fields)}`); }
/** The Drive changes feed: everything that changed in My Drive since `token` (one request when nothing did). */
export interface DriveChange { id: string; removed: boolean; name?: string; parents?: string[]; trashed?: boolean; size?: number; modifiedTime?: string; props?: Record<string, string> }
export async function changesSince(token: string, maxPages = 50): Promise<{ changes: DriveChange[]; token: string; more: boolean }> {
  const out: DriveChange[] = []; let t = token; let next = token;
  for (let i = 0; i < maxPages && t; i++) {
    const page = await gjson(`${DRIVE}/changes?pageToken=${encodeURIComponent(t)}&fields=${encodeURIComponent("nextPageToken,newStartPageToken,changes(fileId,removed,file(id,name,size,parents,trashed,modifiedTime,appProperties))")}&pageSize=1000&spaces=drive&includeRemoved=true`);
    if (!page) throw new GoogleError("Drive's change list restarted.", 410);
    for (const c of page.changes ?? []) { const f = c.file; out.push({ id: f?.id ?? c.fileId, removed: !!c.removed, name: f?.name, parents: f?.parents, trashed: f?.trashed, size: f ? Number(f.size) || 0 : 0, modifiedTime: f?.modifiedTime, props: f?.appProperties }); }
    if (page.newStartPageToken) { next = page.newStartPageToken; t = ""; } else { t = page.nextPageToken ?? ""; next = t || next; }
  }
  return { changes: out, token: next, more: !!t };
}
export async function startToken(): Promise<string> { return (await gjson(`${DRIVE}/changes/startPageToken`))?.startPageToken ?? ""; }
/** Write bytes/text as `name` in the folder: updated in place when an id is known (or found), else created. Returns the id. */
/**
 * Write a file into a folder: updated in place when its id is known (or found by name), else created. `props` are stored
 * as the file's appProperties (Yuzu keeps a content fingerprint there). `isNew`: the caller knows the file isn't there yet,
 * so no lookup by name is spent on it. Returns the id.
 */
export async function putFile(o: { parent: string; name: string; body: BodyInit; mime?: string; id?: string | null; props?: Record<string, string>; isNew?: boolean }): Promise<string> {
  const mime = o.mime ?? "application/json"; let id = o.id ?? null;
  if (!id && !o.isNew) id = (await listFiles({ parent: o.parent, name: o.name }))[0]?.id ?? null;
  if (id && !o.props) { await gfetch(`${UPLOAD}/files/${encodeURIComponent(id)}?uploadType=media&fields=id`, { method: "PATCH", headers: { "Content-Type": mime }, body: o.body }); return id; }
  const boundary = "yuzu" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const yc = id ? "" : clientId();
  const meta = id ? { ...(o.props ? { appProperties: o.props } : {}) } : { name: o.name, parents: [o.parent], mimeType: mime, appProperties: { ...(o.props ?? {}), yc } };
  const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`;
  const body = new Blob([head, o.body as BlobPart, `\r\n--${boundary}--`]);
  if (!id) return createOnce(() => gfetch(`${UPLOAD}/files?uploadType=multipart&fields=id`, { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body }, savedToken(), 1), () => findMine(o.parent, o.name, yc));
  const j = await gjson(`${UPLOAD}/files${id ? "/" + encodeURIComponent(id) : ""}?uploadType=multipart&fields=id`, { method: id ? "PATCH" : "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body });
  if (!j?.id) throw new GoogleError("Drive did not return a file id."); return j.id;
}
export async function deleteFile(id: string) { await gfetch(`${DRIVE}/files/${encodeURIComponent(id)}`, { method: "DELETE" }); }
