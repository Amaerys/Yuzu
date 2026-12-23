// Drills on a card (2.0): dictation, rewriting, finding the mistake, filling a table, putting pieces in order, telling
// close sounds apart, writing it yourself and saying it aloud. Loaded on first use, so a deck without drills never
// downloads this part. The rules and the checks are in lib/engine/drills.ts; this is how they look and feel.
import { Art } from "./Art";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Payload } from "../lib/engine/payload";
import type { EngineResult } from "./Engines";
import { startHearing, type Hearing } from "../lib/hearing";
import { toDrill, gradeFrom, bestDiff, rewriteDiff, rewriteGrade, spokenDiff, tokens, huntTargets, fixOk, gridAsk, gridExpected, sequenceMisses, pairRounds, MARK_WORD, type Dictate, type Transform, type Hunt, type Grid, type Sequence, type Pairs, type Produce, type Say, type WordDiff } from "../lib/engine/drills";
import { checkTyped } from "../lib/typed";
import { speak, canSpeak } from "../lib/voice";
import { shuffled } from "../lib/mcq";
import { store } from "../lib/store";
import { playSounds, stopSounds } from "./sound";
import { useKeys, keepInside } from "./panelkit";
import { CharKeys } from "./CharKeys";
import { IconMic, IconSound } from "./icons";

export interface DrillProps { payload: Payload; seed: string; done: boolean; mature?: boolean; /** the deck's language, when the card names none */ lang?: string | null; onDone: (r: EngineResult) => void; onNone?: () => void; /** a written answer the card wants sent to Claude (like explain-it) */ onSend?: (text: string) => void; /** 2.4: what was typed and what was wanted (a sentence, or one box of a table), for the endings tracker */ onTyped?: (typed: string, want: string) => void }
const fine = () => typeof matchMedia === "function" && matchMedia("(pointer: fine)").matches;
const WORD: Record<number, string> = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" };

export default function DrillPanel(p: DrillProps) {
  const drill = useMemo(() => toDrill(p.payload.kind, p.payload.data), [p.payload]);
  useEffect(() => { if (!drill) p.onNone?.(); }, [drill]);
  if (!drill) return null;
  const lang = (drill.d as { lang?: string }).lang ?? p.lang ?? undefined;
  const common = { ...p, lang };
  // 2.7: the keys for ä ö ü ß (or the deck language's own) sit under any drill that has a box to type in
  const inner = (() => { switch (drill.kind) {
    case "dictate": return <DictateDrill {...common} d={drill.d} key={p.seed} />;
    case "transform": return <TransformDrill {...common} d={drill.d} key={p.seed} />;
    case "hunt": return <HuntDrill {...common} d={drill.d} key={p.seed} />;
    case "grid": return <GridDrill {...common} d={drill.d} key={p.seed} />;
    case "sequence": return <SequenceDrill {...common} d={drill.d} key={p.seed} />;
    case "pairs": return <PairsDrill {...common} d={drill.d} key={p.seed} />;
    case "produce": return <ProduceDrill {...common} d={drill.d} key={p.seed} />;
    case "say": return <SayDrill {...common} d={drill.d} key={p.seed} />;
  } })();
  return <>{inner}<CharKeys lang={lang} key={"k" + p.seed} /></>;
}
type Inner<T> = Omit<DrillProps, "lang"> & { d: T; lang?: string };

// ------------------------------------------------------------------ shared parts
function Head({ kind, task }: { kind: string; task?: string }) {
  return <div className="dr-head"><span className="dr-kind">{kind}</span>{task && <b className="dr-task">{task}</b>}</div>;
}
/** A line in the card's language with its own small speaker (the same as the card's sentence speakers). */
function Line({ text, lang, big }: { text: string; lang?: string; big?: boolean }) {
  return <p className={"dr-line" + (big ? " big" : "")} lang={lang}>{text}{lang && canSpeak() && <button type="button" className="yz-say dr-say" aria-label="Read this aloud" title="Read aloud" onClick={() => void speak(text, lang)}><IconSound size={16} /></button>}</p>;
}
/** The wanted sentence with each word marked: right, left out, one too many, or off (and how). */
function Marked({ diff, lang }: { diff: WordDiff; lang?: string }) {
  return <p className="dr-marked" lang={lang} aria-label="Your answer, word by word">{diff.parts.map((x, i) => {
    if (x.mark === "ok") return <span key={i} className={"dr-w ok" + (x.focus ? " focus" : "")}>{x.want} </span>;
    if (x.mark === "missing") return <span key={i} className="dr-w miss" title="left out"><ins>{x.want}</ins> </span>;
    if (x.mark === "extra") return <span key={i} className="dr-w extra" title="not in the sentence"><del>{x.got}</del> </span>;
    return <span key={i} className={"dr-w bad " + x.mark} title={MARK_WORD[x.mark]}><del>{x.got}</del><ins>{x.want}</ins><small>{MARK_WORD[x.mark]}</small> </span>;
  })}</p>;
}
function Score({ grade, note }: { grade: number; note?: string }) {
  const g = grade === 4 && (store.settings.perfectGood ?? true) ? 3 : grade; // 2.5: no mistakes counts as Good; Easy stays a press of your own
  return <p className={"dr-score g" + grade} role="status">{grade === 4 ? "No mistakes." : grade === 3 ? "One slip." : grade === 2 ? "A few slips." : "Worth another go soon."} <b>{WORD[g]}</b> is suggested.{note ? " " + note : ""}</p>;
}
/** One typed line: Enter checks it. */
function TypeLine({ value, onChange, onEnter, placeholder, lang, label, disabled }: { value: string; onChange: (v: string) => void; onEnter: () => void; placeholder: string; lang?: string; label: string; disabled?: boolean }) {
  return <input className="typeans dr-in" value={value} lang={lang} aria-label={label} placeholder={placeholder} disabled={disabled} autoFocus={fine()} autoCapitalize="off" autoCorrect="off" spellCheck={false}
    onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) onEnter(); } }} />;
}

// ------------------------------------------------------------------ dictate
function DictateDrill({ d, lang, done, onDone, onTyped }: Inner<Dictate>) {
  const [typed, setTyped] = useState(""); const [plays, setPlays] = useState(0); const [res, setRes] = useState<(WordDiff & { answer: string }) | null>(null); const [gave, setGave] = useState(false);
  const file = d.sound ? store.mediaUrl(d.sound.replace(/^\[sound:|\]$/g, "")) : null;
  const play = (slow = false) => { setPlays((n) => n + 1); if (file) { playSounds([file], undefined, slow ? 0.75 : 1); return; } if (lang) void speak(d.text, lang, slow, d.speed); };
  // (the new card can arrive while the last one still shows its answer: wait for the front)
  useEffect(() => { if (done || plays) return; const t = setTimeout(() => play(), 350); return () => { clearTimeout(t); stopSounds(); }; }, [done]);
  const check = () => { if (!typed.trim() || res) return; const r = bestDiff(typed, [d.text, ...d.accept], d.focus); setRes(r); if (r.misses > 0) onTyped?.(typed, r.answer); const g = gradeFrom(r.misses, r.total); onDone({ grade: g, right: r.misses === 0, log: "dictation: " + typed.slice(0, 200) }); };
  const giveUp = () => { setGave(true); onDone({ grade: 1, right: false, log: "dictation: gave up" }); };
  useKeys(!done, (e) => { if (e.key === "r" || e.key === "R") { play(e.key === "R"); return true; } return false; });
  if (done) return <div className="game drill" {...keepInside} data-testid="drill-dictate">
    <Head kind="Dictation" />
    {res ? <><Marked diff={res} lang={lang} /><Score grade={gradeFrom(res.misses, res.total)} note={plays > 2 ? `Played ${plays} times.` : undefined} /></> : <Line text={d.text} lang={lang} big />}
    {gave && <p className="small muted">You flipped it without typing.</p>}
    {d.en && <p className="dr-en">{d.en}</p>}
  </div>;
  return <div className="game drill" {...keepInside} data-testid="drill-dictate">
    <Head kind="Dictation" task="Type what you hear" />
    <div className="dr-row"><button type="button" className="btn primary dr-play" onClick={() => play()} aria-label="Play the sentence"><Art k="play" size={16} /> Play</button><button type="button" className="btn" onClick={() => play(true)}>Slower</button><span className="small muted" aria-live="polite">{plays ? `Played ${plays}×` : ""}</span></div>
    {/* 2.2.1: Enter in the empty box plays it again (R types an r while the cursor is in the box, which is where it starts) */}
    <TypeLine value={typed} onChange={setTyped} onEnter={() => (typed.trim() ? check() : play())} placeholder="Type the sentence, then Enter" lang={lang} label="What you heard" />
    <div className="dr-row"><button type="button" className="btn primary grow" disabled={!typed.trim()} onClick={check}>Check</button><button type="button" className="btn" onClick={giveUp}>I can't</button></div>
    <p className="small muted dr-keys">Enter in the empty box plays it again · outside the box: R, Shift+R slower</p>
  </div>;
}

// ------------------------------------------------------------------ transform
function TransformDrill({ d, lang, done, onDone, onTyped }: Inner<Transform>) {
  const [typed, setTyped] = useState(""); const [hint, setHint] = useState(false); const [res, setRes] = useState<ReturnType<typeof rewriteDiff> | null>(null);
  // 2.2.1: a commas / capitals / spelling task is checked on just that, and the sentence typed back unchanged is never right (lib/engine/drills.ts rewriteDiff)
  const check = () => { if (!typed.trim() || res) return; const r = rewriteDiff(typed, d.src, d.answers); setRes(r); if (r.misses > 0 && r.answer) onTyped?.(typed, r.answer); const g = rewriteGrade(r); onDone({ grade: hint ? Math.min(3, g) as 1 | 2 | 3 : g, right: r.misses === 0, log: "rewrote: " + typed.slice(0, 200) }); };
  return <div className="game drill" {...keepInside} data-testid="drill-transform">
    <Head kind="Rewrite" task={d.task} />
    <Line text={d.src} lang={lang} big />
    {!done && <>
      {d.hint && (hint ? <p className="dr-hint">{d.hint}</p> : <button type="button" className="link-btn small" onClick={() => setHint(true)}>Hint</button>)}
      <TypeLine value={typed} onChange={setTyped} onEnter={check} placeholder="Write it here, then Enter" lang={lang} label="Your rewrite" />
      <div className="dr-row"><button type="button" className="btn primary grow" disabled={!typed.trim()} onClick={check}>Check</button><button type="button" className="btn" onClick={() => onDone({ grade: 1, right: false, log: "rewrite: gave up" })}>Show me</button></div>
    </>}
    {done && <>{res && <><Marked diff={res} lang={lang} /><Score grade={rewriteGrade(res)} note={res.same ? "That is the sentence as it was given." : res.strict && res.strict.misses > 0 ? "Compare yours with the sentence below, mark for mark." : undefined} /></>}
      <div className="dr-answers">{d.answers.map((a, i) => <Line key={i} text={a} lang={lang} />)}</div>
      {d.why && <p className="dr-why">{d.why}</p>}</>}
  </div>;
}

// ------------------------------------------------------------------ hunt
function HuntDrill({ d, lang, done, onDone }: Inner<Hunt>) {
  const toks = useMemo(() => tokens(d.text), [d.text]); const targets = useMemo(() => huntTargets(d), [d]);
  const [found, setFound] = useState<number[]>([]); const [wrongTaps, setWrongTaps] = useState<number[]>([]); const [phase, setPhase] = useState<"find" | "fix" | "end">("find");
  const [fixes, setFixes] = useState<string[]>(() => d.errors.map(() => "")); const [fixRes, setFixRes] = useState<boolean[] | null>(null); const [missedFind, setMissedFind] = useState(0);
  const end = (misses: number, log: string) => { setPhase("end"); const parts = Math.max(1, d.errors.length * 2); onDone({ grade: gradeFrom(misses, parts), right: misses === 0, log }); };
  const tap = (i: number) => { if (phase !== "find" || found.includes(i) || wrongTaps.includes(i)) return;
    if (targets.includes(i)) { const f = [...found, i]; setFound(f); if (f.length === targets.length) setPhase("fix"); } else setWrongTaps([...wrongTaps, i]); };
  const allRight = () => { if (!d.errors.length) end(wrongTaps.length, "hunt: all correct"); else { setMissedFind(targets.length - found.length); setFound(targets); setPhase("fix"); } };
  const checkFixes = () => { const r = d.errors.map((e, k) => fixOk(fixes[k], e.fix, e.at)); setFixRes(r); end(wrongTaps.length + missedFind + r.filter((x) => !x).length, "hunt: " + fixes.join(" | ").slice(0, 200)); };
  useKeys(!done && phase === "find", (e) => { if (e.key === "Enter" && !d.errors.length) { allRight(); return true; } return false; });
  const show = done || phase === "end";
  return <div className="game drill" {...keepInside} data-testid="drill-hunt">
    <Head kind="Find the mistake" task={show ? undefined : phase === "find" ? "Tap each wrong word" : "Now fix them"} />
    <p className="dr-hunt" lang={lang}>{toks.map((t, i) => !t.word ? <span key={i}>{t.text}</span> : (() => { const k = targets.indexOf(i); const isErr = k >= 0;
      const cls = "dr-tok" + (found.includes(i) || (show && isErr) ? " err" : "") + (wrongTaps.includes(i) ? " nope" : "");
      if (show && isErr) return <span key={i} className={cls}><del>{t.text}</del> <ins>{d.errors[k].fix[0] ?? ""}</ins></span>;
      return <button key={i} type="button" className={cls} disabled={phase !== "find" || done} aria-pressed={found.includes(i)} onClick={() => tap(i)}>{t.text}</button>; })())}</p>
    {!show && phase === "find" && <div className="dr-row"><button type="button" className="btn grow" onClick={allRight}>{d.errors.length ? (found.length ? "No more mistakes" : "It's all correct") : "It's all correct"}</button><span className="small muted">{found.length ? `${found.length} found` : ""}{wrongTaps.length ? ` · ${wrongTaps.length} right word${wrongTaps.length > 1 ? "s" : ""} tapped` : ""}</span></div>}
    {!show && phase === "fix" && <div className="dr-fixes">{d.errors.map((e, k) => <label key={k} className="dr-fix"><span><del>{e.at.split("#")[0]}</del> →</span>
      <input className="typeans" value={fixes[k]} lang={lang} autoFocus={k === 0 && fine()} autoCapitalize="off" autoCorrect="off" spellCheck={false} aria-label={`Fix for ${e.at.split("#")[0]}`} onChange={(ev) => setFixes(fixes.map((x, j) => (j === k ? ev.target.value : x)))} onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); if (k === d.errors.length - 1) checkFixes(); else (ev.currentTarget.closest(".dr-fixes")?.querySelectorAll("input")[k + 1] as HTMLInputElement | undefined)?.focus(); } }} /></label>)}
      <button type="button" className="btn primary block" onClick={checkFixes}>Check the fixes</button></div>}
    {show && <>{phase === "end" && <Score grade={gradeFrom(wrongTaps.length + missedFind + (fixRes?.filter((x) => !x).length ?? 0), Math.max(1, d.errors.length * 2))} />}
      {!d.errors.length && <p className="dr-why">There was no mistake in it.</p>}
      {d.errors.map((e, k) => <p key={k} className="dr-why"><b>{e.at.split("#")[0]} → {e.fix.join(" / ")}</b>{fixRes && !fixRes[k] && fixes[k] ? <span className="small"> (you wrote “{fixes[k]}”)</span> : null}{e.why ? ". " + e.why : ""}</p>)}
      {d.en && <p className="dr-en">{d.en}</p>}</>}
  </div>;
}

// ------------------------------------------------------------------ grid
function GridDrill({ d, lang, done, seed, mature, onDone, onTyped }: Inner<Grid>) {
  const ask = useMemo(() => gridAsk(d, seed, mature), [d, seed, mature]); const [vals, setVals] = useState<Record<string, string>>({}); const [res, setRes] = useState<Record<string, boolean> | null>(null);
  const ref = useRef<HTMLTableElement>(null);
  const check = () => { if (res) return; const r: Record<string, boolean> = {}; for (const k of ask) { r[k] = !!vals[k]?.trim() && checkTyped(vals[k], gridExpected(d, k)).ok; if (!r[k] && vals[k]?.trim()) { const [i, j] = k.split(",").map(Number); const want = d.cells[i]?.[j]; if (want) onTyped?.(vals[k], want); } } setRes(r);
    const miss = ask.filter((k) => !r[k]).length; onDone({ grade: gradeFrom(miss, ask.length), right: miss === 0, log: `grid: ${ask.length - miss} of ${ask.length}` }); };
  const next = (k: string) => { const i = ask.indexOf(k); const inputs = ref.current?.querySelectorAll<HTMLInputElement>("input"); if (i === ask.length - 1) check(); else inputs?.[i + 1]?.focus(); };
  const show = done || !!res;
  return <div className="game drill" {...keepInside} data-testid="drill-grid">
    <Head kind="Fill the table" task={d.title} />
    <div className="dr-grid-wrap"><table className="dr-grid" ref={ref} lang={lang}>
      <thead><tr><th scope="col"><span className="sr-only">Row</span></th>{d.cols.map((c, j) => <th key={j} scope="col">{c}</th>)}</tr></thead>
      <tbody>{d.rows.map((r, i) => <tr key={i}><th scope="row">{r}</th>{d.cols.map((_, j) => { const k = i + "," + j; const asked = ask.includes(k); const want = d.cells[i][j];
        if (!asked) return <td key={j} className="given">{want}</td>;
        if (show) { const ok = res?.[k]; return <td key={j} className={"asked " + (ok ? "ok" : "no")}>{ok ? (vals[k] || want) : <>{vals[k] ? <del>{vals[k]}</del> : null}<ins>{want}</ins></>}</td>; }
        return <td key={j} className="asked"><input className="dr-cell" value={vals[k] ?? ""} aria-label={`${r}, ${d.cols[j]}`} autoCapitalize="off" autoCorrect="off" spellCheck={false} autoFocus={k === ask[0] && fine()}
          onChange={(e) => setVals({ ...vals, [k]: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); next(k); } }} /></td>; })}</tr>)}</tbody>
    </table></div>
    {!show && <div className="dr-row"><button type="button" className="btn primary grow" onClick={check}>Check</button><button type="button" className="btn" onClick={() => onDone({ grade: 1, right: false, log: "grid: gave up" })}>Show me</button></div>}
    {!show && <p className="small muted dr-keys">Tab or Enter moves to the next box</p>}
    {res && <Score grade={gradeFrom(ask.filter((k) => !res[k]).length, ask.length)} note={`${ask.filter((k) => res[k]).length} of ${ask.length} boxes right.`} />}
    {show && d.why && <p className="dr-why">{d.why}</p>}
  </div>;
}

// ------------------------------------------------------------------ sequence
function SequenceDrill({ d, lang, done, seed, onDone }: Inner<Sequence>) {
  // 2.7: pieces are told apart by their place in the pool, not by their text. Two equal pieces ("die", "die") could not both
  // be picked, Check stayed off, and the only way out was "Skip to the answer", which counts as Again.
  const pool = useMemo(() => shuffled([...d.items, ...d.decoys], seed + ":seq"), [d, seed]); const [picked, setPicked] = useState<number[]>([]); const [miss, setMiss] = useState<number | null>(null);
  const said = picked.map((i) => pool[i]);
  const add = (i: number) => { if (miss !== null || picked.includes(i) || i < 0 || i >= pool.length) return; setPicked([...picked, i]); };
  const check = () => { if (picked.length < d.items.length || miss !== null) return; const m = sequenceMisses(said, d); setMiss(m); onDone({ grade: gradeFrom(m, Math.max(1, d.items.length - 1)), right: m === 0, log: "order: " + picked.map((p) => p + 1).join(",") }); };
  useKeys(!done && miss === null, (e) => { const n = Number(e.key); if (n >= 1 && n <= pool.length) { add(n - 1); return true; } if (e.key === "Backspace") { setPicked(picked.slice(0, -1)); return true; } if (e.key === "Enter" && picked.length >= d.items.length) { check(); return true; } return false; });
  const show = done || miss !== null;
  // where each wanted piece ended up: in place, somewhere else (a place of yours that is not already right), or left out
  const placed = d.items.map((x, i) => (said[i] === x ? i : said.findIndex((y, j) => y === x && d.items[j] !== y)));
  return <div className="game drill" {...keepInside} data-testid="drill-sequence">
    <Head kind="Put in order" task={d.task ?? "Tap the pieces in the right order"} />
    {!show && <>
      <ol className="dr-seq-picked" aria-label="Your order">{picked.map((pi, i) => <li key={pi}><button type="button" className="dr-piece on" onClick={() => setPicked(picked.filter((y) => y !== pi))} aria-label={`${i + 1}: ${pool[pi]}. Tap to take it out`} lang={lang}>{pool[pi]}</button></li>)}
        {picked.length < d.items.length && <li className="dr-slot" aria-hidden="true">{picked.length + 1}</li>}</ol>
      <div className="dr-pool">{pool.map((x, i) => <button key={i} type="button" className="dr-piece" disabled={picked.includes(i)} onClick={() => add(i)} lang={lang}><span className="mcq-key">{i + 1}</span>{x}</button>)}</div>
      {d.decoys.length > 0 && <p className="small muted">Some pieces don't belong. Leave them out.</p>}
      <div className="dr-row"><button type="button" className="btn primary grow" disabled={picked.length < d.items.length} onClick={check}>Check</button>{picked.length > 0 && <button type="button" className="btn" onClick={() => setPicked([])}>Start over</button>}</div>
      <p className="small muted dr-keys">Number keys pick · Backspace takes the last one back · Enter checks</p>
    </>}
    {show && <>
      <ol className="dr-seq-right" lang={lang}>{d.items.map((x, i) => { const at = placed[i]; return <li key={i} className={at === i ? "ok" : at >= 0 ? "moved" : "missing"}>{x}{at >= 0 && at !== i ? <small> (you put it {at + 1}.)</small> : at < 0 && miss !== null ? <small> (left out)</small> : null}</li>; })}</ol>
      {said.map((x, i) => (d.decoys.includes(x) && !d.items.includes(x) ? <p key={i} className="small dr-decoy"><del>{x}</del> doesn't belong here.</p> : null))}
      {miss !== null && <Score grade={gradeFrom(miss, Math.max(1, d.items.length - 1))} />}
      {d.why && <p className="dr-why">{d.why}</p>}
    </>}
  </div>;
}

// ------------------------------------------------------------------ pairs
function PairsDrill({ d, lang, done, seed, onDone }: Inner<Pairs>) {
  const rounds = useMemo(() => pairRounds(d, seed), [d, seed]); const [at, setAt] = useState(0); const [picks, setPicks] = useState<string[]>([]); const [flash, setFlash] = useState<string | null>(null);
  const cur = rounds[at]; const say = (slow = false) => { if (cur && lang) void speak(cur.word, lang, slow); };
  useEffect(() => { if (done || !cur) return; const t = setTimeout(() => say(), 300); return () => clearTimeout(t); }, [at, done]);
  const pick = (w: string) => { if (flash || !cur) return; const ps = [...picks, w]; setPicks(ps); setFlash(w);
    setTimeout(() => { setFlash(null); if (at + 1 >= rounds.length) { const miss = rounds.filter((r, i) => ps[i] !== r.word).length; setAt(at + 1); onDone({ grade: gradeFrom(miss, rounds.length), right: miss === 0, log: "pairs: " + ps.join(",") }); } else setAt(at + 1); }, 650); };
  useKeys(!done && !!cur, (e) => { const n = Number(e.key); if (cur && n >= 1 && n <= cur.set.length) { pick(cur.set[n - 1]); return true; } if (e.key === "r" || e.key === "R") { say(e.key === "R"); return true; } return false; });
  if (done || !cur) { const miss = rounds.filter((r, i) => picks[i] !== r.word).length; return <div className="game drill" {...keepInside} data-testid="drill-pairs">
    <Head kind="Which did you hear?" />
    <ul className="dr-pairs-res" lang={lang}>{rounds.map((r, i) => <li key={i} className={picks[i] === r.word ? "ok" : "no"}><button type="button" className="yz-say dr-say" aria-label={`Hear ${r.word}`} onClick={() => lang && void speak(r.word, lang)}><IconSound size={16} /></button><b>{r.word}</b>{picks[i] && picks[i] !== r.word ? <span className="small"> · you heard {picks[i]}</span> : null}</li>)}</ul>
    {picks.length === rounds.length && <Score grade={gradeFrom(miss, rounds.length)} />}
  </div>; }
  return <div className="game drill" {...keepInside} data-testid="drill-pairs">
    <Head kind="Which did you hear?" task={`${at + 1} of ${rounds.length}`} />
    <div className="dr-row"><button type="button" className="btn dr-play" onClick={() => say()} aria-label="Play the word again"><Art k="play" size={16} /> Again</button><button type="button" className="btn" onClick={() => say(true)}>Slower</button></div>
    <div className="dr-pair-opts" lang={lang}>{cur.set.map((w, i) => <button key={w} type="button" className={"btn dr-pair" + (flash === w ? (w === cur.word ? " ok" : " no") : flash && w === cur.word ? " ok" : "")} onClick={() => pick(w)}><span className="mcq-key">{i + 1}</span>{w}</button>)}</div>
    <p className="small muted dr-keys">Number keys pick · R plays it again</p>
  </div>;
}

// ------------------------------------------------------------------ produce
function ProduceDrill({ d, lang, done, onDone, onSend }: Inner<Produce>) {
  const [text, setText] = useState(""); const [phase, setPhase] = useState<"write" | "check" | "end">("write"); const [ticks, setTicks] = useState<boolean[]>(() => d.check.map(() => false));
  const finish = (grade: 1 | 2 | 3 | 4) => { setPhase("end"); if (d.send && text.trim()) onSend?.(text.trim()); onDone({ grade: text.trim() ? grade : 1, right: grade >= 3, log: "wrote: " + text.slice(0, 200) }); };
  const fromTicks = () => { const miss = ticks.filter((x) => !x).length; finish(gradeFrom(miss, Math.max(1, d.check.length))); };
  return <div className="game drill" {...keepInside} data-testid="drill-produce">
    <Head kind="Your turn" task={d.task} />
    {phase === "write" && !done && <>
      <textarea className="typeans dr-text" rows={4} value={text} lang={lang} placeholder="Write it here" aria-label="Your answer" autoFocus={fine()} onChange={(e) => setText(e.target.value)} />
      <div className="dr-row"><button type="button" className="btn primary grow" onClick={() => setPhase("check")}>{text.trim() ? "Compare with the model" : "Show me the model"}</button></div>
    </>}
    {(phase !== "write" || done) && <>
      {text.trim() && <div className="dr-mine"><span className="small muted">Yours</span><p lang={lang}>{text}</p></div>}
      {d.model && <div className="dr-model"><span className="small muted">Model</span><p lang={lang}>{d.model}</p></div>}
      {d.check.length > 0 && <fieldset className="dr-checks" disabled={phase === "end" || done}><legend className="small">Tick what yours has</legend>{d.check.map((c, i) => <label key={i} className="dr-check"><input type="checkbox" checked={ticks[i]} onChange={(e) => setTicks(ticks.map((x, j) => (j === i ? e.target.checked : x)))} /> {c}</label>)}</fieldset>}
      {phase === "check" && !done && (d.check.length ? <button type="button" className="btn primary block" onClick={fromTicks}>Done</button>
        : <div className="dr-row"><button type="button" className="btn grow" onClick={() => finish(1)}>Not close yet</button><button type="button" className="btn primary grow" onClick={() => finish(3)}>Close to the model</button></div>)}
      {phase === "end" && d.send && text.trim() && <p className="small muted">Your answer goes to Claude with your next send, like an explain-it card.</p>}
    </>}
  </div>;
}

// ------------------------------------------------------------------ say
const recognizer = (): any => (typeof window !== "undefined" ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null);
/** What the browser's own error names mean for the person speaking. */
const HEAR_ERRORS: Record<string, string> = {
  "not-allowed": "The microphone isn't allowed. Allow it for this site in the browser, then try again.", "service-not-allowed": "This browser doesn't allow speech recognition here.",
  "audio-capture": "No microphone was found.", network: "Listening needs a connection in this browser, and there is none right now.", "language-not-supported": "This browser can't listen in this language.",
};
function SayDrill({ d, lang, done, onDone }: Inner<Say>) {
  // 2.5.1: listening goes on until Stop. It used to end after 9 seconds or at the first pause, and the card was marked on that.
  const [state, setState] = useState<"idle" | "listening" | "review" | "failed">("idle"); const [heard, setHeard] = useState<(WordDiff & { answer: string; said: string }) | null>(null);
  const [sofar, setSofar] = useState<{ settled: string; coming: string }>({ settled: "", coming: "" }); const [note, setNote] = useState("");
  const canHear = !!recognizer() && !!lang;
  const live = useRef(true); const hearing = useRef<Hearing | null>(null); useEffect(() => { live.current = true; return () => { live.current = false; hearing.current?.cancel(); hearing.current = null; }; }, []);
  const finish = (r: WordDiff & { answer: string; said: string }) => onDone({ grade: gradeFrom(r.misses, r.total), right: r.misses === 0, log: "said: " + r.said.slice(0, 200) });
  const go = async () => {
    if (hearing.current) return; setState("listening"); setSofar({ settled: "", coming: "" }); setNote(""); setHeard(null);
    const h = startHearing(recognizer(), lang!, { onText: (settled, coming) => { if (live.current) setSofar({ settled, coming }); } }); hearing.current = h;
    const end = await h.done; if (hearing.current === h) hearing.current = null; if (!live.current) return;
    if (!end.alts.length) { setNote(end.why === "error" ? HEAR_ERRORS[end.error ?? ""] ?? "The browser could not listen just now." : end.why === "stopped" ? "I didn't hear anything. Try again, a little closer to the microphone, or judge it yourself." : "The browser stopped listening before it heard anything."); setState("failed"); return; }
    // 2.1: the best of what the recogniser offers counts, and capitals or a hyphen heard as a space are not slips when speaking
    const r = spokenDiff(end.alts, [d.text, ...d.accept]); setHeard(r);
    if (r.misses === 0) { setState("idle"); finish(r); return; } // all of it heard right: nothing to look over
    // Not marked yet: you see what was heard, and decide whether that was your answer or whether to say it again
    setNote(end.why === "browser" ? "The browser stopped listening by itself. This is what it had heard." : end.why === "limit" ? "That was three minutes, so the microphone was let go. This is what was heard." : end.why === "error" ? (HEAR_ERRORS[end.error ?? ""] ?? "The browser stopped listening.") + " This is what it had heard." : "");
    setState("review");
  };
  const stopIt = () => hearing.current?.stop();
  const self = (ok: boolean) => onDone({ grade: ok ? 3 : 1, right: ok, log: ok ? "said it (own judgement)" : "not yet (own judgement)" });
  return <div className="game drill" {...keepInside} data-testid="drill-say">
    <Head kind="Say it" task={done ? undefined : "Read it aloud"} />
    <Line text={d.text} lang={lang} big />
    {d.en && <p className="dr-en">{d.en}</p>}
    {!done && <>
      {canHear && (state === "idle" || state === "listening") && <>
        <div className="dr-row"><button type="button" className={"btn primary grow" + (state === "listening" ? " rec" : "")} data-testid="say-speak" onClick={state === "listening" ? stopIt : go}>{state === "listening" ? "■ Stop, I'm done" : <><IconMic size={16} /> Speak</>}</button></div>
        {state === "listening" ? <p className="small dr-listening" role="status" aria-live="polite" data-testid="say-listening"><span className="dr-dot" aria-hidden="true" /> Listening. Take your time: pauses are fine, and it goes on until you press Stop.{(sofar.settled || sofar.coming) && <span className="dr-sofar" lang={lang}> So far: {sofar.settled} <i>{sofar.coming}</i></span>}</p>
          : <p className="small muted">Press Speak, say it at your own pace, then press Stop.</p>}
      </>}
      {canHear && state === "review" && heard && <>
        {note && <p className="small muted" data-testid="say-note">{note}</p>}
        <p className="small muted">I heard: “{heard.said}”</p><Marked diff={heard} lang={lang} />
        <p className="small muted">Nothing is marked yet.</p>
        <div className="dr-row"><button type="button" className="btn grow" data-testid="say-again" onClick={go}><IconMic size={16} /> Try again</button><button type="button" className="btn primary grow" data-testid="say-use" onClick={() => { setState("idle"); finish(heard); }}>That's my answer</button></div>
      </>}
      {(!canHear || state === "failed") && <>
        <p className="small muted" data-testid="say-note">{state === "failed" ? note : "Say it aloud, play the model, then judge it yourself."}</p>
        {canHear && state === "failed" && <div className="dr-row"><button type="button" className="btn grow" data-testid="say-again" onClick={go}><IconMic size={16} /> Try again</button></div>}
        <div className="dr-row"><button type="button" className="btn grow" onClick={() => self(false)}>Not yet</button><button type="button" className="btn primary grow" onClick={() => self(true)}>I said it well</button></div>
      </>}
    </>}
    {done && heard && <><p className="small muted">I heard: “{heard.said}”</p><Marked diff={heard} lang={lang} /><Score grade={gradeFrom(heard.misses, heard.total)} /></>}
  </div>;
}
