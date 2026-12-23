// Hold a word on a card (Mephisto's pattern): the word under the finger, with ways to look it up, find it in your own
// cards, copy, share, or hand it to the phone's own selection toolbar. Works inside the card's shadow root.
import { useEffect, useMemo, useState } from "react";
import { store } from "../lib/store";
import { ActionSheet, snackbar } from "./kit";
import { verbForms } from "../lib/forms";

export interface WordHit { word: string; sentence: string; range: Range }

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu;
/** The word at a viewport point inside `root` (a shadow root or document), or null when the finger is not on text. */
export function wordAt(root: Document | ShadowRoot, x: number, y: number): WordHit | null {
  const el = root.elementFromPoint(x, y); if (!el) return null;
  // Only text nodes of this element and its descendants (an image or a button is not a word).
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n: Node | null; let seen = 0;
  while ((n = walker.nextNode()) && seen++ < 400) {
    const t = n.textContent ?? ""; if (!t.trim()) continue;
    const probe = document.createRange(); probe.selectNodeContents(n);
    const rs = probe.getClientRects(); let near = false;
    for (const r of rs) if (x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2) { near = true; break; }
    if (!near) continue;
    for (const m of t.matchAll(WORD)) {
      const r = document.createRange(); r.setStart(n, m.index!); r.setEnd(n, m.index! + m[0].length);
      for (const b of r.getClientRects()) if (x >= b.left - 1 && x <= b.right + 1 && y >= b.top - 1 && y <= b.bottom + 1) {
        const word = m[0].replace(/^['’\-]+|['’\-]+$/g, ""); if (word.length < 2 || !/\p{L}/u.test(word)) return null;
        const whole = (el.textContent ?? "").replace(/\s+/g, " ").trim();
        const at = whole.indexOf(word); const from = Math.max(0, whole.lastIndexOf(". ", at) + 1); const to = whole.indexOf(". ", at + word.length);
        return { word, sentence: whole.slice(from, to < 0 ? Math.min(whole.length, at + 140) : to + 1).trim(), range: r };
      }
    }
  }
  return null;
}

/**
 * 2.5 (the controller's triggers): the words of a rendered card, in reading order, that `known` has a meaning for. Text that is
 * not the lesson is left out: translations (class "en", lang="en"), labels a deck marks data-yuzu-nosay, buttons, hidden parts.
 */
export function wordsWithMeaning(root: Document | ShadowRoot, known: (word: string) => boolean, max = 600): WordHit[] {
  const out: WordHit[] = []; const seenWord = new Map<string, boolean>();
  const skip = (el: Element | null) => !!el?.closest?.(".en, [lang|=en], [data-yuzu-nosay], button, a, select, textarea, input, style, script, [hidden], .yz-sound");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n: Node | null; let seen = 0;
  while ((n = walker.nextNode()) && seen < max) {
    const t = n.textContent ?? ""; const pe = n.parentElement; if (!t.trim() || skip(pe)) continue;
    if (pe && /^(B|STRONG)$/.test(pe.tagName) && pe.nextElementSibling?.matches?.(".en, [lang|=en]")) continue; // the card's own word list (word · meaning): the story's words above it are the ones to walk
    for (const m of t.matchAll(WORD)) {
      if (++seen > max) break;
      const word = m[0].replace(/^['’\-]+|['’\-]+$/g, ""); if (word.length < 2 || !/\p{L}/u.test(word)) continue;
      const key = word.toLowerCase(); let ok = seenWord.get(key); if (ok === undefined) { ok = known(word); seenWord.set(key, ok); } if (!ok) continue;
      const r = document.createRange(); r.setStart(n, m.index!); r.setEnd(n, m.index! + m[0].length);
      const box = r.getBoundingClientRect?.(); if (box && box.width === 0 && box.height === 0 && typeof (r as any).getClientRects === "function" && r.getClientRects().length === 0) continue; // not laid out (a folded part)
      const whole = (n.parentElement?.textContent ?? t).replace(/\s+/g, " ").trim(); const at = whole.indexOf(word); const from = Math.max(0, whole.lastIndexOf(". ", at) + 1); const to = whole.indexOf(". ", at + word.length);
      out.push({ word, sentence: whole.slice(from, to < 0 ? Math.min(whole.length, at + 140) : to + 1).trim(), range: r });
    }
  }
  return out;
}

const looksGerman = (s: string) => /[äöüß]/i.test(s) || /\b(der|die|das|und|ist|nicht|mit|ein|eine)\b/i.test(s);

export function WordSheet({ hit, deckPath, noteId, onClose, onSearch, onMenu }: { hit: WordHit; deckPath: string; noteId?: string; onClose: () => void; onSearch?: (q: string) => void; onMenu: () => void }) {
  const w = hit.word; const lower = w.toLowerCase();
  // 2.7: counted with the Library's own search (every field), so the number is what the button then shows. It used to look at
  // titles and tags only and said "Not in any other card" for a word that the Library found in a hundred.
  const [n, setN] = useState<number | null>(null);
  useEffect(() => { const cancel = { cancelled: false }; setN(null); void store.searchNotes(w, cancel).then((hits) => { if (!hits || cancel.cancelled) return; setN(hits.size - (noteId && hits.has(noteId) ? 1 : 0)); }).catch(() => { if (!cancel.cancelled) setN(0); }); return () => { cancel.cancelled = true; }; }, [lower, noteId]);
  const german = /^Language|German|Deutsch/i.test(deckPath) || looksGerman(hit.sentence);
  // What your own vocab cards say it means (any language deck; German-looking text elsewhere too)
  const mean = useMemo(() => (german || store.langFor(deckPath) ? store.meaningOf(w, deckPath, noteId)[0] : undefined), [w, deckPath, noteId]);
  // a verb: the forms your cards teach, and the full table on Wiktionary (1.16)
  const vf = useMemo(() => (german ? verbForms(mean, w, () => store.notes.values(), (id) => store.notes.get(id)) : null), [w, mean, german]);
  const quote = hit.sentence !== w ? `“${hit.sentence.length > 140 ? hit.sentence.slice(0, 140) + "…" : hit.sentence}”` : "";
  const open = (url: string) => { window.open(url, "_blank", "noopener"); };
  const select = () => {
    try { const sel = window.getSelection(); sel?.removeAllRanges(); sel?.addRange(hit.range); snackbar("Selected — the phone's own menu can take it from here"); } catch { snackbar("Couldn't select it here"); }
  };
  return (
    <ActionSheet title={mean ? `${mean.word} — ${mean.meaning}` : w} sub={[mean ? `from your card in ${mean.deck.split("::").slice(-2).join(" › ")}` : "", vf?.forms.length ? `Forms: ${vf.forms.join(" · ")}` : "", quote].filter(Boolean).join(" · ") || undefined} onClose={onClose} items={[
      { label: n === null ? "Looking in your other cards…" : n ? `In ${n.toLocaleString()} other card${n === 1 ? "" : "s"}` : "Not in any other card", hint: n ? "Library" : undefined, disabled: !n || !onSearch, onClick: () => onSearch?.(w) },
      german ? { label: "Translate", hint: "Google Translate", onClick: () => open(`https://translate.google.com/?sl=de&tl=en&text=${encodeURIComponent(w)}&op=translate`) }
             : { label: "Define", hint: "Google", onClick: () => open(`https://www.google.com/search?q=define+${encodeURIComponent(w)}`) },
      vf && { label: `All forms of ${vf.inf}`, hint: "Wiktionary table", onClick: () => open(`https://de.wiktionary.org/wiki/Flexion:${encodeURIComponent(vf.inf)}`) },
      { label: "Wiktionary", onClick: () => open(`https://${german ? "de" : "en"}.wiktionary.org/wiki/${encodeURIComponent(w)}`) },
      { label: "Copy", onClick: async () => { try { await navigator.clipboard.writeText(w); snackbar("Copied"); } catch { select(); } } },
      typeof navigator.share === "function" && { label: "Share", hint: "any translator app", onClick: () => navigator.share({ text: w }).catch(() => {}) },
      { label: "Select", hint: "phone's own menu", onClick: select },
      { label: "Card menu…", onClick: onMenu },
    ]} />
  );
}
