// Playable cards (1.15): scenes (cases, arrests, stations, simulations), pictures (tap the place, name the part), benches
// (sliders and practice questions), listening (made sounds) and rhythm strips. Loaded on first use, so a deck without such
// cards never downloads this part. Every card here is still an ordinary note: flip it without playing and it reads as one.
import { Art } from "./Art";
import { useEffect, useMemo, useRef, useState } from "react";
import { store } from "../lib/store";
import type { Rating } from "../lib/model";
import type { Payload } from "../lib/engine/payload";
import { toScene, startPlay, pickOne, checkSet, timeOut, gradeOf, missed, logOf, stepOf, judgeSet, stepCard, type Scene, type SStep, type Play } from "../lib/engine/scene";
import { toSpot, roundOf, hit, nameOptions, spotGrade, type Spot } from "../lib/engine/spot";
import { toBench, compute, startVars, bandOf, curve, roll, fill, genRight, parseTyped, type Bench } from "../lib/engine/bench";
import { calcSafe, fmt, type Vars } from "../lib/engine/expr";
import { strip, stripPath, RHYTHMS } from "../lib/engine/ecg";
import { shuffled } from "../lib/mcq";
import { toListen, render as renderSound, RATE } from "../lib/engine/synth";

export interface EngineResult { grade: Rating; right: boolean; log: string; /** scene steps that were missed, ready as small cards of their own */ steps?: { id: string; front: string; back: string }[] }
interface PanelProps { payload: Payload; /** changes with every review, so rolls and rounds differ each time */ seed: string; done: boolean; /** the deck's clock is on */ clock?: boolean; /** the card is well known: ask the harder way */ mature?: boolean; /** the card front's own words: what it already says is not said again by the panel */ frontText?: string; onDone: (r: EngineResult) => void; /** the data could not be played: show the card as an ordinary one */ onNone?: () => void }

import { useKeys, keepInside } from "./panelkit";

export default function EnginePanel(p: PanelProps) {
  const made = useMemo((): { scene?: ReturnType<typeof toScene>; spot?: ReturnType<typeof toSpot>; bench?: ReturnType<typeof toBench> } => { const k = p.payload.kind;
    try { return k === "scene" ? { scene: toScene(p.payload.data) } : k === "spot" ? { spot: toSpot(p.payload.data) } : k === "bench" ? { bench: toBench(p.payload.data) } : {}; }
    catch (e) { console.error("card data not playable", e); return {}; } // 2.1: broken data (a null target, a null input) shows the card as an ordinary card, not the error screen
  }, [p.payload]);
  const none = !made.scene && !made.spot && !made.bench; useEffect(() => { if (none) p.onNone?.(); }, [none]);
  if (made.scene) return <SceneGame {...p} scene={made.scene} />;
  if (made.spot) return <SpotGame {...p} spot={made.spot} />;
  if (made.bench) return <BenchGame {...p} bench={made.bench} />;
  return null;
}

// ---------------------------------------------------------------- scene
const GRADE_WORD: Record<number, string> = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" };
/** 2.5: what the Finish button names: a scene played without a miss counts as Good (Settings › Studying), as Study saves it. */
const capPerfect = (g: number) => (g === 4 && (store.settings.perfectGood ?? true) ? 3 : g);
export function Monitor({ vitals, bad, ecg }: { vitals?: Record<string, string>; bad?: string[]; ecg?: string }) {
  if (!vitals && !ecg) return null; const isBad = (k: string) => !!bad?.some((b) => b.toLowerCase().replace(/[₂2]/g, "2") === k.toLowerCase().replace(/[₂2]/g, "2"));
  return <div className="sc-monitor" data-testid="scene-monitor">
    {ecg && <EcgView rhythm={ecg} label={false} />}
    {vitals && <div className="sc-vitals">{Object.entries(vitals).map(([k, v]) => <span key={k} className={"sc-vital" + (isBad(k) ? " bad" : "")}><small>{k.replace("SpO2", "SpO₂")}</small><b>{v}</b></span>)}</div>}
  </div>;
}
function SceneGame({ scene: written, seed, done, clock, frontText, onDone }: PanelProps & { scene: Scene }) {
  // the options of every step are put in a new order each review (never the order they were written in); a recall list keeps its order
  const scene = useMemo<Scene>(() => ({ ...written, steps: written.steps.map((s) => (s.kind === "recall" ? s : { ...s, opts: shuffled(s.opts, seed + ":" + s.id) })) }), [written, seed]);
  const [play, setPlay] = useState<Play>(() => startPlay(scene)); const [view, setView] = useState(scene.start); const [told, setTold] = useState(false);
  const [ticked, setTicked] = useState<number[]>([]); const [listed, setListed] = useState(false); const [ended, setEnded] = useState(false); const [timedOut, setTimedOut] = useState(false);
  useEffect(() => { setPlay(startPlay(scene)); setView(scene.start); setTold(false); setTicked([]); setListed(false); setEnded(false); setTimedOut(false); }, [seed]);
  // A story deck's card already tells the opening (the patient, the numbers, often the first question): the panel then starts at the choices
  const told0 = useMemo(() => { const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); const f = norm(frontText ?? ""); const has = (x?: string) => { const n = norm((x ?? "").split(/\n\n/)[0]).slice(0, 36); return n.length >= 20 && f.includes(n); };
    const first = written.steps.find((s) => s.id === written.start); return { stem: has(written.stem), ask: has(first?.stem), vitals: (() => { const v0 = first?.vitals ?? written.vitals; return !!v0 && Object.values(v0).filter((v) => norm(v).length > 0 && f.includes(norm(v))).length >= Math.min(3, Object.keys(v0).length); })() }; }, [written, frontText]);
  const real = stepOf(scene, view); const st: SStep = real ?? { id: "", kind: "pick", opts: [] }; const idx = play.results.length + (told ? 0 : 1); const res = told ? play.results[play.results.length - 1] : undefined;
  const vit = st.vitals ?? scene.vitals; const bad = st.bad?.length ? st.bad : scene.bad;
  // the deck's clock: seconds for this step; running out counts as a miss and shows the answer
  const allow = scene.clock ?? (st.kind === "pick" ? 40 : 75); const [left, setLeft] = useState(allow);
  useEffect(() => { if (!clock || done || told || ended || !real) return; const t0 = Date.now(); setLeft(allow); const t = setInterval(() => { const l = allow - (Date.now() - t0) / 1000; setLeft(Math.max(0, l)); if (l <= 0) { clearInterval(t); setTimedOut(true); setPlay((p) => timeOut(scene, p)); setTold(true); } }, 200); return () => clearInterval(t); }, [clock, done, told, ended, view, seed]);
  const finish = () => { if (ended) return; setEnded(true); onDone({ grade: gradeOf(play), right: !play.died && missed(play).length === 0, log: logOf(play), steps: missed(play).map((id) => { const c = stepCard(scene, id); return c ? { id, ...c } : null; }).filter((x): x is { id: string; front: string; back: string } => !!x) }); };
  // 2.13.3: the next step of a case opens at its top. A long explanation is read scrolled down; the step after it used to open there too.
  const box = useRef<HTMLDivElement>(null), firstView = useRef(true);
  useEffect(() => {
    if (firstView.current) { firstView.current = false; return; }
    const el = box.current, body = el?.closest(".study-body") as HTMLElement | null; if (!el || !body) return;
    const up = el.getBoundingClientRect().top - body.getBoundingClientRect().top; if (up < 0) body.scrollTop += up - 8;
  }, [view]);
  const cont = () => { if (!told) return; if (play.over) { finish(); return; } setView(play.at); setTold(false); setTicked([]); setListed(false); setTimedOut(false); };
  const pick = (i: number) => { if (told) return; const next = pickOne(scene, play, i); if (next === play) return; setPlay(next); if (next.results.length > play.results.length) setTold(true); };
  const toggle = (i: number) => { if (told) return; setTicked((t) => (t.includes(i) ? t.filter((x) => x !== i) : st.kind === "multi" && st.limit && t.length >= st.limit ? t : [...t, i])); };
  const check = () => { if (told || st.kind === "pick") return; setPlay(checkSet(scene, play, ticked)); setTold(true); };
  const judge = told && st.kind !== "pick" ? judgeSet(st, ticked) : null; const tried = told ? (res?.picked ?? []) : play.tries.map((k) => st.opts[k]?.t ?? "");
  const state = (o: SStep["opts"][number], i: number): string => {
    if (st.kind === "pick") { const wasTried = tried.includes(o.t); if (told) return o.ok ? " right" : wasTried ? " wrong" : " idle"; return wasTried ? " wrong" : ""; }
    if (!told) return ticked.includes(i) ? " on" : ""; return o.ok ? (ticked.includes(i) ? " right" : " missed") : ticked.includes(i) ? (o.harm || o.lethal ? " wrong" : " extra") : " idle";
  };
  const showWhy = (o: SStep["opts"][number], i: number) => (st.kind === "pick" ? tried.includes(o.t) || (told && o.ok) : told && (o.ok || ticked.includes(i)));
  useKeys(!ended && !done && !!real, (e) => {
    if (e.key === "Enter" || e.key === " ") { if (told) { cont(); return true; } if (st.kind === "recall" && !listed) { setListed(true); return true; } if (st.kind === "multi" && !ticked.length) return true; /* 2.1: nothing ticked yet: the key does nothing (it used to count the step as missed) */ if (st.kind !== "pick") { check(); return true; } return true; }
    if (/^[1-9]$/.test(e.key) && !told) { const i = Number(e.key) - 1; if (!st.opts[i] || (st.kind === "recall" && !listed)) return true; st.kind === "pick" ? pick(i) : toggle(i); return true; }
    return false;
  });
  if (done || !real) return null; // (after every hook: a card flipped mid-scene must not change their number)
  const total = scene.steps.length;
  return (
    <div ref={box} className="game scene" data-testid="scene" data-step={st.id} {...keepInside}>
      <div className="sc-head"><b>{scene.title}</b><span className="small muted">step {Math.min(idx, total)}{total > 1 ? ` of ${play.results.length >= total ? total : "about " + total}` : ""}{st.title ? ` · ${st.title}` : ""}</span></div>
      {scene.stem && view === scene.start && !told && !told0.stem && <p className="sc-stem">{scene.stem}</p>}
      {!(view === scene.start && !told && told0.vitals && (told0.stem || told0.ask) && !scene.ecg) && <Monitor vitals={vit} bad={bad} ecg={scene.ecg} />}
      {clock && !told && <div className="sc-clock" data-testid="scene-clock" role="timer" aria-label={`${Math.ceil(left)} seconds left`}><i style={{ width: `${(left / allow) * 100}%` }} /></div>}
      {st.stem && !(view === scene.start && told0.ask && !told) && <p className="sc-ask">{st.stem}</p>}
      {st.kind === "recall" && !listed && !told ? <button className="btn primary block" data-testid="scene-list" onClick={() => setListed(true)}>I have said it: show the list</button> : (
        <div className={"sc-opts" + (st.kind !== "pick" ? " multi" : "")}>
          {st.kind === "recall" && !told && <p className="small muted" style={{ margin: "0 0 2px" }}>Tick the ones you had.</p>}
          {st.opts.map((o, i) => <div key={i}>
            <button className={"mcq-opt sc-opt" + state(o, i)} disabled={told || (st.kind === "pick" && tried.includes(o.t))} data-ok={o.ok ? "1" : "0"} onClick={() => (st.kind === "pick" ? pick(i) : toggle(i))}>
              <span className="mcq-key">{st.kind === "pick" ? (i < 9 ? i + 1 : "·") : ticked.includes(i) ? "✓" : "\u00a0"}</span><span>{o.t}</span>
              {told && o.ok && <b className="mcq-mark">✓</b>}{(st.kind === "pick" ? tried.includes(o.t) && !o.ok : told && ticked.includes(i) && (o.harm || o.lethal)) && <b className="mcq-mark">✗</b>}
            </button>
            {showWhy(o, i) && (o.why || o.fx) && <p className="mcq-why small">{o.fx && (st.kind === "pick" ? !o.ok || told : ticked.includes(i)) ? <><i>{o.fx}</i>{o.why ? " " : ""}</> : null}{o.why}</p>}
          </div>)}
        </div>)}
      {!told && st.kind !== "pick" && (st.kind === "multi" || listed) && <button className="btn primary block" data-testid="scene-check" disabled={st.kind === "multi" && !ticked.length} onClick={check}>{st.kind === "multi" ? `Check${st.limit ? ` (${ticked.length} of up to ${st.limit})` : ""}` : "Done"}</button>}
      {told && <div className={"sc-told" + (res?.miss ? " miss" : " hit")} data-testid="scene-told" data-miss={res?.miss ? "1" : "0"}>
        <b>{timedOut ? "Out of time." : res?.lethal ? "The patient is lost." : judge ? (res?.miss ? (judge.harmful ? "A harmful choice." : `${judge.right} of the ${judge.need} that matter.`) : `${judge.right} of ${judge.need}.`) : res?.miss ? "Not the first choice." : "Right."}</b>
        {st.ex && <span> {st.ex}</span>}
        <button className="btn primary block" data-testid="scene-next" style={{ marginTop: 10 }} onClick={cont} autoFocus>{play.over ? `Finish · ${GRADE_WORD[capPerfect(gradeOf(play))]}` : "Continue"}</button>
      </div>}
    </div>
  );
}

// ---------------------------------------------------------------- picture
const SVG = "http://www.w3.org/2000/svg";
/** The card's own picture: the largest drawing with a viewBox inside the card that holds this panel. */
export function pictureOf(panel: HTMLElement | null): SVGSVGElement | null {
  const root = panel?.closest(".paper")?.querySelector<HTMLElement>(".card-host")?.shadowRoot; if (!root) return null; let best: SVGSVGElement | null = null, area = 0;
  for (const s of root.querySelectorAll<SVGSVGElement>("svg[viewBox]")) { const vb = s.viewBox.baseVal; const a = vb.width * vb.height; if (a > area && vb.width >= 100) { area = a; best = s; } }
  return best;
}
export function ring(svg: SVGSVGElement, x: number, y: number, r: number, tone: "ask" | "right" | "wrong", label?: string) {
  let g = svg.querySelector<SVGGElement>("g[data-yz-spot]"); if (!g) { g = document.createElementNS(SVG, "g"); g.setAttribute("data-yz-spot", "1"); g.setAttribute("pointer-events", "none"); svg.append(g); }
  const col = tone === "right" ? "#4DB37E" : tone === "wrong" ? "#E0694A" : "#E8620C"; const c = document.createElementNS(SVG, "circle"); c.setAttribute("cx", String(x)); c.setAttribute("cy", String(y)); c.setAttribute("r", String(r)); c.setAttribute("fill", tone === "ask" ? "rgba(232,98,12,.18)" : "none"); c.setAttribute("stroke", col); c.setAttribute("stroke-width", "2.5"); c.setAttribute("data-tone", tone); g.append(c);
  if (tone === "ask") { const a = document.createElementNS(SVG, "animate"); a.setAttribute("attributeName", "stroke-opacity"); a.setAttribute("values", "1;.35;1"); a.setAttribute("dur", "1.2s"); a.setAttribute("repeatCount", "indefinite"); c.append(a); }
  if (label) { const vb = svg.viewBox.baseVal; const t = document.createElementNS(SVG, "text"); const below = y - r - 6 < vb.y + 12; t.setAttribute("x", String(Math.max(vb.x + 4, Math.min(vb.x + vb.width - 4, x)))); t.setAttribute("y", String(below ? y + r + 13 : y - r - 5)); t.setAttribute("text-anchor", x < vb.x + vb.width * 0.25 ? "start" : x > vb.x + vb.width * 0.75 ? "end" : "middle"); t.setAttribute("font-size", String(Math.max(9, vb.width / 28))); t.setAttribute("font-weight", "700"); t.setAttribute("fill", col); t.setAttribute("stroke", "#000"); t.setAttribute("stroke-width", "2.4"); t.setAttribute("paint-order", "stroke"); t.textContent = label; g.append(t); }
}
export const clearRings = (svg: SVGSVGElement | null) => svg?.querySelector("g[data-yz-spot]")?.remove();
function SpotGame({ spot, seed, done, mature, onDone }: PanelProps & { spot: Spot }) {
  const mode = spot.mode ?? (mature ? "name" : "tap"); const round = useMemo(() => roundOf(spot, seed, 4), [seed]);
  const [i, setI] = useState(0); const [misses, setMisses] = useState(0); const [state, setState] = useState<"ask" | "right" | "wrong">("ask"); const [log, setLog] = useState<string[]>([]); const [started, setStarted] = useState(false); const [noPic, setNoPic] = useState(false);
  const panel = useRef<HTMLDivElement>(null); const target = spot.targets[round[i]]; const over = i >= round.length;
  useEffect(() => { setI(0); setMisses(0); setState("ask"); setLog([]); setStarted(false); }, [seed]);
  const sent = useRef(false); useEffect(() => { sent.current = false; }, [seed]);
  useEffect(() => { if (over && !sent.current && started) { sent.current = true; const g = spotGrade(round.length, misses); onDone({ grade: g, right: misses === 0, log: log.join("; ").slice(0, 600) }); } }, [over]);
  const answer = (ok: boolean, said: string) => { if (state !== "ask" || over) return; setState(ok ? "right" : "wrong"); if (!ok) setMisses((m) => m + 1); setLog((l) => [...l, `${target.label}${ok ? "" : "!=" + said}`]);
    const svg = pictureOf(panel.current); if (svg) { clearRings(svg); ring(svg, target.x, target.y, target.r, ok ? "right" : "wrong", target.label); }
    setTimeout(() => { clearRings(pictureOf(panel.current)); setState("ask"); setI((k) => k + 1); }, ok ? 800 : 1700); };
  const ansRef = useRef(answer); ansRef.current = answer;
  // name mode: the place lights up as soon as the question is shown
  useEffect(() => { if (!started || done || over || state !== "ask") return; const t = setTimeout(() => { const svg = pictureOf(panel.current); if (!svg) { setNoPic(true); return; } if (mode === "name") { clearRings(svg); ring(svg, target.x, target.y, target.r, "ask"); } }, 30); return () => clearTimeout(t); }, [started, i, state, done, mode]);
  // tap mode: a tap on the picture is read in the picture's own coordinates
  useEffect(() => { if (!started || done || mode !== "tap") return; const host = panel.current?.closest(".paper")?.querySelector<HTMLElement>(".card-host"); if (!host) return;
    const h = (e: MouseEvent) => { const svg = pictureOf(panel.current); if (!svg || !e.composedPath().includes(svg)) return; e.stopPropagation(); e.preventDefault(); const m = svg.getScreenCTM(); if (!m) return; const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()); const k = hit(spot, p.x, p.y);
      if (k < 0 || spot.targets[k].label !== spot.targets[roundRef.current].label) { const s = pictureOf(panel.current); if (s) { clearRings(s); ring(s, p.x, p.y, 5, "wrong"); } }
      ansRef.current(k >= 0 && spot.targets[k].label === spot.targets[roundRef.current].label, k >= 0 ? spot.targets[k].label : "elsewhere"); };
    host.addEventListener("click", h, true); host.style.cursor = "crosshair"; return () => { host.removeEventListener("click", h, true); host.style.cursor = ""; clearRings(pictureOf(panel.current)); }; }, [started, done, mode, seed]);
  const roundRef = useRef(0); roundRef.current = round[Math.min(i, round.length - 1)];
  const names = useMemo(() => (mode === "name" && target ? nameOptions(spot, round[i], seed + ":" + i) : []), [i, seed, mode]);
  useKeys(started && !done && mode === "name" && !over, (e) => { if (/^[1-9]$/.test(e.key) && names[Number(e.key) - 1] !== undefined && state === "ask") { const k = names[Number(e.key) - 1]; answer(k === round[i], spot.targets[k].label); return true; } return false; });
  if (done) return null;
  return (
    <div className="game spot" data-testid="spot" data-mode={mode} ref={panel} {...keepInside}>
      {!started ? <button className="btn block" data-testid="spot-start" onClick={() => setStarted(true)}>{mode === "tap" ? `Find ${round.length} place${round.length > 1 ? "s" : ""} on the picture` : `Name ${round.length} place${round.length > 1 ? "s" : ""} on the picture`}</button>
        : noPic ? <p className="small muted">This card's picture could not be found, so it stays an ordinary card.</p>
        : over ? <p className="small muted">{misses ? `${misses} missed of ${round.length}.` : `All ${round.length} found.`}</p>
        : <>
          <p className="sp-ask" data-testid="spot-ask" data-label={target.label}>{mode === "tap" ? <>Tap on the picture: <b>{target.label}</b></> : <>What is the place that is lit?</>} <span className="small muted">{i + 1} of {round.length}</span></p>
          {mode === "name" && <div className="sc-opts">{names.map((k, n) => <button key={k} className={"mcq-opt sc-opt" + (state !== "ask" ? (k === round[i] ? " right" : " idle") : "")} disabled={state !== "ask"} data-ok={k === round[i] ? "1" : "0"} onClick={() => answer(k === round[i], spot.targets[k].label)}><span className="mcq-key">{n + 1}</span><span>{spot.targets[k].label}</span></button>)}</div>}
          {state === "wrong" && <p className="small" style={{ color: "#E0694A", margin: "6px 0 0" }}>It is here: {target.label}.</p>}
        </>}
    </div>
  );
}

// ---------------------------------------------------------------- bench
function Plot({ b, v }: { b: Bench; v: Vars }) {
  const p = b.plot!; const W = 320, H = 200, L = 38, R = 10, T = 10, B = 30; const sx = (x: number) => L + ((x - p.xmin) / (p.xmax - p.xmin)) * (W - L - R); const sy = (y: number) => H - B - ((y - p.ymin) / (p.ymax - p.ymin)) * (H - T - B);
  const ticks = (a: number, z: number) => Array.from({ length: 5 }, (_, i) => a + ((z - a) * i) / 4); const lab = (x: number) => String(Number(x.toFixed(Math.abs(x) < 10 && !Number.isInteger(x) ? 2 : 0)));
  const path = (expr: string) => { let d = "", pen = false; for (const [x, y] of curve(b, expr, v)) { if (!Number.isFinite(y)) { pen = false; continue; } const yy = Math.max(p.ymin - (p.ymax - p.ymin), Math.min(p.ymax + (p.ymax - p.ymin), y)); d += `${pen ? "L" : "M"}${sx(x).toFixed(1)} ${sy(yy).toFixed(1)}`; pen = true; } return d; };
  return <svg className="bn-plot" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${p.ylab ?? "y"} against ${p.xlab ?? "x"}`} data-testid="bench-plot">
    <defs><clipPath id="bn-clip"><rect x={L} y={T} width={W - L - R} height={H - T - B} /></clipPath></defs>
    {p.areas?.map((a, i) => <g key={i}><rect x={sx(a.x0)} y={sy(a.y1)} width={Math.max(0, sx(a.x1) - sx(a.x0))} height={Math.max(0, sy(a.y0) - sy(a.y1))} className="bn-area" />{a.label && <text x={(sx(a.x0) + sx(a.x1)) / 2} y={sy(a.y1) + 11} textAnchor="middle" className="bn-tick">{a.label}</text>}</g>)}
    {ticks(p.xmin, p.xmax).map((x, i) => <g key={"x" + i}><line x1={sx(x)} x2={sx(x)} y1={T} y2={H - B} className="bn-grid" /><text x={sx(x)} y={H - B + 12} textAnchor="middle" className="bn-tick">{lab(x)}</text></g>)}
    {ticks(p.ymin, p.ymax).map((y, i) => <g key={"y" + i}><line x1={L} x2={W - R} y1={sy(y)} y2={sy(y)} className="bn-grid" /><text x={L - 4} y={sy(y) + 3} textAnchor="end" className="bn-tick">{lab(y)}</text></g>)}
    <g clipPath="url(#bn-clip)">{p.curves?.map((c, i) => <path key={i} d={path(c.expr)} className={"bn-curve c" + i} strokeDasharray={c.dash ? "5 4" : undefined} />)}
      {p.points?.map((pt, i) => { const x = calcSafe(pt.x, v), y = calcSafe(pt.y, v); return Number.isFinite(x) && Number.isFinite(y) ? <g key={i}><circle cx={sx(x)} cy={sy(y)} r={5.5} className="bn-point" data-testid="bench-point" />{pt.label && <text x={sx(x) + 8} y={sy(y) - 7} className="bn-tick" style={{ fontWeight: 700 }}>{pt.label}</text>}</g> : null; })}</g>
    {p.xlab && <text x={(L + W - R) / 2} y={H - 3} textAnchor="middle" className="bn-lab">{p.xlab}</text>}{p.ylab && <text x={10} y={(T + H - B) / 2} textAnchor="middle" transform={`rotate(-90 10 ${(T + H - B) / 2})`} className="bn-lab">{p.ylab}</text>}
  </svg>;
}
function BenchGame({ bench: b, seed, done, onDone }: PanelProps & { bench: Bench }) {
  const rolled = useMemo(() => (b.gen ? roll(b, seed) : null), [seed]); const [inp, setInp] = useState<Vars>(() => rolled ?? startVars(b)); const [met, setMet] = useState<boolean[]>([]); const [typed, setTyped] = useState(""); const [res, setRes] = useState<boolean | null>(null); const sent = useRef(false);
  useEffect(() => { setInp(rolled ?? startVars(b)); setMet([]); setTyped(""); setRes(null); sent.current = false; }, [seed]);
  const v = compute(b, inp); const truth = b.gen && rolled ? calcSafe(b.gen.answer, compute(b, rolled)) : NaN; const asking = !!b.gen && !done && res === null;
  // tasks latch: once the sliders have met one it stays ticked
  useEffect(() => { if (!b.tasks || b.gen) return; const now = b.tasks.map((t, i) => met[i] || calcSafe(t.check, v) > 0); if (now.some((x, i) => x !== !!met[i])) setMet(now); }, [inp]);
  const allMet = !!b.tasks && !b.gen && b.tasks.every((_, i) => met[i]);
  const finish = (right: boolean, log: string) => { if (sent.current) return; sent.current = true; onDone({ grade: right ? 3 : 1, right, log }); };
  const checkGen = () => { const x = parseTyped(typed); if (!Number.isFinite(x) || res !== null) return; const ok = genRight(b.gen!, truth, x); setRes(ok); finish(ok, `typed ${x}; answer ${fmt(truth, b.gen!.dp ?? 1)}; ${Object.entries(rolled!).map(([k, val]) => `${k}=${val}`).join(", ")}`.slice(0, 300)); };
  useKeys(asking, (e) => { if (e.key === "Enter") { checkGen(); return true; } return e.key === " " ; });
  const graded = !!b.gen || !!b.tasks;
  return (
    <div className={"game bench" + (done ? " done" : "")} data-testid="bench" {...keepInside}>
      {b.title && <div className="sc-head"><b>{b.title}</b>{!graded && <span className="small muted">a model to play with</span>}</div>}
      {b.intro && <p className="small" style={{ margin: "0 0 8px" }}>{b.intro}</p>}
      {b.gen && rolled && <div className="bn-gen" data-testid="bench-gen">
        <p className="sc-ask">{fill(b.gen.ask, b, rolled)}</p>
        {res === null && !done ? <div className="row"><input className="typeans grow" inputMode="decimal" data-testid="bench-input" aria-label={b.gen.unit ? `Your answer in ${b.gen.unit}` : "Your answer"} placeholder={b.gen.unit ? `Your answer (${b.gen.unit})` : "Your answer"} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /><button className="btn primary" data-testid="bench-check" disabled={!Number.isFinite(parseTyped(typed))} onClick={checkGen}>Check</button></div>
          : <p className={"sc-told " + (res === false ? "miss" : "hit")} data-testid="bench-answer"><b>{res === null ? "" : res ? "Right. " : `Not ${typed}. `}{fmt(truth, b.gen.dp ?? 1)}{b.gen.unit ? " " + b.gen.unit : ""}</b>{b.gen.worked && <><br /><span>{fill(b.gen.worked, b, rolled)}</span></>}</p>}
      </div>}
      {!asking && <>
        {b.plot && <Plot b={b} v={v} />}
        <div className="bn-inputs">{b.inputs.map((i) => <label key={i.key} className="bn-input"><span>{i.label}</span><b data-testid={"bench-val-" + i.key}>{fmt(inp[i.key], i.step < 0.1 ? 2 : i.step < 1 ? 1 : 0)}{i.unit ? " " + i.unit : ""}</b>
          <input type="range" min={i.min} max={i.max} step={i.step} value={inp[i.key]} data-testid={"bench-in-" + i.key} aria-label={i.label} onChange={(e) => setInp((o) => ({ ...o, [i.key]: Number(e.target.value) }))} /></label>)}</div>
        {b.outputs.some((o) => o.label) && <div className="bn-outs">{b.outputs.filter((o) => o.label).map((o) => { const band = bandOf(o, v); return <div key={o.key} className={"bn-out" + (band ? " " + band.tone : "")} data-testid={"bench-out-" + o.key}><span>{o.label}</span><b>{fmt(v[o.key], o.dp ?? 1)}{o.unit ? " " + o.unit : ""}</b>{band?.say && <small>{band.say}</small>}</div>; })}</div>}
        {b.bars && <div className="bn-bars">{b.bars.map((bar, i) => { const x = calcSafe(bar.expr, v); return <div key={i} className="bn-bar"><span>{bar.label}</span><i><u style={{ width: `${Math.max(0, Math.min(100, (x / bar.max) * 100))}%` }} /></i><b>{fmt(x, x < 10 ? 1 : 0)}{bar.unit ? " " + bar.unit : ""}</b></div>; })}</div>}
        {b.tasks && !b.gen && !done && <div className="bn-tasks" data-testid="bench-tasks">{b.tasks.map((t, i) => <div key={i} className={"bn-task" + (met[i] ? " met" : "")}><span>{met[i] ? "✓" : "○"}</span>{t.text}</div>)}
          <button className="btn primary block" data-testid="bench-done" disabled={!allMet} onClick={() => finish(true, "tasks done")}>{allMet ? "Done" : `${met.filter(Boolean).length} of ${b.tasks.length} done`}</button></div>}
        {b.note && <p className="small muted" style={{ margin: "8px 0 0" }}>{b.note}</p>}
      </>}
    </div>
  );
}

// ---------------------------------------------------------------- rhythm strip
export function EcgView({ rhythm, rate, label = true, seed }: { rhythm: string; rate?: number; label?: boolean; seed?: string }) {
  const d = useMemo(() => stripPath(strip(rhythm, 6, rate, seed ?? "yuzu"), 600, 110), [rhythm, rate, seed]);
  return <div className="ecg" data-testid="ecg" data-rhythm={rhythm} {...keepInside}><svg viewBox="0 0 600 110" role="img" aria-label={label ? RHYTHMS[rhythm] ?? "Rhythm strip" : "Rhythm strip"} preserveAspectRatio="none">
    {Array.from({ length: 31 }, (_, i) => <line key={"v" + i} x1={i * 20} x2={i * 20} y1={0} y2={110} className={"ecg-grid" + (i % 5 === 0 ? " big" : "")} />)}{Array.from({ length: 6 }, (_, i) => <line key={"h" + i} x1={0} x2={600} y1={i * 22} y2={i * 22} className="ecg-grid" />)}
    <path d={d} className="ecg-line" /></svg></div>;
}
/** A strip written on the card as { rhythm, rate } (data-yuzu="ecg"). `side` hides the name until the card is flipped. */
export function EcgCard({ payload, back }: { payload: Payload; back: boolean }) { const d = payload.data as any; const r = typeof d?.rhythm === "string" ? d.rhythm : "sinus"; return <div>{/* 2.2.1: the strip's spoken label is its name only on the back (a screen reader used to be told the answer on the front) */}<EcgView rhythm={r} label={back} rate={Number(d?.rate) > 0 && Number.isFinite(Number(d?.rate)) ? Number(d.rate) : undefined} />{back && d?.name !== false && <p className="small muted" style={{ margin: "4px 0 0" }}>{RHYTHMS[r] ?? r}</p>}</div>; }

// ---------------------------------------------------------------- listening
let ctx: AudioContext | null = null; let node: AudioBufferSourceNode | null = null; let onStop: (() => void) | null = null;
export function stopListen() { try { node?.stop(); } catch { /* not started */ } node = null; onStop?.(); onStop = null; }
export function ListenBar({ payload }: { payload: Payload }) {
  const l = useMemo(() => toListen(payload.data), [payload]); const [on, setOn] = useState(false); const [err, setErr] = useState(false);
  useEffect(() => () => stopListen(), []); useEffect(() => { stopListen(); setOn(false); }, [payload]);
  if (!l) return null;
  const play = () => { if (on) { stopListen(); return; }
    try { const AC = window.AudioContext ?? (window as any).webkitAudioContext; ctx = ctx ?? new AC(); void ctx.resume(); const data = renderSound(l); const buf = ctx.createBuffer(1, data.length, RATE); buf.getChannelData(0).set(data); stopListen();
      const src = ctx.createBufferSource(); src.buffer = buf; const gain = ctx.createGain(); gain.gain.value = 0.9; src.connect(gain).connect(ctx.destination); src.onended = () => { if (node === src) { node = null; setOn(false); } }; src.start(); node = src; onStop = () => setOn(false); setOn(true); } catch { setErr(true); } };
  return <div className="game listen" data-testid="listen" data-kind={l.kind} {...keepInside}>
    <button className={"btn" + (on ? " primary" : "")} data-testid="listen-play" onClick={play} aria-pressed={on}>{on ? "■ Stop" : <><Art k="play" size={18} /> Listen</>}</button>
    <span className="small muted">{l.kind === "heart" ? "Heart" : "Breath sounds"} · {l.piece === "bell" ? "bell" : "diaphragm"} · a made teaching sound, use headphones{err ? " · this device could not play it" : ""}</span>
  </div>;
}

// ---------------------------------------------------------------- explain it
/** "Explain it in your own words": what is typed is kept for the weekly review with Claude (Settings → outbox). */
export function ExplainBox({ value, back, onChange }: { value: string; back: boolean; onChange: (text: string) => void }) {
  const [text, setText] = useState(value); useEffect(() => { setText(value); }, [value]);
  return <div className="game explain" data-testid="explain" {...keepInside}>
    {back ? (text.trim() ? <div className="ex-mine"><span className="small muted">what you wrote (kept for Claude's review)</span><p>{text}</p></div> : <p className="small muted">You flipped the card without writing.</p>)
      : <textarea className="typeans" rows={4} data-testid="explain-input" aria-label="Your explanation" placeholder="Explain it in your own words, then flip the card" value={text} onChange={(e) => { setText(e.target.value); onChange(e.target.value); }} />}
  </div>;
}
