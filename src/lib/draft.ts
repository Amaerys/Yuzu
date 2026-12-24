/**
 * 2.14.3: what is being typed is kept on this device until it is saved or thrown away, so a reload, a closed app or
 * "Use Yuzu here" in another tab does not lose it. Text only (never a picture or a sound), never synced, and nothing here
 * changes a card: a draft is only put back into the box it was typed in.
 */
const PRE = "yuzu-draft:";
const MAX_AGE = 14 * 86400e3;
const MAX_CHARS = 200_000;
const MAX_DRAFTS = 60;

function box(): Storage | null { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } }

/** The draft kept under `key`, or null (none, too old, unreadable). `maxAge` in ms. */
export function readDraft<T>(key: string, maxAge = MAX_AGE): T | null {
  const ls = box(); if (!ls) return null;
  try {
    const raw = ls.getItem(PRE + key); if (!raw) return null;
    const j = JSON.parse(raw); if (!j || typeof j.at !== "number" || !("v" in j)) return null;
    if (Date.now() - j.at > maxAge) { ls.removeItem(PRE + key); return null; }
    return j.v as T;
  } catch { return null; }
}

/** Keep `value` under `key` (null or undefined removes it). Too long to keep: the last kept draft stays. */
export function writeDraft(key: string, value: unknown): void {
  const ls = box(); if (!ls) return;
  try {
    if (value === null || value === undefined) { ls.removeItem(PRE + key); return; }
    const s = JSON.stringify({ at: Date.now(), v: value }); if (s.length > MAX_CHARS) return;
    ls.setItem(PRE + key, s);
  } catch { /* storage full or switched off: typing goes on as before */ }
}

export function clearDraft(key: string): void { const ls = box(); if (!ls) return; try { ls.removeItem(PRE + key); } catch { /* nothing to do */ } }

/** Once at start: drafts older than two weeks go, and only the newest sixty stay. */
export function sweepDrafts(now = Date.now()): number {
  const ls = box(); if (!ls) return 0; let gone = 0;
  try {
    const all: [string, number][] = [];
    for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (!k || !k.startsWith(PRE)) continue; let at = 0; try { at = Number(JSON.parse(ls.getItem(k) ?? "{}").at) || 0; } catch { at = 0; } all.push([k, at]); }
    all.sort((a, b) => b[1] - a[1]);
    all.forEach(([k, at], i) => { if (now - at > MAX_AGE || i >= MAX_DRAFTS) { ls.removeItem(k); gone++; } });
  } catch { /* nothing to do */ }
  return gone;
}

try { sweepDrafts(); } catch { /* nothing to do */ }
