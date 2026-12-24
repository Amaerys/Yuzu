import { Art } from "./Art";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, lazy, Suspense, Component, type ReactNode } from "react";
import { fmtDate, fmtDateTime, fmtTime } from "../lib/dates";
import { store, type View } from "../lib/store";
import type { Card, Rating } from "../lib/model";
import { renderCard, noteTitle, rewriteCssUrls } from "../lib/render";
import { lineText } from "../lib/line";
import { mapClozes } from "../lib/cloze";
import type { Entry } from "../lib/lexicon";
import { sanitizeFragment, sanitizeCss } from "../lib/sanitize";
import { MCQ_ID, parseOptions, shuffled, needsOptions, LADDER_RUN } from "../lib/mcq";
import { ORDER_ID, MATCH_ID, isGameType, orderAnswers, orderDecoys, parsePairs, duelOrder, bumpStat } from "../lib/games";
import { OrderGame, MatchGame, optionClass } from "./Games";
import { expectedAnswer, clozeExpected, checkTyped, plainField, VOCAB_NT } from "../lib/typed";
import { voiceSupported, canSpeak, speaking, speak, stopSpeaking, listen, stopListening, spokenText, backOnly, RATING_WORDS, LETTER_WORDS } from "../lib/voice";
import { previewIntervals, humanInterval, retrievability, DAY } from "../scheduler/fsrs";
import { IconClose, IconUndo, IconFlag, IconPause, IconInfo, IconMore, IconEdit, IconSound, IconStar, IconTag, IconChevron } from "./icons";
import { systemColor, stamp, tilt } from "./theme";
import { useBack } from "./useBack";
import { ImproveSheet } from "./Improve";
import { useHold, Slider, buzz, confirmSheet, Sheet, pref } from "./kit";
import { dictationMode, genderColours, colourGenders, sayButtons } from "../lib/langprefs";
import { addSayButtons, respaceSay } from "../lib/saybuttons";
import { normWord, ownGloss, cardGloss, ownGlossFrom } from "../lib/lexicon";
import { findSlips, recordSlips } from "../lib/endings";
import { verbForms } from "../lib/forms";
import { Wheel } from "./Wheel";
import { isStoryPath, tintOf } from "../lib/story";
import { WordSheet, wordAt, wordsWithMeaning, type WordHit } from "./Word";
import type { StudyAct } from "../lib/gamepad";
import { Whiteboard } from "./Whiteboard";
import { SayIt, canRecord } from "./SayIt";
import { sfx } from "./sfx";
import { SKIN_CSS, isShortCard } from "./cardskin";
import { artFor, deckTheme, THEME_COLORS, THEME_CSS } from "./subjectart";
import { wireSounds, playSounds, replaySounds, stopSounds, cardSounds, whenSoundsDone } from "./sound";
import { insertApart } from "../lib/drill";
import { findPayloads, KNOWN, DRILL_KINDS, type Payload } from "../lib/engine/payload";
import { acceptFor } from "../lib/accept";
import { applyFlags, flagsToSet, faceFor } from "../lib/engine/flags";
import type { EngineResult } from "./Engines";
import { timeToPaint } from "../lib/perfmon";
import { CharKeys } from "./CharKeys";
import { readDraft, writeDraft, clearDraft } from "../lib/draft";
import { useDraft } from "./useDraft";
import { levelsOf, levelBarAt } from "../lib/levels";
import { History, type Step } from "./History";
import { aiCheckOn, askAi, aiLine, type AiResult } from "../lib/aicheck";
// Playable cards (scenes, pictures, benches, sounds, strips): their part of the app is fetched the first time one is shown.
const EnginePanel = lazy(() => import("./Engines"));
const DrillPanel = lazy(() => import("./Drills"));
const ListenBar = lazy(() => import("./Engines").then((m) => ({ default: m.ListenBar })));
const EcgCard = lazy(() => import("./Engines").then((m) => ({ default: m.EcgCard })));
const ExplainBox = lazy(() => import("./Engines").then((m) => ({ default: m.ExplainBox })));
const GRADE_NAME: Record<number, string> = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" };
const GRADE_CLASS: Record<number, string> = { 1: "again", 2: "hard", 3: "good", 4: "easy" };

/** 2.15: the phone asks for reduced motion, or Animations is off in Settings. A card then carries the class yz-still, so a deck
 *  can still its own animations with one selector. Yuzu stops nothing inside a card itself: what a deck hides at rest must not vanish. */
export const stillCards = (): boolean => { try { return document.documentElement.dataset.effects === "off" || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches); } catch { return false; } };
export const BASE_CSS = `
.yz-say{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;margin:-4px 0 -4px 2px;padding:0;border:0;border-radius:50%;background:transparent;color:inherit;opacity:.62;cursor:pointer;vertical-align:middle;font:inherit;-webkit-tap-highlight-color:transparent}.yz-say:hover,.yz-say:focus-visible{opacity:.9}.yz-say.on{opacity:1;color:#e8620c}.yz-line.yz-reading{background:rgba(232,98,12,.2);border-radius:3px;-webkit-box-decoration-break:clone;box-decoration-break:clone;transition:background .15s}@media print{.yz-say{display:none}}.yz-g-m{color:#3d8be0}.yz-g-f{color:#e0484f}.yz-g-n{color:#2f9e62}.yz-g{font-weight:600}
:host { display:block; contain: layout paint; }
details.yz-hint { display:inline-block; vertical-align:top; margin:4px 6px 4px 0; }
details.yz-hint[open] { display:block; }
details.yz-hint > summary { list-style:none; cursor:pointer; display:inline-block; padding:4px 10px; border:2px solid currentColor; font-size:13px; opacity:.75; }
details.yz-hint > summary::-webkit-details-marker { display:none; }
details.yz-hint[open] > summary { opacity:1; }
details.yz-hint .hints { display:block !important; margin-top:6px; }
.card { font-size: 20px; line-height: 1.45; font-family: inherit; }
img { max-width: 100%; height: auto; border-radius: 8px; }
hr#answer { border: 0; border-top: 2px dashed rgba(0,0,0,.18); margin: 16px -4px; }
.night_mode hr#answer { border-top-color: rgba(255,255,255,.18); }
.cloze { color: #ff7a1a; font-weight: 700; }
.cloze-inactive { color: inherit; }
.hint { color: #888; font-style: italic; }
.missing-media { opacity: .9; }
.missing-audio { color: #999; }
.yz-sound { display:inline-flex; align-items:center; justify-content:center; width:40px; height:36px; margin:2px 4px; vertical-align:middle; border:2px solid currentColor; background:transparent; color:#ff7a1a; cursor:pointer; box-shadow:2px 2px 0 rgba(0,0,0,.35); clip-path:polygon(0 4px,4px 4px,4px 0,calc(100% - 4px) 0,calc(100% - 4px) 4px,100% 4px,100% calc(100% - 4px),calc(100% - 4px) calc(100% - 4px),calc(100% - 4px) 100%,4px 100%,4px calc(100% - 4px),0 calc(100% - 4px)); }
.yz-sound:active { transform: translate(2px,2px); box-shadow:none; }
.yz-sound.playing { background:#ff7a1a; color:#15120d; animation: yzblink .5s steps(2) infinite; }
.yz-sound.missing { width:auto; height:auto; padding:0 4px; border-style:dashed; color:#999; box-shadow:none; cursor:default; }
@keyframes yzblink { 50% { opacity:.6 } }
.typeans { width: 100%; padding: 8px; border: 1px solid #ccc; border-radius: 8px; font-size: 18px; }
.night_mode .card, .card.night_mode { color: #f2f2f0; background: transparent; }
`;

/** One sentence read aloud from its speaker: the line lights up while it's read; a second tap soon after reads it slower. */
let sayNow: { b: HTMLElement; at: number } | null = null;
const sayKey: { b: HTMLElement | null } = { b: null }; // the sentence S and A last read
function sayOne(root: ShadowRoot, b: HTMLElement, lang: string) {
  const text = b.dataset.say ?? ""; if (!text) return;
  const slow = sayNow?.b === b && Date.now() - sayNow.at < 5000; const me = { b, at: Date.now() }; sayNow = me;
  stopSounds(); for (const el of root.querySelectorAll(".yz-reading, .yz-say.on")) el.classList.remove("yz-reading", "on");
  const line = b.previousElementSibling?.classList.contains("yz-line") ? b.previousElementSibling : b.closest(".yz-line"); // 2.14.1: in a row of boxes, or moved to the end of a block, the speaker stands inside its line
  line?.classList.add("yz-reading"); b.classList.add("on");
  void speak(text, lang, slow).then(() => { if (sayNow === me) { line?.classList.remove("yz-reading"); b.classList.remove("on"); sayNow = null; } else if (sayNow?.b !== b) { line?.classList.remove("yz-reading"); b.classList.remove("on"); } });
}
/** 2.14.2: the back of a card cut into what is shown first and its closing source line (<div class=src>, written by Yuzu's own
 *  card types as the last thing of the back). Only when an exercise follows the card; otherwise the back stays whole. */
export function splitSource(back: string, exerciseFollows: boolean): [string, string] {
  if (!exerciseFollows) return [back, ""]; const i = back.lastIndexOf("<div class=src>");
  return i > 0 && /<\/div>\s*$/.test(back) ? [back.slice(0, i), back.slice(i)] : [back, ""];
}
export function CardView({ html, css, dark, side = "front", autoplay = false, quiet = false, deck, theme }: { html: string; css: string; dark: boolean; side?: "front" | "back"; autoplay?: boolean; /** a second piece of the same card (MCQ explanation): wires its buttons but never starts or stops sounds */ quiet?: boolean; /** the card's deck: its look (Deck options) decides the style */ deck?: string; /** a deck design's type and colours (German, Mephisto: ui/subjectart.ts) on top of the Yuzu style */ theme?: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  // The deck's look: its own (the note type's CSS plus the deck's shared CSS and fonts) or the Yuzu reading style on top.
  const look = deck !== undefined ? store.lookFor(deck) : { own: store.settings.cardStyle === "deck", css: "" };
  const deckCss = look.css ? rewriteCssUrls(look.css, store.mediaUrl) : "";
  useEffect(() => {
    const host = ref.current!;
    const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    const cls = dark ? "night_mode nightMode" : "";
    const skin = !look.own; host.dataset.look = skin ? "yuzu" : "own";
    const themed = skin && theme && THEME_CSS[theme] ? THEME_CSS[theme] : "";
    root.innerHTML = `<style></style><style></style>${skin ? "<style></style>" : ""}${themed ? "<style></style>" : ""}<div class="${cls}"><div dir="auto" class="card ${cls}${skin && isShortCard(html) ? " yz-short" : ""}${stillCards() ? " yz-still" : ""}"></div></div>`;
    // Deck CSS and HTML are set as text / cleaned nodes, never spliced into markup (no </style> breakout, no handlers).
    const sheets = root.querySelectorAll("style"); sheets[0].textContent = BASE_CSS; sheets[1].textContent = sanitizeCss(deckCss ? css + "\n" + deckCss : css); if (skin) sheets[2].textContent = SKIN_CSS; if (themed) sheets[3].textContent = themed; host.dataset.theme = themed ? theme! : "";
    const frag = sanitizeFragment(html); if (deck !== undefined && html.includes("data-yuzu-if")) applyFlags(frag, store.deckFlags(deck)); // a story deck's save file decides which parts show
    if (deck !== undefined && genderColours() && (store.langFor(deck) ?? "").startsWith("de")) { const gm = store.genders(); if (gm?.size) colourGenders(frag, (w) => gm.get(normWord(w))); } // der / die / das in colour (1.16)
    const sayLang = deck !== undefined && sayButtons() && canSpeak() ? store.langFor(deck) : null;
    if (sayLang) addSayButtons(frag, sayLang); // a speaker beside each sentence (1.16.1)
    root.querySelector(".card")!.append(frag);
    host.scrollTop = 0;
    if (sayLang) { try { respaceSay(root); } catch { /* the speakers stay as they were set */ } } // 2.14.1: what the page really shows decides what is read
    const own = wireSounds(root, side);
    const onSay = (e: Event) => { const b = (e.target as Element | null)?.closest?.(".yz-say") as HTMLElement | null; if (!b || !sayLang) return; e.stopPropagation(); e.preventDefault(); if (e.type === "click") sayOne(root, b, sayLang); };
    if (sayLang) for (const t of ["click", "pointerdown", "pointerup", "mousedown", "touchstart"]) root.addEventListener(t, onSay);
    const off = () => { if (sayLang) for (const t of ["click", "pointerdown", "pointerup", "mousedown", "touchstart"]) root.removeEventListener(t, onSay); };
    if (quiet) return off;
    if (autoplay && own.length) playSounds(own); else stopSounds();
    return off;
  }, [html, css, dark, look.own, deckCss, theme]);
  useEffect(() => () => { if (!quiet) stopSounds(); }, []);
  return <div ref={ref} className={"card-host" + (dark ? " dark" : "") + (quiet ? " card-tail" : "")} />;
}

/** 2.4: a line too long for the "Before" strip (a story page) is shown by its last sentence or two, not dropped: the strip is
 *  there to hold the thread, and the end of the page is where the thread was left. */
export function lastSentences(t: string, max = 280): string {
  if (!t || t.length <= max) return t;
  const parts = t.match(/[^.!?…]+[.!?…]+["“”»«’')\]]*\s*|[^.!?…]+$/g) ?? [t]; let out = "";
  for (let i = parts.length - 1; i >= 0; i--) { const next = parts[i] + out; if (next.trim().length > max) break; out = next; }
  out = out.trim(); return out ? "… " + out : "";
}
/** A chapter deck's name as a title: "Kapitel 01b · Das Köhlerfeuer" gives the name as the headline and "Kapitel 01b" as the small line (2.4: it was the other way round). */
export function chapterTitle(deckName: string): { title: string; sub: string } { const [first, ...rest] = deckName.split(/\s+[·:–-]\s+/); return rest.length ? { title: rest.join(" · "), sub: first } : { title: first, sub: "" }; }

/** One line, rotating, after a session. Each is a well-replicated finding, phrased as something to do. */
const TIPS = [
  "Trying to recall before you look (even when you fail) beats rereading. You're already doing it.",
  "A card you nearly got is worth a hint, not a reveal: a near-miss retrieval strengthens memory more than reading the answer.",
  "Write a hook on cards that keep slipping — your own image or link, however silly. Self-made cues outlast given ones.",
  "Coming back to a card after a gap is what makes it stick: the same card met today and again tomorrow is remembered longer than met twice today.",
  "Mixing topics in one session feels harder and works better: it trains you to tell similar things apart.",
  "Sleep consolidates what you reviewed. Studying right before bed is good; losing sleep to study is not.",
  "Hard ≠ failing. Cards that take effort to recall are the ones being strengthened the most.",
  "Redo the day's misses while they're fresh: one more retrieval the same day is cheap and sticks.",
  "Explaining why an answer is right (to yourself, in a sentence) makes it harder to forget than the fact alone.",
  "Boss fights are cumulative tests: passing one after a gap is the best evidence that an area is really yours.",
];

/** First letters of each cloze answer: a near-miss helper for cards that are on the tip of the tongue. */
function hintFor(note: { fields: string[] } | undefined, ord: number): string | null {
  if (!note) return null;
  const answers: string[] = []; mapClozes(note.fields[0] ?? "", (ans, _h, nums) => { if (nums.includes(ord + 1)) answers.push(ans.replace(/<[^>]+>/g, "").trim()); return ""; });
  answers.splice(0, answers.length, ...answers.filter(Boolean));
  if (!answers.length) return null;
  return answers.map((a) => a.split(/\s+/).map((w) => w[0] + "·".repeat(Math.max(1, Math.min(6, w.length - 1)))).join(" ")).join("  /  ");
}

/** The paper index card: system-colored spine, rubber-stamp state, a tiny per-card tilt, and the next card peeking out below. */
/** This card's forgetting curve: predicted recall from its last review to well past its due date. */
function MemoryCurve({ card }: { card: Card }) {
  const W = 300, H = 90, pad = 4; const now = Date.now(); const target = store.settings.scheduler.desiredRetention;
  const dueD = Math.max(1, (card.due - card.lastReview) / DAY), nowD = (now - card.lastReview) / DAY; const span = Math.max(dueD * 2, nowD * 1.2, 2);
  const x = (d: number) => pad + (d / span) * (W - 2 * pad), y = (r: number) => pad + (1 - r) * (H - 2 * pad);
  const pts: string[] = []; for (let i = 0; i <= 60; i++) { const d = (span * i) / 60; pts.push(`${x(d).toFixed(1)},${y(retrievability(d, card.stability)).toFixed(1)}`); }
  const rn = retrievability(nowD, card.stability);
  return (
    <div className="card-box" style={{ marginTop: 10, padding: "8px 10px" }} data-hint={`Memory curve|Predicted recall since the last review (${humanInterval(span * DAY)} shown). It comes back when the curve meets your ${Math.round(target * 100)}% target line; every successful review flattens it.`}>
      <div className="small muted" style={{ marginBottom: 4 }}>Memory curve</div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} shapeRendering="crispEdges" aria-label="Forgetting curve">
        <line x1={x(0)} y1={y(target)} x2={x(span)} y2={y(target)} stroke="var(--line)" strokeDasharray="3 4" />
        <polyline points={pts.join(" ")} fill="none" stroke="var(--orange)" strokeWidth={2} />
        <line x1={x(dueD)} y1={pad} x2={x(dueD)} y2={H - pad} stroke="var(--yuzu)" strokeDasharray="2 3" />
        {nowD <= span && <rect x={x(nowD) - 3} y={y(rn) - 3} width={6} height={6} fill="var(--text)" />}
      </svg>
      <div className="row small muted" style={{ justifyContent: "space-between" }}><span>last review</span><span style={{ color: "var(--yuzu)" }}>due {humanInterval((card.due - card.lastReview))} after</span><span>now: {Math.round(rn * 100)}%</span></div>
    </div>
  );
}

/** How the person is driving study right now, for the hints: a keyboard (a fine pointer, or a key pressed), a gamepad, or touch. */
function useInputMode(): "touch" | "keys" | "pad" {
  const [mode, setMode] = useState<"touch" | "keys" | "pad">(() => {
    try { if ([...(navigator.getGamepads?.() ?? [])].some(Boolean)) return "pad"; return matchMedia("(hover: hover) and (pointer: fine)").matches ? "keys" : "touch"; } catch { return "touch"; }
  });
  useEffect(() => {
    let padAt = 0;
    const onPad = () => { padAt = Date.now(); setMode("pad"); };
    // a real key (the pad sends keys too; typing into the answer box on a phone's own keyboard doesn't count)
    const onKey = (e: KeyboardEvent) => { const t = e.target as HTMLElement | null; if (e.isTrusted && Date.now() - padAt > 300 && e.key !== "Unidentified" && !(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable))) setMode("keys"); };
    const onPointer = (e: PointerEvent) => { if (e.pointerType === "touch") setMode("touch"); };
    window.addEventListener("yuzu-pad", onPad); window.addEventListener("keydown", onKey, true); window.addEventListener("pointerdown", onPointer, true);
    return () => { window.removeEventListener("yuzu-pad", onPad); window.removeEventListener("keydown", onKey, true); window.removeEventListener("pointerdown", onPointer, true); };
  }, []);
  return mode;
}
/** 2.4: what the controller does on this card, by kind (it was one sentence for every card: "A: show the answer", also where A
 *  picks, presses or, on a drill, would have skipped it). */
export function padTip(o: { readOnce: boolean; showAnswer: boolean; grade: string; kind: "plain" | "mcq" | "duel" | "ladder" | "typed" | "panel" }): string {
  if (o.readOnce) return "A: continue · LB hear it · LT RT word meanings · RB later · X undo · Menu: more";
  if (o.showAnswer) return `D-pad: ← Again · ↓ Hard · → Good · ↑ Easy · A = ${o.grade} · X undo · LB hear it · LT RT words`;
  if (o.kind === "mcq") return "D-pad ↑ ↓: choose · A: confirm · RB later · Menu: more";
  if (o.kind === "duel") return "D-pad ← →: pick a side (or ↑ ↓, then A) · RB later · Menu: more";
  if (o.kind === "ladder") return "Say the answer, then A: show the options · RB later · Menu: more";
  if (o.kind === "typed") return "Steam + X: keyboard · A: check your answer · RB later · Menu: more";
  if (o.kind === "panel") return "D-pad: move · A: press · RB later · Menu: more (skip is there)";
  return "A: show the answer · Y card info · RB later · Menu: more";
}
/** The key (or pad direction) for a rating button; shown only when a keyboard or pad is in use (CSS). */
const KeyBadge = ({ k, pad }: { k: string; pad: string }) => <kbd className="key-badge" aria-hidden="true"><span className="kb-key">{k}</span><span className="kb-pad">{pad}</span></kbd>;

/** Hands-free on a Yuzu vocab card: the German side in the note's language (Lang, default de-DE), the meaning in English.
 *  `played`: the card's own autoplay already said it on this side, so it is not read a second time. */
function vocabSpeech(note: { fields: string[] } | undefined, nt: { id: string; fields: string[] } | undefined, ord: number, html: string, back: boolean): { text: string; lang: string; played: boolean } | null {
  if (!note || !nt || nt.id !== VOCAB_NT) return null;
  const f = (n: string) => plainField(note.fields[nt.fields.indexOf(n)] ?? "");
  const german = (ord === 0) !== back; // word → meaning: German on the front; meaning → word: German on the back
  if (!german) return { text: f("Meaning"), lang: "en-US", played: false };
  const part = back ? html.slice(Math.max(0, html.search(/<hr[^>]*id=["']?answer/i))) : html;
  return { text: [f("Article").replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim(), f("Word")].filter(Boolean).join(" "), lang: f("Lang") || "de-DE", played: !!store.settings.autoplay && /class="yz-sound[ "][^>]*data-src/.test(part) };
}

const STAMP_HINT: Record<string, string> = {
  new: "New: you haven't seen this card yet.", learning: "Learning: in its first short steps (minutes) before it gets a real interval.",
  review: "Review: learned; it comes back when your recall is predicted to drop to your target.", relearning: "Relearning: you forgot it; a short step before its interval starts again.",
  suspended: "Paused: kept with its history but never shown until you unpause it.",
};
/** A screen wide enough for the list of past cards beside the study column. */
const WIDE = "(min-width: 1200px)";
function useWide(): boolean {
  return useSyncExternalStore((f) => { const m = typeof matchMedia === "function" ? matchMedia(WIDE) : null; m?.addEventListener?.("change", f); return () => m?.removeEventListener?.("change", f); }, () => typeof matchMedia === "function" && matchMedia(WIDE).matches, () => false);
}

export function Paper({ card, html, css, dark, side, children }: { card: Card; html: string; css: string; dark: boolean; side?: "front" | "back"; children?: React.ReactNode }) {
  const note = store.noteFor(card);
  const system = note?.tags.find((t) => t.startsWith("auto::System::"))?.slice(14);
  // the subject design: the card's system drawn in the margin (never on a deck shown in its own look)
  const level = store.settings.cardArt ?? "rich";
  const artOn = level !== "off" && !store.lookFor(card.source).own && store.optsFor(card.source).opts.art !== false;
  const dt = artOn ? deckTheme(card.source, store.langFor(card.source)) : null; const theme = dt === "none" ? null : dt;
  const art = artOn && dt !== "none" ? artFor(system, theme, systemColor(system)) : null;
  const spine = theme ? THEME_COLORS[theme].spine : systemColor(system);
  return (
    <div className="paper-stage" style={{ "--spine": spine, "--tilt": `${tilt(card.id)}deg` } as any}>
      <div className="paper-under" />
      <div className={"paper" + (dark ? " slate" : "") + (art ? ` art art-${level}` : "")} data-art={art?.key} data-side={side} style={art ? ({ "--art-strip": art.strip, ...(art.foot ? { "--art-foot": art.foot } : {}), ...(art.head ? { "--art-head": art.head } : {}) } as any) : undefined}>
        {art?.head && level === "rich" && <i className="paper-art-head" aria-hidden="true" />}
        {art?.foot && level === "rich" && <i className="paper-art-foot" aria-hidden="true" />}
        <span className="stamp" data-hint={`Card state|${STAMP_HINT[card.suspended ? "suspended" : card.state] ?? ""}`}>{stamp(card)}</span>
        <span className="spine-hit" data-hint={`${system ?? "Unclassified"}|The coloured spine shows the body system this card belongs to.`} />
        <CardView html={html} css={css} dark={dark} side={side} autoplay={store.settings.autoplay} deck={card.source} theme={theme} />
        {children}
      </div>
    </div>
  );
}

function estimateSeconds(): number {
  const rs = store.reviews.slice(-200).map((r) => r.durationMs).filter((d) => d > 500 && d < 120000);
  if (rs.length < 10) return 9;
  rs.sort((a, b) => a - b);
  return Math.round(rs[Math.floor(rs.length / 2)] / 1000);
}

export function CardInfo({ card, onClose, onSaved, onTag }: { card: Card; onClose: () => void; onSaved: () => void; onTag?: (tag: string) => void }) {
  const note = store.noteFor(card)!;
  const nt = store.notetypeFor(note)!;
  const [editing, setEditing] = useState(false);
  // 2.14.3: as in the card editor: only what is changed here is saved (an edit from another device to another field stays), and what was typed comes back after a reload.
  const dkey = "note:" + note.id;
  const [d0] = useState(() => { const d = readDraft<{ base: string[]; baseTags: string[]; fields: string[]; tags: string }>(dkey); const str = (a: unknown, n: number) => Array.isArray(a) && a.length === n && a.every((x) => typeof x === "string"); return d && str(d.base, note.fields.length) && str(d.fields, note.fields.length) && Array.isArray(d.baseTags) && d.baseTags.every((x) => typeof x === "string") && typeof d.tags === "string" ? d : null; });
  const [was] = useState(() => ({ fields: d0?.base ?? note.fields.slice(), tags: d0?.baseTags ?? note.tags.filter((t) => !t.startsWith("auto::")) }));
  const [fields, setFields] = useState(d0?.fields ?? note.fields);
  const [tags, setTags] = useState(d0?.tags ?? was.tags.join(" "));
  // (only while the edit form is open: looking at a card's numbers never touches a draft)
  useDraft(editing ? dkey : null, { base: was.fields, baseTags: was.tags, fields, tags }, fields.some((f, i) => f !== was.fields[i]) || tags.trim() !== was.tags.join(" "));
  useEffect(() => { if (d0) setEditing(true); }, []); // what was typed before a reload is shown again, in its form
  const history = store.reviews.filter((r) => r.cid === card.id).slice(-12).reverse();
  const now = Date.now();
  const r = card.lastReview ? retrievability((now - card.lastReview) / DAY, card.stability) : null;
  const labels = ["", "Again", "Hard", "Good", "Easy"];
  return (
    <Sheet title={editing ? "Edit card" : "Card info"} closeLabel="Close info" onClose={onClose} discard="Discard your changes to this card?"
      dirty={editing && (fields.join("\u0001") !== note.fields.join("\u0001") || tags !== note.tags.filter((t) => !t.startsWith("auto::")).join(" "))}>
      <div>
        {!editing ? (
          <>
            <div className="stat-grid" style={{ marginTop: 0 }}>
              <div className="stat stat-state" data-hint={`State|${STAMP_HINT[card.suspended ? "suspended" : card.state] ?? ""}`}><b>{card.suspended ? "paused" : card.state}</b><span>state</span></div>
              <div className="stat" data-hint="Stability (S)|How long until your recall of this card drops to 90%. Grows with every successful review."><b>{card.stability ? humanInterval(card.stability * DAY) : "–"}</b><span>stability</span></div>
              <div className="stat" data-hint="Difficulty (D)|1 = easy, 10 = hard for you. Again and Hard push it up; it drifts back slowly. Harder cards grow their intervals more slowly."><b>{card.difficulty ? card.difficulty.toFixed(1) : "–"}</b><span>difficulty /10</span></div>
              <div className="stat" data-hint="Recall now (R)|The predicted chance you'd remember it right now, from your forgetting curve. It comes back when R reaches your target."><b>{r === null ? "–" : Math.round(r * 100) + "%"}</b><span>recall now</span></div>
              <div className="stat" data-hint="Reviews|Every answer on this card so far."><b>{card.reps}</b><span>reviews</span></div>
              <div className="stat" data-hint="Lapses|Times you forgot it after it was learned. Several in a row make it a leech."><b>{card.lapses}</b><span>lapses</span></div>
            </div>
            {card.lastReview > 0 && card.stability > 0 && <MemoryCurve card={card} />}
            <p className="small muted">Due {card.state === "new" ? "never studied" : fmtDateTime(card.due)}<br />Source: {card.source}<br />Type: {nt.name}</p>
            {note.tags.length > 0 && <div className="row" style={{ flexWrap: "wrap", gap: 6, marginBottom: 8 }}>{note.tags.filter((t) => !t.startsWith("manual::")).map((t) => <button key={t} className={"chip" + (t.startsWith("auto::") ? " orange" : "")} onClick={() => onTag?.(t)} title="Browse this tag">{t.replace(/^auto::(System|Specialty|Exam|Level)::/, "$1: ")}</button>)}</div>}
            {(note.meta || note.links?.length || note.after) && <div className="small muted" style={{ marginBottom: 8 }} data-testid="card-meta">
              {note.meta && <div>{[note.meta.src && `Source: ${note.meta.src}`, note.meta.region && `Region: ${note.meta.region}`, note.meta.checked && `Checked: ${note.meta.checked.split("-").reverse().join("/")}`].filter(Boolean).join(" · ")}</div>}
              {note.after && <div>{store.waitsFor(card) ? "Waits for: " : "Came after: "}{(() => { const n = store.notes.get(note.after!); return n ? noteTitle(n, store.notetypeFor(n)).slice(0, 70) : "a card not in this collection"; })()}</div>}
              {!!note.links?.length && <div>Rests on: {note.links.map((id) => { const n = store.notes.get(id); return n ? noteTitle(n, store.notetypeFor(n)).slice(0, 70) : null; }).filter(Boolean).join(" · ") || "cards not in this collection"}</div>}
            </div>}
            {history.length > 0 && (<><h2 style={{ marginTop: 6 }}>History</h2>
              {history.map((h) => <div key={h.id} className="list-row"><span className="t">{fmtDate(h.ts)} <span className="muted">{fmtTime(h.ts)}</span></span><span className={"chip " + (h.rating === 1 ? "" : "orange")}>{labels[h.rating]}</span><span className="small muted">{h.scheduledDays ? h.scheduledDays + "d" : ""}</span>{h.a && <span className="small muted" style={{ flexBasis: "100%" }} data-testid="hist-answer">{h.a}</span>}</div>)}
            </>)}
            <button className="btn block" style={{ marginTop: 12 }} onClick={() => setEditing(true)}>Edit this card</button>
          </>
        ) : (
          <>
            {nt.fields.map((name, i) => (
              <div className="field" key={name}><label>{name}</label><textarea rows={i === 0 ? 5 : 3} value={fields[i] ?? ""} onChange={(e) => { const f = [...fields]; f[i] = e.target.value; setFields(f); }} /></div>
            ))}
            <div className="field"><label>Tags (space separated)</label><input value={tags} onChange={(e) => setTags(e.target.value)} /></div>
            <div className="row"><button className="btn grow" onClick={() => { clearDraft(dkey); setEditing(false); }}>Cancel</button>
              <button className="btn primary grow" onClick={async () => { await store.updateNote(note.id, fields, tags.split(/\s+/).filter(Boolean), was); clearDraft(dkey); setEditing(false); onSaved(); }}>Save</button></div>
          </>
        )}
      </div>
    </Sheet>
  );
}

/** 2.1: a play panel that throws on a deck's data (tiles, a scene, a drill) leaves the card showing as an ordinary card. It used
 *  to take the whole app to the error screen, which every reload then reopened on the same card. */
// 2.1: how the focus got where it is. Space/Enter press the button in focus only when it was reached with the keyboard or the pad;
// after a mouse click or a tap on a speaker or the star, Space still shows the answer or grades, as it always did.
if (typeof window !== "undefined") {
  // Any other key (Esc closing a menu, a shortcut letter) ends it, and so does a new card: a button that merely got the focus back does not swallow Space.
  window.addEventListener("keydown", (e) => { if (e.key === "Tab" || e.key.startsWith("Arrow")) document.documentElement.dataset.nav = "keys"; else if (e.key !== " " && e.key !== "Enter" && e.key !== "Shift") delete document.documentElement.dataset.nav; }, true);
  window.addEventListener("pointerdown", () => { delete document.documentElement.dataset.nav; }, true);
}
class PanelGuard extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.error("card panel failed", e); void store.noteError("card panel", e).catch(() => {}); this.props.onFail(); }
  render() { return this.state.failed ? null : this.props.children; }
}

export type StudyScope = { path: string; view?: View; only?: "all" | "due" | "new"; preset?: Card[]; title?: string; /** 2.15: a read-through of a deck's story (with practice: nothing is saved) */ story?: boolean; resume?: SavedSession; /** a suggested session length (the plan screen starts there) */ minutes?: number; /** practice: answers change nothing (no rescheduling, no review log); Again brings the card back a few cards later */ practice?: boolean; /** 2.18: opened on the ready cards while the library is still being read; the rest of the deck's stream joins once it is in */ quick?: boolean };

/** A study session saved as it goes, so a refresh (or Android reloading the app in the background) picks it up again. */
export interface SavedSession { scope: { path: string; view?: View; only?: "all" | "due" | "new"; title?: string }; ids: string[]; idx: number; plan: number | null; done: number; results: Step[]; startedAt: number; savedAt: number; /** 2.4: its length was picked on the "how long?" screen: it ends there, also in a deck played in order */ asked?: boolean; /** a fixed list (a drill, an exam round): nothing is added to it after a reload either */ fixed?: boolean; /** 2.2: the "Go on / Stop here" question that was on screen (it comes back after a reload) */ stopAsk?: { src: string; title: string; sub: string } }
const SESSION_KEY = "yuzu-session";
export function loadSession(): SavedSession | null {
  try { const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null") as SavedSession | null; return s && Date.now() - s.savedAt < 6 * 3600000 && s.idx < s.ids.length ? s : null; } catch { return null; }
}
function saveSession(s: SavedSession | null) {
  try { if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s)); else localStorage.removeItem(SESSION_KEY); }
  catch { try { localStorage.removeItem(SESSION_KEY); } catch { /* storage unavailable: sessions just don't survive a reload */ } } // 2.1: a write that didn't fit must not leave an older spot to resume from
}
/** Forget the saved session (the error screen does: a card that can't be drawn must not be reopened on every reload). */
export function clearSavedSession() { saveSession(null); }
/** What is kept of the session's steps: every grade, and what was picked only for the newest ones (the list of past cards shows 150). */
const leanSteps = (rs: Step[]): Step[] => rs.map((r, i) => (i >= rs.length - 150 || (!r.pick && !r.why) ? r : { id: r.id, g: r.g, ms: r.ms, ...(r.sure ? { sure: true } : {}) }));

/** How long a short message stays: long enough to read (a sentence gets more than a word), never longer than four seconds. */
export const flashMs = (msg: string): number => Math.min(4000, Math.max(1400, msg.length * 55));
export function Study({ path, view = "decks", only = "all", preset, title, resume, minutes, practice = false, story = false, quick = false, onExit: exit, onBrowseTag, onSearch }: StudyScope & { onExit: () => void; onBrowseTag?: (tag: string) => void; onSearch?: (q: string) => void }) {
  // Resuming: the same cards in the same order, minus any deleted meanwhile (cards are re-read, so their schedule is current).
  const resumed = useMemo(() => (resume ? resume.ids.map((id) => store.cards.get(id)).filter((c): c is Card => !!c) : null), []);
  const fullQueue = useMemo(() => resumed ?? preset ?? store.queue(path, Date.now(), view, only), [path, view, only]);
  const [plan, setPlan] = useState<number | null>(resume ? resume.plan : preset || fullQueue.length <= 15 || !store.settings.planScreen ? fullQueue.length : null);
  const startedAt = useRef(resume?.startedAt ?? Date.now());
  const [results, setResults] = useState<Step[]>(resume?.results ?? []);
  /** A fixed list (a drill, an exam round, missed cards): the deck's stream is never added to it, also after a reload. */
  const fixed = !!preset || !!resume?.fixed;
  /** Cards graded on this screen since it opened (and before a reload): one that another device graded meanwhile is passed over. */
  const answeredHere = useRef(new Set<string>((resume?.results ?? []).map((r) => r.id)));
  const [queue, setQueue] = useState<Card[]>(fullQueue);
  const [idx, setIdx] = useState(resume ? Math.min(resume.idx, Math.max(0, fullQueue.length - (resume.ids.length - resume.idx))) : 0);
  const [showAnswer, setShowAnswer] = useState(false); const [picked, setPicked] = useState<number | null>(null);
  // game cards: how a built sentence or a round of pairs came out; whether the four grades are opened; whether the self-grading countdown was stopped
  const [gameRes, setGameRes] = useState<boolean | null>(null); const [gradeOpen, setGradeOpen] = useState(false); const [autoHold, setAutoHold] = useState(false);
  // playable cards (1.15): how the scene, picture or bench came out; whether its data turned out unplayable; whether hidden options were opened
  const [engRes, setEngRes] = useState<EngineResult | null>(null); const [engOff, setEngOff] = useState(false); const [optsShown, setOptsShown] = useState(false); const explainDraft = useRef<string | null>(null);
  const [doneCount, setDoneCount] = useState(resume?.done ?? 0);
  // 2.2 "Stop at the end of a chapter" (deck option): `ended` once Stop here was pressed (nothing more is added to this session),
  // `stopAsk` while the question is on screen (the chapter that would begin next).
  const [ended, setEnded] = useState(false);
  /** 2.4: the length was picked on the "how long?" screen (fewer than everything ready): the session ends there. A deck played in
   *  order used to add its next batch anyway (25 picked, 36 played). "Keep going" on the end screen lifts it. */
  const askedLen = useRef(resume?.asked === true);
  const stopAsked = useRef(new Set<string>());
  /** Notes whose other cards were put off with "Good, and this note's other cards wait": the next batch of a deck played in order leaves them out too. */
  const rested = useRef(new Set<string>());
  // (A reload or the app being closed while the question was up brings it back, as long as the card waiting under it is still that chapter's unbegun line.)
  const [stopAsk, setStopAsk] = useState<{ src: string; title: string; sub: string } | null>(() => {
    const a = resume?.stopAsk; const c = a && typeof a.src === "string" ? queue[idx] : undefined;
    if (!a || !c || c.source !== a.src || c.state !== "new") return null;
    stopAsked.current.add(a.src); return { src: a.src, title: String(a.title ?? ""), sub: String(a.sub ?? "") };
  });
  const onExit = () => { saveSession(null); exit(); };
  // Save the session after every step (cheap: ids only). Cleared on exit and when the session is finished.
  useEffect(() => {
    if (plan === null || practice) return; // a practice run isn't resumed after a reload (it changes nothing to lose)
    if (idx >= queue.length) { saveSession(null); return; }
    saveSession({ scope: { path, view, only, title }, ids: queue.map((c) => c.id), idx, plan, done: doneCount, results: leanSteps(results), startedAt: startedAt.current, savedAt: Date.now(), ...(fixed ? { fixed: true } : {}), ...(stopAsk ? { stopAsk } : {}), ...(askedLen.current ? { asked: true } : {}) });
  }, [queue, idx, plan, doneCount, results, stopAsk]);
  // 2.0.7 Play in order: when a batch of the deck's stream runs out, the next one follows straight on (no summary, no limit).
  useEffect(() => {
    if (!store.loaded || plan === null || practice || fixed || ended || askedLen.current || only === "due" || idx < queue.length - 1 || !store.anyPlay()) return;
    const have = new Set(queue.map((c) => c.id)); const ahead = new Set(queue.slice(idx).map((c) => c.id)); // 2.1: nothing that is still ahead in this batch is added a second time
    const q = store.queue(path, Date.now(), view, only).filter((c) => !ahead.has(c.id) && !rested.current.has(c.nid) && (!have.has(c.id) || store.cards.get(c.id)?.state !== "new"));
    if (!q.some((c) => c.state === "new" && store.playRoot(c.source) !== null)) return;
    setQueue((prev) => [...prev, ...q]); setPlan((p) => (p ?? 0) + q.length);
  }, [idx, queue.length, plan, ended, store.loaded]);
  // 2.18: the ready cards follow the deck last studied, and no ready cards are written under a session.
  useEffect(() => { if (!preset && !practice && !story) store.noteScope(path, view, only); store.sessionOpen(true); return () => store.sessionOpen(false); }, []);
  // 2.18: a session opened on the ready cards becomes the ordinary session once the library is in: the rest of the queue joins it.
  const grown = useRef(false);
  useEffect(() => {
    if (!quick || grown.current || !store.loaded || practice || fixed) return; grown.current = true; if (ended) return;
    const have = new Set(queue.map((c) => c.id)); const q = store.queue(path, Date.now(), view, only).filter((c) => !have.has(c.id) && !answeredHere.current.has(c.id) && !rested.current.has(c.nid));
    if (q.length) { setQueue((prev) => [...prev, ...q]); setPlan((p) => (p === null ? p : p + q.length)); }
  }, [store.loaded, ended]);
  const [toast, setToast] = useState("");
  const inputMode = useInputMode();
  // What happened this session that a toast announced, kept for the summary (a toast on the last card is gone in 1.4 s).
  const [events, setEvents] = useState<{ goal: boolean; matured: number; leeches: { lapses: number; act: string }[] }>({ goal: false, matured: 0, leeches: [] });
  // A break reminder every `timebox` minutes of this session (Settings → During a session), said once per mark.
  useEffect(() => { const m = store.settings.timebox ?? 0; if (!m) return; let said = Math.floor((Date.now() - startedAt.current) / (m * 60000));
    const t = setInterval(() => { const k = Math.floor((Date.now() - startedAt.current) / (m * 60000)); if (k > said) { said = k; setToast(`${k * m} minutes — a good moment for a short break`); setTimeout(() => setToast(""), 4000); } }, 15000);
    return () => clearInterval(t); }, []);
  const [grew, setGrew] = useState<{ n: number; at: number } | null>(null); // missed cards put back into the queue just now
  useEffect(() => { if (!grew) return; const t = setTimeout(() => setGrew(null), 2600); return () => clearTimeout(t); }, [grew]);
  const [info, setInfo] = useState(false);
  const [rev, setRev] = useState(0);
  const shownAt = useRef(Date.now());
  const touch = useRef<{ x: number; y: number; t: number } | null>(null);
  const [drag, setDrag] = useState<{ dx: number; dy: number; x: number; y: number } | null>(null); // finger offset while swiping
  const [flying, setFlying] = useState<Rating | null>(null);
  const [swipes, setSwipes] = useState(() => { try { return Number(localStorage.getItem("yuzu-swipes") ?? 0); } catch { return 0; } });
  const [typed, setTyped] = useState("");
  // 2.0.1: the optional "Check with AI" second opinion on a typed answer (only on a tap; never in the card's way)
  const [ai, setAi] = useState<"idle" | "busy" | AiResult>("idle"); const aiAbort = useRef<AbortController | null>(null);
  const [hint, setHint] = useState(false);
  const [hookOpen, setHookOpen] = useState(false);
  const [improveOpen, setImproveOpen] = useState(false);
  const [planMin, setPlanMin] = useState(() => { if (minutes) return minutes; try { return Number(localStorage.getItem("yuzu-plan-min") ?? 25); } catch { return 25; } });
  const [hookText, setHookText] = useState("");
  const [leech, setLeech] = useState<{ cardId: string; lapses: number } | null>(null);
  const wide = useWide();
  const [histPref, setHistPrefState] = useState(() => pref("yuzu-history", true));
  const setHistPref = (on: boolean) => { setHistPrefState(on); try { localStorage.setItem("yuzu-history", on ? "1" : "0"); } catch { /* not kept */ } };
  const histOn = wide && histPref; const [histSheet, setHistSheet] = useState(false);
  const [menu, setMenu] = useState(false); const [hands, setHands] = useState(false);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null); useEffect(() => { if (!menu) setMenuAt(null); }, [menu]); // a right-click opens it at the pointer
  const [word, setWord] = useState<WordHit | null>(null);
  const [drawing, setDrawing] = useState(false); const bodyRef = useRef<HTMLDivElement>(null); // Draw on the card
  // Tap a word on the back: its meaning from your own vocab cards, in a small bubble by the word.
  const [bubble, setBubble] = useState<{ hit: WordHit; entries: Entry[]; x: number; y: number; up: boolean; forms?: { inf: string; forms: string[] } | null; /** 2.5: the word the controller is on, outlined */ ring?: { x: number; y: number; w: number; h: number } } | null>(null);
  const holdMode = (() => { try { return localStorage.getItem("yuzu-hold") === "system" ? "system" : "yuzu"; } catch { return "yuzu"; } })();
  const total = queue.length;
  /** 2.4: a session that goes on by itself (a deck played in order adds its next cards when these run out). "N left · Xm" and the
   *  bar counted that internal batch (100 down to 2, then 100 again); such a session shows what is done and the deck's own progress. */
  const flowing = useMemo(() => !practice && !fixed && only !== "due" && !ended && !askedLen.current && store.anyPlay() && queue.some((c, i) => i >= idx && c.state === "new" && store.playRoot(c.source) !== null), [queue.length, idx, ended, plan]);
  useBack(true, () => { if (stopAsk) stopHere(); else if (menu) setMenu(false); else if (hookOpen) cancelHook(); else onExit(); }); // 2.1: the phone's Back closes the card menu or the hook box first, like Esc
  const card = queue[idx] ? (store.cards.get(queue[idx].id) ?? queue[idx]) : undefined;
  /** One showing of a card: its place in the queue and its id (the same card can come up twice in a row in practice). */
  const cardKey = idx + ":" + (card?.id ?? ""); const liveKey = useRef(cardKey); liveKey.current = cardKey;
  // 2.14.3: one showing keeps one order. The seed was read from the card each time, so a sync that brought another device's review
  // of the card on screen shuffled the options again under a pick that is kept as a place in the list: right became wrong.
  const seedOf = useRef({ key: "\u0000", seed: "" }); if (card && seedOf.current.key !== cardKey) seedOf.current = { key: cardKey, seed: card.id + ":" + card.reps }; const showSeed = seedOf.current.seed;
  // 2.13.3: every card opens at its top. The page that scrolls is kept from card to card, so after a long case the next
  // card used to open as far down as the case had been scrolled.
  useLayoutEffect(() => { const b = bodyRef.current; if (b) b.scrollTop = 0; }, [cardKey]);
  const [keyShown, setKeyShown] = useState("");
  const lastAnswered = useRef<{ k: string; t: number }>({ k: "", t: 0 });
  // Esc / pad B / Android back close the topmost thing first: the card menu, then an open hook editor, then the session.
  const cancelHook = () => { if (card) clearDraft("hook:" + card.nid); setHookOpen(false); setHookText(card ? store.hookFor(card.nid) : ""); };
  // 2.14.3: a half-typed answer or hook survives a reload, a closed app and "Use Yuzu here" in another tab. The answer comes back
  // when the same card is next shown unanswered (within six hours); the hook when its box is opened again.
  const typedFor = useRef<string | null>(null);
  const typedDraft = (c: Card) => { const d = readDraft<{ reps: number; text: string }>("typed:" + c.id, 6 * 3600e3); return d && d.reps === c.reps && typeof d.text === "string" ? d.text : ""; };
  useEffect(() => { if (!card || keyShown !== cardKey) return; if (typed) writeDraft("typed:" + card.id, { reps: card.reps, text: typed }); else clearDraft("typed:" + card.id); }, [typed, keyShown, cardKey]);
  useEffect(() => { if (!card || !hookOpen) return; const d = readDraft<string>("hook:" + card.nid); if (typeof d === "string" && d !== hookText) setHookText(d); }, [hookOpen]);
  useEffect(() => { if (!card || !hookOpen || keyShown !== cardKey) return; if (hookText !== store.hookFor(card.nid)) writeDraft("hook:" + card.nid, hookText); else clearDraft("hook:" + card.nid); }, [hookText, hookOpen, keyShown, cardKey]);
  // (Not useBack: opening the hook box or a sheet from the menu in the same tap would race the history entries.)
  // The listener itself never changes (it calls the latest handler through a ref): one that is taken off and put back
  // while a key is being handled misses that key, and the first key after a touch re-renders this screen (input mode).
  const escRef = useRef<(e: KeyboardEvent) => void>(() => {}); const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  escRef.current = (e: KeyboardEvent) => {
    if ((!menu && !hookOpen) || e.key !== "Escape" || e.defaultPrevented || document.querySelector(".sheet-backdrop, [role=dialog]")) return;
    e.preventDefault(); e.stopPropagation(); if (menu) setMenu(false); else cancelHook();
  };
  useEffect(() => { const onEsc = (e: KeyboardEvent) => escRef.current(e); window.addEventListener("keydown", onEsc, true); return () => window.removeEventListener("keydown", onEsc, true); }, []);
  const menuRef = useRef<HTMLDivElement>(null);
  // The card menu takes the focus when it opens (so Tab, the arrows and the pad move through it) and gives it back when it closes.
  useEffect(() => {
    if (!menu) return; const prev = document.activeElement as HTMLElement | null;
    menuRef.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    return () => { const now = document.activeElement; if (now && now !== document.body && now.isConnected && !menuRef.current?.contains(now)) return; // an item moved the focus on (the hook box)
      if (prev && prev !== document.body && prev.isConnected) prev.focus({ preventScroll: true }); else (now as HTMLElement | null)?.blur?.(); };
  }, [menu]);
  const keysDown = useRef(new Set<string>()); // keys held since their keydown: a held key never flips and then grades
  const dark = store.settings.nightCards;
  const barLook = (pref("yuzu-answer-big", false) ? " big" : "") + (pref("yuzu-answer-mirror", false) ? " mirror" : ""); // 2.9: your own answer bar (Settings, Look and sound), per device
  const secs = useMemo(estimateSeconds, []);

  // Learning cards from this session that became due again (rated Again/Hard minutes ago) come back
  // at their due time, interleaved into what is left; the planned size is otherwise respected.
  useEffect(() => {
    if (plan === null || practice || ended) return;
    const now = Date.now(); const remaining = new Set(queue.slice(idx).map((c) => c.id));
    // 2.1: one entry per card, however many times it was shown before (it used to come back twice, then four times, …)
    const byId = new Map<string, Card>();
    for (const q of queue.slice(0, idx)) { const c = store.cards.get(q.id); if (c && !c.suspended && (c.state === "learning" || c.state === "relearning") && c.due <= now && !remaining.has(c.id)) byId.set(c.id, c); }
    const back = [...byId.values()];
    if (!back.length) return;
    setQueue((q) => { const seen = new Set(q.slice(idx).map((c) => c.id)); const add = back.filter((c) => !seen.has(c.id)); if (!add.length) return q; const at = Math.min(q.length, idx + 1); setGrew({ n: add.length, at: now }); if (preset) return insertApart(q, at, add, (c) => store.drillSystem(c)); return [...q.slice(0, at), ...add, ...q.slice(at)]; }); // a drill keeps systems apart
  }, [idx]);

  // 2.1: what belongs to one showing of a card is reset while rendering (see "keyShown" further down), before the next card is
  // painted: it used to be drawn once with the last card's answer side, pick and result. Only what isn't state is reset here.
  useEffect(() => { shownAt.current = Date.now(); drillTyped.current = []; sayKey.b = null; setBubble(null); lastRead.current = 0; explainDraft.current = null; aiAbort.current?.abort(); aiAbort.current = null; reopen.current = null; delete document.documentElement.dataset.nav; }, [cardKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const held = keysDown.current.has(e.key); keysDown.current.add(e.key);
      if (info || leech || improveOpen || improveFor || word) return;
      if (plan === null) return; // 2.1: the "how long?" screen: its own buttons take the keys; no card behind it is flipped or graded
      if (!card) { if (plan !== null && e.key === "z" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); undo(); } return; } // the done screen: ↶ the last answer
      // Typing in a text field (typed answer, my hook, a sheet's note) is typing, never a shortcut.
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing && t.classList.contains("typeans")) {
          if (t.tagName === "INPUT") { e.preventDefault(); setShowAnswer(true); t.blur(); }
          else if (t.closest(".hook")) { e.preventDefault(); t.blur(); void saveHook(); }
          // 2.1: any other box (Write it yourself, Explain it) keeps Enter for a new line
        }
        return;
      }
      if (document.querySelector(".sheet-backdrop, [role=dialog]")) return; // a sheet is over the card (Controls, confirm, …)
      if (menu) { if (e.key === "m") setMenu(false); return; } // the menu's own keys move and press its items
      if (hookOpen) return; // finish or cancel the hook first (Esc cancels)
      if (e.repeat || held) { if (e.key === " " || e.key === "Enter" || /^[1-9]$/.test(e.key)) e.preventDefault(); return; } // auto-repeat: one press, one action
      if (mcq && !showAnswer && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        const opts = [...document.querySelectorAll<HTMLElement>(".study .mcq-opt:not([disabled])")]; if (!opts.length) return;
        e.preventDefault(); const i = opts.indexOf(document.activeElement as HTMLElement);
        opts[i < 0 ? (e.key === "ArrowDown" ? 0 : opts.length - 1) : (i + (e.key === "ArrowDown" ? 1 : opts.length - 1)) % opts.length].focus();
        return;
      }
      if ((e.key === " " || e.key === "Enter") && t?.classList?.contains("mcq-opt") && !(t as HTMLButtonElement).disabled) return; // the highlighted option is pressed by the browser (2.4: not one already picked: it is disabled, and Space there goes on)
      // 2.1: Space or Enter on a button that holds the keyboard focus presses that button (it used to grade the card Good instead),
      // and inside a play panel (tiles, a drill, the tag box) the key belongs to what is focused there.
      if ((e.key === " " || e.key === "Enter") && t && t !== document.body && e.isTrusted && document.documentElement.dataset.nav === "keys" && t.matches?.("button, a, summary") && !(t as HTMLButtonElement).disabled) return;
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); if (readOnce) answer(3); else if (!showAnswer) { if (!((drillP || engineGraded) && Date.now() - shownAt.current < 350)) setShowAnswer(true); } else if (!tooSoon()) answer(spaceGrade); }
      // 2.2.1: a two-way choice shows ← and → on its sides: the arrow keys pick them (they did nothing; only a swipe did)
      if (!showAnswer && !readOnce && mcq && mcq.length === 2 && !ladderHide && (e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) { e.preventDefault(); if (Date.now() - shownAt.current > 350) { setPicked(e.key === "ArrowLeft" ? 0 : 1); setShowAnswer(true); } /* (not in the blink a card appears: the → that graded the last card must not pick here) */ return; }
      if (showAnswer && ["1", "2", "3", "4"].includes(e.key) && !tooSoon()) { e.preventDefault(); /* 2.4: the key is used up here: it used to land in the next card's text box as a digit */ answer(Number(e.key) as Rating); return; }
      if (!showAnswer && mcq && !ladderHide && /^[1-9]$/.test(e.key) && Number(e.key) <= mcq.length) { e.preventDefault(); setPicked(Number(e.key) - 1); setShowAnswer(true); return; }
      if (e.key === "i") setInfo(true);
      if (e.key === "f" && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); toggleStar(); }
      if (e.key === "t" && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); setTagOpen((o) => !o); }
      if (e.key === "m") setMenu((m) => !m);
      if (e.key === "0" && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); later(); } // 2.2: Later (also the pad's RB)
      if (e.key === "h" && !showAnswer) setHint(true);
      if (e.key === "l" && (showAnswer || readOnce) && canRead) readLine(); // 2.4: also a page that is read once (it has no answer side to wait for)
      if (e.key === "d") setDrawing((d) => !d);
      if (e.key === "r") replaySounds(cardSounds(document.querySelector(".study .paper .card-host")?.shadowRoot)); // the card itself, not one opened in the list of past cards
      if (e.key === "z" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); undo(); }
      if ((e.key === "u" || e.key === "Backspace") && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); undo(); } // back to the last card
      if ((e.key === "s" || e.key === "a") && !e.ctrlKey && !e.metaKey && !e.altKey && lang) { // the card's sentences, one at a time: S the next, A the same again (slower)
        const btns = [...document.querySelectorAll<HTMLElement>(".study .paper .card-host")].flatMap((h) => [...(h.shadowRoot?.querySelectorAll<HTMLElement>(".yz-say") ?? [])]);
        if (btns.length) { e.preventDefault(); const at = sayKey.b ? btns.indexOf(sayKey.b) : -1; const b = e.key === "a" ? btns[Math.max(0, at)] : btns[(at + 1) % btns.length]; sayKey.b = b; sayOne(b.getRootNode() as ShadowRoot, b, lang); }
      }
      // Escape is handled by useBack (topmost overlay only), so an info sheet on top closes first.
    };
    keyRef.current = onKey; // the listener below stays put and calls the newest handler (see escRef)
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyRef.current(e);
    const onUp = (e: KeyboardEvent) => { keysDown.current.delete(e.key); };
    const onBlur = () => keysDown.current.clear();
    window.addEventListener("keydown", onKey); window.addEventListener("keyup", onUp); window.addEventListener("blur", onBlur);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", onUp); window.removeEventListener("blur", onBlur); };
  }, []);

  const note = card && store.noteFor(card);
  const nt = note && store.notetypeFor(note);
  const mediaRev = useSyncExternalStore(store.subscribe, () => store.mediaVersion, () => store.mediaVersion); // a file fetched from Drive re-renders the card
  const saveError = useSyncExternalStore(store.subscribe, () => store.saveError, () => null); // 2.1: a save that failed is said here too, not only on the other screens
  // What the card carries for the app to play (lib/engine/payload.ts); a kind or version this build does not know is left alone.
  const payloads = useMemo<Payload[]>(() => (note && note.fields.some((f) => f.includes("data-yuzu")) ? findPayloads(note.fields).filter((p) => p.v <= KNOWN[p.kind]) : []), [card?.id, rev]);
  const pOf = (k: Payload["kind"]) => payloads.find((p) => p.kind === k);
  const engine = engOff ? undefined : payloads.find((p) => p.kind === "scene" || p.kind === "spot" || p.kind === "bench"); const listenP = pOf("listen"), ecgP = pOf("ecg"), explainP = pOf("explain");
  // 2.0: a drill on the card (dictation, rewrite, find the mistake, table, order, sound pairs, write it, say it), and read-once pages
  const drillP = engOff ? undefined : payloads.find((p) => DRILL_KINDS.includes(p.kind));
  const readOnce = !!note?.read && (!practice || story); // 2.15: "Read the story" is a practice run (nothing is saved) whose pages are still pages
  useEffect(() => { if (!story) return; try { if (ended || !card) localStorage.removeItem("yuzu-story-at:" + path); else localStorage.setItem("yuzu-story-at:" + path, card.id); } catch { /* the place is a nicety */ } }, [story, card?.id, ended]);
  /** A bench with no task and no question is a model to play with: it is not graded. */
  const engineGraded = !!engine && (engine.kind !== "bench" || !!(engine.data as any)?.gen || !!(engine.data as any)?.tasks || !!(engine.data as any)?.task);
  const rendered = useMemo(() => { if (!(card && note && nt)) return null;
    let r: ReturnType<typeof renderCard>;
    try { r = renderCard({ note, notetype: nt, ord: card.ord, deck: card.source, resolveMedia: store.mediaUrl }); }
    catch (e) { // 2.1: a card whose template or text can't be drawn says so on the card; the session goes on
      console.error("card render failed", card.id, e); void store.noteError("card render", e).catch(() => {});
      const msg = "<p><b>This card couldn't be drawn.</b></p><p>Its text or template has something Yuzu can't read. Open the menu (⋯) to edit or pause it; the rest of your session is fine.</p>";
      r = { front: msg, back: msg, css: "" };
    }
    const face = pOf("faces") ? faceFor(pOf("faces")!.data, card.stability) : null; return face ? { ...r, front: face } : r; }, [card?.id, rev, mediaRev]);
  const intervals = useMemo(() => (card && !practice ? previewIntervals(card, Date.now(), store.settings.scheduler) : card ? (["", "again soon", "practice", "practice", "practice"] as any) : null), [card?.id, rev]);
  // Typed answers for language cards: the answer is whatever the back shows that the front did not.
  const mcq = useMemo(() => { if (!(card && note && nt && nt.id === MCQ_ID)) return null; const o = parseOptions(note.fields[1] ?? ""); return duelOrder(shuffled(o, showSeed), o); }, [card?.id, card?.reps, rev, showSeed]);
  const mcqRight = picked !== null && !!mcq && !!mcq[picked]?.correct;
  /** A story choice: every option is right, each leads somewhere else. Only the chosen one and its reaction are shown. */
  const choice = !!mcq && mcq.length > 1 && mcq.every((o) => o.correct);
  // "Harder as you learn" (2.5: on everywhere unless switched off in Settings or for the deck): a pick-one card answered right twice
  // in a row keeps its options back until the answer has been said. Never a story choice (every option is right there), never a
  // question that only asks which option is true, never a card told to always show them. It changes what is shown, not a date.
  const optsNeeded = useMemo(() => !!mcq && needsOptions(note?.fields[0] ?? ""), [note?.id, note?.fields[0], !!mcq]); // read once per card, not on every render
  const ladderCard = !!mcq && !choice && !!card && !!note && store.ladderOn(card.source) && !optsNeeded;
  const optsPinned = !!card && !!store.settings.optsShown?.[card.id];
  const ladderHide = ladderCard && !optsPinned && !showAnswer && !optsShown && !hands && store.rightRun(card!.id) >= LADDER_RUN;
  const duel = !!mcq && mcq.length === 2; // two options: side by side, and a swipe left or right picks
  const order = useMemo(() => (card && note && nt && nt.id === ORDER_ID ? { answers: orderAnswers(note.fields[1] ?? ""), decoys: orderDecoys(note.fields[5] ?? "") } : null), [card?.id, rev]);
  const pairs = useMemo(() => (card && note && nt && nt.id === MATCH_ID ? parsePairs(note.fields[1] ?? "") : null), [card?.id, rev]);
  const frontText = useMemo(() => (engine && rendered ? rendered.front.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").slice(0, 6000) : ""), [rendered, engine]);
  const gameCard = (!!nt && isGameType(nt.id)) || engineGraded || !!drillP;
  // "Explain it": what was typed is kept when the card is flipped (Settings → outbox sends it to Claude with the rest)
  useEffect(() => { if (showAnswer && explainP && note && explainDraft.current !== null && !practice) void store.setExplain(note.id, explainDraft.current); }, [showAnswer]);
  /** How the game card was played: true right, false wrong, null not played (flipped, or not a game card). */
  const played: boolean | null = mcq ? (picked !== null ? mcqRight : null) : engRes ? engRes.right : gameRes;
  /** The grade a played card earns: a scene's or drill's own grade, otherwise Good or Again. 2.5: a perfect one counts as Good
   *  (Easy sent a first-time drill 8, 39 and 153 days away; Good gives 2 and 11); Easy stays yours to press. Settings › Studying turns it off. */
  const earned: Rating = engRes ? ((store.settings.perfectGood ?? true) ? (Math.min(3, engRes.grade) as Rating) : engRes.grade) : played ? 3 : 1;
  const selfGrade = gameCard && showAnswer && played !== null && (store.settings.autoGrade ?? true) && !gradeOpen;
  /** A drill or a graded scene opened with "Skip to the answer": Space then means Again, as the deck format says (it used to save Good). */
  const skipped = showAnswer && !engRes && (!!drillP || engineGraded);
  /** 2.2.1: the grade Space, Enter and the pad's A save on the answer side (one place: the key and the tip that names it can't drift apart). */
  const playedGrade: Rating = selfGrade || engRes ? earned : skipped ? 1 : 3;
  /** 2.2.1: a card that opens with the cursor in a text box (a typed drill, a typed answer): there a letter key is a letter, so the key tip says Enter and Tab instead of shortcuts that would only type. */
  const boxKind = showAnswer || readOnce ? null : drillP && ["dictate", "transform", "grid", "produce"].includes(drillP.kind) ? drillP.kind : null;
  // 2.0.5: a played card (multiple choice, a story choice, order, match, a drill or a scene) never moves on by itself any
  // more. It stays with the right answer, the reaction and the explanation showing until Next, Space, Enter or a grade.
  // A key pressed in the moment the answer appears (a double press, a bouncing pad button) doesn't skip it either.
  const revealedAt = useRef(0);
  useEffect(() => { revealedAt.current = showAnswer ? Date.now() : 0; }, [showAnswer, cardKey]);
  const tooSoon = () => (!!mcq || !!gameCard || !!engRes || (typing && !!typed)) && revealedAt.current > 0 && Date.now() - revealedAt.current < 600;
  // The deck's run of right answers (shown beside the deck name; kept per deck, synced)
  const statSkip = useRef(false); // the render right after a card change still carries the last card's result: not counted
  const statFor = useRef<string | null>(null); // a card counts once per showing (its options reshuffle when the grade is saved)
  useEffect(() => { statSkip.current = true; statFor.current = null; }, [cardKey]);
  const answeredAt = useRef<number | null>(null); // 2.0: card-to-card speed for Settings › Problems
  useEffect(() => { const t = answeredAt.current; answeredAt.current = null; if (t !== null && card) timeToPaint("card", t); }, [card?.id]);
  useEffect(() => { if (statSkip.current) { statSkip.current = false; return; } if (!card || played === null || practice || statFor.current === card.id) return; statFor.current = card.id; const k = card.source; void store.saveSettings({ gameStats: { ...(store.settings.gameStats ?? {}), [k]: bumpStat(store.settings.gameStats?.[k] ?? undefined, played) } }); }, [played, card?.id]);
  const stat = card && gameCard ? store.settings.gameStats?.[card.source] : null;
  // Hands-free: read the question, give a moment to think, read the answer, then listen for again / hard / good / easy (or a letter for multiple choice).
  useEffect(() => {
    if (!hands || !card || !rendered) return; let dead = false; const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    // a beat first: when the card changes the answer side is still showing for one render, and must not be read
    const t = setTimeout(() => { (async () => {
      // the card's own sound (a recording, or the German word said by the device on autoplay) goes first, never cut off
      await whenSoundsDone(); if (dead) return;
      const v = vocabSpeech(note, nt, card.ord, showAnswer ? rendered.back : rendered.front, showAnswer);
      if (!showAnswer) {
        const q = v ? v.text : spokenText(rendered.front); const opts = mcq ? mcq.map((o, i) => `${String.fromCharCode(65 + i)}. ${o.text}`).join(". ") : "";
        if (!v?.played) await speak(opts ? `${q}. ${opts}` : q, v?.lang); if (dead) return;
        if (mcq) { const k = await listen(LETTER_WORDS, 12000); if (dead) return; if (k !== null && mcq[Number(k)]) { setPicked(Number(k)); setShowAnswer(true); return; } }
        else await wait(Math.min(9000, 3000 + q.split(" ").length * 120));
        if (dead) return; setShowAnswer(true);
      } else {
        const say = mcq && picked !== null ? `${mcqRight ? "Correct." : "Not quite."} ${mcq.find((o) => o.correct)?.text ?? ""}. ${rendered.mcqTail !== undefined ? spokenText(rendered.mcqTail) : backOnly(rendered.back)}` : v ? v.text : backOnly(rendered.back);
        if (!v?.played) await speak(say, v?.lang); if (dead) return;
        for (let tryNo = 0; tryNo < 2; tryNo++) {
          const g = await listen(RATING_WORDS, 12000); if (dead) return;
          if (g) { answer(Number(g) as Rating); return; }
          if (tryNo === 0) { await speak("Say again, hard, good or easy."); if (dead) return; }
        }
        setHands(false); flash("Hands-free paused — no answer heard");
      }
    })(); }, 40);
    return () => { dead = true; clearTimeout(t); stopSpeaking(); stopListening(); };
  }, [hands, card?.id, showAnswer]);
  // Type the answer: a deck option (Library → hold a deck → Deck options), on word cards and gap cards. Without the
  // option, the older device setting still covers decks under "Languages".
  const typeOpt = card ? store.optsFor(card.source).opts.typeAnswer : undefined;
  const typingBase = !!card && !!nt && !drillP && !readOnce && (typeOpt ?? (store.settings.typeAnswers && card.source.startsWith("Languages") && nt.kind === "standard")) && (nt.kind === "standard" || nt.kind === "cloze") && !/^yuzu-(mcq|io)/.test(nt.id) && !isGameType(nt.id) && !engine; // 2.1: never over tiles, pairs or a scene
  const expectedBase = useMemo(() => { if (!(typingBase && nt && note)) return null; const e = nt.kind === "cloze" ? clozeExpected(note, card!.ord) : expectedAnswer(nt, note, card!.ord); const more = e ? acceptFor(note, nt, card!.ord) : []; return e && more.length ? { ...e, accept: [...e.accept, ...more] } : e; }, [card?.id, typingBase]);
  /** Other right answers for this card (2.0), shown under the answer so the variant is learned too. */
  const alsoRight = useMemo(() => (note && nt && card ? acceptFor(note, nt, card.ord) : []), [card?.id, rev]);
  const hintText = useMemo(() => (card ? hintFor(note ?? undefined, card.ord) : null), [card?.id]);

  async function saveHook() { if (!card) return; await store.setHook(card.nid, hookText); clearDraft("hook:" + card.nid); setHookOpen(false); flash(hookText.trim() ? "Hook saved" : "Hook removed"); }
  // Per-deck: the line's place in an ordered deck and the line before it; reading the line aloud; tapping words.
  const deckOpts = store.settings.deckOpts;
  const lineInfo = useMemo(() => (card ? store.lineOf(card) : null), [card?.id, rev, deckOpts, store.loaded]);
  // 2.2: in a deck played in order, where this line sits between A1 and C1 (lib/levels.ts reads the sequence once and keeps it)
  const levelBar = useMemo(() => { if (!card) return null; const pr = store.playRoot(card.source); if (!pr) return null; const order = store.lineOrder(pr); const pos = store.playLine(card) ?? undefined; /* 2.3: the line the card is played at (a note's second card comes a few lines on) */ const m = pos === undefined ? null : levelsOf(order, (id) => store.notes.get(id)); return m ? levelBarAt(m, pos!) : null; }, [card?.id, rev, deckOpts, store.loaded]);
  const deckDone = useMemo(() => { if (!card || !flowing) return null; let total = 0, begun = 0; for (const c of store.cardsIn(card.source)) { if (c.suspended) continue; total++; if (c.state !== "new") begun++; } return total ? { name: card.source.split("::").pop() ?? "", total, begun } : null; }, [card?.source, flowing, doneCount]);
  const lang = card ? store.langFor(card.source) : null;
  const dOpts = card ? store.optsFor(card.source).opts : {};
  const readMode = dOpts.readAloud ?? "button";
  const canRead = !!lang && readMode !== "off" && canSpeak();
  const tapWords = !!lang && dOpts.tapWord !== false;
  const lineToSay = useMemo(() => (note && nt && lang ? lineText(note, nt, { lang, example: true }) : ""), [card?.id, rev, lang]);
  // a line, not a page: a title or picture card (long, or mostly headings) is never shown as "the line before"
  const prevTexts = useMemo(() => (lineInfo?.prevs ?? []).filter((p) => !p.fields.some((f) => /<(svg|img|figure)\b/i.test(f))).map((p) => lastSentences(lineText(p, store.notetypeFor(p), { lang }))).filter((t) => t && t.length <= 282), [lineInfo, lang]);
  const lastRead = useRef(0);
  useEffect(() => { if (tapWords) store.warmLexicon(); }, [tapWords]); // the first tap shouldn't wait for the dictionary
  /** Read the line in the deck's language; again within a few seconds (or while it is still being read): slower. */
  // Listening cards (deck option): the front stays hidden, the whole line is read aloud, and the text comes with a tap or the flip.
  const listenMode = !!card && !!dOpts.listen && canRead && !!lineToSay && !(nt && nt.id === MCQ_ID) && !drillP && !readOnce;
  const [textShown, setTextShown] = useState(false);
  useEffect(() => {
    if (!listenMode || showAnswer || hands || stopAsk) return; const t = setTimeout(() => { lastRead.current = Date.now(); stopSounds(); void speak(lineToSay, lang!, dOpts.readPace === "slow"); }, 300);
    return () => clearTimeout(t);
  }, [cardKey, listenMode, showAnswer, !!stopAsk]); // 2.1: also after a card that was flipped (it stayed silent then); 2.2: and not under the "Go on / Stop here" question
  // Dictation (1.16): some review cards of a language deck are read aloud with the text hidden, and you type what you hear.
  // Picked by the card and the day, so the same card stays a dictation if you undo it or come back to it.
  const dictation = useMemo(() => {
    if (!card || card.state !== "review" || practice || !lang || !canSpeak() || !lineToSay || lineToSay.length > 140 || listenMode || drillP || readOnce) return false;
    if (!nt || nt.id === MCQ_ID || /^yuzu-io/.test(nt.id) || note?.fields.some((f) => f.includes("data-yuzu-set") || f.includes("data-yuzu-if"))) return false;
    if (isGameType(nt.id) || payloads.some((p) => p.kind === "scene" || p.kind === "spot" || p.kind === "bench")) return false; // 2.1: a card that is played (tiles, pairs, a scene, a picture) is never taken over by dictation
    const mode = dictationMode(); if (mode === "off") return false; if (mode === "all") return true;
    let h = 0; for (const ch of card.id + store.isoToday()) h = (h * 31 + ch.charCodeAt(0)) | 0; return Math.abs(h) % 5 === 0;
  }, [card?.id, lineToSay, listenMode]);
  const typing = typingBase || dictation;
  const tipBox = boxKind ?? (typing && !showAnswer && !readOnce ? "typed" : null);
  const expected = dictation ? { shown: lineToSay, accept: [lineToSay] } : expectedBase;
  const answerText = expected?.shown ?? "";
  const verdict = typed && expected ? checkTyped(typed, expected) : null; const typedOk = verdict?.ok ?? null;
  const aiRight = typeof ai === "object" && ai.status === "ok" && ai.verdict === "right";
  /** 2.4: a typed answer the check marked wrong suggests Again (a near miss: Hard), and Space, Enter and the pad's A save that.
   *  They used to save Good whatever the mark said. The four buttons stay open, and "Check with AI" saying it counts lifts it. */
  const typedGrade: Rating | null = typing && showAnswer && !!typed && !!verdict && !verdict.ok && !aiRight ? (verdict.near ? 2 : 1) : null;
  const spaceGrade: Rating = typedGrade ?? playedGrade;
  /** Ask Claude Haiku (through Yuzu's Worker) whether the typed answer counts. Only when the button is tapped. */
  async function checkWithAi() {
    if (!card || !expected || !typed || ai === "busy") return;
    const ctl = new AbortController(); aiAbort.current?.abort(); aiAbort.current = ctl; setAi("busy");
    const q = dictation ? "(dictation: type the sentence you hear)" : plainField((rendered?.front ?? "").replace(/<style[\s\S]*?<\/style>/gi, " ")).slice(0, 600);
    const res = await askAi({ q, accept: [...new Set([expected.shown, ...expected.accept])].slice(0, 10), typed, lang: lang ?? "de" }, ctl.signal);
    if (ctl.signal.aborted) return; aiAbort.current = null; setAi(res); // a new card aborts the old check (see the reset above)
  }
  useEffect(() => {
    if (!dictation || showAnswer || hands || stopAsk) return; const t = setTimeout(() => { lastRead.current = Date.now(); stopSounds(); void speak(lineToSay, lang!, dOpts.readPace === "slow"); }, 300);
    return () => clearTimeout(t);
  }, [cardKey, dictation, showAnswer, !!stopAsk]);
  const hidden = (listenMode || dictation) && !showAnswer && !textShown;
  // A story's choice cards: what was said the first time is kept (and shown on the story map).
  useEffect(() => {
    if (!card || !mcq || picked === null || practice || !isStoryPath(card.source)) return; const o = mcq[picked]; if (!o) return;
    // 2.4: the pick that counts for the story is the latest one (each answer sets the story's flags again), so "You said" follows it; it used to keep the first for ever
    const was = store.settings.storySaid?.[card.nid]; if (was && was.t === plainField(o.text).slice(0, 160)) return;
    void store.saveSettings({ storySaid: { ...(store.settings.storySaid ?? {}), [card.nid]: { t: plainField(o.text).slice(0, 160), ok: !!o.correct, at: Date.now() } } });
  }, [picked]);
  // Entering a chapter of a story for the first time: its title fills the screen for a moment (tap to go on).
  const [chapter, setChapter] = useState<{ over: string; title: string; sub: string } | null>(null); const chaptersShown = useRef(new Set<string>());
  useEffect(() => {
    if (!card || practice || card.state !== "new" || !pref("yuzu-storyscreens", true) || !isStoryPath(card.source) || chaptersShown.current.has(card.source)) return;
    chaptersShown.current.add(card.source);
    for (const c of store.cards.values()) if (c.source === card.source && c.state !== "new") return; // already begun on another day
    const parts = card.source.split("::"); const last = parts[parts.length - 1]; const { title, sub } = chapterTitle(last);
    setChapter({ over: parts.length > 1 ? parts[parts.length - 2] : "", title, sub });
  }, [card?.id]);
  const [reward, setReward] = useState<{ over: string; title: string; sub: string; text: string; /** the deck that was completed (its colours) */ src?: string } | null>(null);
  // 2.2: with "Stop at the end of a chapter" asking, Space/Enter go on and Esc or S stop here (on the chapter's reward too, when both come together).
  const stopKeys = useRef<(e: KeyboardEvent) => void>(() => {});
  stopKeys.current = (e: KeyboardEvent) => {
    if (e.key === "Tab" || e.key.startsWith("Arrow") || e.key === "Shift" || e.key === "Control" || e.key === "Alt" || e.key === "Meta") return; /* moving between the two buttons */
    const onBtn = (e.target as HTMLElement | null)?.closest?.("[data-stop-ask] button");
    if ((e.key === " " || e.key === "Enter") && onBtn && e.isTrusted) { e.stopPropagation(); return; } /* the focused button is pressed by the browser */
    e.preventDefault(); e.stopPropagation();
    if (e.key === " " || e.key === "Enter") goOn(); else if (stopAsk && (e.key === "Escape" || e.key === "s" || e.key === "S")) stopHere(); else if (e.key === "Escape") setReward(null);
  };
  useEffect(() => { if (!reward && !stopAsk) return; const k = (e: KeyboardEvent) => stopKeys.current(e); window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true); }, [!!reward, !!stopAsk]);
  const tint = card && pref("yuzu-realmlook", true) ? tintOf(card.source) : null;
  /** 2.4: "Chapter complete" is drawn in the colours of the chapter that was completed (it took them from the card underneath, which is already the next one: usually a drill, so it lost them). */
  const rewardTint = reward?.src && pref("yuzu-realmlook", true) ? tintOf(reward.src) ?? tint : tint;
  useEffect(() => { if (!chapter || reward || stopAsk) return; const t = setTimeout(() => setChapter(null), 3200); const k = (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation(); setChapter(null); }; window.addEventListener("keydown", k, true); return () => { clearTimeout(t); window.removeEventListener("keydown", k, true); }; }, [chapter, reward, stopAsk]);
  function readLine() { if (!lineToSay || !lang) return; const slow = dOpts.readPace === "slow" || speaking() || Date.now() - lastRead.current < 6000; lastRead.current = Date.now(); stopSounds(); void speak(lineToSay, lang, slow); }
  // "Read on every flip": after the card's own sound, and never when the back already plays its own recording.
  useEffect(() => {
    if (!(showAnswer || readOnce) || readMode !== "auto" || !canRead || hands || !rendered || (readOnce && (stopAsk || reward || chapter))) return; let dead = false; // 2.4: a page that is read once is read too (not under a chapter card or the stop question)
    const back = rendered.back.slice(Math.max(0, rendered.back.search(/<hr[^>]*id=["']?answer/i)));
    if (store.settings.autoplay && /class="yz-sound[ "][^>]*data-src/.test(back)) return;
    const t = setTimeout(() => { void whenSoundsDone().then(() => { if (!dead) { lastRead.current = Date.now(); void speak(lineToSay, lang!, dOpts.readPace === "slow"); } }); }, 120);
    return () => { dead = true; clearTimeout(t); stopSpeaking(); };
  }, [showAnswer, card?.id, readOnce && !!(stopAsk || reward || chapter)]);
  useEffect(() => { // any key closes the word bubble (Escape only closes it); the key still does its job
    if (!bubble) return; const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); } setBubble(null); };
    const pad = (e: Event) => { const b = (e as CustomEvent<number>).detail; if (b !== 6 && b !== 7) setBubble(null); }; // 2.5: so does any controller button but the triggers, which walk on to the next word
    window.addEventListener("keydown", k, true); window.addEventListener("yuzu-pad", pad);
    return () => { window.removeEventListener("keydown", k, true); window.removeEventListener("yuzu-pad", pad); };
  }, [bubble]);
  function tapWord(e: React.MouseEvent) {
    const path = (e.nativeEvent.composedPath?.() ?? []) as Element[];
    if (path.some((el) => el && /^(A|BUTTON|INPUT|TEXTAREA|SELECT|SUMMARY|AUDIO|VIDEO|LABEL)$/.test(el.tagName ?? ""))) return; // a link or a sound button does its own thing
    const host = path.find((el) => el?.classList?.contains("card-host")); const root = host?.shadowRoot; if (!root || !card) return;
    const hit = wordAt(root, e.clientX, e.clientY); if (!hit) return;
    showWord(hit);
  }
  /** The meaning bubble for a word on the card: what this very card's own word list says first (2.5), then your word cards, then other cards' lists. */
  function showWord(hit: WordHit, ring = false) {
    if (!card) return;
    const here = note ? ownGloss(note.fields, hit.word, card.nid, card.source, hit.sentence) : [];
    const rest = store.meaningOf(hit.word, card.source, card.nid).filter((e) => !here.some((h) => h.meaning === e.meaning));
    const entries = [...here, ...rest];
    const top = entries[0]; const forms = (lang ?? "").startsWith("de") ? verbForms(top?.gloss ? { ...top, nid: "" } : top, hit.word, () => store.notes.values(), (id) => store.notes.get(id)) : null;
    const r = hit.range.getBoundingClientRect(); const W = Math.min(300, innerWidth - 16);
    const up = r.bottom + 150 > innerHeight;
    setBubble({ hit, entries, forms, x: Math.max(8, Math.min(innerWidth - W - 8, r.left + r.width / 2 - W / 2)), y: up ? r.top - 8 : r.bottom + 8, up, ...(ring ? { ring: { x: r.left, y: r.top, w: r.width, h: r.height } } : {}) });
  }
  // ---- 2.5: the controller's LB and triggers -------------------------------------------------------------------------------
  /** Hear it again: the drill's own loudspeaker, else the card's recording, else the line read aloud (again within a few seconds: slower). */
  function hearAgain() {
    if (!card) return;
    const drillSay = !showAnswer ? document.querySelector<HTMLElement>(".study .paper .game:not(.done) .yz-say") : null;
    if (drillSay) { drillSay.click(); return; }
    const sounds = cardSounds(document.querySelector(".study .paper .card-host")?.shadowRoot);
    if (sounds.length) { replaySounds(sounds); return; }
    if (canRead && lineToSay && (showAnswer || readOnce || ((listenMode || dictation) && !showAnswer))) { readLine(); return; }
    flash(showAnswer || readOnce ? "Nothing to hear on this card" : "The sound comes with the answer");
  }
  const padWord = useRef(-1);
  useEffect(() => { padWord.current = -1; }, [cardKey, showAnswer]);
  /** The next (or previous) word on the card that has a meaning, with its bubble. Where a tap would show a meaning: the answer side and a page that is read once. */
  function stepWord(dir: 1 | -1) {
    if (!card || !note) return;
    if (!(showAnswer || readOnce)) { flash("Word meanings come with the answer"); return; }
    if (!tapWords) { flash("Word meanings are off for this deck (Deck options)"); return; }
    const root = document.querySelector(".study .paper .card-host")?.shadowRoot; if (!root) return;
    const pairs = cardGloss(note.fields);
    const words = wordsWithMeaning(root, (w) => ownGlossFrom(pairs, w, card.nid, card.source).length > 0 || store.meaningOf(w, card.source, card.nid).length > 0);
    if (!words.length) { flash("No word on this card has a meaning in your cards yet"); return; }
    padWord.current = padWord.current < 0 || padWord.current >= words.length ? (dir > 0 ? 0 : words.length - 1) : (padWord.current + dir + words.length) % words.length;
    const hit = words[padWord.current];
    try { (hit.range.startContainer.parentElement as HTMLElement | null)?.scrollIntoView?.({ block: "nearest" }); } catch { /* not laid out */ }
    showWord(hit, true);
  }
  const padActs = useRef({ hearAgain, stepWord }); padActs.current = { hearAgain, stepWord };
  useEffect(() => {
    const h = (e: Event) => { const a = (e as CustomEvent<StudyAct>).detail; if (a === "hear") padActs.current.hearAgain(); else if (a === "word+") padActs.current.stepWord(1); else if (a === "word-") padActs.current.stepWord(-1); };
    window.addEventListener("yuzu-study-act", h); return () => window.removeEventListener("yuzu-study-act", h);
  }, []);
  const busy = useRef(false);
  /** What was typed in this showing's drill, with what was wanted (for the endings tracker; cleared with each new showing). */
  const drillTyped = useRef<{ typed: string; want: string }[]>([]);
  /** What was picked on this card, for the list of past cards. */
  const pickOf = (): Partial<Step> => { const o = mcq && picked !== null ? mcq[picked] : null; return o ? { pick: o.text.slice(0, 200), why: o.why?.slice(0, 600) || undefined, choice: choice || undefined } : {}; };
  async function answer(g: Rating) {
    answeredAt.current = performance.now();
    if (!card || busy.current) return;
    // 2.1: one grade per showing. A second key that lands before the next card is on screen (a bouncing pad button, a rolled
    // key) used to grade the same card again and skip the next one; and a page is not passed within a blink of appearing.
    if (lastAnswered.current.k === cardKey && Date.now() - lastAnswered.current.t < 1500) return;
    if (readOnce && Date.now() - shownAt.current < 350) return;
    lastAnswered.current = { k: cardKey, t: Date.now() };
    if (practice) { // nothing is saved: Again puts the card back 4 cards on, so the run ends when each was known once
      const view = snap(); push({ kind: "grade", cardId: card.id, view }); sfx.answer(g);
      setResults((r) => [...r, { id: card.id, g, ms: Date.now() - shownAt.current, ...pickOf() }]); setDoneCount((d) => d + 1);
      if (g === 1) setQueue((q) => { const at = Math.min(q.length, idx + 5); return [...q.slice(0, at), card, ...q.slice(at)]; });
      setIdx((i) => i + 1); buzz(g === 1 ? [30, 40, 30] : 12); return;
    }
    busy.current = true;
    if (typing && typed && expected && verdict && !verdict.ok && !aiRight) recordSlips(findSlips(typed, expected.shown), card.id); // the ending tracker (1.16)
    // 2.4: and what was typed in a drill (dictation, rewrite, a table's boxes): the tracker never saw those, although drills are where endings are typed most
    for (const d of drillTyped.current) recordSlips(findSlips(d.typed, d.want), card.id); drillTyped.current = [];
    const ms = Date.now() - shownAt.current;
    const before = store.reviewedToday().reviews; // not stats(): that walks the whole review log for a streak this throws away
    // A "surprise": forgotten although the scheduler was ≥90% sure you'd know it (a mature card). Confident errors are
    // the ones corrected best when looked at right away (the hypercorrection effect).
    const rNow = card.lastReview ? retrievability((Date.now() - card.lastReview) / DAY, card.stability) : 0;
    const sure = g === 1 && card.state === "review" && card.stability >= 21 && rNow >= 0.9;
    sfx.answer(g);
    const view = snap();
    // what was answered goes with the review (which wrong option, which steps of a case): the grade alone cannot show a mix-up
    const said = engRes ? engRes.log : mcq && picked !== null ? (mcqRight ? "" : "picked: ") + (mcq[picked]?.text ?? "").slice(0, 120) : typing && typed ? "typed: " + typed.slice(0, 120) : order || pairs ? (gameRes === null ? "" : gameRes ? "played right" : "played wrong") : "";
    answeredHere.current.add(card.id);
    try {
      await store.answer(card.id, g, ms, undefined, said ? { a: said } : undefined);
      if (engRes?.steps?.length) { const n = await store.sceneMisses(card.id, engRes.steps).catch(() => 0); if (n) flash(`${n} missed step${n > 1 ? "s" : ""} will come back as ${n > 1 ? "cards of their own" : "a card of its own"}`); }
    } finally { busy.current = false; }
    const save = store.settings.deckSave ?? {}; // the story's save file before this answer: undo puts it back (also the very first flag a story sets)
    if (note && note.fields.some((f) => f.includes("data-yuzu-set"))) { // the options' own flags count only for the option picked
      const fl = { ...flagsToSet(mcq ? note.fields.map((f, i) => (i === 1 ? "" : f)) : note.fields, played), ...(mcq && picked !== null ? mcq[picked]?.set ?? {} : {}) };
      if (Object.keys(fl).length) void store.setDeckFlags(card.source, fl); }
    const undoAct: Act = { kind: "grade", cardId: card.id, view, save, picked: mcq && picked !== null ? picked : undefined }; push(undoAct);
    if (before < store.settings.dailyGoal && before + 1 >= store.settings.dailyGoal) { setTimeout(() => sfx.goal(), 180); flash("Daily goal reached ★"); setEvents((e) => ({ ...e, goal: true })); }
    setResults((r) => [...r, { id: card.id, g, ms, sure, ...pickOf() }]);
    if (store.lastMatured === card.id) { flash("Matured ★ — next review 3+ weeks away"); setTimeout(() => sfx.goal(), 120); setEvents((e) => ({ ...e, matured: e.matured + 1 })); }
    setDoneCount((d) => d + 1);
    if (store.lastAnswer?.leech && store.lastAnswer.cardId === card.id) {
      const act = store.settings.leechAction ?? "claude"; const lapses = store.lastAnswer.lapses; setEvents((e) => ({ ...e, leeches: [...e.leeches, { lapses, act }] }));
      if (act === "ask") setLeech({ cardId: card.id, lapses });
      else if (act === "pause") { store.bulk([card.id], { suspended: true }); undoAct.unpause = true; flash(`Forgotten ${lapses} times — paused (Library → Leeches)`); }
      else flash(`Forgotten ${lapses} times — sent to Claude to rewrite`); // marked by the store
    }
    // A story's reward: the first time every line of a chapter (and then of its realm) has been started.
    if (card.state === "new" && pref("yuzu-storyscreens", true) && isStoryPath(card.source)) {
      // 2.1: only this deck's cards are looked at (it walked the whole collection after every new story line), and a card that was reset counts as not started
      const done = (deck: string) => { let any = false; for (const c of store.cardsIn(deck)) { if (c.suspended) continue; any = true; if (c.state === "new") return false; } return any; };
      const parent = card.source.split("::").slice(0, -1).join("::"); const raw = store.settings.deckOpts ?? {};
      if (done(card.source)) {
        const whole = parent && isStoryPath(parent) && done(parent);
        const deck = whole ? parent : card.source; const name = deck.split("::").pop() ?? deck; const { title, sub } = chapterTitle(name);
        setReward({ over: whole ? "Realm complete" : "Chapter complete", title, sub, text: raw[deck]?.reward ?? (whole ? raw[card.source]?.reward ?? "" : ""), src: card.source });
      }
    }
    // 2.2 "Stop at the end of a chapter" (deck option): the card that follows opens a story chapter not begun yet. Asked once
    // per chapter and session, before that card is played (it waits underneath).
    askStop(queue[idx + 1], card);
    setIdx((i) => i + 1);
    buzz(g === 1 ? [30, 40, 30] : g === 4 ? [8, 30, 8] : 12); // a pattern per rating (switch off in Settings)
  }
  // Undo, one session-wide list: whatever was done last (an answer, a pause, a flag, a delete, retiring a card, a bury)
  // is what ↶ / Ctrl+Z / gamepad X takes back. Each entry keeps the queue as it was (the same card objects, so it's
  // cheap) and where you were, so taking back an answer shows that card again and nothing graded after it is replayed.
  type Snap = { queue: Card[]; idx: number; done: number; results: typeof results };
  type Act = { kind: "grade" | "pause" | "flag" | "delete" | "master"; cardId: string; view?: Snap; flag?: number; unpause?: boolean; del?: typeof store.lastDeleted; master?: typeof store.lastMastered; save?: typeof store.settings.deckSave; picked?: number };
  const acts = useRef<Act[]>([]); const [, setActsRev] = useState(0);
  const snap = (): Snap => ({ queue, idx, done: doneCount, results });
  const push = (a: Act) => { acts.current = [...acts.current.slice(-19), a]; setActsRev((n) => n + 1); };
  const restore = (v?: Snap) => { if (!v) return; lastAnswered.current = { k: "", t: 0 }; setEnded(false); setStopAsk(null); setQueue(v.queue); setIdx(v.idx); setDoneCount(v.done); setResults(v.results); };
  // One press, one step back. A press while an undo is still saving, or within a moment of it (a double click, a key
  // that repeats), is dropped: queueing it took back the card before as well.
  const undoing = useRef(false); const undoneAt = useRef(0);
  async function undo() {
    if (undoing.current || busy.current || Date.now() - undoneAt.current < 450) return;
    undoing.current = true;
    try { await undoTop(); } finally { undoing.current = false; undoneAt.current = Date.now(); setActsRev((n) => n + 1); }
  }
  /** After undoing a picked card: show it again as it was answered (the pick and what it said), to read or choose again. */
  const reopen = useRef<{ id: string; picked: number } | null>(null);
  async function undoTop() {
    const a = acts.current[acts.current.length - 1];
    if (!a) { // nothing done in this session (e.g. just reopened after a reload): the store may still hold the last answer
      const id = store.canUndoLast(); let at = -1; if (id) for (let k = idx - 1; k >= 0; k--) if (queue[k].id === id) { at = k; break; } // its latest showing, not the first
      const prev = at >= 0 ? await store.undoLast() : null;
      if (!prev) { flash("Nothing to undo"); return; }
      setQueue((q) => q.slice(0, at + 1).concat(q.slice(idx).filter((c) => c.id !== prev.id))); setIdx(at); // nothing handled after it comes back
      setDoneCount((d) => Math.max(0, d - 1)); setResults((r) => r.slice(0, -1)); flash("Answer undone"); return;
    }
    acts.current = acts.current.slice(0, -1);
    if (a.kind === "grade" && practice) { restore(a.view); flash("Answer undone"); return; }
    if (a.kind === "grade") {
      if (store.canUndoLast() !== a.cardId) { flash("Too late to undo that answer"); return; }
      if (a.unpause) await store.setSuspended(a.cardId, false);
      await store.undoLast();
      if (a.save !== undefined && a.save !== store.settings.deckSave && JSON.stringify(a.save) !== JSON.stringify(store.settings.deckSave ?? {})) await store.saveSettings({ deckSave: a.save ?? {} }); // the story forgets that choice
      if (a.picked !== undefined) reopen.current = { id: a.cardId, picked: a.picked };
      restore(a.view); flash("Answer undone"); return;
    }
    if (a.kind === "pause") { await store.setSuspended(a.cardId, false); restore(a.view); flash("Unpaused"); return; }
    if (a.kind === "flag") { await store.setFlag(a.cardId, a.flag ?? 0); flash(a.flag ? "Star put back" : "Star removed"); return; }
    if (a.kind === "delete") { const n = await store.undoDelete(a.del); if (n) { restore(a.view); flash("Card restored"); } else flash("Nothing to undo"); return; } // its sibling cards come back too
    if (a.kind === "master") { const n = await store.undoMaster(a.master); if (n) { restore(a.view); flash("Brought back — no longer retired"); } else flash("Nothing to undo"); return; }
  }
  const canUndo = acts.current.length > 0 || !!store.canUndoLast();
  const flashT = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Star and quick tag (2.0.4): on the study screen itself, F and T. A star is the card's flag (Library › Starred).
  const [tagOpen, setTagOpen] = useState(false);
  const [tagText, setTagText] = useState("");
  const toggleStar = () => { if (!card) return; push({ kind: "flag", cardId: card.id, flag: card.flag }); void store.setFlag(card.id, card.flag ? 0 : 1); flash(card.flag ? "Star removed" : "Starred"); };
  const userTags = note ? note.tags.filter((t) => !t.startsWith("auto::")) : [];
  const recentTags = (): string[] => { try { const r = JSON.parse(localStorage.getItem("yuzu-recent-tags") || "[]"); return Array.isArray(r) ? r.filter((x) => typeof x === "string").slice(0, 8) : []; } catch { return []; } };
  const addTag = async (raw: string) => {
    const tag = raw.trim().replace(/\s+/g, "_").replace(/^#/, "").slice(0, 60); if (!tag || !note || tag.startsWith("auto::")) return;
    if (!userTags.includes(tag)) await store.updateNote(note.id, note.fields, [...userTags, tag]);
    try { localStorage.setItem("yuzu-recent-tags", JSON.stringify([tag, ...recentTags().filter((x) => x !== tag)].slice(0, 8))); } catch { /* private mode */ }
    setTagText(""); flash(`Tagged ${tag}`);
  };
  const dropTag = async (tag: string) => { if (note) { await store.updateNote(note.id, note.fields, userTags.filter((t) => t !== tag)); flash(`Removed ${tag}`); } };
  function flash(msg: string) { setToast(msg); clearTimeout(flashT.current); flashT.current = setTimeout(() => setToast(""), flashMs(msg)); } // a newer message gets its own full time
  /** 2.2 "Later" (key 0, the card menu, RB on a pad): this card goes to the end of the session as it is. Nothing is graded,
   *  logged or scheduled, so Undo still takes back the last real answer. */
  function later() {
    if (!card || plan === null || busy.current || reward || stopAsk) return;
    if (idx >= queue.length - 1) { flash("This is the last card of the session"); return; }
    const id = card.id;
    // The card that now comes up may open a chapter not begun yet: the same question as after an answer (Stop here leaves this card for next time too).
    const asked = askStop(queue[idx + 1], card);
    setQueue((q) => (idx >= q.length - 1 || q[idx]?.id !== id ? q : [...q.slice(0, idx), ...q.slice(idx + 1), q[idx]]));
    stopSounds(); stopSpeaking(); if (!asked) flash("Later: it comes back at the end");
  }
  /** 2.2 "Stop at the end of a chapter" (deck option): `next` is the card about to come up after `from`. When it opens a story
   *  chapter of which no line is begun, in a deck that is played in order, the question goes up (once per chapter and session)
   *  and that card waits underneath. Returns whether it was asked. */
  function askStop(next: Card | undefined, from: Card): boolean {
    const nx = next ? (store.cards.get(next.id) ?? next) : undefined;
    if (!nx || fixed || practice || nx.state !== "new" || nx.source === from.source || stopAsked.current.has(nx.source)) return false;
    if (store.optsFor(nx.source).opts.stopAtChapter !== true || store.playRoot(nx.source) === null || !isStoryPath(nx.source) || !chapterUnbegun(nx.source)) return false;
    stopAsked.current.add(nx.source); const parts = nx.source.split("::"); const { title, sub } = chapterTitle(parts[parts.length - 1] ?? "");
    setStopAsk({ src: nx.source, title, sub }); return true;
  }
  /** 2.2 "Stop at the end of a chapter": carry on into the next chapter… */
  function goOn() { setReward(null); setStopAsk(null); }
  /** …or end the session here: what is still ahead stays for next time (the next session opens on the new chapter). */
  function stopHere() {
    if (stopAsk) { chaptersShown.current.delete(stopAsk.src); /* its title screen comes when the chapter is really begun */ stopAsked.current.delete(stopAsk.src); /* and after an Undo the question is asked again */ }
    stopSounds(); stopSpeaking();
    setReward(null); setStopAsk(null); setChapter(null); setMenu(false); setEnded(true); setQueue((q) => q.slice(0, idx));
  }
  /** True when no line of this chapter deck has been started yet. */
  const chapterUnbegun = (src: string) => { for (const c of store.cardsIn(src)) if (c.state !== "new") return false; return true; };

  // Swipe to rate (← Again · ↓ Hard · → Good · ↑ Easy); a swipe on the question shows the answer. A label follows the
  // finger and the card flies off. Vertical swipes only count when the card isn't scrolling that way.
  const SW = 90;
  const dirOf = (d: { dx: number; dy: number }): Rating | null => {
    const ax = Math.abs(d.dx), ay = Math.abs(d.dy);
    if (ax >= ay) return d.dx <= -SW ? 1 : d.dx >= SW ? 3 : null;
    return d.dy >= SW * 0.9 ? 2 : d.dy <= -SW * 0.9 ? 4 : null;
  };
  const onTouchCancel = () => { setDrag(null); touch.current = null; }; // 2.1: a touch the system took over (a call, a gesture) left the card offset, and the next tap graded it
  const onTouchStart = (e: React.TouchEvent) => { if (drag) setDrag(null); const t = e.touches[0]; const el = e.currentTarget as HTMLElement; touch.current = { x: t.clientX, y: t.clientY, t: Date.now(), top: el.scrollTop <= 0, bottom: el.scrollTop + el.clientHeight >= el.scrollHeight - 2 } as any; };
  const onTouchMove = (e: React.TouchEvent) => {
    const t0 = touch.current as any; if (!t0 || !store.settings.swipe || busy.current || wheelOn.current) return;
    const p = e.touches[0]; const dx = p.clientX - t0.x, dy = p.clientY - t0.y;
    if (Math.hypot(dx, dy) < 14) return; // a tap or a small scroll
    const vertical = Math.abs(dy) > Math.abs(dx);
    if (vertical && !((dy > 0 && t0.top) || (dy < 0 && t0.bottom))) { if (drag) setDrag(null); return; } // the card is scrolling: leave it alone
    setDrag({ dx, dy: vertical ? dy : 0, x: p.clientX, y: p.clientY });
  };
  const onTouchEnd = () => {
    const d = drag; setDrag(null); touch.current = null;
    if (!d || !store.settings.swipe || readOnce) return;
    if (!showAnswer && duel && !ladderHide && Math.abs(d.dx) > 60 && Math.abs(d.dx) > Math.abs(d.dy)) { /* 2.5: not while the options are hidden (a blind pick would be graded) */ setPicked(d.dx > 0 ? 1 : 0); setShowAnswer(true); return; } // two options: the swipe picks a side
    if (!showAnswer) { if (Math.hypot(d.dx, d.dy) > 60) setShowAnswer(true); return; } // swiping the question flips it
    const g = dirOf(d); if (!g) return;
    setSwipes((n) => { const m = n + 1; try { localStorage.setItem("yuzu-swipes", String(m)); } catch { /* fine */ } return m; });
    setFlying(g); setTimeout(() => { setFlying(null); answer(g); }, 200);
  };
  const SWIPE_LABEL: Record<number, [string, string]> = { 1: ["Again", "var(--again)"], 2: ["Hard", "var(--hard)"], 3: ["Good", "var(--good)"], 4: ["Easy", "var(--easy)"] };
  const flyTo: Record<number, string> = { 1: "translate(-120%, 0) rotate(0deg)", 2: "translate(0, 110%)", 3: "translate(120%, 0)", 4: "translate(0, -110%)" };
  // 2.4: holding Good or Again used to do more than the button says (Good: and drop the note's other cards from today; Again: and
  // open "needs improving"), with nothing on screen to say so, while holding Hard or Easy only explains. A slow press or a
  // right-click was enough. Both are now plain items of the card menu, and all four buttons explain themselves when held.
  const goodAndRest = () => { if (!card) return; const nid = card.nid; void answer(3).then(() => { rested.current.add(nid); setQueue((q) => q.filter((c, i) => i <= idx || c.nid !== nid)); flash("Good. This note's other cards wait for another day"); }); };
  const againAndImprove = () => { if (!card) return; const c = card; void answer(1).then(() => setImproveFor(c.nid)); };
  const restAhead = !!card && queue.some((c, i) => i > idx && c.nid === card.nid);
  // Hold the paper: a word under the finger opens the word sheet; anywhere else, the card menu. In "System" hold mode the
  // phone's own text selection takes the gesture instead (Settings → Look and sound).
  const menuOpenedAt = useRef(0); // the finger that held the card open lifts over the backdrop: that click must not close the menu
  const wheelPref = (() => { try { return localStorage.getItem("yuzu-wheel") === "1"; } catch { return false; } })(); // Settings → Look and sound; off: a hold opens the card menu
  const holdPaper = useHold(holdMode === "system" ? null : (p) => {
    const root = (p.target as Element).closest?.(".card-host")?.shadowRoot; const hit = root ? wordAt(root, p.x, p.y) : null;
    if (hit) setWord(hit); else if (p.touch && wheelPref) { setDrag(null); wheelOn.current = true; setWheel({ x: p.x, y: p.y }); } else { menuOpenedAt.current = Date.now(); setMenu(true); }
  }, 550);
  // A finger held on the card (not on a word): the quick action wheel. A mouse hold or right-click gets the full menu.
  const [wheel, setWheelState] = useState<{ x: number; y: number } | null>(null); const wheelOn = useRef(false);
  const setWheel = (w: { x: number; y: number } | null) => { wheelOn.current = !!w; setWheelState(w); };
  const [improveFor, setImproveFor] = useState<string | null>(null);

  // 2.1: a new showing (see cardKey). First, cards that another device (or an earlier, reloaded session) has graded since this
  // session began and that are no longer due are passed over in one step; then everything that belonged to the last showing is
  // cleared here, while rendering, so the next card is first painted clean (front side, no pick, no result, nothing typed).
  if (keyShown !== cardKey) {
    const elsewhere = (q: Card) => { const c = store.cards.get(q.id); return !!c && c.state !== "new" && c.lastReview > startedAt.current && c.due > Date.now() && !answeredHere.current.has(c.id); };
    let j = idx; if (plan !== null && !practice) while (j < queue.length && elsewhere(queue[j])) j++;
    if (j !== idx) setIdx(j);
    else {
      const ro = card && reopen.current?.id === card.id ? reopen.current : null; // undone a picked card: it opens as it was answered
      setKeyShown(cardKey); setShowAnswer(!!ro); setPicked(ro ? ro.picked : null); setGameRes(null); setEngRes(null); setEngOff(false); setOptsShown(false); setGradeOpen(false); setAutoHold(!!ro);
      if (typedFor.current && typedFor.current !== card?.id) clearDraft("typed:" + typedFor.current); typedFor.current = card?.id ?? null;
      setInfo(false); setTyped(card && !ro ? typedDraft(card) : ""); setAi("idle"); setHint(false); setHookOpen(false); setHookText(card ? store.hookFor(card.nid) : ""); setTextShown(false); setTagOpen(false); setTagText("");
    }
  }
  const rewardEl = reward && (<div className="chapter-card reward-card" data-testid="reward-card" role="dialog" aria-label={reward.over} style={rewardTint ? { background: rewardTint.bg, color: rewardTint.fg, ["--ch-accent" as any]: rewardTint.accent } : undefined}>
        <div className="ch-over">{reward.over}</div>
        <div className="ch-name">{reward.title}</div>
        {reward.sub && <div className="ch-under">{reward.sub}</div>}
        <div className="ch-rule" aria-hidden="true" />
        {reward.text && <p className="ch-text">{reward.text}</p>}
        <div className="ch-btns" data-stop-ask={stopAsk ? "" : undefined}><button className="btn primary" autoFocus onClick={goOn}>Go on</button>{stopAsk && <button className="btn" data-testid="stop-here" onClick={stopHere}>Stop here</button>}</div>
      </div>);
  // 2.2: the question by itself (the chapter's reward came earlier, or the story shows none): the chapter that would begin, and the two ways on
  const stopEl = stopAsk && !reward && (<div className="chapter-card reward-card stop-card" data-testid="stop-card" data-stop-ask="" role="dialog" aria-label="Before the next chapter" style={tint ? { background: tint.bg, color: tint.fg, ["--ch-accent" as any]: tint.accent } : undefined}>
        <div className="ch-over">Before the next chapter</div>
        <div className="ch-name">{stopAsk.title}</div>
        {stopAsk.sub && <div className="ch-under">{stopAsk.sub}</div>}
        <div className="ch-rule" aria-hidden="true" />
        <p className="ch-text">Go on into this chapter, or stop here and begin it next time.</p>
        <div className="ch-btns"><button className="btn primary" autoFocus data-testid="go-on" onClick={goOn}>Go on</button><button className="btn" data-testid="stop-here" onClick={stopHere}>Stop here</button></div>
      </div>);
  if (plan === null) {
    const mins = (n: number) => Math.max(1, Math.round((n * secs) / 60));
    const all = fullQueue.length; const byMin = (m: number) => Math.min(all, Math.max(5, Math.round((m * 60) / secs)));
    // Only choices that differ: no slider past the whole queue, no minute button that already means "all", no card count twice.
    const maxMin = Math.min(180, Math.ceil(mins(all) / 5) * 5); const sliding = maxMin > 10; const val = Math.min(planMin, maxMin);
    const minuteOpts = [10, 25].filter((m, i, a) => byMin(m) < all && (i === 0 || byMin(m) !== byMin(a[i - 1])));
    const options = [25, 50].filter((n) => n < all && !minuteOpts.some((m) => byMin(m) === n)).concat(sliding ? [all] : []); // without the slider, Start is "all"
    return (
      <div className="study">
        <div className="study-top"><button className="icon-btn" onClick={onExit} aria-label="Close"><IconClose /></button><div className="grow" /></div>
        <div className="study-body">
          <div className="done" style={{ paddingTop: 30 }}>
            <div className="big">{fullQueue.length}</div>
            <div>cards ready · about {mins(fullQueue.length)} min</div>
            <p className="muted small">Based on your usual {secs}s per card. Pick how much to do now:</p>
            <div style={{ textAlign: "left", marginTop: 12 }}>
              {sliding && <Slider label="Session length" value={val} min={5} max={maxMin} step={5} format={(v) => `${v} min`} onChange={setPlanMin} below={(v) => <div className="small muted">{byMin(v).toLocaleString()} cards</div>} />}
              <button className="btn primary block" autoFocus onClick={() => { if (sliding) { try { localStorage.setItem("yuzu-plan-min", String(val)); } catch { /* fine */ } } const n = sliding ? byMin(val) : all; askedLen.current = n < all; setPlan(n); setQueue(fullQueue.slice(0, n)); }}>Start · {(sliding ? byMin(val) : all).toLocaleString()} {(sliding ? byMin(val) : all) === 1 ? "card" : "cards"}</button>
            </div>
            <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
              {minuteOpts.map((m) => <button key={m} className="btn block" onClick={() => { const n = byMin(m); askedLen.current = n < all; setPlan(n); setQueue(fullQueue.slice(0, n)); }}>{m} minutes <span className="muted small">· {byMin(m)} cards</span></button>)}
              {options.map((n) => <button key={n} className="btn block" onClick={() => { askedLen.current = n < all; setPlan(n); setQueue(fullQueue.slice(0, n)); }}>{n === fullQueue.length ? `All ${n.toLocaleString()} cards` : `${n} cards`} <span className="muted small">· {mins(n)} min</span></button>)}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!card) {
    const ahead = fixed ? [] : store.learningAhead(path, Date.now(), view);
    const left = fixed ? 0 : store.queueSize(path, view, only);
    const missed = [...new Set(results.filter((r) => r.g === 1).map((r) => r.id))].map((id) => store.cards.get(id)!).filter(Boolean);
    const surprises = [...new Set(results.filter((r) => r.sure).map((r) => r.id))].map((id) => store.cards.get(id)!).filter(Boolean);
    const missedPlain = missed.filter((c) => !surprises.some((x) => x.id === c.id)); // each card listed once
    // 2.4: a page that is read once is passed, not recalled: it stays out of "% recalled" and of the Again/Hard/Good/Easy bar (it counted as a Good)
    const isPage = (r: Step) => { const c = store.cards.get(r.id); return !practice && !!c && !!store.notes.get(c.nid)?.read; };
    const answers = results.filter((r) => !isPage(r)); const pages = results.length - answers.length;
    const graded = answers.filter((r) => store.cards.get(r.id)); const ok = answers.filter((r) => r.g > 1).length;
    const mins = Math.max(1, Math.round((Date.now() - startedAt.current) / 60000));
    const slow = [...graded].sort((a, b) => b.ms - a.ms).slice(0, 3).filter((r) => r.ms > 15000);
    // The end of a session at a glance: how the answers fell, and what tomorrow already holds.
    const tally = [1, 2, 3, 4].map((g) => answers.filter((r) => r.g === g).length);
    const tomorrow = (() => { if (practice) return 0; const a = store.dayStart(Date.now()) + 86400000, b = a + 86400000; let n = 0; for (const c of store.cards.values()) if (!c.suspended && c.state !== "new" && c.due >= a && c.due < b) n++; return n; })();
    return (
      <div className="study">
        <div className="study-top"><button className="icon-btn" onClick={onExit} aria-label="Close"><IconClose /></button><div className="grow" />{acts.current.length > 0 && <button className="icon-btn" onClick={undo} aria-label="Undo" title="Undo (Ctrl+Z)"><IconUndo /></button>}</div>
        <div className="study-body">
          <div className="done">
            <Art k={answers.length >= 5 && ok / answers.length >= 0.9 ? "trophy" : "star"} size={56} block />
            <div className="big">{doneCount}</div>
            <div>{doneCount === 1 ? "card" : "cards"} in {mins} min{answers.length ? ` · ${Math.round((ok / answers.length) * 100)}% recalled` : ""}{pages ? ` · ${pages} page${pages === 1 ? "" : "s"} read` : ""}</div>
            {answers.length > 1 && <div className="end-tally" data-testid="end-tally" role="img" aria-label={`Again ${tally[0]}, Hard ${tally[1]}, Good ${tally[2]}, Easy ${tally[3]}`}>
              <div className="end-bar">{tally.map((n, i) => n > 0 && <i key={i} style={{ flexGrow: n, background: ["var(--again)", "var(--hard)", "var(--good)", "var(--easy)"][i] }} />)}</div>
              <div className="end-keys small muted">{["Again", "Hard", "Good", "Easy"].map((l, i) => tally[i] > 0 && <span key={l}><b className="num">{tally[i]}</b> {l}</span>)}</div>
            </div>}
            {tomorrow > 0 && <p className="small muted" data-testid="end-tomorrow" style={{ margin: "8px 0 0" }}>Tomorrow: {tomorrow.toLocaleString()} card{tomorrow === 1 ? "" : "s"} come back.</p>}
            {practice && <p className="small muted" data-testid="practice-done" style={{ margin: "8px 0 0" }}>Practice: nothing was rescheduled and no review was saved. {[...new Set(results.filter((r) => r.g === 1).map((r) => r.id))].length ? `${[...new Set(results.filter((r) => r.g === 1).map((r) => r.id))].length} needed a second go.` : "Every card known."}</p>}
            {acts.current.length > 0 && <p className="small" style={{ margin: "8px 0 0" }}><button className="btn" onClick={undo}><IconUndo /> {{ grade: "Undo the last answer", pause: "Undo the pause", flag: "Undo the star", delete: "Undo the delete", master: "Undo retiring it" }[acts.current[acts.current.length - 1].kind]}</button></p>}
            <p className="small muted tip">{TIPS[(doneCount + new Date().getDate()) % TIPS.length]}</p>
            {surprises.length > 0 && (
              <div className="card-box surprise" style={{ textAlign: "left", marginTop: 18 }} data-hint="Confident errors|Cards the scheduler was ≥90% sure you knew. Errors you were sure about are the ones you correct best — if you look again now (the hypercorrection effect).">
                <b>You were sure — but {surprises.length === 1 ? "this one" : `these ${surprises.length}`} slipped</b>
                <div className="small muted" style={{ margin: "4px 0 10px" }}>Mature cards you'd normally know. A second look now fixes them best.</div>
                {surprises.slice(0, 5).map((c) => { const n = store.noteFor(c); return <div key={c.id} className="small" style={{ padding: "4px 0", borderTop: "1px solid var(--line-soft)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{n ? noteTitle(n, store.notetypeFor(n)) : ""}</div>; })}
                <div className="row" style={{ gap: 8, marginTop: 10 }}>
                  <button className="btn primary grow" onClick={() => { setQueue(surprises); setIdx(0); setPlan(surprises.length); setResults([]); setDoneCount(0); setEvents({ goal: false, matured: 0, leeches: [] }); startedAt.current = Date.now(); }}>Look again now</button>
                  <button className="btn grow" onClick={async () => { await store.markImprove([...new Set(surprises.map((c) => c.nid))], ["unclear"], "I was sure but got it wrong — add a short 'why' and a contrast with what I confused it with."); flash("Sent to Cards to improve"); }}>Ask Claude why</button>
                </div>
              </div>
            )}
            {missedPlain.length > 0 && (
              <div className="card-box" style={{ textAlign: "left", marginTop: 18 }}>
                <b>{missedPlain.length} {surprises.length ? "more " : ""}missed</b>
                <div className="small muted" style={{ margin: "4px 0 10px" }}>Going through them once more now, while they are fresh, is the cheapest review you will ever do.</div>
                {missedPlain.slice(0, 5).map((c) => { const n = store.noteFor(c); return <div key={c.id} className="small" style={{ padding: "4px 0", borderTop: "1px solid var(--line-soft)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{n ? noteTitle(n) : ""}</div>; })}
                <button className="btn primary block" style={{ marginTop: 10 }} onClick={() => { setQueue(missed); setIdx(0); setPlan(missed.length); setResults([]); setDoneCount(0); setEvents({ goal: false, matured: 0, leeches: [] }); startedAt.current = Date.now(); }}>Redo the missed ones</button>
              </div>
            )}
            {slow.length > 0 && <p className="muted small">Slowest: {slow.map((r) => `${Math.round(r.ms / 1000)} s`).join(", ")} — correct but slow is a card worth reading twice.</p>}
            {!store.loaded && <p className="muted small" data-testid="still-loading">The rest of your library is still loading. More cards follow in a moment.</p>}
            {store.loaded && left > 0 && <p className="muted small">{left.toLocaleString()} more ready. <button className="btn" style={{ marginLeft: 6 }} data-pad-first="" data-testid="keep-going" onClick={() => { askedLen.current = false; setEnded(false); setQueue(store.queue(path, Date.now(), view, only)); setIdx(0); setPlan(left); setResults([]); setDoneCount(0); setEvents({ goal: false, matured: 0, leeches: [] }); startedAt.current = Date.now(); }}>Keep going</button></p>}
            {left === 0 && !fixed && only !== "due" && !store.newUnlimited() && store.newWaiting(path, view) && <p className="muted small">More new cards are waiting. <button className="btn primary" style={{ marginLeft: 6 }} data-pad-first="" data-testid="keep-going-study" onClick={() => { askedLen.current = false; setEnded(false); store.keepGoing(); const q = store.queue(path, Date.now(), view, only); setQueue(q); setIdx(0); setPlan(q.length); setResults([]); setDoneCount(0); setEvents({ goal: false, matured: 0, leeches: [] }); startedAt.current = Date.now(); }}>Keep going</button></p>}
            {ahead.length > 0 && <p className="muted small">{ahead.length} learning card{ahead.length > 1 ? "s" : ""} will come back later today.</p>}
            {(events.goal || events.matured > 0 || events.leeches.length > 0) && (
              <div className="session-events small">
                {events.goal && <div>★ Daily goal reached</div>}
                {events.matured > 0 && <div>★ {events.matured} card{events.matured > 1 ? "s" : ""} matured — next review 3+ weeks away</div>}
                {(() => { const sent = events.leeches.filter((l) => l.act === "claude").length, paused = events.leeches.filter((l) => l.act === "pause").length, asked = events.leeches.length - sent - paused; return <>
                  {sent > 0 && <div>{sent} card{sent > 1 ? "s" : ""} sent to Claude to rewrite (forgotten {events.leeches.filter((l) => l.act === "claude").map((l) => l.lapses).join(", ")} times)</div>}
                  {paused > 0 && <div>{paused} card{paused > 1 ? "s" : ""} kept slipping and {paused > 1 ? "were" : "was"} paused (Library → Leeches)</div>}
                  {asked > 0 && <div>{asked} card{asked > 1 ? "s" : ""} kept slipping (marked for a look)</div>}
                </>; })()}
              </div>
            )}
            <button className="btn primary" onClick={onExit} style={{ marginTop: 16 }} data-pad-first={left > 0 || (left === 0 && !fixed && only !== "due" && !store.newUnlimited() && store.newWaiting(path, view)) ? undefined : ""}>Done</button>
          </div>
        </div>
        {rewardEl}
        {improveFor && <ImproveSheet nids={[improveFor]} onClose={() => setImproveFor(null)} />}
        {toast && <div className="toast" role="status">{toast}</div>}
      </div>
    );
  }

  return (
    <div className={"study" + (tint ? " realm" : "") + (histOn ? " with-hist" : "")} data-input={inputMode} style={tint ? ({ "--realm-bg": tint.bg, "--realm-fg": tint.fg, "--realm-accent": tint.accent } as React.CSSProperties) : undefined}>
      {histOn && <History steps={results} dark={dark} onHide={() => setHistPref(false)} />}
      {histSheet && !wide && <Sheet title={`This session · ${results.length} card${results.length === 1 ? "" : "s"}`} onClose={() => setHistSheet(false)} testId="history-sheet-wrap"><History steps={results} dark={dark} onHide={() => setHistSheet(false)} inSheet /></Sheet>}
      {wide && !histOn && <button className="hist-show" onClick={() => setHistPref(true)} title="Show the cards of this session">Past cards</button>}
      <h1 className="sr-only">Studying {title ?? card.source.split("::").slice(-2).join(" › ")}, {flowing ? `${doneCount} done` : `${total - idx} left`}</h1>
      <div className="sr-only" aria-live="polite" data-testid="study-live">{showAnswer ? (played !== null ? (engRes ? `Finished. ${GRADE_NAME[earned]} is suggested. ` : played ? "Correct. Good is suggested. " : "Not quite. Again is suggested. ") : "") + "Answer shown" : ""}</div>
      <div className="study-top">
        <button className="icon-btn" onClick={onExit} aria-label="Close"><IconClose /></button>
        {flowing ? <><div className="progress" data-testid="deck-progress" title={deckDone ? `${deckDone.name}: ${deckDone.begun.toLocaleString()} of ${deckDone.total.toLocaleString()} cards begun` : undefined}><i style={{ width: `${deckDone ? (deckDone.begun / Math.max(1, deckDone.total)) * 100 : 0}%` }} /></div>
        <span className="small muted num" style={{ minWidth: 64, textAlign: "right" }} data-testid="done-count" title="Cards done in this session. A deck played in order goes on until you stop; the bar is this deck's own cards begun.">{doneCount.toLocaleString()} done</span></>
        : <><div className="progress"><i style={{ width: `${total ? (idx / total) * 100 : 0}%` }} /></div>
        <span className="small muted num" style={{ minWidth: 64, textAlign: "right" }} title="cards left · minutes left">{total - idx} left · {Math.max(1, Math.round(((total - idx) * secs) / 60))}m</span></>}
        {practice && <span className="chip practice-chip small" title="Answers here don't change when cards come back" data-testid="practice-chip">practice</span>}
        {grew && <span className="left-grew small" key={grew.at} title="Cards you just missed come back after their short step">+{grew.n} missed card{grew.n > 1 ? "s" : ""} back</span>}
        <button className="icon-btn" onClick={undo} aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!canUndo}><IconUndo /></button>
        <button className={"icon-btn" + (menu ? " on" : "")} onClick={() => setMenu(!menu)} aria-label="More"><IconMore /></button>
      </div>
      {improveOpen && <ImproveSheet nids={[card.nid]} onClose={() => setImproveOpen(false)} />}
      {bubble?.ring && <div className="word-ring" data-testid="word-ring" aria-hidden="true" style={{ left: bubble.ring.x - 3, top: bubble.ring.y - 2, width: bubble.ring.w + 6, height: bubble.ring.h + 4 }} />}
      {bubble && (() => { const top = bubble.entries[0]; const sl = (lang ?? "de").slice(0, 2); return (
        <div className={"word-bubble" + (bubble.up ? " up" : "")} style={{ left: bubble.x, top: bubble.y, width: Math.min(300, innerWidth - 16) }} aria-live="polite" data-testid="word-bubble" onClick={(e) => e.stopPropagation()}>
          {top ? <>
            <div className="wb-word">{top.word}</div>
            <div className="wb-meaning">{top.meaning}</div>
            {!!bubble.forms?.forms.length && <div className="wb-forms small" data-testid="wb-forms">{bubble.forms.forms.join(" · ")}</div>}
            <div className="wb-from small muted">{top.here ? "from this card's word list" : top.deck.split("::").slice(-2).join(" › ")}{bubble.entries.length > 1 ? ` · ${bubble.entries.length - 1} more in your cards` : ""}</div>
          </> : <div className="wb-none">“{bubble.hit.word}” has no meaning in your cards yet</div>}
          <div className="wb-acts">
            <button className="btn" onClick={() => { window.open(`https://translate.google.com/?sl=${sl}&tl=en&text=${encodeURIComponent(bubble.hit.word)}&op=translate`, "_blank", "noopener"); setBubble(null); }}>Translate</button>
            {bubble.forms && <button className="btn" onClick={() => { window.open(`https://de.wiktionary.org/wiki/Flexion:${encodeURIComponent(bubble.forms!.inf)}`, "_blank", "noopener"); setBubble(null); }}>All forms</button>}
            <button className="btn" onClick={() => { setWord(bubble.hit); setBubble(null); }}>More…</button>
          </div>
        </div>); })()}
      {rewardEl}
      {stopEl}
      {chapter && !reward && !stopAsk && <div className="chapter-card" data-testid="chapter-card" role="status" onClick={() => setChapter(null)} style={tint ? { background: tint.bg, color: tint.fg, ["--ch-accent" as any]: tint.accent } : undefined}>
        {chapter.over && <div className="ch-over">{chapter.over}</div>}
        <div className="ch-name">{chapter.title}</div>
        {chapter.sub && <div className="ch-under">{chapter.sub}</div>}
        <div className="ch-rule" aria-hidden="true" />
      </div>}
      {wheel && card && <Wheel at={wheel} onClose={() => setWheel(null)} items={[
        { key: "flag", label: card.flag ? "Unstar" : "Star", icon: <IconStar />, run: toggleStar },
        { key: "info", label: "Info, edit", icon: <IconInfo />, run: () => setInfo(true) },
        { key: "hook", label: hookText ? "My hook" : "Add hook", icon: <IconEdit />, run: () => { setShowAnswer(true); setHookOpen(true); } },
        { key: "more", label: "More", icon: <IconMore />, run: () => setMenu(true) },
        { key: "pause", label: "Pause", icon: <IconPause />, danger: true, run: async () => { const view = snap(); await store.setSuspended(card.id, true); push({ kind: "pause", cardId: card.id, view }); flash("Paused — ↶ to undo"); setIdx((i) => i + 1); } },
        { key: "improve", label: "Improve", icon: <IconEdit />, run: () => setImproveOpen(true) },
      ]} />}
      {word && <WordSheet hit={word} deckPath={card.source} noteId={card.nid} onClose={() => setWord(null)} onSearch={onSearch} onMenu={() => setMenu(true)} />}
      {menu && (<>
        <div style={{ position: "fixed", inset: 0, zIndex: 34 }} onClick={() => { if (Date.now() - menuOpenedAt.current > 450) setMenu(false); }} />
        <div className="menu" style={menuAt ? { position: "fixed", right: "auto", left: Math.max(8, Math.min(menuAt.x, innerWidth - 380)), top: Math.max(8, Math.min(menuAt.y, innerHeight - 440)) } : undefined} role="menu" aria-label="Card menu" ref={menuRef} onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End" && e.key !== "Tab") return;
          const items = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not([disabled])")]; if (!items.length) return;
          e.preventDefault(); const i = items.indexOf(document.activeElement as HTMLElement); const n = items.length;
          const next = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey) ? (i - 1 + n) % n : (i + 1) % n;
          items[next].focus();
        }}>
          <button role="menuitem" onClick={() => { setMenu(false); setInfo(true); }}><IconInfo /> Card info and edit</button>
          {idx < queue.length - 1 && <button role="menuitem" data-testid="menu-later" onClick={() => { setMenu(false); later(); }}><IconChevron /> Later: to the end of the session (0)</button>}
          {!showAnswer && !readOnce && (drillP || engine || order || pairs) && <button role="menuitem" data-testid="menu-skip" onClick={() => { setMenu(false); setShowAnswer(true); }}><IconChevron /> {(engine && engineGraded) || drillP ? "Skip to the answer (counts as Again)" : "Show the answer without playing"}</button>}
          {(showAnswer || readOnce) && lineToSay && canRead && <button role="menuitem" data-testid="menu-read" onClick={() => { setMenu(false); readLine(); }}><IconSound size={18} /> Read {readOnce ? "this page" : "the line"} aloud (L)</button>}
          {showAnswer && !readOnce && restAhead && <button role="menuitem" data-testid="menu-good-rest" onClick={() => { setMenu(false); goodAndRest(); }}><IconChevron /> Good, and this note's other cards wait for another day</button>}
          {showAnswer && !readOnce && <button role="menuitem" data-testid="menu-again-improve" onClick={() => { setMenu(false); againAndImprove(); }}><IconEdit /> Again, and say what is wrong with this card</button>}
          {!wide && results.length > 0 && <button role="menuitem" onClick={() => { setMenu(false); setHistSheet(true); }} data-testid="menu-history"><IconInfo /> Cards this session ({results.length})</button>}
          {ladderCard && <button role="menuitem" data-testid="menu-opts" onClick={() => { setMenu(false); void store.setOptsShown(card.id, !optsPinned); if (!optsPinned) setOptsShown(true); flash(optsPinned ? "This card hides its options again once you know it" : "This card always shows its options now"); }}><IconInfo /> {optsPinned ? "Hide this card's options again once I know it" : "Always show the options on this card"}</button>}
          {voiceSupported() && <button role="menuitem" onClick={() => { setMenu(false); setHands((h) => !h); flash(hands ? "Hands-free off" : "Hands-free on — say again, hard, good or easy"); }}>{hands ? "Stop hands-free" : "Hands-free (read aloud, answer by voice)"}</button>}
          <button role="menuitem" onClick={() => { setMenu(false); setDrawing((d) => !d); }}><IconEdit /> {drawing ? "Stop drawing" : "Draw on the card"}</button>
          <button role="menuitem" onClick={() => { setMenu(false); setShowAnswer(true); setHookOpen(true); }}><IconEdit /> {hookText ? "Edit my hook" : "Add my hook"}</button>
          <button role="menuitem" onClick={() => { setMenu(false); toggleStar(); }}><IconStar /> {card.flag ? "Remove the star (F)" : "Star this card (F)"}</button>
          <button role="menuitem" onClick={() => { setMenu(false); setTagOpen(true); }}><IconTag /> Tag this card (T)</button>
          <button role="menuitem" onClick={() => { setMenu(false); setImproveOpen(true); }}><IconEdit /> {store.improveFor(card.nid) ? "Marked to improve — change" : "Needs improving…"}</button>
          <button role="menuitem" className="danger" onClick={async () => { setMenu(false); const view = snap(); await store.setSuspended(card.id, true); push({ kind: "pause", cardId: card.id, view }); flash("Paused — ↶ to undo"); setIdx((i) => i + 1); }}><IconPause /> Pause this card</button>
          <button role="menuitem" onClick={async () => { setMenu(false); if (!(await confirmSheet({ title: "Retire this card as mastered?", sub: "It is deleted and kept in the Mastered log (Progress).", yes: "I’ve mastered it", danger: false }))) return; const view = snap(); await store.masterCards([card.id], "you"); push({ kind: "master", cardId: card.id, view, master: store.lastMastered }); setQueue((q) => q.filter((c, i) => i <= idx || c.id !== card.id)); flash("Retired as mastered — ↶ to undo"); setIdx((i) => i + 1); }}><IconFlag /> I've mastered this</button>
          <button role="menuitem" className="danger" onClick={async () => { setMenu(false); const sibs = store.cardsOfNote(card.nid).length; if (!(await confirmSheet({ title: sibs > 1 ? `Delete this note and its ${sibs} cards?` : "Delete this card?", sub: "Review history goes too. You can undo right after.", yes: "Delete" }))) return; const view = snap(); await store.deleteNotes([card.nid]); push({ kind: "delete", cardId: card.id, view, del: store.lastDeleted }); setQueue((q) => q.filter((c, i) => i <= idx || c.nid !== card.nid)); flash("Deleted — ↶ to undo"); setIdx((i) => i + 1); }}><IconClose /> Delete this card</button>
        </div>
      </>)}
      {saveError && <div className="save-warn" role="alert" data-testid="save-warn">Your answers are not being saved ({saveError}). Stop here, then Settings › Back up now.</div>}
      <div className="study-meta">
        <span className="where">{title ?? card.source.split("::").slice(-2).join(" › ")}</span>
        <button className={"btn meta-btn star-btn" + (card.flag ? " on" : "")} data-testid="star" aria-pressed={!!card.flag} aria-label={card.flag ? "Starred. Remove the star" : "Star this card"} title={card.flag ? "Starred: press to remove (F). Starred cards are under Library › Starred" : "Star this card (F)"} onClick={toggleStar}><IconStar size={18} /></button>
        <button className={"btn meta-btn tag-btn" + (tagOpen ? " on" : "")} data-testid="quick-tag" aria-expanded={tagOpen} aria-label={userTags.length ? `Tags: ${userTags.join(", ")}. Add or remove` : "Tag this card"} title="Tag this card (T)" onClick={() => setTagOpen((o) => !o)}><IconTag size={18} />{userTags.length > 0 && <span className="num small">{userTags.length}</span>}</button>
        {stat && stat.seen > 0 && <span className="chip run-chip small num" data-testid="run-chip" title={`Right answers in a row in this deck. Best run: ${stat.best}. ${stat.right} of ${stat.seen} right so far.`}>run {stat.run} · best {stat.best}</span>}
        {store.loaded && lineInfo?.showNo && <span className="line-no small muted num" title="This line's place in its deck" data-testid="line-no">line {lineInfo.n.toLocaleString()} of {lineInfo.total.toLocaleString()}</span>}
        {store.loaded && lineInfo?.showNo && levelBar && <span className="level-bar" data-testid="level-bar" role="img" aria-label={levelBar.label} title={levelBar.label}>
          <span className="lv-track" aria-hidden="true">{levelBar.parts.map((p) => <span key={p.level} className={"lv" + (p.current ? " cur" : "")} style={{ flexGrow: Math.max(p.share, 0.04) }}><i style={{ width: `${Math.round(p.done * 100)}%` }} /></span>)}</span>
          <b className="lv-name small num" aria-hidden="true">{levelBar.level}</b>
        </span>}
        {(showAnswer || readOnce) && canRead && lineToSay && <button className="btn read-line" onClick={readLine} aria-label="Read the line aloud" title="Read the line aloud (L). Again: slower"><IconSound size={18} /> Read</button>}
      </div>
      {tagOpen && note && <div className="quick-tags" data-testid="quick-tags" role="group" aria-label="Tags of this card">
        {userTags.map((t) => <button key={t} className="chip" onClick={() => void dropTag(t)} aria-label={`Remove tag ${t}`} title="Remove this tag">{t} ×</button>)}
        <input className="qt-input" autoFocus value={tagText} placeholder={userTags.length ? "Add a tag" : "Tag, then Enter"} aria-label="New tag"
          onChange={(e) => setTagText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (tagText.trim()) void addTag(tagText); else setTagOpen(false); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setTagOpen(false); } }} />
        {recentTags().filter((t) => !userTags.includes(t)).slice(0, 5).map((t) => <button key={"r" + t} className="chip orange" onClick={() => void addTag(t)} title="Add this tag">+ {t}</button>)}
        <button className="btn" onClick={() => setTagOpen(false)}>Done</button>
      </div>}
      {drawing && <Whiteboard key={card.id} target={bodyRef.current} onClose={() => setDrawing(false)} />}
      <div ref={bodyRef} className={"study-body" + (flying ? " fly-off" : "")} data-hold-mode={holdMode} data-nid={card.nid} data-listen={hidden ? "" : undefined} {...holdPaper.bind} onContextMenu={(e) => { if ((e.nativeEvent as PointerEvent).pointerType === "touch") return; e.preventDefault(); /* 2.8: a right click on a word opens that word, as a hold with a finger does (it always opened the card menu) */ if (holdMode !== "system" && (e.clientX || e.clientY)) { const root = (e.target as Element).closest?.(".card-host")?.shadowRoot; const hit = root ? wordAt(root, e.clientX, e.clientY) : null; if (hit) { setWord(hit); return; } } setMenuAt(e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : null); setMenu(true); }} onClick={(e) => { if (holdPaper.wasHeld()) return; if (bubble) { setBubble(null); return; } if (!showAnswer && !readOnce) { setShowAnswer(true); return; } if (tapWords) tapWord(e); }} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchCancel}
        style={flying ? { transform: flyTo[flying] } : { transform: drag ? `translate(${drag.dx * 0.45}px, ${drag.dy * 0.35}px)` : undefined, transition: drag ? "none" : "transform .15s" }}>
        {drag && showAnswer && (() => { const g = dirOf(drag); const near = g ?? dirOf({ dx: drag.dx * 1.6, dy: drag.dy * 1.6 }); if (!near) return null; const [t, col] = SWIPE_LABEL[near]; return <div className="swipe-label" style={{ color: col, opacity: g ? 1 : 0.55, left: Math.max(8, Math.min(window.innerWidth - 110, drag.x - 50)), top: Math.max(60, drag.y - 120), position: "fixed" }}>{t}</div>; })()}
        {prevTexts.length > 0 && <div className="prev-line" data-testid="prev-line" title={prevTexts.length > 1 ? `The ${prevTexts.length} lines before this one` : "The line before this one"}><span className="pl-tag">Before</span><span className="pl-text" lang={lang ?? undefined}>{prevTexts.map((t, i) => <span key={i} className="pl-one">{t}</span>)}</span></div>}
        {hidden && <div className="listen-panel" data-testid="listen-panel" onClick={(e) => e.stopPropagation()}>
          <button className="btn primary" onClick={readLine} aria-label="Play the line again"><IconSound size={20} /> Listen again</button>
          {dictation ? <div className="small muted">Dictation: type what you hear, then Enter.</div> : <>
          <button className="btn" onClick={() => setTextShown(true)}>Show the text</button>
          <div className="small muted">Understand it by ear first. Tap the card to flip.</div></>}
        </div>}
        {rendered && <Paper card={card} html={showAnswer || readOnce ? ((mcq || order || pairs) && rendered.mcqBack !== undefined ? rendered.mcqBack : splitSource(rendered.back, !!(drillP || engine))[0]) : rendered.front} side={showAnswer || readOnce ? "back" : "front"} css={rendered.css} dark={dark}>
          {/* 2.2: nothing of the card underneath starts (a drill reading its sentence aloud) while the "Go on / Stop here" question is up */}
          {!stopAsk && <PanelGuard key={cardKey} onFail={() => { setEngOff(true); flash("This card's exercise couldn't load, so it shows as a plain card"); }}>
          <Suspense fallback={null}>
            {listenP && <ListenBar payload={listenP} />}
            {ecgP && <EcgCard payload={ecgP} back={showAnswer} />}
            {engine && <EnginePanel key={cardKey} payload={engine} seed={showSeed} done={showAnswer} clock={dOpts.clock === true} mature={card.state === "review" && card.stability >= 21} frontText={frontText} onDone={(r) => { if (liveKey.current !== cardKey) return; setEngRes(r); setShowAnswer(true); }} onNone={() => { if (liveKey.current === cardKey) setEngOff(true); }} />}
            {drillP && <DrillPanel key={cardKey} payload={drillP} seed={showSeed} done={showAnswer} mature={card.state === "review" && card.stability >= 21} lang={lang} onTyped={(typed, want) => { if (liveKey.current === cardKey) drillTyped.current.push({ typed, want }); }} onDone={(r) => { if (liveKey.current !== cardKey) return; setEngRes(r); setShowAnswer(true); }} onNone={() => { if (liveKey.current === cardKey) setEngOff(true); }} onSend={(t) => { if (note && !practice) void store.setExplain(note.id, t); }} />}
            {explainP && note && <ExplainBox value={store.explainFor(note.id)} back={showAnswer} onChange={(t) => { explainDraft.current = t; }} />}
          </Suspense>
          {order && <OrderGame key={cardKey} answers={order.answers} decoys={order.decoys} seed={showSeed} done={showAnswer} onDone={(ok) => { if (liveKey.current !== cardKey) return; setGameRes(ok); setShowAnswer(true); }} />}
          {pairs && <MatchGame key={cardKey} pairs={pairs} seed={showSeed} done={showAnswer} onDone={(ok) => { if (liveKey.current !== cardKey) return; setGameRes(ok); setShowAnswer(true); }} />}
          </PanelGuard>}
          {mcq && mcq.length > 0 && ladderHide && <div className="mcq" onClick={(e) => e.stopPropagation()}><button className="btn block" data-testid="ladder-show" onClick={() => setOptsShown(true)}>Say the answer first, then show the options</button><button className="link-btn small" data-testid="ladder-pin" onClick={() => { void store.setOptsShown(card.id, true); flash("This card always shows its options now. The card menu takes that back."); }}>Always show the options on this card</button></div>}
          {mcq && mcq.length > 0 && !ladderHide && <div className={"mcq" + (duel ? " duel" : "")} onClick={(e) => e.stopPropagation()}>
            {mcq.map((o, i) => { const done = showAnswer; const cls = "mcq-opt" + optionClass(o.text) + (done ? (choice ? (picked === i ? " right chosen" : " idle") : o.correct ? " right" : picked === i ? " wrong" : " idle") : ""); return <div key={i}>
              <button className={cls} disabled={done} onClick={(e) => { if (holdPaper.wasHeld()) return; /* 2.8: a long press that opened the card menu does not also pick this option */ e.currentTarget.blur(); /* 2.4: a picked option is disabled next: left with the focus it swallowed the pad's A and Space */ setPicked(i); setShowAnswer(true); }}><span className="mcq-key" aria-hidden={inputMode === "pad" && !duel ? true : undefined}>{duel ? (i === 0 ? "←" : "→") : inputMode === "keys" && i < 9 ? i + 1 : inputMode === "pad" ? "•" /* 2.4: no A B C D with a controller: its B leaves the session, its A confirms */ : String.fromCharCode(65 + i)}</span><span>{o.text}</span>{done && o.correct && (!choice || picked === i) && <b className="mcq-mark">✓</b>}{done && !o.correct && picked === i && <b className="mcq-mark">✗</b>}</button>
              {done && !choice && picked === i && <p className="small muted mcq-verdict" data-testid="mcq-verdict">{selfGrade ? (mcqRight ? "Correct." : "Not this one.") : mcqRight ? "Correct — Good is suggested." : "Not this one — Again is suggested."}</p>}
              {done && o.why && (choice ? picked === i || picked === null : o.correct || picked === i) && <p className="mcq-why small">{o.why}</p>}
            </div>; })}
            {showAnswer && picked === null && <p className="small muted">You flipped the card without choosing.</p>}
            {showAnswer && picked !== null && choice && <p className="small muted" style={{ margin: "8px 0 0" }}>Your choice. <button className="link-btn" data-testid="choose-again" onClick={() => { setPicked(null); setShowAnswer(false); }}>Choose again</button></p>}
          </div>}
          {(mcq || order || pairs) && showAnswer && rendered.mcqTail && <CardView html={rendered.mcqTail} css={rendered.css} dark={dark} side="back" quiet deck={card.source} />}
          {/* 2.14.2: on a card with an exercise, the source line stood between the card and the solved exercise under it. It comes last now. */}
          {!(mcq || order || pairs) && (showAnswer || readOnce) && splitSource(rendered.back, !!(drillP || engine))[1] && <CardView html={splitSource(rendered.back, !!(drillP || engine))[1]} css={rendered.css} dark={dark} side="back" quiet deck={card.source} />}
          {typing && !showAnswer && <div style={{ marginTop: 12 }} onClick={(e) => e.stopPropagation()}><input className="typeans" aria-label={dictation ? "What you heard" : "Your answer"} autoFocus={typeof matchMedia === "function" && matchMedia("(pointer: fine)").matches} placeholder={dictation ? "Type what you hear, then Enter" : "Type the answer, then Enter"} value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="none" autoCorrect="off" /><CharKeys lang={lang} from="parent" /></div>}
          {!showAnswer && hint && hintText && <div className="hint-line" onClick={(e) => e.stopPropagation()}>{hintText}</div>}
          {showAnswer && (hookOpen || hookText) && (
            <div className="hook" onClick={(e) => e.stopPropagation()}>
              {hookOpen ? (
                <>
                  <textarea className="typeans" rows={2} aria-label="My hook" placeholder="My hook — an image, a link, a mnemonic that makes this stick" value={hookText} onChange={(e) => setHookText(e.target.value)} autoFocus />
                  <div className="row" style={{ marginTop: 6 }}><button className="btn grow" onClick={cancelHook}>Cancel</button><button className="btn primary grow" onClick={saveHook}>Save</button></div>
                </>
              ) : <button className="hook-text" onClick={() => setHookOpen(true)}><span className="small muted">my hook</span>{hookText}</button>}
            </div>
          )}
          {showAnswer && lang && lineToSay && dOpts.sayIt !== false && canRecord() && <SayIt key={card.id} model={async () => { const own = cardSounds(document.querySelector(".study .paper .card-host")?.shadowRoot); if (own.length) { playSounds(own); await new Promise((r) => setTimeout(r, 200)); await whenSoundsDone(15000); } else await speak(lineToSay, lang); }} />}
          {showAnswer && alsoRight.length > 0 && <p className="also-right small" data-testid="also-right" lang={lang ?? undefined}>Also right: {alsoRight.join(" · ")}</p>}
          {typing && showAnswer && typed && <div className="typed-res" style={{ marginTop: 10 }}><span className={"chip " + (typedOk ? "ok" : verdict && !verdict.ok && verdict.near ? "near" : "no")}>{typedOk ? "✓ " : verdict && !verdict.ok && verdict.near ? "≈ " : "✗ "}{typed}{!typedOk && answerText ? ` → ${answerText}` : ""}</span>{verdict && !verdict.ok && verdict.near && <span className="small muted typed-near">{verdict.near}</span>}</div>}
          {typing && showAnswer && typed && !typedOk && expected && aiCheckOn() && <div className="ai-check" onClick={(e) => e.stopPropagation()}>
            {ai === "idle" ? <button className="btn" data-testid="ai-check" onClick={() => void checkWithAi()} title="Ask Claude Haiku whether your answer counts. Yuzu's own check stays as it is.">Check with AI</button>
              : ai === "busy" ? <span className="small muted" role="status" data-testid="ai-busy">Checking with AI…</span>
              : (() => { const l = aiLine(ai); return <span className={"small ai-res " + l.mark} role="status" data-testid="ai-result">{l.text}</span>; })()}
          </div>}
        </Paper>}
      </div>
      {/* 2.2.1: the tip names what the keys do on this card: Space on a read-once page goes on, on a played card it saves the grade shown (Again
          after a wrong answer or a skipped drill, not always Good), tiles and two-way choices have their own keys, L only when there is a line */}
      {inputMode === "keys" ? <div className="swipe-tip key-tip">{readOnce ? `Space: continue${canRead && lineToSay ? " · L read aloud" : ""} · F star · T tag · 0 later · M menu · Ctrl+Z undo`
          : showAnswer ? `Keys: 1 Again · 2 Hard · 3 Good · 4 Easy · Space = ${GRADE_NAME[spaceGrade]}${canRead && lineToSay ? " · L read aloud" : ""} · F star · T tag · Ctrl+Z undo`
          : tipBox ? `${tipBox === "produce" ? "" : "Enter: check your answer · "}Tab: leave the box, then 0 later · M menu · F star · T tag`
          : engine?.kind === "scene" ? "1–9 pick · Space or Enter: check, then go on · 0 later · M menu · F star · T tag" /* (in a scene Space belongs to the scene: it never skips) */
          : engine?.kind === "bench" && engineGraded ? "Enter: check your answer · 0 later · M menu · F star · T tag"
          : `Space: ${(engine && engineGraded) || drillP ? "skip to the answer" : "show the answer"}${mcq && !ladderHide ? (duel ? " · ← → or 1–2 pick a side" : ` · 1–${Math.min(9, mcq.length)} pick an option`) : ""}${order ? " · 1–9 take a word · Enter checks" : ""}${hintText ? " · H hint" : ""} · F star · T tag · 0 later · M menu`}</div>
        : inputMode === "pad" ? <div className="swipe-tip key-tip" data-testid="pad-tip">{padTip({ readOnce, showAnswer, grade: GRADE_NAME[spaceGrade], kind: mcq && !ladderHide ? (duel ? "duel" : "mcq") : mcq ? "ladder" : tipBox === "typed" ? "typed" : engine && engine.kind !== "bench" ? "panel" : engine ? (engineGraded ? "panel" : "plain") : drillP || order || pairs ? "panel" : "plain" })}</div>
        : store.settings.swipe && swipes < 5 && <div className="swipe-tip">{showAnswer ? "Swipe: ← Again · ↓ Hard · → Good · ↑ Easy" : "Tap or swipe the card to see the answer · hold it for more"}</div>}
      {readOnce ? (
        <div className="show-bar row" data-testid="read-once"><button className="btn primary grow" onClick={() => answer(3)}>{lang?.startsWith("de") ? "Weiter" : "Continue"}</button></div>
      ) : !showAnswer ? (
        <div className="show-bar row">{hintText && !hint && <button className="btn" onClick={() => setHint(true)} title="First letters (h)">Hint</button>}<button className="btn primary grow" onClick={() => setShowAnswer(true)}>{(engine && engineGraded) || drillP ? "Skip to the answer" : "Show answer"}</button></div>
      ) : selfGrade ? (
        <div className={"answer-bar self" + barLook} data-testid="self-grade">
          <button className={GRADE_CLASS[earned] + " suggest next-btn"} onClick={() => answer(earned)} data-hint={earned === 1 ? `Next|Graded Again: it comes back in ${intervals?.[1] ?? "a minute"}. It moves on only when you press Next (or Space).` : `Next|Graded ${GRADE_NAME[earned]}: next in ${intervals?.[earned] ?? "…"}. Take your time reading; it moves on only when you press Next (or Space).`}><KeyBadge k="space" pad="A" />Next<small>{`${GRADE_NAME[earned]} · ${intervals?.[earned] ?? ""}`}</small></button>
          <button className="other-grade" onClick={() => setGradeOpen(true)} aria-label="Choose another grade" title="Choose Again, Hard, Good or Easy yourself">Other</button>
        </div>
      ) : (
        <div className={"answer-bar" + barLook}>
          <button className={"again" + ((engRes ? earned === 1 : played === false || skipped || typedGrade === 1) ? " suggest" : "")} data-hint={`Again|Forgot it. Back in ${intervals?.[1] ?? "a minute"}. Swipe ←. Key 1.`} onClick={() => answer(1)}><KeyBadge k="1" pad="←" />Again<small>{intervals?.[1]}</small></button>
          <button className={"hard" + ((engRes ? earned === 2 : typedGrade === 2) ? " suggest" : "")} data-hint={`Hard|Recalled with real effort. Next in ${intervals?.[2] ?? "…"}. Swipe ↓. Key 2.`} onClick={() => answer(2)}><KeyBadge k="2" pad="↓" />Hard<small>{intervals?.[2]}</small></button>
          <button className={"good" + ((engRes ? earned === 3 : played === true || aiRight || typedOk === true) ? " suggest" : "")} data-hint={`Good|Recalled. Next in ${intervals?.[3] ?? "…"}. Swipe →. Key 3${spaceGrade === 3 ? " or space" : ""}.`} onClick={() => answer(3)}><KeyBadge k="3" pad="→" />Good<small>{intervals?.[3]}</small></button>
          <button className={"easy" + (engRes && earned === 4 ? " suggest" : "")} data-hint={`Easy|Instant and certain. Next in ${intervals?.[4] ?? "…"}. Swipe ↑. Key 4.`} onClick={() => answer(4)}><KeyBadge k="4" pad="↑" />Easy<small>{intervals?.[4]}</small></button>
        </div>
      )}
      {improveFor && <ImproveSheet nids={[improveFor]} onClose={() => setImproveFor(null)} />}
      {info && <CardInfo card={card} onClose={() => setInfo(false)} onSaved={() => { setRev((r) => r + 1); flash("Saved"); }} onTag={onBrowseTag ? (t) => { setInfo(false); onBrowseTag(t); } : undefined} />}
      {leech && (
        <Sheet title="This card keeps slipping" onClose={() => setLeech(null)}>
          <p className="small muted" style={{ marginTop: 4 }}>{leech.lapses} times forgotten after learning it. Why, this time?</p>
          <div style={{ display: "grid", gap: 8 }}>
            <button className="btn block" onClick={async () => { await store.leechReason(leech.cardId, "knowledge"); setLeech(null); flash("Marked: never really learned it"); }}>I never really learned it</button>
            <button className="btn block" onClick={async () => { await store.leechReason(leech.cardId, "retrieval"); setLeech(null); flash("Marked: can't recall it"); }}>I know it but can't recall it</button>
            <button className="btn block" onClick={async () => { await store.leechReason(leech.cardId, "confusion"); setLeech(null); flash("Added to the list for Claude"); }}>I mix it up with something similar</button>
            <button className="btn danger block" onClick={async () => { await store.leechReason(leech.cardId, "suspend"); push({ kind: "pause", cardId: leech.cardId }); setLeech(null); flash("Paused — ↶ to undo"); }}>Pause it for now</button>
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>Mix-ups are collected under Settings → Cards to improve; send them to Claude from there and you get contrast cards back.</p>
        </Sheet>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
