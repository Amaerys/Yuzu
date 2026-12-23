// 2.7: the letters a keyboard without that language lacks (ä ö ü ß for German), as a small row of keys under an answer box.
// The Steam Deck's keyboards have no German keys, and on a phone ä sits behind a long press; "ae" was already accepted, but
// that teaches the wrong spelling. A key puts its letter where the cursor is in the box you were typing in and keeps the
// keyboard up. It writes through the box's own input event, so every answer box works with it unchanged.
import { useEffect, useRef, useState } from "react";
import { keepInside } from "./panelkit";

const KEYS: Record<string, string[]> = {
  de: ["ä", "ö", "ü", "ß"],
  fr: ["é", "è", "ê", "à", "ç", "ù", "œ"],
  es: ["á", "é", "í", "ó", "ú", "ñ", "¿", "¡"],
  it: ["à", "è", "é", "ì", "ò", "ù"],
  pt: ["ã", "õ", "á", "é", "í", "ó", "ú", "â", "ê", "ç"],
  sv: ["å", "ä", "ö"], da: ["æ", "ø", "å"], nb: ["æ", "ø", "å"], no: ["æ", "ø", "å"],
  tr: ["ç", "ğ", "ı", "ö", "ş", "ü"], pl: ["ą", "ć", "ę", "ł", "ń", "ó", "ś", "ź", "ż"],
};
/** The extra letters for a language ("de", "de-DE", "German"), or null. */
export function charKeysFor(lang: string | null | undefined): string[] | null {
  const l = (lang ?? "").trim().toLowerCase(); if (!l) return null;
  return KEYS[l.slice(0, 2)] ?? (l.startsWith("german") || l === "deutsch" ? KEYS.de : l.startsWith("french") ? KEYS.fr : l.startsWith("spanish") ? KEYS.es : null);
}
const TEXT = 'input:not([type]):not([disabled]):not([readonly]), input[type="text"]:not([disabled]):not([readonly]), textarea:not([disabled]):not([readonly])';
type Box = HTMLInputElement | HTMLTextAreaElement;
/** Put `ch` at the cursor of a text box the way typing would: React (and anything else listening) hears an input event. */
export function typeInto(el: Box, ch: string) {
  const a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? a; const next = el.value.slice(0, a) + ch + el.value.slice(b);
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const set = Object.getOwnPropertyDescriptor(proto, "value")?.set; if (set) set.call(el, next); else el.value = next;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  const at = a + ch.length; const place = () => { try { el.setSelectionRange(at, at); } catch { /* a box without a cursor */ } };
  try { el.focus({ preventScroll: true }); } catch { /* gone */ } place(); if (typeof requestAnimationFrame === "function") requestAnimationFrame(place); // (after the re-render, which can move the cursor to the end)
}

/** The row of keys. `from`: where its answer boxes are — the element just before it ("prev") or the element it sits in ("parent"). It shows only while there is a box to type in. */
export function CharKeys({ lang, from = "prev" }: { lang?: string | null; from?: "prev" | "parent" }) {
  const keys = charKeysFor(lang); const ref = useRef<HTMLSpanElement>(null); const last = useRef<Box | null>(null); const [has, setHas] = useState(false); const [shift, setShift] = useState(false);
  const rootOf = () => (from === "prev" ? (ref.current?.previousElementSibling as HTMLElement | null) : ref.current?.parentElement) ?? null;
  useEffect(() => {
    if (!keys) return; const root = rootOf(); if (!root) return;
    const look = () => setHas(!!root.querySelector(TEXT));
    const onFocus = (e: Event) => { const t = e.target as HTMLElement | null; if (t && t.matches?.(TEXT)) last.current = t as Box; };
    look(); root.addEventListener("focusin", onFocus);
    const mo = typeof MutationObserver === "function" ? new MutationObserver(look) : null; mo?.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "readonly"] });
    return () => { root.removeEventListener("focusin", onFocus); mo?.disconnect(); };
  }, [keys, from]);
  if (!keys) return null;
  const put = (ch: string) => { const root = rootOf(); if (!root) return; const el = last.current && last.current.isConnected && root.contains(last.current) && last.current.matches(TEXT) ? last.current : (root.querySelector(TEXT) as Box | null); if (!el) return; typeInto(el, ch); setShift(false); };
  const up = (c: string) => (c === "ß" || c === "¿" || c === "¡" || c === "ı" ? c : c.toLocaleUpperCase());
  return (
    <span ref={ref} className="char-keys-anchor">
      {has && <span className="char-keys" role="group" aria-label="Letters your keyboard may not have" data-testid="char-keys" {...keepInside}>
        {keys.map((c) => { const ch = shift ? up(c) : c; return <button key={c} type="button" className="char-key" tabIndex={-1} lang={lang ?? undefined} aria-label={`Type ${ch}`} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => put(ch)}>{ch}</button>; })}
        <button type="button" className={"char-key shift" + (shift ? " on" : "")} tabIndex={-1} aria-pressed={shift} aria-label="Capital letter next" onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => setShift((s) => !s)}>⇧</button>
      </span>}
    </span>
  );
}
