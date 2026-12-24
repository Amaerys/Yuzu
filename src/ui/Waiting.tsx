// 2.18: something worth looking at while Yuzu reads a large library or imports a big deck file.
// Six small scenes in the Seventies print (Yuzu's own drawings, lib/seventies.js), one per wait, never the same twice in a row.
// Three of them teach: a noun to put its article to, a word with a sentence, a schematic rhythm strip to name.
// Rules: nothing is shown in the first half second and nothing is held on screen once the work is done; what moves with
// `progress` moves with the real progress; the rest is CSS only (no timers on the main thread but one slow tick for the
// quiz scenes); reduced motion or Animations off gives still pictures. No network, no emojis, nothing from a deck's story.
import { useEffect, useMemo, useState } from "react";
import { Art } from "./Art";
import { strip, stripPath, RHYTHMS } from "../lib/engine/ecg";

type Noun = { w: string; a: "der" | "die" | "das"; m: string; de?: string; en?: string };
/** Yuzu's own small list (A1, with clinic words): used when the device has no words from the last sessions yet. */
const NOUNS: Noun[] = [
  { w: "Apfel", a: "der", m: "apple", de: "Der Apfel ist rot.", en: "The apple is red." },
  { w: "Tür", a: "die", m: "door", de: "Die Tür ist offen.", en: "The door is open." },
  { w: "Fenster", a: "das", m: "window", de: "Das Fenster ist zu.", en: "The window is shut." },
  { w: "Tisch", a: "der", m: "table", de: "Das Buch liegt auf dem Tisch.", en: "The book is on the table." },
  { w: "Buch", a: "das", m: "book", de: "Ich lese das Buch.", en: "I am reading the book." },
  { w: "Arzt", a: "der", m: "doctor (a man)", de: "Der Arzt kommt gleich.", en: "The doctor is coming in a moment." },
  { w: "Ärztin", a: "die", m: "doctor (a woman)", de: "Die Ärztin untersucht den Patienten.", en: "The doctor examines the patient." },
  { w: "Rezept", a: "das", m: "prescription", de: "Ich brauche ein Rezept.", en: "I need a prescription." },
  { w: "Schmerz", a: "der", m: "pain", de: "Der Schmerz ist stark.", en: "The pain is severe." },
  { w: "Tablette", a: "die", m: "tablet", de: "Nehmen Sie eine Tablette am Morgen.", en: "Take one tablet in the morning." },
  { w: "Fieber", a: "das", m: "fever", de: "Das Kind hat Fieber.", en: "The child has a fever." },
  { w: "Termin", a: "der", m: "appointment", de: "Ich habe morgen einen Termin.", en: "I have an appointment tomorrow." },
  { w: "Station", a: "die", m: "ward", de: "Die Patientin liegt auf Station drei.", en: "The patient is on ward three." },
  { w: "Krankenhaus", a: "das", m: "hospital", de: "Das Krankenhaus ist groß.", en: "The hospital is big." },
  { w: "Kaffee", a: "der", m: "coffee", de: "Der Kaffee ist heiß.", en: "The coffee is hot." },
  { w: "Zeit", a: "die", m: "time", de: "Ich habe keine Zeit.", en: "I have no time." },
  { w: "Wasser", a: "das", m: "water", de: "Das Wasser ist kalt.", en: "The water is cold." },
  { w: "Nacht", a: "die", m: "night", de: "Die Nacht ist ruhig.", en: "The night is quiet." },
];
const TIPS = [
  "Say the answer out loud before you flip. Finding it is what makes it stay.",
  "A card you nearly forgot and still got teaches more than an easy one.",
  "Mixing topics feels harder and works better.",
  "Wrong today is fine. Yuzu brings the card back at the right time.",
  "Read the German sentence aloud once. The ear learns the article with the noun.",
  "Tomorrow's first try shows what stayed. That try is the learning.",
];
const STRIPS = ["sinus", "af", "vt", "vf", "chb", "brady"];
export const WAIT_SCENES = ["sunrise", "lemon", "plane", "article", "word", "strip"] as const;
export type WaitScene = (typeof WAIT_SCENES)[number];
const LAST_KEY = "yuzu-wait-last"; export const WORDS_KEY = "yuzu-wait-words";

/** The scene for this wait: any but the one shown last time. */
export function pickScene(rand: () => number = Math.random): WaitScene {
  let last = ""; try { last = localStorage.getItem(LAST_KEY) ?? ""; } catch { /* no storage */ }
  const pool = WAIT_SCENES.filter((s) => s !== last); const s = pool[Math.floor(rand() * pool.length) % pool.length];
  try { localStorage.setItem(LAST_KEY, s); } catch { /* fine */ }
  return s;
}
/** Nouns the user met in the last sessions (kept by the store, see Store.saveWaitWords), then Yuzu's own. Only clean entries are taken. */
export function waitNouns(): Noun[] {
  const out: Noun[] = [];
  try { const raw = JSON.parse(localStorage.getItem(WORDS_KEY) ?? "[]"); if (Array.isArray(raw)) for (const x of raw.slice(0, 16)) { if (!Array.isArray(x)) continue; const [w, a, m] = x; if (typeof w === "string" && /^[A-ZÄÖÜ][A-Za-zÄÖÜäöüß-]{1,24}$/.test(w) && (a === "der" || a === "die" || a === "das") && typeof m === "string" && m.length > 0 && m.length <= 40) out.push({ w, a, m }); } } catch { /* none kept */ }
  return out.length >= 3 ? out : NOUNS;
}
const G = { der: "m", die: "f", das: "n" } as const;

export function Waiting({ progress, scene: fixed, at = 0, instant = false }: { /** 0…1, the real progress of the work */ progress?: number; /** (for the tests and the picture sheet) this scene */ scene?: WaitScene; /** (the same) which item and step a quiz scene stands at */ at?: number; /** (the same) no half second of waiting */ instant?: boolean }) {
  const [late, setLate] = useState(instant);
  useEffect(() => { if (instant) return; const t = setTimeout(() => setLate(true), 500); return () => clearTimeout(t); }, []);
  const scene = useMemo(() => fixed ?? pickScene(), [fixed]);
  const nouns = useMemo(() => { const all = waitNouns().slice(); const start = Math.floor(Math.random() * all.length); return all.slice(start).concat(all.slice(0, start)); }, []);
  const tip = useMemo(() => TIPS[Math.floor(Math.random() * TIPS.length)], []);
  const quiz = scene === "article" || scene === "word" || scene === "strip";
  // one slow tick for the quiz scenes: even steps ask, odd steps answer
  const [step, setStep] = useState(at);
  useEffect(() => { if (!late || !quiz || fixed) return; const t = setInterval(() => setStep((s) => s + 1), 2600); return () => clearInterval(t); }, [late, quiz, fixed]);
  if (!late) return null;
  const p = Math.max(0, Math.min(1, progress ?? 0)); const shown = step % 2 === 1; const k = Math.floor(step / 2);
  const noun = nouns[k % nouns.length];
  return (
    <div className={"wait wait-" + scene} data-testid="wait" data-scene={scene} aria-live="off">
      {scene === "sunrise" && <>
        <div className="wait-stage" aria-hidden="true"><span className="wait-sun" style={{ transform: `translateY(${Math.round((1 - p) * 44)}px)` }}><span className="wait-turn"><Art k="sun" size={84} /></span></span><span className="wait-hills" /></div>
        <p className="wait-line small muted">{tip}</p></>}
      {scene === "lemon" && <>
        <div className="wait-stage" aria-hidden="true"><span className="wait-roll" style={{ left: `calc((100% - 56px) * ${p.toFixed(3)})` }}><span style={{ display: "block", transform: `rotate(${Math.round(p * 720)}deg)` }}><Art k="lemon" size={56} /></span></span><span className="wait-track" /></div>
        <p className="wait-line small muted">{tip}</p></>}
      {scene === "plane" && <>
        <div className="wait-stage" aria-hidden="true"><span className="wait-trail" style={{ width: `${Math.round(p * 100)}%` }} /><span className="wait-fly" style={{ left: `calc((100% - 52px) * ${p.toFixed(3)})` }}><Art k="plane" size={52} /></span></div>
        <p className="wait-line small muted">{tip}</p></>}
      {scene === "article" && <>
        <div className="wait-q" data-testid="wait-article"><span className="wait-chips">{(["der", "die", "das"] as const).map((a) => <b key={a} className={"wait-chip" + (shown && a === noun.a ? " on yz-g-" + G[a] : shown ? " off" : "")}>{a}</b>)}</span><span className="wait-word">{noun.w}</span></div>
        <p className="wait-line small muted">{shown ? <><b className={"yz-g-" + G[noun.a]}>{noun.a} {noun.w}</b>: {noun.m}</> : "der, die or das?"}</p></>}
      {scene === "word" && <>
        <div className="wait-q" data-testid="wait-word"><span className="wait-bob" aria-hidden="true"><Art k="book" size={44} /></span><span className="wait-word"><b className={"yz-g-" + G[noun.a]}>{noun.a}</b> {noun.w}</span></div>
        <p className="wait-line small muted">{shown ? <>{noun.m}{noun.de ? <><br /><span lang="de">{noun.de}</span> <span className="wait-en">{noun.en}</span></> : null}</> : "What does it mean?"}</p></>}
      {scene === "strip" && (() => { const r = STRIPS[k % STRIPS.length]; return <>
        <div className="wait-q" data-testid="wait-strip"><svg className="wait-ecg" viewBox="0 0 300 70" role="img" aria-label="A rhythm strip" key={r}><path d={stripPath(strip(r, 3.2, undefined, "wait"), 300, 70)} pathLength={1} /></svg></div>
        <p className="wait-line small muted">{shown ? <><b>{RHYTHMS[r]}</b><br /><span className="wait-en">A schematic strip, drawn by Yuzu.</span></> : "Which rhythm is this?"}</p></>; })()}
    </div>
  );
}
