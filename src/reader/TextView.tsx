// 2.6: reading a text sentence by sentence. Tap a word for its meaning, open the English of a sentence when it is wanted, listen from
// any sentence, or take the text one line at a time. Works by touch, mouse, keyboard and controller. Used for the short stories and
// reading texts in the decks (deckdoc.ts) and for the library that comes with the app (library.ts). Books added as files keep their
// own view (Reader.tsx).
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { store } from "../lib/store";
import { speak, stopSpeaking, canSpeak } from "../lib/voice";
import { holdAwake } from "../lib/wake";
import type { ReadMsg } from "../lib/gamepad";
import { confirmSheet, snackbar, useMedia } from "../ui/kit";
import { Art } from "../ui/Art";
import { saveFile } from "../ui/solo";
import { useBack } from "../ui/useBack";
import { wordAt } from "../ui/Word";
import { addMarkFor, hashId, loadLocal, removeMarkFor, saveLocal, type Mark, type Prefs } from "./books";
import { dictionaryEntry, exampleFor, exampleKey, warmDictionary } from "./dictionary";
import { compoundOf, whyForm, type Part, type Why } from "./grammar";
import { meanings, type Meaning } from "./meaning";
import { phraseAt, trapFor, type Phrase } from "./phrases";
import { screenStep, turnTarget, type Turn } from "./paging";
import { today, useReadingTime } from "./readtime";
import { flat, placeOf, spotOf, words as wordCount, wordsIn, type Chapter, type Para, type Quiz, type RText, type Sent } from "./rtext";

type Pick = { at: number; w: number };
type Panel = null | "toc" | "look" | "marks" | "keys";
const FONT: Record<Prefs["font"], string> = { serif: 'Georgia, "Iowan Old Style", "Palatino Linotype", serif', sans: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', mono: 'ui-monospace, "Cascadia Mono", Menlo, monospace', card: "var(--card-font, Georgia, serif)" };
const PAPER: Record<Prefs["paper"], [string, string] | null> = { theme: null, sepia: ["#f4ecd8", "#3b2f1e"], white: ["#ffffff", "#1a1a1a"], night: ["#0d0f14", "#c9cfdb"] };
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu;
const RATES = [0.6, 0.75, 0.9, 1, 1.15];
/** A finished chapter's own mark, beside the text's place (they travel together). */
export const doneKey = (id: string, ch: number) => `${id}#${ch}`;
export const chapterDone = (places: Record<string, { pct: number }>, id: string, ch: number) => (places[doneKey(id, ch)]?.pct ?? 0) >= 97;

/** One sentence; the one being looked at is cut into words so that a word can be marked. */
const Sentence = memo(function Sentence({ s, i, on, word, speaking, marked, english }: { s: Sent; i: number; on: boolean; word: number; speaking: boolean; marked: boolean; english: boolean }) {
  const cls = "rt-s" + (on ? " on" : "") + (speaking ? " speaking" : "") + (marked ? " marked" : "");
  let body: React.ReactNode = s.de;
  if (on) { const out: React.ReactNode[] = []; let last = 0, k = 0; for (const m of s.de.matchAll(WORD)) { if (m.index! > last) out.push(s.de.slice(last, m.index)); out.push(<span key={k} data-w={k} className={"rt-w" + (k === word ? " picked" : "")}>{m[0]}</span>); k++; last = m.index! + m[0].length; } out.push(s.de.slice(last)); body = out; }
  return <><span className={cls} data-i={i}>{body}</span>{english && s.en ? <span className="rt-en" lang="en">{s.en}</span> : null} </>;
});

export default function TextView({ text, start, syncTick = 0, onClose, onStudy }: { text: RText; /** open at this chapter (a story picked from the shelf) instead of the saved place */ start?: number; syncTick?: number; onClose: () => void; onStudy?: () => void }) {
  const [prefs, setPrefsState] = useState<Prefs>(() => loadLocal().prefs);
  const setPrefs = (p: Partial<Prefs>) => setPrefsState((cur) => { const n = { ...cur, ...p }; saveLocal({ prefs: n }); return n; });
  const first = useMemo(() => { const p = loadLocal().places[text.id]; const saved = spotOf(text, p); return start !== undefined && start !== saved.ch ? { ch: Math.min(start, text.chapters.length - 1), at: 0 } : saved; }, [text.id]);
  const [ch, setCh] = useState(first.ch); const [at, setAt] = useState(first.at);
  const [pick, setPick] = useState<Pick | null>(null); const [open, setOpen] = useState<Set<number>>(() => new Set()); // sentences whose English is open
  const [panel, setPanel] = useState<Panel>(null); const [bar, setBar] = useState(true); const [ended, setEnded] = useState(false);
  const [playing, setPlaying] = useState<number | null>(null); const run = useRef(0);
  const [marks, setMarks] = useState<Mark[]>(() => loadLocal().marks[text.id] ?? []); useEffect(() => { if (syncTick) setMarks(loadLocal().marks[text.id] ?? []); }, [syncTick]);
  const looked = useRef(new Map<string, { word: string; meaning: string; s: Sent }>()); const [lookedN, setLookedN] = useState(0);
  const root = useRef<HTMLDivElement>(null); const scroller = useRef<HTMLDivElement>(null); const alive = useRef(Date.now()); useReadingTime(root, alive);
  const wide = useMedia("(min-width: 1100px)"); const coarse = useMedia("(pointer: coarse)"); const line = prefs.view === "line";
  const chapter = text.chapters[ch]; const list = useMemo(() => flat(chapter), [chapter]); const n = list.length;
  const here = useRef({ ch, at }); here.current = { ch, at };

  // ---- the place: kept as chapter + sentence, saved a moment after it changes and when the text is left -------------------------
  const [doneV, setDoneV] = useState(0);
  const savePlace = useCallback((c: number, i: number, endedNow = false) => {
    const l = loadLocal(); const t = text.chapters[c]; const p = placeOf(text, { ch: c, at: Math.min(i, t.count - 1) }); const now = Date.now(); const places = { ...l.places, [text.id]: { ...p, at: now, title: text.title } };
    if (!endedNow) { if (text.chapters.every((_, x) => l.places[doneKey(text.id, x)])) places[text.id].pct = 100; /* read to its end before: it stays finished while being read again */ else if (p.pct === 100) places[text.id].pct = 99; } // the last sentence is in view, the end not reached yet
    if (endedNow) { const k = doneKey(text.id, c); if (!l.places[k]) places[k] = { sec: c, frac: 0.999, pct: 100, at: now }; const all = text.chapters.every((_, x) => x === c || l.places[doneKey(text.id, x)]); places[text.id].pct = all || c === text.chapters.length - 1 ? 100 : p.pct; }
    saveLocal({ places }); if (endedNow) setDoneV((v) => v + 1);
  }, [text]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => { clearTimeout(timer.current); timer.current = setTimeout(() => savePlace(ch, at), 250); }, [ch, at]);
  useEffect(() => () => { clearTimeout(timer.current); if (!endedRef.current) savePlace(here.current.ch, here.current.at); run.current++; stopSpeaking(); }, []);
  const endedRef = useRef(false); endedRef.current = ended;
  const finish = useCallback(() => { setEnded((was) => { if (!was) { clearTimeout(timer.current); savePlace(here.current.ch, text.chapters[here.current.ch].count - 1, true); } return true; }); }, [savePlace]);

  // ---- moving about ------------------------------------------------------------------------------------------------------------
  const el = (i: number) => scroller.current?.querySelector<HTMLElement>(`[data-i="${i}"]`) ?? null;
  const quiet = useRef(0); // scrolling done by the app itself does not move the place
  const bringUp = (i: number, how: "start" | "near" = "near", smooth = true) => {
    const sc = scroller.current, e = el(i); if (!sc || !e) return; const r = e.getBoundingClientRect(), b = sc.getBoundingClientRect(); const foot = wide || !pickRef.current ? 90 : Math.min(340, b.height * 0.5);
    if (how === "near" && r.top > b.top + 70 && r.bottom < b.bottom - foot) return;
    quiet.current = Date.now() + 700; sc.scrollTo({ top: Math.max(0, sc.scrollTop + r.top - b.top - (how === "start" ? 72 : Math.max(72, (b.height - foot) * 0.32))), behavior: smooth ? "smooth" : "auto" });
  };
  const pickRef = useRef<Pick | null>(null); pickRef.current = pick;
  useEffect(() => { // a chapter opens at its place
    const sc = scroller.current; if (!sc) return; setPick(null); setOpen(new Set()); looked.current.clear(); setLookedN(0); setBar(true);
    if (line) return; const i = here.current.at; quiet.current = Date.now() + 900; if (i <= 0) sc.scrollTop = 0; else requestAnimationFrame(() => bringUp(i, "start", false));
  }, [ch, prefs.view]);
  const goTo = (c: number, i = 0) => { stopListening(); setPanel(null); setEnded(false); setAt(i); if (c === ch) { setPick(null); if (!line) requestAnimationFrame(() => bringUp(i, "start", false)); } setCh(c); alive.current = Date.now(); };
  const nextChapter = () => { if (ch + 1 < text.chapters.length) goTo(ch + 1); else onClose(); };
  const move = (d: 1 | -1) => { // one line on or back (line by line, and the arrows of a listened text)
    alive.current = Date.now(); setPick(null);
    if (ended) { if (d < 0) setEnded(false); return; }
    if (d > 0 && at >= n - 1) { stopListening(); finish(); return; } if (d < 0 && at <= 0) { if (ch > 0) goTo(ch - 1, text.chapters[ch - 1].count - 1); return; }
    const i = at + d; setAt(i); if (prefs.voice && playingRef.current === null) void say(i);
  };
  const raf = useRef(0); const lastY = useRef(0); const pickedAt = useRef(0); const byTap = useRef(false); const wideNow = useRef(false); wideNow.current = wide && !line;
  const onScroll = () => {
    const sc = scroller.current; if (!sc || line) return; const y = sc.scrollTop; if (Math.abs(y - lastY.current) > 24) { if (Date.now() > quiet.current) setBar(y < lastY.current || y < 60); lastY.current = y; }
    cancelAnimationFrame(raf.current); raf.current = requestAnimationFrame(() => {
      const atEnd = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 12; const tail = sc.querySelector<HTMLElement>(".rt-end"); if (atEnd || (tail && tail.getBoundingClientRect().top < sc.getBoundingClientRect().bottom - 60)) finish();
      if (pick && !wideNow.current && Date.now() - pickedAt.current > 900) { const el = sc.querySelector<HTMLElement>(`[data-i="${pick.at}"]`); const box = sc.getBoundingClientRect(); const sheet = document.querySelector<HTMLElement>(".rt-sheet"); const floor = sheet ? Math.min(box.bottom, sheet.getBoundingClientRect().top) : box.bottom; if (el) { const r = el.getBoundingClientRect(); if (r.bottom < box.top + 4 || r.top > floor - 4) setPick(null); } }
      if (Date.now() < quiet.current) return; const i = firstSeen(); if (i >= 0) setAt(i);
    });
  };
  useEffect(() => { // a chapter shorter than the screen is finished only by its own button or its questions, never just by being opened
    return () => cancelAnimationFrame(raf.current); }, []);
  /** The first sentence whose start is on screen. */
  const firstSeen = () => { const sc = scroller.current; if (!sc) return -1; const all = sc.querySelectorAll<HTMLElement>("[data-i]"); const top = sc.getBoundingClientRect().top + 8; let lo = 0, hi = all.length - 1, hit = hi; while (lo <= hi) { const m = (lo + hi) >> 1; if (all[m].getBoundingClientRect().top >= top) { hit = m; hi = m - 1; } else lo = m + 1; } return hit; };
  const lastTurn = useRef<Turn | null>(null);
  const page = (dir: number, instant = false) => { const sc = scroller.current; if (!sc) return; alive.current = Date.now(); if (pick) setPick(null); const now = performance.now(), top = sc.scrollTop; const target = turnTarget(top, lastTurn.current, now, dir, screenStep(sc.clientHeight, 72), sc.scrollHeight - sc.clientHeight); lastTurn.current = { from: top, target, at: now }; sc.scrollTo({ top: target, behavior: instant || prefs.mode === "pages" ? "auto" : "smooth" }); };

  // ---- words -------------------------------------------------------------------------------------------------------------------
  // Your cards' dictionary is built in small steps after the text opens (on 90,000 cards all at once it would hold the first tap for seconds)
  const [cardsReady, setCardsReady] = useState(() => { try { return store.genders() !== null; } catch { return false; } });
  useEffect(() => { if (cardsReady) return; const t = setInterval(() => { try { if (store.genders() !== null) { clearInterval(t); setCardsReady(true); } } catch { clearInterval(t); } }, 350); return () => clearInterval(t); }, [cardsReady]);
  const [dictV, setDictV] = useState(0); useEffect(() => { let live = true; void warmDictionary().then(() => { if (live) setDictV((v) => v + 1); }); return () => { live = false; }; }, []);
  const near = text.root ?? "German"; const picked = pick ? list[pick.at] : null; const pickedWord = picked && pick ? wordsIn(picked.de)[pick.w] ?? "" : "";
  const means = useMemo<Meaning[]>(() => { if (!picked || !pickedWord) return []; try { return meanings(text, ch, pickedWord, picked.de, { cards: (w) => (cardsReady && store.genders() !== null ? store.meaningOf(w, near) : []), dictionary: dictionaryEntry }); } catch { return []; } }, [text, ch, picked, pickedWord, dictV, cardsReady]);
  // 2.17: the panel teaches the word: why it has this form here, a fixed phrase it is part of, a trap, one more sentence with it
  const teach = useMemo(() => {
    const none = { why: null as Why | null, phrase: null as Phrase | null, trap: null as string | null, example: null as [string, string] | null, parts: null as Part[] | null, whole: null as Meaning | null, key: "" };
    if (!picked || !pick || !pickedWord) return none; const m = means[0]?.from === "parts" ? undefined : means[0];
    try {
      const src = { cards: (w: string) => (cardsReady && store.genders() !== null ? store.meaningOf(w, near) : []), dictionary: dictionaryEntry };
      const look = (w: string) => { const x = meanings(text, ch, w, picked.de, src)[0]; return x && x.from !== "parts" ? { head: x.word, meaning: x.meaning } : null; };
      const why = m ? whyForm(picked.de, pick.w, m.word, m.meaning, look, text.level) : null; const wholeE = why?.whole ? look(why.whole) : null; const head = why?.whole ?? m?.word ?? "";
      return { why, phrase: phraseAt(picked.de, pick.w), trap: trapFor(head || pickedWord, pickedWord), example: head ? exampleFor(exampleKey(head), picked.de) : null, parts: m ? compoundOf(m.word, look) : null, whole: wholeE && why?.whole ? { word: wholeE.head, meaning: wholeE.meaning, from: "dictionary" as const } : null, key: head ? exampleKey(head) : "" };
    } catch { return none; }
  }, [means, picked, pick, pickedWord, dictV]);
  // a word looked up a second time is offered as a card; a word that has a card steps back (kept on this device, numbers only)
  const [looks, setLooks] = useState<Record<string, number>>(loadLooks); const lookedNow = useRef(new Set<string>());
  const known = !!teach.key && (looks[teach.key] === -1 || means[0]?.from === "cards"); const again = !known && (looks[teach.key] ?? 0) >= 2;
  useEffect(() => { if (!picked || !teach.key || known || !byTap.current || teach.why?.kind === "det" || teach.why?.kind === "pron" || SMALL_WORDS.has(teach.key)) return; /* (walking through a text with the keys is not looking a word up) */ const once = teach.key + "\u0001" + picked.de; if (lookedNow.current.has(once)) return; lookedNow.current.add(once); setLooks((l) => { const n = { ...l, [teach.key]: Math.min(99, (l[teach.key] ?? 0) + 1) }; saveLooks(n); return n; }); }, [teach.key, picked]);
  useEffect(() => { if (picked && pickedWord && means.length && !known && !looked.current.has(means[0].word)) { looked.current.set(means[0].word, { word: pickedWord, meaning: means[0].meaning, s: picked }); setLookedN(looked.current.size); } }, [means]);
  const choose = (i: number, w: number, tap = false) => { alive.current = Date.now(); pickedAt.current = Date.now(); byTap.current = tap; const count = wordsIn(list[i]?.de ?? "").length; if (!count) return; setPick({ at: i, w: Math.max(0, Math.min(count - 1, w)) }); if (!line && i !== at) setAt(i); if (prefs.tapEn) setOpen((o) => new Set(o).add(i)); requestAnimationFrame(() => { if (!line) bringUp(i); }); };
  const stepWord = (d: 1 | -1) => { if (!pick) { const i = line ? at : Math.max(0, firstSeen()); choose(i, d > 0 ? 0 : 999); return; } const c = wordsIn(list[pick.at].de).length; const w = pick.w + d; if (w >= 0 && w < c) choose(pick.at, w); else if (!line && list[pick.at + d]) choose(pick.at + d, d > 0 ? 0 : 999); };
  const english = (i: number) => { alive.current = Date.now(); setOpen((o) => { const s = new Set(o); if (s.has(i)) s.delete(i); else s.add(i); return s; }); };
  const onClick = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement; if (t.closest("button, a, summary, input, .rt-panelbox, .rt-end")) return; if ((window.getSelection()?.toString() ?? "").trim()) return;
    const s = t.closest<HTMLElement>("[data-i]"); if (s) { const i = +s.dataset.i!; const own = t.closest<HTMLElement>("[data-w]"); if (own) { const w = +own.dataset.w!; if (pick && pick.at === i && pick.w === w) setPick(null); else choose(i, w, true); return; }
      const hit = wordAt(document, e.clientX, e.clientY); if (hit) { const upTo = (s.textContent ?? "").slice(0, offsetIn(s, hit.range)); choose(i, (upTo.match(WORD) ?? []).length, true); return; } }
    if (pick) { setPick(null); return; }
    if (line) { const r = root.current!.getBoundingClientRect(); move((e.clientX - r.left) / r.width < 0.25 ? -1 : 1); return; } setBar((b) => !b);
  };

  // ---- listening ---------------------------------------------------------------------------------------------------------------
  const playingRef = useRef<number | null>(null); playingRef.current = playing; const prefsRef = useRef(prefs); prefsRef.current = prefs;
  const say = (i: number) => { alive.current = Date.now(); return speak(list[i]?.de.replace(/[„“‚‘»«]/g, "") ?? "", text.lang, false, prefsRef.current.rate); };
  function stopListening() { run.current++; stopSpeaking(); setPlaying(null); }
  const listen = async (from?: number) => {
    if (playing !== null && from === undefined) { stopListening(); return; } if (!canSpeak()) { snackbar("This browser has no voice to read with"); return; }
    const me = ++run.current; let i = from ?? pick?.at ?? (line ? at : Math.max(at, firstSeen())); setPick(null); setEnded(false);
    await holdAwake(async () => { for (; i < n && run.current === me; i++) { setPlaying(i); setAt(i); if (!line) bringUp(i); const s = list[i]; await say(i); if (run.current !== me) return; const wait = prefsRef.current.pause ? 900 + s.de.length * 75 : 180; await new Promise((r) => setTimeout(r, wait)); } });
    if (run.current === me) { setPlaying(null); finish(); }
  };
  const skip = (d: 1 | -1) => { const i = Math.max(0, Math.min(n - 1, (playing ?? at) + d)); void listen(i); };

  // ---- cards and highlights ------------------------------------------------------------------------------------------------------
  const deckName = `Reading::${text.title.replace(/::/g, " ")}`;
  const cardOf = (w: string, meaning: string, s: Sent, info?: { base?: string; form?: string[]; example?: [string, string] | null }) => { const hint = meaning.split(/[;(]/)[0].trim().replace(/[{}:]/g, "").slice(0, 40); const at0 = s.de.search(new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u")); if (at0 < 0) return null; const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    return { id: hashId(s.de + "\u0001" + w), type: "cloze" as const, text: `${esc(s.de.slice(0, at0))}{{c1::${esc(w)}${hint ? "::" + esc(hint) : ""}}}${esc(s.de.slice(at0 + w.length))}`, extra: `${info?.base ? `<b lang="de">${esc(info.base)}</b>${meaning ? " · " + esc(meaning.slice(0, 120)) : ""}<br>` : ""}${(info?.form ?? []).map((l) => `<small>${esc(l.replace(/[«»]/g, ""))}</small><br>`).join("")}${info?.example ? `<span lang="de">${esc(info.example[0])}</span> <small lang="en">${esc(info.example[1])}</small><br>` : ""}${s.en ? `<span class="en" lang="en">${esc(s.en)}</span><br>` : ""}<small>${esc(text.title)}${text.chapters.length > 1 ? " · " + esc(chapter.title) : ""}</small>`, source: `${text.title} · ${chapter.title}` }; };
  const makeCards = async (items: { word: string; meaning: string; s: Sent; info?: Parameters<typeof cardOf>[3]; key?: string }[]) => {
    const cards = items.map((x) => cardOf(x.word, x.meaning, x.s, x.info)).filter((c) => !!c); if (!cards.length) { snackbar("No card could be made from that"); return; }
    try { const msg = await store.importPack({ yuzu_pack: 1, id: "reader-" + text.id, name: `From reading · ${text.title}`, category: deckName, lang: text.lang, cards }); snackbar(/added|updated/i.test(msg) ? `${cards.length === 1 ? `Card made: “${items[0].word}”` : cards.length + " cards made"}. Study them from the Read tab.` : /nothing/i.test(msg) ? "You already have this card" : msg); if (/added|updated|nothing/i.test(msg)) { const keys = items.map((x) => x.key).filter((k): k is string => !!k); if (keys.length) setLooks((l) => { const n = { ...l }; for (const k of keys) n[k] = -1; saveLooks(n); return n; }); } } catch (e) { snackbar(`No card was made: ${(e as Error).message}`); }
  };
  const isMarked = (s: Sent) => marks.some((m) => m.sec === ch && m.text === s.de);
  const mark = (s: Sent) => { const old = marks.find((m) => m.sec === ch && m.text === s.de); setMarks(old ? removeMarkFor(text.id, old.id) : addMarkFor(text.id, { id: hashId(s.de + Date.now()), sec: ch, text: s.de.slice(0, 600), at: Date.now() })); };
  const setNote = (m: Mark, note: string) => setMarks(addMarkFor(text.id, { ...m, note: note.slice(0, 300) || undefined, at: Date.now() }));

  // ---- back, keys, controller ----------------------------------------------------------------------------------------------------
  const back = () => { if (panel) setPanel(null); else if (pick) setPick(null); else onClose(); }; useBack(true, back);
  const setView = (v: Prefs["view"]) => { stopListening(); setPick(null); if (v === "line") setEnded(false); setPrefs({ view: v }); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement; if (document.querySelector(".sheet-backdrop")) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); back(); return; }
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || e.ctrlKey || e.metaKey || e.altKey || panel) return; if ((e.key === " " || e.key === "Enter") && /^(BUTTON|A|SUMMARY)$/.test(t.tagName) && t.matches(":focus-visible")) return; let used = true;
      switch (e.key) {
        case "ArrowRight": if (pick) stepWord(1); else if (line) move(1); else page(1); break; case "ArrowLeft": if (pick) stepWord(-1); else if (line) move(-1); else page(-1); break;
        case " ": case "PageDown": case "n": if (line) move(1); else page(e.shiftKey ? -1 : 1); break; case "PageUp": case "p": if (line) move(-1); else page(-1); break;
        case "ArrowDown": if (line) void say(at); else if (pick && list[pick.at + 1]) choose(pick.at + 1, 0); else scroller.current?.scrollBy({ top: 70 }); break;
        case "ArrowUp": if (line) english(at); else if (pick && list[pick.at - 1]) choose(pick.at - 1, 0); else scroller.current?.scrollBy({ top: -70 }); break;
        case "Enter": if (line && !pick) move(1); else if (pick) void say(pick.at); else stepWord(1); break;
        case "w": if (pick) setPick(null); else stepWord(1); break; case "e": english(pick?.at ?? (line ? at : Math.max(0, firstSeen()))); break; case "E": setView(prefs.view === "both" ? "page" : "both"); break;
        case "r": void say(pick?.at ?? at); break; case "l": void listen(); break; case "1": setView("page"); break; case "2": setView("both"); break; case "3": setView("line"); break;
        case "t": setPanel("toc"); break; case "a": setPanel("look"); break; case "h": setPanel("marks"); break; case "?": setPanel("keys"); break; case "Home": if (line) setAt(0); else if (scroller.current) scroller.current.scrollTop = 0; break;
        case "f": if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen?.().catch(() => {}); break;
        case "+": case "=": setPrefs({ size: Math.min(40, prefs.size + 1) }); break; case "-": setPrefs({ size: Math.max(12, prefs.size - 1) }); break;
        default: used = false;
      }
      if (used) { e.preventDefault(); e.stopPropagation(); }
    };
    // the controller: RB / LB pages (or lines), D-pad ← → walks the words, ↑ ↓ sentences, A says the sentence, X listens, Y contents, Menu the look
    const onPad = (e: Event) => {
      const d = ((e as CustomEvent<ReadMsg>).detail ?? {}) as ReadMsg; const b = d.repeat ? padB.current : (padB.current = d.b ?? -1);
      if (b === 14 || b === 15) { stepWord(b === 15 ? 1 : -1); return; }
      if (b === 0 && d.page) { if (ended && line) nextChapter(); else if (pick) void say(pick.at); else if (line) move(1); else stepWord(1); return; }
      if (d.page) { if (line) { if (!d.repeat) move(d.page); } else page(d.page, !!d.repeat); return; }
      if (d.step) { if (line) { if (d.step < 0) english(at); else void say(at); } else if (pick) { const k = pick.at + d.step; if (list[k]) choose(k, 0); } else scroller.current?.scrollBy({ top: d.step * 70 }); return; }
      if (d.by) { if (!line && !pick && scroller.current) scroller.current.scrollTop += d.by; return; }
      if (d.cmd === "toc") setPanel("toc"); else if (d.cmd === "aloud") void listen(); else if (d.cmd === "all") { if (pick) english(pick.at); else setPanel("look"); }
    };
    window.addEventListener("keydown", onKey, true); window.addEventListener("yuzu-read", onPad); return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("yuzu-read", onPad); };
  }); const padB = useRef(-1);

  const paper = PAPER[prefs.paper]; const style = { "--rd-size": prefs.size + "px", "--rd-lead": String(prefs.lead), "--rd-width": prefs.width + "px", "--rd-font": FONT[prefs.font], ...(prefs.bg || paper ? { "--rd-bg": prefs.bg ?? paper![0] } : {}), ...(prefs.fg || paper ? { "--rd-fg": prefs.fg ?? paper![1] } : {}) } as React.CSSProperties;
  const pct = placeOf(text, { ch, at: Math.min(at, n - 1) }).pct; const hasEn = chapter.paras.some((p) => p.en || p.s.some((s) => s.en)); const places = useMemo(() => loadLocal().places, [doneV, panel, ch]); const minutes = Math.max(1, Math.round(wordCount(chapter) / 90));
  const wordBox = pick && picked ? <WordBox key={pick.at + ":" + pick.w} word={pickedWord} means={means} looking={!cardsReady} s={picked} en={open.has(pick.at)} marked={isMarked(picked)} lang={text.lang}
    onEn={() => english(pick.at)} onSay={() => void say(pick.at)} onCard={() => void makeCards([{ word: pickedWord, meaning: (teach.whole ?? means[0])?.meaning ?? "", s: picked, key: teach.key, info: { base: teach.why?.whole ?? teach.why?.base ?? means[0]?.word, form: teach.why?.lines, example: teach.example } }])} teach={teach} again={again} known={known} onMark={() => mark(picked)} onStep={stepWord} onClose={() => setPick(null)} paraEn={paraEnglish(chapter, pick.at)} onListen={() => void listen(pick.at)} /> : null;
  const end = <EndBox key={ch} chapter={chapter} last={ch + 1 >= text.chapters.length} next={text.chapters[ch + 1]?.title} looked={[...looked.current.values()]} onCards={() => void makeCards([...looked.current.values()])} onNext={() => { finish(); nextChapter(); }} onDone={finish} onStudy={onStudy} about={text.about} n={lookedN} />;
  return (
    <div ref={root} className={"rd-view rt-view v-" + prefs.view + (bar || line ? " rd-bar-on" : "") + (wordBox ? " has-word" : "") + (wide ? " wide" : "")} style={style}>
      <header className="rd-top">
        <button className="rd-ib" onClick={onClose} aria-label="Close the text">‹</button>
        <div className="rd-title"><b>{text.chapters.length > 1 ? chapter.title : text.title}</b><span className="small muted">{text.chapters.length > 1 ? `${text.title} · ${ch + 1} of ${text.chapters.length}` : [text.level, `${minutes} min`].filter(Boolean).join(" · ")}</span></div>
        <button className={"rd-ib" + (playing !== null ? " on" : "")} onClick={() => void listen()} aria-label={playing !== null ? "Stop listening" : "Listen"} data-hint="Listen|Reads aloud, sentence by sentence (L · gamepad X)">{playing !== null ? "■" : <Art k="play" size={20} />}</button>
        {text.chapters.length > 1 && <button className="rd-ib" onClick={() => setPanel(panel === "toc" ? null : "toc")} aria-label="Contents" data-hint="Contents|All parts of this text (T · gamepad Y)">☰</button>}
        <button className="rd-ib" onClick={() => setPanel(panel === "look" ? null : "look")} aria-label="Look and voice" data-hint="Look and voice|Text size, colours, speed (A · gamepad Menu)">Aa</button>
      </header>
      <div className="rd-progress"><i style={{ width: pct + "%" }} /></div>
      <div className="rt-main">
        {line ? <div className="rt-stage" onClick={onClick}>
          {ended ? <div className="rt-stage-end">{end}</div> : <>
            <div className="rt-before" aria-hidden="true">{at > 1 && <p>{list[at - 2].de}</p>}{at > 0 && <p>{list[at - 1].de}</p>}</div>
            <div className="rt-now" lang={text.lang}><p className={"rt-line" + (list[at]?.de.length > 170 ? " long" : "")}><Sentence s={list[at]} i={at} on={true} word={pick?.at === at ? pick.w : -1} speaking={playing === at} marked={isMarked(list[at])} english={false} /></p>
              {(open.has(at) || (list[at]?.en === undefined && open.has(at))) && <p className="rt-en" lang="en">{list[at]?.en ?? paraEnglish(chapter, at) ?? "No English on this line."}</p>}</div>
          </>}
        </div>
        : <div className="rd-scroll" ref={scroller} onScroll={onScroll} onClick={onClick} tabIndex={-1}>
          <article className="rd-text rt-text" lang={text.lang}>
            <header className="rt-head"><h1>{chapter.title}</h1>{(chapter.en || chapter.intro) && <p lang="en">{chapter.en && <b>{chapter.en}. </b>}{chapter.intro}</p>}</header>
            <Page chapter={chapter} both={prefs.view === "both"} open={open} pick={pick} playing={playing} marks={marks} ch={ch} />
          </article>
          {end}
        </div>}
        {wide && !line && <aside className="rt-side">{wordBox ?? <p className="small muted" data-testid="rt-side-hint">{coarse ? "Tap a word for its meaning." /* 2.20: no keys on glass */ : "Click a word for its meaning, or press W and walk with the arrow keys."}</p>}</aside>}
      </div>
      {(!wide || line) && wordBox && <div className="rt-sheet">{wordBox}</div>}
      {playing !== null ? <div className="rt-bar" role="toolbar" aria-label="Listening"><button onClick={() => skip(-1)} aria-label="Sentence before"><Art k="prev" size={20} /></button><button className="main" onClick={() => void listen()}>■ Stop</button><button onClick={() => skip(1)} aria-label="Next sentence"><Art k="next" size={20} /></button><button onClick={() => setPrefs({ rate: RATES[(RATES.findIndex((r) => r >= prefs.rate - 0.01) + 1) % RATES.length] })} aria-label={`Speed ${prefs.rate}`}>{prefs.rate}×</button><button className={prefs.pause ? "on" : ""} aria-pressed={prefs.pause} onClick={() => setPrefs({ pause: !prefs.pause })} data-hint="Say it after|Waits after each sentence so you can say it yourself">Say after</button></div>
        : line && !ended && !wordBox ? <div className="rt-bar" role="toolbar" aria-label="Line by line"><button onClick={() => move(-1)} aria-label="Line before">‹</button><button onClick={() => void say(at)} aria-label="Hear this line"><Art k="play" size={18} /></button><button className={open.has(at) ? "on" : ""} aria-pressed={open.has(at)} onClick={() => english(at)}>English</button><button className="main" onClick={() => move(1)}>Next ›</button></div>
        : null}
      {!line && !wordBox && playing === null && bar && <div className="rt-bar rt-views" role="toolbar" aria-label="How to read">{VIEWS.map(([v, l]) => <button key={v} className={prefs.view === v ? "on" : ""} aria-pressed={prefs.view === v} disabled={v === "both" && !hasEn} onClick={() => setView(v)}>{l}</button>)}</div>}
      {panel === "toc" && <aside className="rd-panel rt-panelbox" role="dialog" aria-label="Contents"><h3>{text.title}<button className="rd-x" onClick={() => setPanel(null)} aria-label="Close">✕</button></h3><div className="rd-list">{text.chapters.map((c, i) => <button key={i} ref={i === ch && i > 5 ? (e) => e?.scrollIntoView({ block: "center" }) : undefined} className={i === ch ? "on" : ""} onClick={() => goTo(i, i === ch ? at : 0)}><span>{chapterDone(places, text.id, i) ? "✓ " : ""}{/\d/.test(c.title) ? "" : `${i + 1}. `}{c.title}</span><span className="small muted">{Math.max(1, Math.round(wordCount(c) / 90))} min</span></button>)}{text.about && <p className="small muted" style={{ padding: "10px" }}>{text.about}</p>}</div></aside>}
      {panel === "marks" && <MarksPanel marks={marks} text={text} onGo={(m) => goTo(m.sec, Math.max(0, flat(text.chapters[m.sec] ?? chapter).findIndex((s) => s.de === m.text)))} onNote={setNote} onRemove={(m) => setMarks(removeMarkFor(text.id, m.id))} onClose={() => setPanel(null)} />}
      {panel === "look" && <aside className="rd-panel rt-panelbox" role="dialog" aria-label="Look and voice"><h3>Look and voice<button className="rd-x" onClick={() => setPanel(null)} aria-label="Close">✕</button></h3>
        <Row label="Read as"><Seg value={prefs.view} set={(v) => setView(v)} opts={VIEWS} /></Row>
        <Row label="Text size"><span className="rt-size"><button className="btn" onClick={() => setPrefs({ size: Math.max(12, prefs.size - 1) })} aria-label="Smaller">A−</button><b>{prefs.size}</b><button className="btn" onClick={() => setPrefs({ size: Math.min(40, prefs.size + 1) })} aria-label="Bigger">A+</button></span></Row>
        <Row label="Page"><Seg value={prefs.paper} set={(v) => setPrefs({ paper: v })} opts={[["theme", "Theme"], ["sepia", "Sepia"], ["white", "White"], ["night", "Night"]]} /></Row>
        <Row label="Font"><Seg value={prefs.font === "card" || prefs.font === "mono" ? "serif" : prefs.font} set={(v) => setPrefs({ font: v })} opts={[["serif", "Serif"], ["sans", "Sans"]]} /></Row>
        <Row label="Lines"><Seg value={prefs.lead < 1.5 ? 1.4 : prefs.lead > 1.75 ? 1.9 : 1.6} set={(v) => setPrefs({ lead: v })} opts={[[1.4, "Close"], [1.6, "Normal"], [1.9, "Airy"]]} /></Row>
        {!line && <Row label="Column"><Seg value={prefs.width < 640 ? 560 : prefs.width > 760 ? 860 : 680} set={(v) => setPrefs({ width: v })} opts={[[560, "Narrow"], [680, "Normal"], [860, "Wide"]]} /></Row>}
        <Row label="Voice speed"><Seg value={RATES.reduce((a, b) => (Math.abs(b - prefs.rate) < Math.abs(a - prefs.rate) ? b : a))} set={(v) => setPrefs({ rate: v })} opts={RATES.map((r) => [r, String(r)])} /></Row>
        <Check on={prefs.voice} set={(v) => setPrefs({ voice: v })} label="Line by line: say each line as it comes" />
        <Check on={prefs.pause} set={(v) => setPrefs({ pause: v })} label="Listening: wait after each sentence so I can say it" />
        <Check on={prefs.tapEn} set={(v) => setPrefs({ tapEn: v })} label="Tapping a word also shows its sentence in English" />
        <div className="row"><button className="btn grow" onClick={() => setPanel("marks")}>Highlights{marks.length ? ` (${marks.length})` : ""}</button><button className="btn grow" onClick={() => setPanel("keys")}>Keys and buttons</button></div>
        {onStudy && <button className="btn block" onClick={onStudy}>Study this text’s cards</button>}
      </aside>}
      {panel === "keys" && <KeysPanel onClose={() => setPanel(null)} />}
    </div>
  );
}
const VIEWS: [Prefs["view"], string][] = [["page", "German"], ["both", "+ English"], ["line", "Line by line"]];
/** Where a found word starts, counted in the text of its sentence. */
function offsetIn(s: HTMLElement, r: Range): number { const probe = document.createRange(); probe.selectNodeContents(s); probe.setEnd(r.startContainer, r.startOffset); return probe.toString().length; }
/** The English of the paragraph a sentence is in, for texts whose English is not known sentence by sentence. */
function paraEnglish(c: Chapter, at: number): string | undefined { let k = 0; for (const p of c.paras) { if (at < k + p.s.length) return p.en; k += p.s.length; } return undefined; }

const Page = memo(function Page({ chapter, both, open, pick, playing, marks, ch }: { chapter: Chapter; both: boolean; open: Set<number>; pick: Pick | null; playing: number | null; marks: Mark[]; ch: number }) {
  let k = 0; const mine = new Set(marks.filter((m) => m.sec === ch).map((m) => m.text));
  return <>{chapter.paras.map((p, x) => { const from = k; k += p.s.length; return <Paragraph key={x} p={p} from={from} both={both} open={[...open].filter((i) => i >= from && i < from + p.s.length).join(",")} at={pick && pick.at >= from && pick.at < from + p.s.length ? pick.at : -1} w={pick && pick.at >= from && pick.at < from + p.s.length ? pick.w : -1} playing={playing !== null && playing >= from && playing < from + p.s.length ? playing : -1} marked={mine.size ? p.s.map((s) => (mine.has(s.de) ? 1 : 0)).join("") : ""} />; })}</>;
});
const Paragraph = memo(function Paragraph({ p, from, both, open, at, w, playing, marked }: { p: Para; from: number; both: boolean; open: string; at: number; w: number; playing: number; marked: string }) {
  const shown = new Set(open ? open.split(",").map(Number) : []); const paraEn = p.en && (both || shown.size > 0);
  return <div className={"rt-para" + (both ? " both" : "")}><p>{p.s.map((s, j) => <Sentence key={j} s={s} i={from + j} on={from + j === at} word={from + j === at ? w : -1} speaking={from + j === playing} marked={marked[j] === "1"} english={!both && shown.has(from + j)} />)}</p>
    {both ? <p className="rt-en" lang="en">{p.en ?? p.s.map((s) => s.en).filter(Boolean).join(" ")}</p> : paraEn ? <p className="rt-en" lang="en">{p.en}</p> : null}</div>;
});

const LOOKS = "yuzu-read-looks"; const SMALL_WORDS = new Set(["der", "die", "das", "ein", "eine", "und", "oder", "aber", "nicht", "ich", "du", "er", "sie", "es", "wir", "ihr", "in", "an", "auf", "zu", "mit", "von", "für", "ist", "sein", "haben", "ja", "nein"]);
function loadLooks(): Record<string, number> { try { const v = JSON.parse(localStorage.getItem(LOOKS) ?? "{}"); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch { return {}; } }
function saveLooks(l: Record<string, number>) { try { let keys = Object.keys(l); if (keys.length > 3000) { for (const k of keys) if (l[k] === 1) delete l[k]; keys = Object.keys(l); } localStorage.setItem(LOOKS, JSON.stringify(l)); } catch { /* full or private: the offer is simply not made */ } }
/** «Haus» in a line of the word help → the German word set apart. */
const G = (s: string, lang: string) => s.split(/«([^»]*)»/).map((x, i) => (i % 2 ? <b key={i} lang={lang}>{x}</b> : x));
type Teach = { why: Why | null; phrase: Phrase | null; trap: string | null; example: [string, string] | null; parts: Part[] | null; whole: Meaning | null };
function WordBox({ word, means, looking, s, en, paraEn, marked, lang, teach, again, known, onEn, onSay, onCard, onMark, onStep, onClose, onListen }: { word: string; means: Meaning[]; looking: boolean; s: Sent; en: boolean; paraEn?: string; marked: boolean; lang: string; teach: Teach; again: boolean; known: boolean; onEn: () => void; onSay: () => void; onCard: () => void; onMark: () => void; onStep: (d: 1 | -1) => void; onClose: () => void; onListen: () => void }) {
  const [more, setMore] = useState(false); const { why, phrase, trap, example, parts, whole } = teach; const shown = whole ? [whole] : means;
  const m = shown[0]; const plain = (m?.word ?? word).replace(/\([^)]*\)|,.*$/g, "").replace(/^(der|die|das|sich)\s+/i, "").trim() || word; const english = s.en ?? paraEn;
  return (<div className="rt-word" role="region" aria-live="polite" aria-label={word}>
    <div className="rt-word-top"><button className="rd-ib" onClick={() => onStep(-1)} aria-label="Word before">‹</button><b lang={lang}>{m && m.from !== "parts" ? m.word : word}</b><button className="rd-ib" onClick={() => void speak(word, lang)} aria-label={`Hear ${word}`}><Art k="play" size={18} /></button><button className="rd-ib" onClick={() => onStep(1)} aria-label="Next word">›</button><button className="rd-ib" onClick={onClose} aria-label="Close">✕</button></div>
    {phrase && <p className="rt-phrase" data-testid="rt-phrase"><b lang={lang}>{phrase.de}</b> = {phrase.en}{phrase.note ? <span className="small muted"> · {G(phrase.note, lang)}</span> : null}</p>}
    {m?.parts ? <p className="rt-mean">{m.parts.map((p, i) => <span key={i}>{i ? " + " : ""}<b lang={lang}>{p.word}</b> {p.meaning.split(/[;(]/)[0].trim()}</span>)}</p> : shown.length ? shown.map((x, i) => <p key={i} className="rt-mean">{shown.length > 1 && <b lang={lang}>{x.word}: </b>}{x.meaning}{x.from === "cards" && i === 0 && <span className="small muted"> · from your cards</span>}</p>) : looking ? <p className="rt-mean muted">Looking in your cards…</p> : /^\d/.test(plain) ? <p className="rt-mean muted">A number. Press the play button to hear it.</p> : <p className="rt-mean muted">Not in your word lists. <a href={`https://de.wiktionary.org/wiki/${encodeURIComponent(plain)}`} target="_blank" rel="noopener noreferrer">Look it up online</a></p>}
    {why && why.lines.map((l, i) => <p key={i} className={"rt-why" + (i === 0 && why.gender ? " yz-g-" + why.gender : "")} data-testid="rt-why">{G(l, lang)}</p>)}
    {!m?.parts && parts && <p className="rt-why" data-testid="rt-parts">Built from {parts.map((p, i) => <span key={i}>{i ? " + " : ""}<b lang={lang}>{p.word}</b> ({p.meaning})</span>)}</p>}
    {trap && <p className="rt-trap" data-testid="rt-trap"><b>Watch out.</b> {G(trap, lang)}</p>}
    {example && !more && <p className="rt-ex" data-testid="rt-ex"><span className="muted">Also: </span><span lang={lang}>{example[0]}</span></p>}
    {again && <p className="rt-again" data-testid="rt-again">You have looked this word up before. A card would keep it.</p>}
    {known && <p className="rt-again muted" data-testid="rt-known">This word is in your cards.</p>}
    {en && english && <p className="rt-word-en" lang="en">{english}</p>}
    {more && <div className="rt-more" data-testid="rt-more">
      {why?.more.map(([k, v]) => <p key={k}><span className="small muted">{k}</span><br /><span lang={lang}>{v}</span></p>)}
      {example && <p><span className="small muted">Also used like this</span><br /><span lang={lang}>{example[0]}</span><br /><span lang="en" className="muted">{example[1]}</span></p>}
      <div className="rt-acts"><button className="btn" onClick={onSay}>Hear sentence</button><button className={"btn" + (marked ? " on" : "")} aria-pressed={marked} onClick={onMark}>{marked ? "Highlighted" : "Highlight"}</button><button className="btn" onClick={onListen}>Listen from here</button></div>
    </div>}
    <div className="rt-acts one">{english && <button className={"btn" + (en ? " on" : "")} aria-pressed={en} onClick={onEn}>{en ? "Hide the meaning" : "What the sentence means"}</button>}<button className={"btn" + (again ? " primary" : "")} onClick={onCard}>Make card</button><button className={"btn" + (more ? " on" : "")} aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Less" : "More"}</button></div>
  </div>);
}

function EndBox({ chapter, last, next, looked, onCards, onNext, onDone, onStudy, about, n }: { chapter: Chapter; last: boolean; next?: string; looked: { word: string; meaning: string }[]; onCards: () => void; onNext: () => void; onDone: () => void; onStudy?: () => void; about?: string; n: number }) {
  const [ans, setAns] = useState<Record<number, number>>({}); const right = chapter.quiz.filter((q, i) => ans[i] === q.a).length; const all = chapter.quiz.length > 0 && Object.keys(ans).length === chapter.quiz.length;
  return (<section className="rt-end" aria-label="End of this part">
    {chapter.quiz.length > 0 && <><h2>Did you get it?{all ? ` ${right} of ${chapter.quiz.length}` : ""}</h2>{chapter.quiz.map((q, i) => <QuizRow key={i} q={q} picked={ans[i]} onPick={(k) => { setAns((a) => (a[i] === undefined ? { ...a, [i]: k } : a)); onDone(); }} />)}</>}
    {chapter.note && <p className="rt-note" lang="en">{chapter.note}</p>}
    {n > 0 && <div className="rt-looked"><p><b>You looked up {n} {n === 1 ? "word" : "words"}:</b> {looked.slice(0, 14).map((x) => x.word).join(", ")}{looked.length > 14 ? "…" : ""}</p><button className="btn" onClick={onCards}>{n === 1 ? "Make a card of it" : `Make ${n} cards`}</button></div>}
    {chapter.words.length > 0 && <details className="rt-words"><summary>All words of this part ({chapter.words.length})</summary><ul>{chapter.words.map(([w, m], i) => <li key={i}><b lang="de">{w}</b> <span>{m}</span></li>)}</ul></details>}
    <div className="row"><button className="btn primary grow" data-pad-first onClick={onNext}>{last ? "Done" : `Next: ${next}`}</button>{onStudy && last && <button className="btn" onClick={onStudy}>Study its cards</button>}</div>
    {about && last && <p className="small muted">{about}</p>}
  </section>);
}
function QuizRow({ q, picked, onPick }: { q: Quiz; picked?: number; onPick: (i: number) => void }) {
  return (<div className="rt-quiz"><p lang="de">{q.q}</p><div>{q.o.map((o, i) => <button key={i} lang="de" className={"btn" + (picked === undefined ? "" : i === q.a ? " right" : i === picked ? " wrong" : " rest")} aria-disabled={picked !== undefined} onClick={() => onPick(i)}>{picked !== undefined && i === q.a ? "✓ " : picked === i ? "✗ " : ""}{o}</button>)}</div>{picked !== undefined && q.why && <p className="small">{q.why}</p>}</div>);
}
function MarksPanel({ marks, text, onGo, onNote, onRemove, onClose }: { marks: Mark[]; text: RText; onGo: (m: Mark) => void; onNote: (m: Mark, s: string) => void; onRemove: (m: Mark) => void; onClose: () => void }) {
  const send = () => { const blob = new Blob([JSON.stringify({ yuzu_reader_highlights: 1, for_claude: "Highlights the owner made while reading. Turn them into a Yuzu pack (gap cards with translation, in reading order).", book: text.title, highlights: marks.map((m) => ({ chapter: text.chapters[m.sec]?.title, text: m.text, note: m.note })) }, null, 1)], { type: "application/json" }); void saveFile(blob, `yuzu-highlights-${text.title.replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 40)}-${today()}.json`); };
  return (<aside className="rd-panel rt-panelbox" role="dialog" aria-label="Highlights and notes"><h3>Highlights and notes<button className="rd-x" onClick={onClose} aria-label="Close">✕</button></h3>{!marks.length && <p className="small muted">Tap a word, then Highlight: the whole sentence is kept here.</p>}
    <div className="rd-list">{marks.map((m) => <div key={m.id} className="rt-mark"><button onClick={() => onGo(m)}>{text.chapters.length > 1 && <span className="small muted">{text.chapters[m.sec]?.title}</span>}<span lang="de">{m.text}</span></button><input defaultValue={m.note ?? ""} placeholder="Your note" aria-label="Your note" onBlur={(e) => { if (e.target.value.trim() !== (m.note ?? "")) onNote(m, e.target.value.trim()); }} /><button className="rd-x" aria-label="Remove highlight" onClick={async () => { if (!m.note || (await confirmSheet({ title: "Remove this highlight and its note?", danger: true }))) onRemove(m); }}>✕</button></div>)}</div>
    {marks.length > 0 && <button className="btn block" onClick={send}>Save as a file</button>}</aside>);
}
function KeysPanel({ onClose }: { onClose: () => void }) {
  const rows: [string, string, string][] = [["Next page or line", "Space, →", "RB, RT"], ["Page or line before", "←", "LB, LT"], ["Walk the words", "W, then ← →", "D-pad ← →"], ["Hear the sentence", "R", "A on a word, or D-pad ↓ line by line"], ["Its English", "E", "Menu on a word, or D-pad ↑ line by line"], ["Listen from here", "L", "X"], ["German, + English, line by line", "1 2 3", "Menu"], ["Contents", "T", "Y"], ["Close", "Esc", "B"]];
  return (<aside className="rd-panel rt-panelbox" role="dialog" aria-label="Keys and buttons"><h3>Keys and buttons<button className="rd-x" onClick={onClose} aria-label="Close">✕</button></h3><table className="rt-keys"><thead><tr><th /><th>Keyboard</th><th>Controller</th></tr></thead><tbody>{rows.map(([a, b, c]) => <tr key={a}><td>{a}</td><td>{b}</td><td>{c}</td></tr>)}</tbody></table></aside>);
}
const Row = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="rd-row">{label}{children}</div>;
const Seg = <T extends string | number>({ value, set, opts }: { value: T; set: (v: T) => void; opts: [T, string][] }) => <div className="seg">{opts.map(([v, l]) => <button key={String(v)} className={v === value ? "on" : ""} aria-pressed={v === value} onClick={() => set(v)}>{l}</button>)}</div>;
const Check = ({ on, set, label }: { on: boolean; set: (v: boolean) => void; label: string }) => <label className="rt-check"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />{label}</label>;
