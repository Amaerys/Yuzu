// 2.3: the search box at the top of Settings. It reads the page itself (lib/settingsearch.ts), so a setting added later is found
// without touching this file. While something is typed the page below is put aside (not unmounted) and the matches are listed;
// choosing one empties the box, opens the section the setting is folded in, scrolls to it and marks it for a moment.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { nearSections, revealSetting, scanSettings, searchSettings, type SetEntry } from "../lib/settingsearch";

const KIND: Record<SetEntry["kind"], string> = { toggle: "", choice: "", slider: "", field: "", action: "button", group: "group", section: "section" };

export function SettingSearch({ root, onActive }: { root: RefObject<HTMLElement | null>; onActive: (on: boolean) => void }) {
  const [q, setQ] = useState(""); const box = useRef<HTMLInputElement>(null); const wrap = useRef<HTMLDivElement>(null);
  const active = q.trim().length > 0;
  useEffect(() => { onActive(active); if (active) { try { wrap.current?.scrollIntoView({ block: "start" }); } catch { /* fine */ } } }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onActive(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  // The page is read again at every keystroke (a few hundred rows: under a millisecond), so the values shown are the ones set now.
  const entries = useMemo(() => (active && root.current ? scanSettings(root.current) : []), [active, q, root]);
  const hits = useMemo(() => searchSettings(entries, q, 9), [entries, q]);
  const sections = useMemo(() => (active && !hits.length ? nearSections(entries, q) : []), [active, hits, entries, q]);

  const pick = (e: SetEntry) => {
    setQ("");
    { const sc = root.current; if (sc) { sc.style.pointerEvents = "none"; setTimeout(() => { sc.style.pointerEvents = ""; }, 400); } } // the second click of a double click must not press what appears under it
    // Enter may still be down when the focus moves to the setting: its repeats must not press that button or fold the section again
    const hush = (ev: globalThis.KeyboardEvent) => { if (ev.key === "Enter" && ev.repeat) { ev.preventDefault(); ev.stopPropagation(); } };
    const done = () => { window.removeEventListener("keydown", hush, true); window.removeEventListener("keyup", done, true); };
    window.addEventListener("keydown", hush, true); window.addEventListener("keyup", done, true); setTimeout(done, 3000);
    // after the page is shown again
    setTimeout(() => {
      let el = e.el; if (!el || !el.isConnected) el = root.current ? scanSettings(root.current).find((x) => x.key === e.key)?.el : undefined;
      if (el) revealSetting(el, { smooth: document.documentElement.dataset.effects !== "off" });
    }, 30);
  };
  const rows = () => [...(wrap.current?.querySelectorAll<HTMLElement>(".set-hit, .set-near .chip") ?? [])];
  const focusBox = () => { try { box.current?.focus({ preventScroll: true }); } catch { box.current?.focus(); } };
  const onBoxKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && active) { const r = rows(); if (r.length) { e.preventDefault(); r[0].focus(); } }
    else if (e.key === "Enter" && active) { e.preventDefault(); if (hits.length) pick(hits[0].entry); }
  };
  // On a result: arrows walk the list, Esc (pad B) empties the search, and a letter typed goes on in the box (not to the app's
  // one-letter keys, which would leave Settings).
  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const r = rows(); const i = r.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); (r[i + 1] ?? r[i])?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); if (i <= 0) focusBox(); else r[i - 1].focus(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setQ(""); focusBox(); }
    else if (e.key === "Backspace") { e.preventDefault(); e.stopPropagation(); setQ((x) => x.slice(0, -1)); focusBox(); }
    else if (e.key === "/") { e.preventDefault(); e.stopPropagation(); focusBox(); }
    else if (e.key.length === 1 && e.key !== " " && e.key !== "?") { e.preventDefault(); e.stopPropagation(); setQ((x) => x + e.key); focusBox(); }
  };
  return (
    <div className="set-search" ref={wrap} role="search" data-set-skip="" data-testid="set-search">
      <div className="field"><input ref={box} type="search" className="set-search-box" aria-label="Search settings" placeholder="Search settings" title="Find a setting by name (/)" value={q}
        onChange={(e) => setQ(e.target.value)} onKeyDown={onBoxKey} enterKeyHint="search" autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} aria-controls="set-results" data-testid="set-search-box" /></div>
      {active && <div id="set-results" className="set-results" onKeyDown={onListKey} data-testid="set-results">
        <p className="small muted set-count" role="status" aria-live="polite">{hits.length ? `${hits.length === 9 ? "The first 9" : hits.length} found. Enter opens the first.` : `No setting matches “${q.trim()}”.`}</p>
        {hits.map(({ entry: e }) => (
          <button key={e.key} type="button" className="set-hit" onClick={() => pick(e)} data-testid="set-hit" data-key={e.key}>
            <span className="set-hit-main"><b>{e.label}</b><span className="small muted">{[e.kind === "section" ? "Section" : e.section || "Settings", KIND[e.kind] && e.kind !== "section" ? KIND[e.kind] : ""].filter(Boolean).join(" · ")}{e.detail && e.kind !== "section" ? <span className="set-hit-detail"> · {e.detail}</span> : e.kind === "section" && e.detail ? <span className="set-hit-detail"> · {e.detail}</span> : null}</span></span>
            {e.value && <span className={"set-hit-val" + (e.value === "On" ? " on" : "")}>{e.value}</span>}
          </button>
        ))}
        {!hits.length && sections.length > 0 && <div className="set-near"><span className="small muted">Look in a section:</span>{sections.map((s) => <button key={s.key} type="button" className="chip" onClick={() => pick(s)}>{s.label}</button>)}</div>}
      </div>}
    </div>
  );
}
