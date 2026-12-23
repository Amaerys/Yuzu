// Signing in to Google, for every Citrus app. THE SAME FILE EVERYWHERE: change it in all the apps or in none.
//
// Google's key lasts an hour. There are three ways to the next one, tried in this order:
//   1. The shared sign-in. After one sign-in in any of the apps, a small service on the owner's own site (yuzu.citrusgrove.dev/api/google/suite,
//      code in the Yuzu repo: worker/suite.ts) keeps the lasting part, locked, in a cookie that no page can read, and hands out the next hour's
//      key. No window, no tap, and it counts for all the apps on this device.
//   2. The hidden frame (Google's "prompt=none"). Works in browsers that let Google read its own cookies in a frame; most phones don't.
//   3. A tap: the page goes to Google and comes back. `tapSignIn` always shows Google's screen, never prompt=none, so a tap can't go in circles.
// If the service can't be reached, 2 and 3 work without it (then for an hour at a time).
//
// An app uses it like this (its own google.js wraps it):
//   start of the app, before the address is read:  const back = await signInReturn({ email })     → null | { ok: true, key } | { ok: false, message }
//   a tap on Sign in, or on the top button:        const key = await tapSignIn({ clientId, scope, hint })   → the key, or the page leaves; throws an Error with a plain sentence
//   an hour later, by itself:                      const key = await quietToken({ clientId, scope, hint })  → the key or null, never throws
//   Sign out:                                      signOutShared(key)
// A key is { access_token, exp, email, own }; email may be ''; own: true means this app is on another Google account than the shared sign-in.
// Always pass the address this app already belongs to (email / hint): that is what keeps two accounts from being mixed up. The return address (this app's origin + "/") must be under "Authorized redirect URIs".
// narrow: true (Dragonfruit only) keeps the app to its own few permissions: it uses the shared sign-in when another app made one, but its own tap asks
// Google for nothing more, for an hour, and leaves nothing lasting behind (a clinic's computer).
// The short script at the top of index.html hands the frame's answer over and stops there, so the app never runs twice.

const SERVICE = 'https://yuzu.citrusgrove.dev/api/google/suite', MARK = 'citrus_on', DOMAIN = 'citrusgrove.dev';
const BACK = 'citrus.signin.back', DOWN = 'citrus.signin.down';
const GOOGLE = 'https://accounts.google.com/o/oauth2/v2/auth?';
/** What the one sign-in asks for: together, what all the apps need. (worker/suite.ts has the same list.) */
const ALL = ['openid', ...['userinfo.email', 'drive', 'drive.file', 'drive.appdata', 'calendar'].map((x) => 'https://www.googleapis.com/auth/' + x)].join(' ');
export const SAY = {
  offline: 'You are offline. Everything is safe on this device. Sign in when you are back online.',
  stopped: 'The Google screen was closed before it finished. Nothing changed. Tap Sign in to try again.',
  box: 'Google signed you in, but not every box was ticked. Tap Sign in again and tick them all.',
  old: 'That answer from Google was for an earlier try. Tap Sign in again.',
  late: 'Google said yes, but the sign-in did not finish. Tap Sign in once more.',
  stuck: 'Google did not open. Check the connection and tap Sign in again.',
  full: 'This device has no room left to start a sign-in. Free some space, then tap Sign in again.',
  other: (now, was) => `You picked ${now}, but this app belongs to ${was}. Tap Sign in and pick ${was}. To change accounts, use Sign out in Settings first.`,
  google: (e) => `Google could not sign you in (${e}). Tap Sign in to try again.`,
};
const ls = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); return true; } catch { return false; } } };
const json = (s) => { try { return JSON.parse(s || 'null'); } catch { return null; } };
const online = () => navigator.onLine !== false;
const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = (n) => b64u(crypto.getRandomValues(new Uint8Array(n)));
const same = (a, b) => !a || !b || a.trim().toLowerCase() === b.trim().toLowerCase();
/** Does this answer allow what the app needs? (The whole calendar also covers reading it.) */
const allows = (got, need) => { const g = String(got || '').split(/\s+/); return need.split(/\s+/).every((x) => !/drive|calendar/.test(x) || g.includes(x) || (/calendar/.test(x) && g.includes('https://www.googleapis.com/auth/calendar'))); };
const keyOf = (r) => ({ access_token: r.access_token, exp: Date.now() + (+r.expires_in || 3600) * 1000, email: r.email || '', own: r.why === 'account' });

// ── the service
// The marker cookie says which shared sign-in this device has: its id, or "out.<id>" after a sign-out that Google has not heard of yet.
const mark = () => { try { return (document.cookie.split(/;\s*/).find((c) => c.startsWith(MARK + '=')) || '').slice(MARK.length + 1); } catch { return ''; } };
const setMark = (v) => { try { document.cookie = `${MARK}=${v}; Domain=${DOMAIN}; Path=/; Max-Age=${v ? 15552000 : 0}; Secure; SameSite=Lax`; } catch {} };
const isOut = (m) => m.startsWith('out.');
/** Is there a shared sign-in on this device? (Known without a request, so an app used without Google never asks anybody.) */
export const sharedOn = () => !!mark() && !isOut(mark());
/** One question to the service. → its answer, or { status: 'away' } when it did not give one. Never throws. */
async function ask(path, body, ms) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(SERVICE + path, { method: 'POST', credentials: 'include', cache: 'no-store', headers: { 'content-type': 'application/json', 'x-requested-with': 'citrus' }, body: JSON.stringify(body), signal: ctl.signal }), j = await r.json(); return typeof j?.status === 'string' ? j : { status: 'away' }; }
  catch { return { status: 'away' }; } finally { clearTimeout(t); }
}
/** Finish a sign-out at Google: now, or by whichever app is opened next with a connection. Never while somebody is signing in. */
async function payOwed() {
  const m = mark(); if (!isOut(m) || !online() || leaving || returning || Date.now() - (json(ls.get(BACK))?.at || 0) < 600000) return;
  const r = await ask('/end', { id: m.slice(4) }, 10000); if (r.status === 'ok' && mark() === m) setMark('');
}
/** Sign out: at once on this device, for every app that shares the sign-in; then at Google, which ends it on the other devices too. An app on its own account ends only that. → true when it was the shared one */
export function signOutShared(key = null) {
  const m = mark(); round++; failedAt = 0; ls.set(BACK, null);
  if (m && !key?.own) { if (!isOut(m)) setMark('out.' + m); payOwed(); return true; }
  else if (key?.access_token) try { fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: key.access_token }) }).catch(() => {}); } catch {}
  return false;
}

// ── without a tap
let run = null, failedAt = 0, awayAt = 0, failedMark = '', round = 0;   // round: goes up with every sign-out, so an answer already on its way is thrown away
const GRACE = 1200;   // the frame has loaded something that is not our own page: Google wants a screen, so don't wait for the whole deadline
export const quietBusy = () => !!run;
/** For tests and after a real sign-in: forget the last "no". */
export const quietReset = () => { failedAt = awayAt = 0; };
/** → a key or null. Never throws. After a "no" it stays quiet for ten minutes (half a minute when the service was only out of reach). */
export function quietToken(o) {
  if (run) return run;
  if (!o.clientId || !online() || window.parent !== window || isOut(mark()) || (Date.now() - failedAt < 600000 && failedMark === mark()) || Date.now() - awayAt < 30000) return Promise.resolve(null);
  return run = (async () => {
    const mine = round, m = mark(); let r = null, away = false;
    if (sharedOn()) {
      const a = await ask('', {}, 8000); away = a.status === 'away' || a.status === 'error';
      if (a.status === 'ok' && a.access_token && same(a.email, o.hint) && allows(a.scope, o.scope)) return mine === round && !isOut(mark()) ? keyOf(a) : null;
      if (/^(invalid_grant|old|changed|twice|none)$/.test(a.why) && mark() === m) setMark('');   // it can't work any more; a newer one (another window) stays
    }
    r = o.narrow ? null : await frame(o); if (!r) { if (away) awayAt = Date.now(); else { failedAt = Date.now(); failedMark = mark(); } }
    return mine === round && !isOut(mark()) ? r : null;
  })().catch(() => null).finally(() => { run = null; });
}
function frame({ clientId, scope, hint = '', address = location.origin + '/', timeout = 9000 }) {
  const state = random(12), box = document.createElement('iframe');
  return new Promise((res) => {
    const end = (v) => { clearTimeout(timer); removeEventListener('message', hear); box.remove(); res(v); };
    const hear = (e) => {
      if (e.origin !== location.origin || e.source !== box.contentWindow || typeof e.data?.quiet !== 'string') return;
      const r = Object.fromEntries(new URLSearchParams(e.data.quiet));
      end(r.state === state && r.access_token && allows(r.scope, scope) ? keyOf({ ...r, email: '' }) : null);
    };
    let timer = setTimeout(() => end(null), timeout);
    box.addEventListener('load', () => { clearTimeout(timer); timer = setTimeout(() => end(null), GRACE); });
    addEventListener('message', hear);
    box.hidden = true; box.title = 'Google'; box.setAttribute('aria-hidden', 'true');
    box.src = GOOGLE + new URLSearchParams({ client_id: clientId, redirect_uri: address, response_type: 'token', scope, include_granted_scopes: 'true', prompt: 'none', state, ...(hint ? { login_hint: hint } : {}) });
    document.body.append(box);
  });
}
/** Keeps the key fresh while the app is on screen: five minutes before it ends, and when you come back to the app. */
export function keepFresh({ minutesLeft, renew }) {
  const look = () => { if (document.visibilityState === 'visible' && online() && minutesLeft() < 5) renew(); };
  setInterval(look, 60000); document.addEventListener('visibilitychange', look); addEventListener('online', () => { payOwed(); look(); });
  payOwed();
}

// ── with a tap
let leaving = null, returning = false;
/**
 * From a tap. → a key at once when another app is already signed in on this device; otherwise the page leaves for Google's own screen and the
 * app starts again with `signInReturn`. Throws an Error with one plain sentence when neither happened, so no tap ends in nothing.
 */
export function tapSignIn(o) { return leaving || (leaving = toGoogle(o).finally(() => { leaving = null; })); }
async function toGoogle({ clientId, scope, hint = '', narrow = false }) {
  if (!clientId) throw new Error('Add the Google client ID in Settings first.');
  if (!online()) throw new Error(SAY.offline);
  const address = location.origin + '/';
  // the service, unless it failed a sign-in in the last ten minutes. (Its answer also says whether it is there at all.)
  let a = { status: 'away' };
  if (Date.now() - (+ls.get(DOWN) || 0) > 600000) {
    a = await ask('', {}, 5000);
    if (a.status === 'ok' && a.access_token && same(a.email, hint) && allows(a.scope, scope)) { quietReset(); return keyOf(a); }
  }
  const lasting = !narrow && ['ok', 'signin'].includes(a.status) && !!crypto.subtle, state = random(18), q = new URLSearchParams({ client_id: clientId, redirect_uri: address, state, ...(hint ? { login_hint: hint } : {}) });
  const back = { state, at: Date.now(), search: location.search, hash: location.hash, scope };
  if (lasting) {
    back.verifier = random(48);
    const c = b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(back.verifier))));
    // "consent" is what makes Google hand out a sign-in that lasts
    for (const [k, v] of Object.entries({ response_type: 'code', scope: ALL, access_type: 'offline', prompt: 'consent', code_challenge: c, code_challenge_method: 'S256' })) q.set(k, v);
  } else for (const [k, v] of Object.entries({ response_type: 'token', scope, include_granted_scopes: String(!narrow) })) q.set(k, v);   // no prompt: Google shows a screen only when it needs one
  if (!ls.set(BACK, JSON.stringify(back))) throw new Error(SAY.full);
  return new Promise((_, no) => {
    // still here: Google did not open, or the way back was the back button (the browser then shows the old page again)
    const over = (m) => { clearTimeout(t); removeEventListener('pageshow', shown); no(new Error(m)); }, shown = (e) => { if (e.persisted) over(SAY.stopped); };
    const t = setTimeout(() => over(SAY.stuck), 20000); addEventListener('pageshow', shown);
    go.to(GOOGLE + q);
  });
}
/** Where a tap leads (a test puts its own here). */
export const go = { to: (u) => location.assign(u) };
/** At the start, before the address is read: did Google just send us back? Wipes its answer from the address either way. */
export async function signInReturn({ email = '' } = {}) {
  const hash = new URLSearchParams(location.hash.slice(1)), query = new URLSearchParams(location.search);
  const r = hash.has('access_token') || (hash.has('error') && hash.has('state')) ? hash : (query.has('code') || query.has('error')) && query.has('state') ? query : null;
  if (!r) return null;
  const back = json(ls.get(BACK)), ours = !!back && back.state === r.get('state'), no = (message) => ({ ok: false, message });
  history.replaceState(null, '', location.pathname + (ours ? (back.search || '') + (back.hash || '') : ''));
  if (!ours) return no(SAY.old);   // somebody else's answer: a sign-in under way is left as it is
  ls.set(BACK, null);
  if (r.get('error')) return no(/access_denied|interaction|login|consent|account/.test(r.get('error')) ? SAY.stopped : SAY.google(r.get('error').replace(/[^\w .-]/g, '').slice(0, 60)));
  returning = true;
  try {
    let a;
    if (r.has('code')) {
      if (!back.verifier) return no(SAY.old);
      a = await ask('/start', { code: r.get('code'), verifier: back.verifier, expect: email }, 20000);
      if (a.status === 'other') return no(SAY.other(a.email, email));
      if (a.status === 'scope' && a.why !== 'more') return no(SAY.box);
      // the service failed or is too busy: the next tap signs in without it, for an hour
      if (!a.access_token) { if (a.status !== 'signin') ls.set(DOWN, String(Date.now())); return no(SAY.late); }
    } else {
      a = { ...Object.fromEntries(r), why: '', email: await whose(r.get('access_token')) };
      if (!same(a.email, email)) return no(SAY.other(a.email, email));
      if (isOut(mark())) setMark('');   // signed in again after a sign-out: the old one is forgotten (its cookie opens nothing without the marker)
    }
    if (!allows(a.scope, back.scope)) return no(SAY.box);
    ls.set(DOWN, null); quietReset(); return { ok: true, key: keyOf(a) };
  } finally { returning = false; }
}
/** Whose Google account a key is for; '' when Google can't say just now. */
async function whose(accessToken) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
  try { const r = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', { headers: { Authorization: 'Bearer ' + accessToken }, signal: ctl.signal }); return r.ok ? (await r.json())?.user?.emailAddress || '' : ''; } catch { return ''; } finally { clearTimeout(t); }
}

// ── the button at the top: the same words and the same press in every app
/**
 * → { word, act }. act 'signin': the press goes to `tapSignIn`; 'sync': it syncs; '': wait, it is on its way (or there is no connection).
 * A press works also while the app is still trying by itself: nobody has to wait for that.
 */
export function topButton({ signedIn, syncing = false }) {
  if (!online()) return { word: 'Offline', act: '' };
  if (leaving) return { word: 'Opening Google…', act: '' };
  if (returning) return { word: 'Signing in…', act: '' };
  if (signedIn) return { word: syncing || run ? 'Syncing…' : '', act: syncing ? '' : 'sync' };
  return { word: run ? 'Syncing…' : 'Sign in', act: 'signin' };
}
/**
 * Paints it: signed out, a pill with the word stands where the round arrow was. `before`: this app has been signed in (then the pill has colour);
 * for somebody who never used Google it stays grey: an offer, not a warning, and nothing ever opens by itself. → the same as topButton
 */
export function showTop(pill, arrow, { signedIn, before = false, syncing = false }) {
  const t = topButton({ signedIn, syncing }), ask = !signedIn && !['Offline', 'Syncing…'].includes(t.word);
  pill.hidden = !ask; pill.disabled = t.act !== 'signin'; if (ask) pill.textContent = t.word;
  pill.classList.toggle('primary', before); pill.classList.toggle('ghost', !before); if (arrow) arrow.hidden = ask;
  return t;
}
