// Copied unchanged from the shared part (handover/shared-core/feedback/feedback.js, 24/12/2026). Change it there, then copy it again.
// "Needs a fix or an idea": the one way these apps reach Claude. The owner types a line, may add a picture, and it goes to a folder on their
// own Drive (tag citrusApp = feedback, one file per app). Nothing here calls Claude and nothing comes back by itself: a session reads the file
// when the owner asks and marks what it read or did. Shared by every app and the same in all of them; it knows no app. See README.md.
//
//   const fb = createFeedback({ key, app, name, version, screen, signedIn, api })
//     key       where it is kept on this device, in the app's own prefix ('zest.feedback')
//     app, name the app's tag on Drive and what the owner calls it ('mandarin', 'Opus')
//     version   the running version;  screen()  the page that is open, in the owner's words
//     signedIn()  a Google key is at hand;  api(url, opts)  a fetch with that key → the parsed JSON, or with opts.raw an ArrayBuffer;
//               it throws an error with .status (404 …) when Google says no
//     look      colours where the app has its own names ({ bg, in, text, dim, line, go, on, r });  note  a line of warning under the box;  pictures: false  no pictures
//   fb.row()            the quiet entry, the last thing in Settings
//   fb.open({ kind, id, title, hush })   the sheet, from a menu, about one item. hush: the title is a person's name or the like: neither it nor the id is sent
//   fb.flush()  send now;   fb.waiting()  how many still wait here
// From any other file of the app: about(item, icon) gives a menu row { label, icon, run } (null where the app has no feedback), openFix(item) the sheet.
// Item in the file: { id, at, u, text, screen, item?, version, device, picture?, state: open | read | done, stateAt, doneIn? }.
const FILES = 'https://www.googleapis.com/drive/v3/files', UP = 'https://www.googleapis.com/upload/drive/v3/files', FOLDER = 'application/vnd.google-apps.folder';
export const TITLE = 'Needs a fix or an idea';
const STATES = ['open', 'read', 'done'], cut = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, n);

// ───────── pure: the list
export function cleanItem(x) {
  if (!x || typeof x !== 'object' || !/^[a-z0-9-]{6,40}$/i.test(x.id || '')) return null; const n = (v) => (Number.isFinite(+v) && +v > 0 ? +v : 0);
  return { id: x.id, at: n(x.at), u: n(x.u) || n(x.at), text: cut(x.text, 4000), screen: cut(x.screen, 80), ...(x.item && typeof x.item === 'object' ? { item: { kind: cut(x.item.kind, 40), id: cut(x.item.id, 120), ...(x.item.title ? { title: cut(x.item.title, 160) } : {}) } } : {}), version: cut(x.version, 20), device: cut(x.device, 40),
    ...(x.picture && typeof x.picture === 'object' ? { picture: { name: cut(x.picture.name, 80), ...(x.picture.file ? { file: cut(x.picture.file, 80) } : {}) } } : {}), state: STATES.includes(x.state) ? x.state : 'open', stateAt: n(x.stateAt), ...(x.doneIn ? { doneIn: cut(x.doneIn, 40) } : {}) };
}
export function clean(d) {
  const items = {}, gone = {}; for (const x of Array.isArray(d?.items) ? d.items : []) { const c = cleanItem(x); if (c) items[c.id] = c; }
  for (const [k, v] of Object.entries(d?.gone && typeof d.gone === 'object' ? d.gone : {})) if (+v > 0) gone[k.slice(0, 40)] = +v; for (const k of Object.keys(gone)) delete items[k];
  return { items: Object.values(items).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)), gone };
}
/** Two copies into one, whichever comes first: the newest words win, the newest mark (read, done) wins, what was deleted stays deleted. */
export function merge(a, b) {
  a = clean(a); b = clean(b); const gone = { ...a.gone }, by = new Map(); for (const [k, v] of Object.entries(b.gone)) gone[k] = Math.max(gone[k] || 0, v);
  for (const x of [...a.items, ...b.items]) { const y = by.get(x.id); if (!y) { by.set(x.id, x); continue; } const w = x.u > y.u || (x.u === y.u && JSON.stringify(x) > JSON.stringify(y)) ? x : y, o = w === x ? y : x, s = STATES.indexOf(x.state) + x.stateAt > STATES.indexOf(y.state) + y.stateAt ? x : y;
    const pic = w.picture && !w.picture.file && o.picture?.name === w.picture.name ? o.picture : w.picture, z = { ...w, state: s.state, stateAt: s.stateAt }; delete z.doneIn; delete z.picture; if (s.doneIn) z.doneIn = s.doneIn; if (pic) z.picture = pic; by.set(x.id, z); }
  const old = Date.now() - 180 * 864e5; for (const k of Object.keys(gone)) if (gone[k] < old) delete gone[k]; return clean({ items: [...by.values()], gone });
}
const same = (a, b) => { const c = (d) => { const x = clean(d); return JSON.stringify([x.items.map((i) => Object.entries(cleanItem(i)).sort()), Object.entries(x.gone).sort()]); }; return c(a) === c(b); };

// ───────── pictures wait in the browser's own store until they are on Drive
const db = (name) => new Promise((ok, no) => { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => r.result.createObjectStore('p'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function pics(name, how, id, blob) { const d = await db(name); try { return await new Promise((ok, no) => { const t = d.transaction('p', how === 'get' ? 'readonly' : 'readwrite'), s = t.objectStore('p'), r = how === 'get' ? s.get(id) : how === 'put' ? s.put(blob, id) : s.delete(id); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); }); } finally { d.close(); } }
/** Smaller and without its hidden data (place, camera): drawn again as a JPEG, 1600 px at most. */
async function shrink(file) { const b = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k)); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(b, 0, 0, c.width, c.height); return new Promise((ok, no) => c.toBlob((x) => (x ? ok(x) : no(new Error('picture'))), 'image/jpeg', 0.82)); }

const el = (tag, at = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(at)) if (v == null || v === false) continue; else if (k === 'on') for (const [n, f] of Object.entries(v)) e.addEventListener(n, f); else if (k === 'value') e.value = v; else e.setAttribute(k, v === true ? '' : v); for (const c of kids.flat()) if (c != null && c !== false) e.append(c); return e; };
const ICON = 'M4 5.5h16V16h-8.5L7 20v-4H4zM8.5 9h7M8.5 12.3h4.5';
const icon = (d = ICON) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: 20, height: 20, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, v); p.setAttribute('d', d); s.append(p); return s; };
const CSS = `.fb-row{display:flex;align-items:center;gap:12px;width:100%;min-height:52px;margin:18px 0 6px;padding:10px 14px;border:1px solid var(--fb-line);border-radius:var(--fb-r);background:none;color:var(--fb-text);font:inherit;text-align:left;cursor:pointer}.fb-row>span{flex:1;min-width:0}.fb-row b,.fb-row small{display:block}.fb-row b{font-weight:650}.fb-row small{color:var(--fb-dim);font-size:.86em;line-height:1.35}
.fb{box-sizing:border-box;width:min(560px,100%);max-width:none;max-height:92vh;max-height:92dvh;margin:auto auto 0;padding:18px 18px calc(18px + env(safe-area-inset-bottom,0px));overflow:auto;border:1px solid var(--fb-line);border-radius:var(--fb-r) var(--fb-r) 0 0;background:var(--fb-bg);color:var(--fb-text);font:inherit;text-align:left}.fb::backdrop{background:rgba(0,0,0,.55)}@media(min-width:640px){.fb{margin:auto;border-radius:var(--fb-r)}}
.fb *{box-sizing:border-box}.fb h2{flex:1;margin:0;font-size:1.25em;line-height:1.25}.fb h3{margin:22px 0 4px;font-size:1em}.fb-top,.fb-acts{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.fb p{margin:8px 0;color:var(--fb-dim);font-size:.92em;line-height:1.45}.fb textarea{display:block;width:100%;min-height:96px;margin:12px 0 10px;padding:12px;border:1px solid var(--fb-line);border-radius:12px;background:var(--fb-in);color:var(--fb-text);font:inherit;font-size:max(16px,1em);line-height:1.45;resize:vertical;-webkit-user-select:text;user-select:text}.fb textarea:focus-visible,.fb button:focus-visible,.fb-row:focus-visible{outline:2px solid var(--fb-go);outline-offset:2px}
.fb button{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;margin:0;padding:8px 16px;border:1px solid var(--fb-line);border-radius:12px;background:var(--fb-in);color:var(--fb-text);font:inherit;font-weight:650;cursor:pointer}.fb button.fb-go{background:var(--fb-go);border-color:transparent;color:var(--fb-on)}.fb button.fb-x{min-width:44px;padding:0;background:none}.fb button[disabled]{opacity:.5}.fb-where{display:flex;align-items:center;gap:8px;margin:10px 0 0;color:var(--fb-dim);font-size:.92em}.fb-where input{width:20px;height:20px;accent-color:var(--fb-go)}
.fb-pic{position:relative;display:inline-block;margin:0 0 10px}.fb-pic img{display:block;max-width:160px;max-height:160px;border-radius:10px;border:1px solid var(--fb-line)}.fb-it{padding:12px 0;border-top:1px solid var(--fb-line)}.fb-it>div:first-child{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.4}.fb-it p{margin:4px 0 8px}.fb-it button{min-height:40px;padding:6px 12px;font-size:.92em}.fb-say{min-height:1.4em}`;

export function createFeedback({ key, app, name, version, screen = () => '', signedIn, api, look = {}, note = '', pictures = true }) {
  const read = () => { try { const d = JSON.parse(localStorage.getItem(key) || 'null') || {}; return { ...clean(d), sent: d.sent && typeof d.sent === 'object' ? d.sent : {}, at: +d.at || 0, folder: cut(d.folder, 80), file: cut(d.file, 80), draft: d.draft && typeof d.draft === 'object' ? d.draft : null }; } catch { return { items: [], gone: {}, sent: {}, at: 0, folder: '', file: '', draft: null }; } };
  const write = (d) => { try { localStorage.setItem(key, JSON.stringify(d)); return true; } catch { return false; } }, change = (fn) => { const d = read(); fn(d); return write(d); };
  const unsent = (d) => [...d.items.filter((x) => d.sent[x.id] !== x.u), ...Object.keys(d.gone).filter((k) => d.sent[k] !== 'gone')], waiting = () => unsent(read()).length;
  let running = null, retryAt = 0, fails = 0, lastScreen = '', paintList = null, dlg = null;
  const q = (s) => encodeURIComponent(s), find = async (query) => ((await api(`${FILES}?q=${q(`${query} and trashed=false`)}&orderBy=createdTime&pageSize=20&spaces=drive&fields=${q('files(id,name,createdTime)')}`))?.files || []).sort((a, b) => String(a.createdTime).localeCompare(String(b.createdTime)) || (a.id < b.id ? -1 : 1));
  const has = (k, v) => `appProperties has { key='${k}' and value='${v}' }`, json = { 'Content-Type': 'application/json' };
  async function send(meta, blob, id = '') { const b = `fb${Math.random().toString(36).slice(2)}`, body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${blob.type}\r\n\r\n`, blob, `\r\n--${b}--`]); return api(`${UP}${id ? `/${id}` : ''}?uploadType=multipart&fields=id`, { method: id ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body, timeout: 120000 }); }
  /** One folder for all apps, found by its tag. Two made at the same moment: the older one stays, ours (still empty) goes. */
  async function folder() {
    const mine = has('citrusApp', 'feedback'), l = await find(`${mine} and mimeType='${FOLDER}'`); if (l.length) return l[0].id;
    const up = (await find(`${has('citrusArea', 'hub')} and mimeType='${FOLDER}'`))[0] || (await find(`${has('citrusArea', 'root')} and mimeType='${FOLDER}'`))[0];
    const made = await api(`${FILES}?fields=id`, { method: 'POST', headers: json, body: JSON.stringify({ name: up ? 'Feedback' : 'Citrus Feedback', mimeType: FOLDER, ...(up ? { parents: [up.id] } : {}), appProperties: { citrusApp: 'feedback' } }) }), first = (await find(`${mine} and mimeType='${FOLDER}'`))[0]?.id || made.id;
    if (first !== made.id) await api(`${FILES}/${made.id}`, { method: 'PATCH', headers: json, body: '{"trashed":true}' }).catch(() => {}); return first;
  }
  const load = async (id) => JSON.parse(new TextDecoder().decode(await api(`${FILES}/${id}?alt=media`, { raw: true })));
  async function once() {
    let d = read(); const fresh = async () => { const dir = await folder(), l = await find(`${has('citrusFeedback', app)} and '${dir}' in parents`); change((x) => { x.folder = dir; x.file = l[0]?.id || ''; }); return l; };
    let twins = [], remote = null; if (!d.file || !d.folder || Date.now() - d.at > 864e5) twins = await fresh(); d = read();
    if (d.file) { try { remote = await load(d.file); } catch (e) { if (e?.status !== 404) throw e; twins = await fresh(); d = read(); if (d.file) remote = await load(d.file); } }
    for (const t of twins.slice(1)) { remote = merge(remote, await load(t.id)); }
    let m = merge(remote || {}, read()); const store = `${key}.pictures`;
    for (const x of m.items) if (x.picture && !x.picture.file) { const blob = await pics(store, 'get', x.id).catch(() => null); if (!blob) continue; const r = await send({ name: x.picture.name, mimeType: 'image/jpeg', parents: [d.folder], appProperties: { citrusFeedbackPicture: app } }, blob); x.picture = { ...x.picture, file: r.id }; change((s) => { const y = s.items.find((i) => i.id === x.id); if (y?.picture?.name === x.picture.name) y.picture = x.picture; }); }
    if (!remote || twins.length > 1 || !same(remote, m)) { const blob = new Blob([JSON.stringify({ kind: 'app-feedback', contract: 1, app, name, updatedAt: new Date().toISOString(), items: m.items, gone: m.gone }, null, 1)], { type: 'application/json' }); const r = d.file ? await send({}, blob, d.file) : await send({ name: `feedback-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`, mimeType: 'application/json', parents: [d.folder], appProperties: { citrusFeedback: app } }, blob); d.file ||= r.id; }
    const used = new Set(m.items.map((x) => x.picture?.file)); for (const x of (remote ? clean(remote).items : [])) if (x.picture?.file && !used.has(x.picture.file)) await api(`${FILES}/${x.picture.file}`, { method: 'PATCH', headers: json, body: '{"trashed":true}' }).catch(() => {});   // the picture of what was deleted
    for (const t of twins.slice(1)) await api(`${FILES}/${t.id}`, { method: 'PATCH', headers: json, body: '{"trashed":true}' }).catch(() => {});
    change((x) => { const after = merge(m, x); x.items = after.items; x.gone = after.gone; x.sent = {}; for (const i of m.items) x.sent[i.id] = i.u; for (const k of Object.keys(m.gone)) x.sent[k] = 'gone'; x.at = Date.now(); x.file = d.file; }); for (const id of [...m.items.filter((x) => x.picture?.file).map((x) => x.id), ...Object.keys(m.gone)]) await pics(store, 'del', id).catch(() => {});
  }
  /** Send what waits and take over what was marked read or done. Quiet: what fails is tried again later and nothing is lost. */
  function flush({ now = false } = {}) {
    if (running) return running; if (!signedIn() || navigator.onLine === false || (!now && Date.now() < retryAt)) return Promise.resolve(false);
    running = once().then(() => { fails = 0; retryAt = 0; return true; }, (e) => { fails++; retryAt = Date.now() + Math.min(36e5, 6e4 * 2 ** fails); console.warn('feedback', e?.message || e); return false; }).finally(() => { running = null; paintList?.(); rows(); }); return running;
  }
  const due = () => { const d = read(); if (document.visibilityState !== 'hidden' && (unsent(d).length || (d.items.some((x) => x.state !== 'done') && Date.now() - d.at > 6 * 36e5))) flush(); };
  addEventListener('online', due); document.addEventListener('visibilitychange', due); setInterval(due, 60000); setTimeout(due, 8000);

  function dress(e) { if (!document.getElementById('fb-css')) document.head.append(el('style', { id: 'fb-css' }, CSS)); const v = { bg: 'var(--card, Canvas)', in: 'var(--card2, transparent)', text: 'var(--text, CanvasText)', dim: 'var(--muted, GrayText)', line: 'var(--line, #8886)', go: 'var(--orange, #ff7a1a)', on: 'var(--on-accent, #1a1206)', r: '16px', ...look }; for (const [k, x] of Object.entries(v)) e.style.setProperty(`--fb-${k}`, x); return e; }
  const small = () => { const n = waiting(); return n ? `${n} ${n === 1 ? 'waits' : 'wait'} here until your Drive can be reached` : 'Kept on your own Drive. Claude reads it when you ask.'; }, rows = () => { for (const s of document.querySelectorAll('.fb-row small')) s.textContent = small(); };
  const row = () => dress(el('button', { class: 'fb-row', type: 'button', on: { click: () => open() } }, icon(), el('span', {}, el('b', {}, TITLE), el('small', {}, small()))));
  /** Settings is where the entry stands, not what it is about: remember the page before it. */
  function seen() { const s = cut(screen(), 80); if (s && s !== 'Settings') lastScreen = s; return lastScreen || s; } setInterval(seen, 1500);
  const say = (x, d) => (d.sent[x.id] !== x.u ? 'waiting to go to your Drive' : x.state === 'done' ? `done${x.doneIn ? ` in ${x.doneIn}` : ''}` : x.state === 'read' ? 'read' : 'on your Drive');
  function open(item = null) {
    if (dlg) { const was = dlg; was.close(); was.remove(); } const d0 = read(), draft = !item && d0.draft ? d0.draft : null; let edit = null, picture = null, url = '', wantAbout = true; const where = seen();
    const text = el('textarea', { rows: 4, maxlength: 4000, 'aria-label': 'What needs a fix, or your idea', placeholder: 'What is wrong, or what would be better?', value: draft?.text || '' }), msg = el('p', { class: 'fb-say', role: 'status' }), list = el('div', {}), picBox = el('div', {}), file = el('input', { type: 'file', accept: 'image/*', hidden: true }), go = el('button', { type: 'button', class: 'fb-go' }, 'Send'), about = el('div', {});
    const box = dress(el('dialog', { class: 'fb', 'aria-label': TITLE })), close = () => box.close();
    const setPic = (b) => { if (url) URL.revokeObjectURL(url); picture = b; url = b ? URL.createObjectURL(b) : ''; picBox.replaceChildren(...(b ? [el('span', { class: 'fb-pic' }, el('img', { src: url, alt: 'Your picture' }), el('button', { type: 'button', on: { click: () => setPic(null) } }, 'Remove it'))] : [])); };
    const take = async (f) => { if (!f) return; try { setPic(await shrink(f)); msg.textContent = ''; } catch { msg.textContent = 'That picture could not be read. Your words can go without it.'; } };
    const target = item?.title ? (item.hush ? `${item.title} (the name is not sent)` : item.title) : where, aboutRow = () => about.replaceChildren(...(!edit && target ? [el('label', { class: 'fb-where' }, el('input', { type: 'checkbox', checked: true, on: { change: (e) => { wantAbout = e.target.checked; } } }), `About: ${target}`)] : []));
    const keepDraft = () => { if (!item && !edit) change((d) => { d.draft = text.value.trim() ? { text: text.value } : null; }); };
    text.addEventListener('input', keepDraft); text.addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])].find((x) => /^image\//.test(x.type)); if (f && pictures) { e.preventDefault(); take(f); } }); file.addEventListener('change', () => { take(file.files[0]); file.value = ''; });
    go.addEventListener('click', async () => {
      const t = cut(text.value, 4000); if (!t && !picture) { msg.textContent = 'Type a line first.'; text.focus(); return; } go.disabled = true; const now = Date.now(), id = edit || `f${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`; let pic = null;
      if (picture) { try { await pics(`${key}.pictures`, 'put', id, picture); pic = { name: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${id}-${now.toString(36)}.jpg` }; } catch { msg.textContent = 'This browser could not keep the picture. Send your words without it.'; go.disabled = false; setPic(null); return; } }
      const ok = change((d) => { if (edit) { const x = d.items.find((i) => i.id === edit); if (x) Object.assign(x, { text: t, u: now, state: 'open', stateAt: now, ...(pic ? { picture: pic } : {}) }), delete x.doneIn; } else { d.items.push(cleanItem({ id, at: now, u: now, text: t, screen: wantAbout ? where : '', ...(item && wantAbout ? { item: item.hush ? { kind: item.kind } : { kind: item.kind, id: item.id, title: item.title } } : {}), version, device: `${matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse'} ${innerWidth}x${innerHeight}`, ...(pic ? { picture: pic } : {}), state: 'open', stateAt: 0 })); if (!item) d.draft = null; } });
      go.disabled = false; if (!ok) { msg.textContent = 'This device is full, so it could not be kept. Your words are still in the box.'; return; } edit = null; item = null; text.value = ''; go.textContent = 'Send'; setPic(null); aboutRow(); msg.textContent = signedIn() && navigator.onLine !== false ? 'Kept. It is on its way to your Drive.' : 'Kept here. It goes to your Drive by itself once you are signed in and online.'; paint(); rows(); if (await flush({ now: true })) msg.textContent = 'It is on your Drive.';
    });
    let last = null; const paint = () => { const d = read(), l = [...d.items].reverse(); list.replaceChildren(...(last ? [el('div', { class: 'fb-it fb-acts' }, el('span', {}, 'Deleted.'), el('button', { type: 'button', on: { click: () => { const x = last; last = null; change((s) => { const out = s.sent[x.id] === 'gone', y = { ...x, u: Date.now() }; if (out) { y.id = `${x.id.slice(0, 32)}-r${Date.now().toString(36).slice(-4)}`; delete y.picture; } else delete s.gone[x.id]; delete s.sent[y.id]; s.items.push(y); }); paint(); flush(); } } }, 'Undo'))] : []), ...(l.length ? [el('h3', {}, 'What you sent')] : []), ...l.map((x) => el('div', { class: 'fb-it' }, el('div', {}, x.text || 'A picture'), el('p', {}, [new Date(x.at).toLocaleDateString('en-GB'), x.item?.title || x.item?.kind || x.screen, x.picture && x.text ? 'with a picture' : '', say(x, d)].filter(Boolean).join(' · ')), el('div', { class: 'fb-acts' }, el('button', { type: 'button', on: { click: () => { edit = x.id; text.value = x.text; go.textContent = 'Save'; setPic(null); aboutRow(); msg.textContent = 'You are changing one you sent.'; text.focus(); box.scrollTop = 0; } } }, 'Edit'), el('button', { type: 'button', on: { click: () => { last = x; if (edit === x.id) { edit = null; text.value = ''; go.textContent = 'Send'; } change((s) => { s.items = s.items.filter((i) => i.id !== x.id); s.gone[x.id] = Date.now(); }); paint(); rows(); } } }, 'Delete'))))); };
    box.append(el('div', { class: 'fb-top' }, el('h2', {}, TITLE), el('button', { type: 'button', class: 'fb-x', 'aria-label': 'Close', on: { click: close } }, icon('M6 6l12 12M18 6 6 18'))), about, text, picBox, el('div', { class: 'fb-acts' }, go, pictures ? el('button', { type: 'button', on: { click: () => file.click() } }, 'Add a picture') : null, file), msg, el('p', {}, `It goes to a folder on your own Drive, with the page and the version of ${name}. Claude reads it only when you ask.${note ? ` ${note}` : ''}`), list);
    for (const n of ['keydown', 'keyup', 'keypress']) box.addEventListener(n, (e) => e.stopPropagation()); box.addEventListener('click', (e) => { if (e.target === box && e.detail) { const r = box.getBoundingClientRect(); if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) close(); } }); box.addEventListener('close', () => { if (url) URL.revokeObjectURL(url); if (dlg === box) { paintList = null; dlg = null; } box.remove(); if (waiting()) flush({ now: true }); });
    aboutRow(); paint(); paintList = paint; dlg = box; document.body.append(box); box.showModal(); text.focus({ preventScroll: true }); if (read().items.some((x) => x.state !== 'done')) flush(); return box;
  }
  return (one = { row, open, flush, waiting, read });
}
let one = null;
export const about = (item, icon = 'chat') => (one ? { label: TITLE, icon, run: () => setTimeout(() => one.open(item), 60) } : null);   // after the menu has closed
export const openFix = (item = null) => one?.open(item);
export const fixRow = () => one?.row() || null;
