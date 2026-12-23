// Game cards (1.14): the playable part of "build the sentence" and "match the pairs" cards, and the timed round.
import { useEffect, useMemo, useRef, useState } from "react";
import { store } from "../lib/store";
import { shuffled, parseOptions, MCQ_ID } from "../lib/mcq";
import { orderRight, sentenceTiles, genderOf, duelOrder, type Pair } from "../lib/games";
import { renderCard } from "../lib/render";
import { CardView } from "./Study";
import { IconClose } from "./icons";
import type { Card } from "../lib/model";

/** Build the sentence: tap tiles into a row; "Check" compares it with the accepted sentences. */
export function OrderGame({ answers, decoys, seed, done, onDone }: { answers: string[]; decoys: string[]; seed: string; done: boolean; onDone: (right: boolean) => void }) {
  const tiles = useMemo(() => shuffled([...sentenceTiles(answers[0] ?? ""), ...decoys].map((t, i) => ({ t, i })), seed), [seed]);
  const need = sentenceTiles(answers[0] ?? "").length;
  const [row, setRow] = useState<number[]>([]); const [res, setRes] = useState<boolean | null>(null);
  useEffect(() => { setRow([]); setRes(null); }, [seed]);
  const built = row.map((i) => tiles.find((x) => x.i === i)?.t ?? ""); // (never throws on a row left from another card)
  const check = () => { if (done || !row.length) return; const ok = orderRight(built, answers); setRes(ok); onDone(ok); };
  // keys: 1–9 take the tile with that number, Backspace returns the last one, Enter checks
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e) => {
    if (done || e.ctrlKey || e.metaKey || e.altKey || document.querySelector(".sheet-backdrop, [role=dialog]")) return; const t = e.target as HTMLElement | null; if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    const left = tiles.filter((x) => !row.includes(x.i));
    if (/^[1-9]$/.test(e.key) && left[Number(e.key) - 1]) { e.preventDefault(); e.stopImmediatePropagation(); setRow((r) => [...r, left[Number(e.key) - 1].i]); }
    else if (e.key === "Backspace") { e.preventDefault(); e.stopImmediatePropagation(); setRow((r) => r.slice(0, -1)); } // 2.1: also on an empty row (one Backspace too many used to undo the previous card's answer)
    else if (e.key === "Enter" && row.length) { e.preventDefault(); e.stopImmediatePropagation(); check(); }
  };
  useEffect(() => { const h = (e: KeyboardEvent) => keyRef.current(e); window.addEventListener("keydown", h, true); return () => window.removeEventListener("keydown", h, true); }, []);
  const left = tiles.filter((x) => !row.includes(x.i));
  return (
    <div className={"game order-game" + (done ? " done" : "")} data-testid="order-game" onClick={(e) => e.stopPropagation()}>
      <div className={"og-row" + (res === true ? " right" : res === false ? " wrong" : "")} data-testid="order-row" role="group" aria-label="Your sentence">
        {row.length === 0 && <span className="og-empty small muted">Tap the words in the right order</span>}
        {row.map((i, k) => <button key={i} className="tile on" disabled={done} onClick={() => setRow((r) => r.filter((x) => x !== i))} aria-label={`Take back ${built[k]}`}>{built[k]}</button>)}
      </div>
      {!done && <div className="og-bank" data-testid="order-bank" role="group" aria-label="Words to choose from">{left.map((x, k) => <button key={x.i} className="tile" onClick={() => setRow((r) => [...r, x.i])}>{k < 9 && <span className="tile-key" aria-hidden="true">{k + 1}</span>}{x.t}</button>)}</div>}
      {!done && <button className="btn primary block og-check" disabled={row.length < Math.min(2, need)} onClick={check}>Check</button>}
      {done && res === null && <p className="small muted">You flipped the card without building the sentence.</p>}
      {done && <p className="og-answer" data-testid="order-answer"><b className="mcq-mark">{res ? "✓" : res === false ? "✗" : ""}</b> {answers[0]}</p>}
    </div>
  );
}

/** Match the pairs: tap one tile on each side. A wrong pair shakes and counts as a miss; the card is right with no misses. */
export function MatchGame({ pairs, seed, done, onDone }: { pairs: Pair[]; seed: string; done: boolean; onDone: (right: boolean) => void }) {
  const L = useMemo(() => shuffled(pairs.map((p, i) => ({ t: p.left, i })), seed + ":l"), [seed]); const R = useMemo(() => shuffled(pairs.map((p, i) => ({ t: p.right, i })), seed + ":r"), [seed]);
  const [a, setA] = useState<number | null>(null); const [b, setB] = useState<number | null>(null); const [ok, setOk] = useState<number[]>([]); const [okR, setOkR] = useState<number[]>([]); const [miss, setMiss] = useState(0); const [bad, setBad] = useState<[number, number] | null>(null);
  useEffect(() => { setA(null); setB(null); setOk([]); setOkR([]); setMiss(0); setBad(null); }, [seed]);
  const finished = useRef(false); useEffect(() => { finished.current = false; }, [seed]);
  function tryPair(l: number | null, r: number | null) {
    if (l === null || r === null) return;
    // 2.7: two pairs can share a text on one side ("sie" twice): either tile of that text goes with either partner. `ok` holds the left tiles used, `okR` the right ones.
    if (l === r || pairs[l].left === pairs[r].left || pairs[l].right === pairs[r].right) { const next = [...ok, l]; setOk(next); setOkR([...okR, r]); setA(null); setB(null); if (next.length === pairs.length && !finished.current) { finished.current = true; setTimeout(() => onDone(miss === 0), 350); } }
    else { setMiss((m) => m + 1); setBad([l, r]); setTimeout(() => { setBad(null); setA(null); setB(null); }, 450); }
  }
  const pick = (side: "l" | "r", i: number) => { if (done || bad || (side === "l" ? ok : okR).includes(i)) return; if (side === "l") { setA(i); tryPair(i, b); } else { setB(i); tryPair(a, i); } };
  const cls = (side: "l" | "r", i: number) => "tile pair" + (done || (side === "l" ? ok : okR).includes(i) ? " matched" : "") + ((side === "l" ? a : b) === i ? " on" : "") + (bad && bad[side === "l" ? 0 : 1] === i ? " bad" : "");
  return (
    <div className={"game match-game" + (done ? " done" : "")} data-testid="match-game" onClick={(e) => e.stopPropagation()}>
      {!done ? <div className="mg-cols">
        <div className="mg-col" role="group" aria-label="Left side">{L.map((x) => <button key={x.i} className={cls("l", x.i)} disabled={ok.includes(x.i)} onClick={() => pick("l", x.i)} data-pair={x.i}>{x.t}</button>)}</div>
        <div className="mg-col" role="group" aria-label="Right side">{R.map((x) => <button key={x.i} className={cls("r", x.i)} disabled={okR.includes(x.i)} onClick={() => pick("r", x.i)} data-pair={x.i}>{x.t}</button>)}</div>
      </div> : <div className="mg-list" data-testid="match-answer">{pairs.map((p, i) => <div key={i} className="mg-pair"><span>{p.left}</span><span className="mg-eq">=</span><span>{p.right}</span></div>)}</div>}
      {!done && <p className="small muted mg-tip">{miss ? `${miss} miss${miss > 1 ? "es" : ""}` : "Tap one on each side"}</p>}
      {done && <p className="small muted">{ok.length < pairs.length ? "You flipped the card before matching them all." : miss ? `${miss} miss${miss > 1 ? "es" : ""} on the way.` : "All matched, no misses."}</p>}
    </div>
  );
}

/** The options of a pick-one card as buttons; two options sit side by side (and take a swipe), der/die/das get their colours. */
export function optionClass(text: string): string { const g = genderOf(text); return g ? " g-" + g : ""; }

/** A timed round: pick-one cards from one deck against the clock. Nothing is rescheduled; the best score is kept. */
export function Blitz({ path, name, seconds = 60, onClose }: { path: string; name: string; seconds?: number; onClose: () => void }) {
  const pool = useMemo(() => { const out: Card[] = []; const seen = new Set<string>();
    for (const c of store.cards.values()) { if (c.suspended || !(c.source === path || c.source.startsWith(path + "::")) || seen.has(c.nid)) continue; const n = store.notes.get(c.nid); if (n?.ntid !== MCQ_ID) continue; seen.add(c.nid); out.push(c); }
    return shuffled(out, path + ":" + Date.now()); }, [path]);
  const [i, setI] = useState(0); const [left, setLeft] = useState(seconds); const [score, setScore] = useState(0); const [run, setRun] = useState(0); const [bestRun, setBestRun] = useState(0); const [picked, setPicked] = useState<number | null>(null); const [missed, setMissed] = useState<{ q: string; a: string }[]>([]);
  const over = left <= 0 || i >= pool.length; const started = useRef(Date.now());
  useEffect(() => { if (over) return; const t = setInterval(() => setLeft(Math.max(0, seconds - Math.floor((Date.now() - started.current) / 1000))), 250); return () => clearInterval(t); }, [over]);
  const card = pool[i]; const note = card ? store.notes.get(card.nid) : undefined; const nt = note ? store.notetypes.get(note.ntid) : undefined;
  const opts = useMemo(() => { if (!note || !card) return []; const o = parseOptions(note.fields[1] ?? ""); return duelOrder(shuffled(o, card.id + ":b" + i), o); }, [card?.id, i]);
  const rendered = useMemo(() => (card && note && nt ? renderCard({ note, notetype: nt, ord: card.ord, deck: card.source, resolveMedia: store.mediaUrl }) : null), [card?.id]);
  const [prevBest, setPrevBest] = useState(() => store.settings.blitzBest?.[path]?.n ?? 0); const saved = useRef(false);
  useEffect(() => { if (!over || saved.current) return; saved.current = true; if (score > prevBest) void store.saveSettings({ blitzBest: { ...(store.settings.blitzBest ?? {}), [path]: { n: score, at: Date.now() } } }); }, [over]);
  function pick(k: number) {
    if (picked !== null || over || !opts[k]) return; setPicked(k); const ok = opts[k].correct;
    if (ok) { setScore((s) => s + 1); setRun((r) => { const n = r + 1; setBestRun((b) => Math.max(b, n)); return n; }); } else { setRun(0); const txt = (rendered?.front ?? "").replace(/<div style='display:block[^>]*background:#15120D[\s\S]*?<\/div>/, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(); setMissed((m) => [...m, { q: txt.slice(0, 140), a: opts.find((o) => o.correct)?.text ?? "" }]); }
    setTimeout(() => { setPicked(null); setI((n) => n + 1); }, ok ? 380 : 1100);
  }
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e) => { if (e.key === "Escape") { onClose(); return; } if (/^[1-9]$/.test(e.key)) { e.preventDefault(); pick(Number(e.key) - 1); } if (opts.length === 2 && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); pick(e.key === "ArrowLeft" ? 0 : 1); } };
  useEffect(() => { const h = (e: KeyboardEvent) => keyRef.current(e); window.addEventListener("keydown", h, true); return () => window.removeEventListener("keydown", h, true); }, []);
  const dark = !!store.settings.nightCards; // 2.7: as the study screen does (it read a flag nothing sets, so a timed round always drew night cards)
  return (
    <div className="blitz" data-testid="blitz" role="dialog" aria-label={`Timed round, ${name}`}>
      <div className="blitz-top">
        <button className="icon-btn" onClick={onClose} aria-label="Close the timed round"><IconClose /></button>
        <div className="progress blitz-clock"><i style={{ width: `${(left / seconds) * 100}%` }} /></div>
        <span className="num blitz-left" data-testid="blitz-left">{left}s</span>
        <span className="chip num" data-testid="blitz-score">{score}</span>
      </div>
      {!pool.length ? <div className="blitz-end"><h2>No pick-one cards here</h2><p className="muted">A timed round uses the pick-one cards of a deck. “{name}” has none.</p><button className="btn primary" onClick={onClose}>Close</button></div>
      : over ? <div className="blitz-end" data-testid="blitz-end">
          <div className="blitz-big num">{score}</div>
          <p className="muted">right in {seconds} seconds · longest run {bestRun}</p>
          <p data-testid="blitz-best">{score > prevBest ? (prevBest ? `A new best. Before: ${prevBest}.` : "Your first score for this deck.") : `Your best here: ${prevBest}.`}</p>
          {missed.length > 0 && <div className="blitz-missed"><div className="small muted">Missed</div>{missed.slice(0, 12).map((m, k) => <div key={k} className="bm-row"><span>{m.q}</span><b>{m.a}</b></div>)}</div>}
          <p className="small muted">Nothing was rescheduled.</p>
          <div className="row"><button className="btn grow" onClick={onClose}>Done</button><button className="btn primary grow" onClick={() => { started.current = Date.now(); saved.current = false; setPrevBest(Math.max(prevBest, score)); setLeft(seconds); setScore(0); setRun(0); setBestRun(0); setMissed([]); setI((n) => (n >= pool.length - 1 ? 0 : n + 1)); }}>Again</button></div>
        </div>
      : <div className="blitz-body">
          <div className="blitz-run small muted">{run > 1 ? `${run} in a row` : " "}</div>
          {rendered && <div className="blitz-card"><CardView html={rendered.front} css={rendered.css} dark={dark} side="front" quiet deck={card.source} /></div>}
          <div className={"mcq blitz-opts" + (opts.length === 2 ? " duel" : "")}>
            {opts.map((o, k) => <button key={k} className={"mcq-opt" + optionClass(o.text) + (picked !== null ? (o.correct ? " right" : picked === k ? " wrong" : " idle") : "")} disabled={picked !== null} onClick={() => pick(k)}><span className="mcq-key">{String.fromCharCode(65 + k)}</span><span>{o.text}</span></button>)}
          </div>
        </div>}
    </div>
  );
}
