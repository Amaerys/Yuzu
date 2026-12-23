// The Read tab. Modelled on SumatraPDF: a plain shelf of what you read ("frequently read"), and a page that fills the
// screen and remembers its place. Everything else (contents, find, look, commands) is one key or one tap away.
import { Art } from "../ui/Art";
import { saveFile } from "../ui/solo";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, lazy, Suspense } from "react";
import { store } from "../lib/store";
import { lookup } from "../lib/lexicon";
import { speak, stopSpeaking } from "../lib/voice";
import { sanitizeHtml } from "../lib/sanitize";
import { wordAt } from "../ui/Word";
import { snackbar, confirmSheet } from "../ui/kit";
import { useBack } from "../ui/useBack";
import { pullPlaces, pushPlaces } from "./placesync";
import { addFiles, getBook, listBooks, loadLocal, saveLocal, addMarkFor, removeMarkFor, addWord, saveWords, removeBook, touchBook, hashId, prefsFromText, prefsToText, DEFAULT_PREFS, type BookInfo, type Prefs, type Mark } from "./books";
import { epubDoc, htmlDoc, textDoc, type Doc } from "./docs";
import { listStories, storyDoc, lineBack, spoilerSafe, type StoryInfo } from "./story";
import { screenStep, turnTarget, type Turn } from "./paging";
import type { ReadMsg } from "../lib/gamepad";
import { addReading, today } from "./readtime";
import TextView from "./TextView";
import { Shelf, statusOf, useShelf, allItems, type Item } from "./Shelf";
import { deckText } from "./deckdoc";
import { keepLibrary, openLibraryText } from "./library";
import type { RText } from "./rtext";

const PdfView = lazy(() => import("./PdfView"));
type Open = { kind: "doc"; doc: Doc; hidden?: number; root?: string } | { kind: "pdf"; book: BookInfo; blob: Blob } | { kind: "text"; text: RText; start?: number };
/** When a page key last turned a page (a held key is throttled). */
let keyTurnAt = 0;
const pctOf = (id: string) => Math.round(loadLocal().places[id]?.pct ?? 0);
export default function Reader({ onStudy }: { onStudy?: (path: string) => void }) {
  const [open, setOpen] = useState<Open | null>(null);
  const [books, setBooks] = useState<BookInfo[] | null>(null);
  const [busy, setBusy] = useState("");
  const refresh = useCallback(() => { listBooks().then(setBooks).catch(() => setBooks([])); }, []);
  useEffect(refresh, [refresh]);
  // Today's "Continue reading" door names what to open.
  useEffect(() => { if (!books) return; let want = ""; try { want = sessionStorage.getItem("yuzu-reader-open") ?? ""; sessionStorage.removeItem("yuzu-reader-open"); } catch { /* nothing asked */ } if (!want) return; const it = allItems(shelves).find((x) => x.id === want); if (it) void openItem(it); else if (want.startsWith("s:")) openStory(want.slice(2)); else { const b = books.find((x) => x.id === want); if (b) openBook(b); } }, [books]);
  const stories = useMemo<StoryInfo[]>(() => (open ? [] : listStories()), [open, store.structureVersion]);

  const shelves = useShelf();
  // 2.6: the library's texts are fetched once, quietly, so that all of them can be read without a connection
  useEffect(() => { const t = setTimeout(() => void keepLibrary(), 1500); return () => clearTimeout(t); }, []);
  const openItem = async (it: Item, part?: number) => {
    setBusy(`Opening ${it.title}…`);
    try { const text = it.deck ? deckText(it.deck) : await openLibraryText(it.lib!.id); if (!text.chapters.length) throw new Error("no readable lines were found in this deck"); setOpen({ kind: "text", text, start: part }); }
    catch (e) { snackbar(`Could not open it: ${(e as Error).message}`); }
    setBusy("");
  };
  const openBook = async (b: BookInfo) => {
    setBusy(`Opening ${b.title}…`);
    try {
      const full = await getBook(b.id); if (!full) throw new Error("This book is no longer on this device");
      if (b.kind === "pdf") setOpen({ kind: "pdf", book: b, blob: full.blob });
      else { const doc = b.kind === "epub" ? await epubDoc(full) : b.kind === "html" ? htmlDoc(b.id, b.title, await full.blob.text()) : textDoc(b.id, b.title, await full.blob.text()); if (doc.title && doc.title !== b.title) await touchBook(b.id, { title: doc.title }); else await touchBook(b.id); setOpen({ kind: "doc", doc }); }
    } catch (e) { snackbar(`Could not open it: ${(e as Error).message}`); }
    setBusy("");
  };
  const openStory = (root: string, all = !spoilerSafe(root)) => { const d = storyDoc(root, all); setOpen({ kind: "doc", doc: d, hidden: d.hidden, root }); };
  const add = async (files: FileList | File[] | null) => {
    if (!files || !files.length) return; setBusy("Adding…");
    const r = await addFiles([...files]); refresh(); setBusy("");
    snackbar(r.added.length ? `${r.added.length === 1 ? `“${r.added[0].title}”` : r.added.length + " books"} added${r.skipped.length ? `; ${r.skipped.length} not readable (${r.skipped.slice(0, 2).join(", ")})` : ""}` : `Yuzu reads EPUB, PDF, text and web pages. Not readable: ${r.skipped.slice(0, 3).join(", ")}`);
    if (r.added.length === 1) openBook(r.added[0]);
  };
  const close = () => { if (open?.kind === "doc") open.doc.urls.forEach((u) => URL.revokeObjectURL(u)); setOpen(null); refresh(); void pushPlaces(); };
  // Places from the other devices come in when the shelf opens and whenever a sync lands; this device's go out when a
  // book closes or the app goes to the background.
  const sv = useSyncExternalStore(store.subscribe, () => store.settings, () => store.settings);
  // 2.1: an open book is told when highlights came in, so it shows them (and never writes its older list over them)
  const [pulled, setPulled] = useState(0);
  useEffect(() => { if (pullPlaces()) { refresh(); setPulled((n) => n + 1); } }, [sv]);
  useEffect(() => { const f = () => { if (document.visibilityState === "hidden") void pushPlaces(); }; document.addEventListener("visibilitychange", f); return () => document.removeEventListener("visibilitychange", f); }, []);
  // 2.1: leaving the Read tab with a book still open (another tab, a study session) lets go of the book's pictures and hands the place to the sync, like closing it
  const openNow = useRef<Open | null>(null); openNow.current = open;
  useEffect(() => () => { const o = openNow.current; if (!o) return; if (o.kind === "doc") o.doc.urls.forEach((u) => URL.revokeObjectURL(u)); void pushPlaces(); }, []);

  if (open?.kind === "doc") return <FlowView key={open.doc.id} doc={open.doc} hidden={open.hidden ?? 0} syncTick={pulled} onClose={close} onShowAll={open.root ? () => openStory(open.root!, true) : undefined} onStudy={open.root && onStudy ? () => onStudy(open.root!) : undefined} />;
  if (open?.kind === "pdf") return <Suspense fallback={<div className="rd-wait">Loading the PDF part…</div>}><PdfView book={open.book} blob={open.blob} syncTick={pulled} onClose={close} /></Suspense>;

  if (open?.kind === "text") { const root = open.text.root; return <TextView key={open.text.id} text={open.text} start={open.start} syncTick={pulled} onClose={close} onStudy={root && onStudy ? () => onStudy(root) : undefined} />; }

  const local = loadLocal(); const groups = new Map<string, StoryInfo[]>(); for (const s of stories) { const a = groups.get(s.group); if (a) a.push(s); else groups.set(s.group, [s]); }
  const recent = [...(books ?? []).filter((b) => b.opened).map((b) => ({ at: b.opened, run: () => openBook(b), title: b.title, pct: pctOf(b.id) })), ...stories.filter((s) => local.places["s:" + s.root]).map((s) => ({ at: local.places["s:" + s.root].at, run: () => openStory(s.root), title: s.title, pct: pctOf("s:" + s.root) })), ...allItems(shelves).filter((i) => local.places[i.id]).map((i) => { const st = statusOf(i, local.places); return { at: st.at, run: () => void openItem(i), title: i.title, pct: st.pct }; })].filter((r) => r.pct < 100).sort((a, b) => b.at - a.at)[0];
  return (
    <div className="screen rd-home" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); add(e.dataTransfer.files); }}>
      <Shelf shelves={shelves} places={local.places} onOpen={(it, part) => void openItem(it, part)} head={<>
      <div className="rd-head"><h1>Read</h1>
        <label className="btn primary rd-add" data-hint="Add a book|EPUB, PDF, text or a saved web page. It stays on this device."><input type="file" multiple accept=".epub,.pdf,.txt,.md,.html,.htm,.xhtml,application/epub+zip,application/pdf,text/plain,text/html" onChange={(e) => { add(e.target.files); e.target.value = ""; }} hidden />＋ Add</label>
      </div>
      {busy && <p className="small muted" role="status">{busy}</p>}
      {recent && <button className="rd-continue" onClick={recent.run}><span className="small muted">Continue reading</span><b>{recent.title}</b><span className="rd-bar"><i style={{ width: recent.pct + "%" }} /></span></button>}
      </>}>
      {(() => { let n = 0, fresh = 0; for (const c of store.cards.values()) if (c.source === "Reading" || c.source.startsWith("Reading::")) { n++; if (c.state === "new" && !c.suspended) fresh++; } if (!n) return null;
        return <div className="rd-made" data-testid="rd-made"><span><b>{n}</b> {n === 1 ? "card" : "cards"} made while reading{fresh ? ` · ${fresh} not studied yet` : ""}</span>{onStudy && <button className="btn" onClick={() => onStudy("Reading")}>Study them</button>}</div>; })()}
      <h2 className="rd-h">Your own books</h2>
      {books && !books.length && <p className="small muted">Tap <b>＋ Add</b> or drop files here: EPUB, PDF, text, saved web pages. Books stay on this device; your place, highlights and notes are remembered.</p>}
      <div className="rd-grid">{(books ?? []).map((b) => (
        <div key={b.id} className="rd-tile">
          <button className="rd-open" onClick={() => openBook(b)}><span className={"rd-kind k-" + b.kind}>{b.kind.toUpperCase()}</span><b>{b.title}</b><span className="rd-bar"><i style={{ width: pctOf(b.id) + "%" }} /></span><span className="small muted">{pctOf(b.id) ? pctOf(b.id) + "% read" : "not started"} · {(b.size / 1048576).toFixed(b.size > 1e6 ? 1 : 2)} MB</span></button>
          <button className="rd-x" aria-label={`Remove ${b.title}`} onClick={async () => { if (await confirmSheet({ title: `Remove “${b.title}”?`, sub: "The file is taken off this device. Highlights and notes you made stay.", danger: true })) { await removeBook(b.id); refresh(); } }}>✕</button>
        </div>))}</div>
      {[...groups].map(([g, list]) => (
        <details key={g} className="rd-group" open={groups.size < 3 || list.some((s) => local.places["s:" + s.root])}>
          <summary><h2 className="rd-h">{g}</h2><span className="small muted">{list.length} {list.length === 1 ? "text" : "texts"}</span></summary>
          <div className="rd-grid">{list.map((s) => (
            <div key={s.root} className="rd-tile"><button className="rd-open" onClick={() => openStory(s.root)}><span className="rd-kind k-story">{spoilerSafe(s.root) ? "STORY" : "TEXT"}</span><b>{s.title}</b><span className="rd-bar"><i style={{ width: Math.round((s.seen / s.lines) * 100) + "%" }} /></span><span className="small muted">{s.seen} of {s.lines} lines studied</span></button></div>))}</div>
        </details>))}
      {local.words.length > 0 && <SavedWords />}
      </Shelf>
    </div>
  );
}

function SavedWords() {
  const [words, setWords] = useState(() => loadLocal().words);
  const send = () => { const blob = new Blob([JSON.stringify({ yuzu_reader_words: 1, for_claude: "Words the owner saved while reading. Make vocabulary cards (word, meaning, article, plural, example = the sentence it was found in) as a Yuzu pack.", words }, null, 1)], { type: "application/json" }); void saveFile(blob, `yuzu-saved-words-${today()}.json`); };
  return (<details className="rd-group"><summary><h2 className="rd-h">Saved words</h2><span className="small muted">{words.length}</span></summary>
    <ul className="rd-words">{words.slice(-200).reverse().map((w) => <li key={w.w + w.at}><b>{w.w}</b> <span className="small muted">{w.s}</span></li>)}</ul>
    <div className="row"><button className="btn grow" onClick={send}>Save as a file for Claude</button><button className="btn" onClick={() => { saveWords([]); setWords([]); }}>Clear</button></div></details>);
}

type Panel = null | "toc" | "look" | "find" | "cmd" | "marks";
const FONT: Record<Prefs["font"], string> = { serif: 'Georgia, "Iowan Old Style", "Palatino Linotype", serif', sans: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', mono: 'ui-monospace, "Cascadia Mono", Menlo, monospace', card: "var(--card-font, Georgia, serif)" };
const PAPER: Record<Prefs["paper"], [string, string] | null> = { theme: null, sepia: ["#f4ecd8", "#3b2f1e"], white: ["#ffffff", "#1a1a1a"], night: ["#0d0f14", "#c9cfdb"] };

function FlowView({ doc, hidden, onClose, onShowAll, onStudy, syncTick = 0 }: { doc: Doc; hidden: number; onClose: () => void; onShowAll?: () => void; onStudy?: () => void; /** goes up when highlights arrived from another device */ syncTick?: number }) {
  const [prefs, setPrefsState] = useState<Prefs>(() => loadLocal().prefs);
  const setPrefs = (p: Partial<Prefs>) => setPrefsState((cur) => { const n = { ...cur, ...p }; saveLocal({ prefs: n }); return n; });
  const [panel, setPanel] = useState<Panel>(null);
  const [bar, setBar] = useState(true);
  const [pct, setPct] = useState(0);
  const [sec, setSec] = useState(0);
  const [bubble, setBubble] = useState<{ x: number; y: number; word: string; sentence: string; meaning: string | null } | null>(null);
  const [sel, setSel] = useState<{ x: number; y: number; text: string; sentence: string; sec: number } | null>(null);
  const [marks, setMarks] = useState<Mark[]>(() => loadLocal().marks[doc.id] ?? []);
  const [speakingOn, setSpeakingOn] = useState(false);
  const scroller = useRef<HTMLDivElement>(null); const speakRun = useRef(0);
  // 2.1: the phone's Back button closes the word bubble, then the open panel, then the book (it used to leave the app), like Esc
  useBack(true, () => { if (bubble) setBubble(null); else if (panel) setPanel(null); else onClose(); });
  useEffect(() => { if (syncTick) setMarks(loadLocal().marks[doc.id] ?? []); }, [syncTick]);
  const html = useMemo(() => doc.sections.map((s) => s.html), [doc]);
  // A long book is laid out a few chapters at a time: everything up to the saved place at once (so the place is exact),
  // the rest while the reader is idle. Nothing above what you are reading ever changes height.
  const [shown, setShown] = useState(() => Math.min(doc.sections.length, (loadLocal().places[doc.id]?.sec ?? 0) + 2));
  useEffect(() => { if (shown >= doc.sections.length) return; const idle = (window as any).requestIdleCallback ?? ((f: () => void) => setTimeout(f, 60)); const id = idle(() => setShown((n) => Math.min(doc.sections.length, n + 3))); return () => ((window as any).cancelIdleCallback ?? clearTimeout)(id); }, [shown, doc]);

  // ---- place: restore once, save while scrolling --------------------------------------------------------------------
  const secEl = (i: number) => scroller.current?.querySelector<HTMLElement>(`[data-sec="${i}"]`) ?? null;
  useEffect(() => {
    const p = loadLocal().places[doc.id]; const sc = scroller.current; if (!sc) return;
    // Sections off screen have only an estimated height, so go to the section first, let it lay out, then to the line.
    restoring.current = true;
    requestAnimationFrame(() => { const el = p ? secEl(p.sec) : null; if (el && p) sc.scrollTop = Math.round(el.offsetTop + p.frac * el.offsetHeight); requestAnimationFrame(() => { restoring.current = false; measure(); }); });
    const t0 = Date.now(); let active = t0; const tick = setInterval(() => { if (document.visibilityState === "visible" && Date.now() - active < 90_000) addReading(15); }, 15_000);
    const touch = () => { active = Date.now(); }; sc.addEventListener("scroll", touch, { passive: true }); sc.addEventListener("pointerdown", touch, { passive: true });
    return () => { clearInterval(tick); stopSpeaking(); speakRun.current++; sc.removeEventListener("scroll", touch); sc.removeEventListener("pointerdown", touch); cancelAnimationFrame(raf.current); };
  }, [doc.id]);
  const restoring = useRef(false);
  const measure = useCallback(() => {
    const sc = scroller.current; if (!sc || restoring.current) return; const top = sc.scrollTop + 8; let i = 0;
    const secs = sc.querySelectorAll<HTMLElement>("[data-sec]"); for (let k = 0; k < secs.length; k++) if (secs[k].offsetTop <= top) i = k;
    const el = secs[i]; const frac = el ? Math.min(0.999, Math.max(0, (sc.scrollTop - el.offsetTop) / Math.max(1, el.offsetHeight))) : 0;
    const p = sc.scrollHeight > sc.clientHeight ? Math.min(100, (sc.scrollTop / (sc.scrollHeight - sc.clientHeight)) * 100) : 100;
    setPct(p); setSec(i); const l = loadLocal(); saveLocal({ places: { ...l.places, [doc.id]: { sec: i, frac, pct: p, at: Date.now(), title: doc.title } } });
  }, [doc.id]);
  const lastY = useRef(0); const raf = useRef(0);
  const onScroll = () => { const sc = scroller.current; if (!sc) return; const y = sc.scrollTop; if (Math.abs(y - lastY.current) > 24) { if (y > lastY.current && y > 80 && !panel) setBar(false); lastY.current = y; } setBubble(null); cancelAnimationFrame(raf.current); raf.current = requestAnimationFrame(measure); };
  // 2.3: a page turn made while the one before still glides counts from where that one ends (three quick presses, or a held pad
  // button, used to come out as one page and two bits); `instant`: a held button's repeats jump, so each page stands still to be read.
  const lastTurn = useRef<Turn | null>(null);
  const page = (dir: number, instant = false) => {
    const sc = scroller.current; if (!sc) return; const now = performance.now(), top = sc.scrollTop;
    const target = turnTarget(top, lastTurn.current, now, dir, screenStep(sc.clientHeight, 48), sc.scrollHeight - sc.clientHeight);
    lastTurn.current = { from: top, target, at: now }; sc.scrollTo({ top: target, behavior: instant || prefs.mode === "pages" ? "auto" : "smooth" });
  };
  const go = (i: number) => { setPanel(null); const jump = () => { const el = secEl(i); if (el && scroller.current) scroller.current.scrollTop = el.offsetTop; }; if (i >= shown) { setShown(Math.min(doc.sections.length, i + 2)); requestAnimationFrame(() => requestAnimationFrame(jump)); } else jump(); };

  // ---- highlights -----------------------------------------------------------------------------------------------------
  useEffect(() => {
    const sc = scroller.current; if (!sc || typeof (window as any).Highlight !== "function" || !(CSS as any).highlights) return;
    const ranges: Range[] = [];
    for (const m of marks) { const root = secEl(m.sec); if (!root) continue; const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n: Node | null; const key = m.text.slice(0, 80);
      while ((n = w.nextNode())) { const at = (n.textContent ?? "").indexOf(key); if (at >= 0) { const r = document.createRange(); r.setStart(n, at); r.setEnd(n, Math.min((n.textContent ?? "").length, at + m.text.length)); ranges.push(r); break; } } }
    (CSS as any).highlights.set("rd-mark", new (window as any).Highlight(...ranges));
    return () => { (CSS as any).highlights.delete("rd-mark"); };
  }, [marks, html, shown]);
  // Two fingers change the text size: the page stretches under the fingers, the new size is set on release.
  useEffect(() => {
    const sc = scroller.current; if (!sc) return; let d0 = 0, live = 1;
    const dist = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const ts = (e: TouchEvent) => { if (e.touches.length === 2) { d0 = dist(e); live = 1; } };
    const tm = (e: TouchEvent) => { if (e.touches.length !== 2 || !d0) return; if (e.cancelable) e.preventDefault(); live = Math.max(0.6, Math.min(2, dist(e) / d0)); sc.style.setProperty("--rd-pinch", String(live)); };
    const te = (e: TouchEvent) => { if (!d0 || e.touches.length >= 2) return; d0 = 0; sc.style.removeProperty("--rd-pinch"); if (Math.abs(live - 1) > 0.05) setPrefsState((cur) => { const n = { ...cur, size: Math.max(12, Math.min(40, Math.round(cur.size * live))) }; saveLocal({ prefs: n }); return n; }); };
    sc.addEventListener("touchstart", ts, { passive: true }); sc.addEventListener("touchmove", tm, { passive: false }); sc.addEventListener("touchend", te); sc.addEventListener("touchcancel", te);
    return () => { sc.removeEventListener("touchstart", ts); sc.removeEventListener("touchmove", tm); sc.removeEventListener("touchend", te); sc.removeEventListener("touchcancel", te); };
  }, []);
  // 2.1: one highlight is added to, or taken from, what is stored now, so the ones that came in from another device while the book
  // was open are kept (the list loaded at opening used to be written back, and the others were deleted on every device)
  const addMark = (note?: string) => { if (!sel) return; setMarks(addMarkFor(doc.id, { id: hashId(sel.text + Date.now()), sec: sel.sec, text: sel.text.slice(0, 600), note, at: Date.now() })); window.getSelection()?.removeAllRanges(); setSel(null); snackbar("Highlighted"); };
  const makeCard = async () => {
    if (!sel) return; const s = sel.sentence || sel.text; let gap = sel.text.trim(); let own = true;
    if (gap.length > 40 || gap === s.trim() || !s.includes(gap)) { own = false; gap = (s.match(/[\p{L}]{4,}/gu) ?? [s.split(/\s+/)[0]]).sort((a, b) => b.length - a.length)[0]; }
    const text = s.replace(gap, `{{c1::${gap}}}`); if (!text.includes("{{c1::")) { snackbar("Select a word or a sentence first"); return; }
    const msg = await store.importPack({ yuzu_pack: 1, id: "reader-" + doc.id, name: `From reading · ${doc.title}`, category: `Reading::${doc.title.replace(/::/g, " ")}`, lang: doc.lang ?? undefined, cards: [{ id: own ? hashId(s + "\u0001" + gap) : hashId(s) /* 2.1: a second word picked in the same sentence is its own card (it used to replace the first) */, type: "cloze", text, extra: `<small>${doc.title} · ${doc.sections[sel.sec]?.title ?? ""}</small>`, source: `${doc.title} · ${doc.sections[sel.sec]?.title ?? ""}` }] });
    window.getSelection()?.removeAllRanges(); setSel(null); snackbar(/added|updated/i.test(msg) ? `Card made: “${gap}” is the gap` : msg);
  };
  const sendMarks = () => { const blob = new Blob([JSON.stringify({ yuzu_reader_highlights: 1, for_claude: "Highlights the owner made while reading. Turn them into a Yuzu pack (gap cards with translation, in reading order).", book: doc.title, highlights: marks.map((m) => ({ chapter: doc.sections[m.sec]?.title, text: m.text, note: m.note })) }, null, 1)], { type: "application/json" }); void saveFile(blob, `yuzu-highlights-${doc.title.replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 40)}-${today()}.json`); };

  // ---- taps: a line opens its card; a word shows its meaning; the middle shows or hides the bar ------------------------
  const hold = useRef<{ t: number; x: number; y: number } | null>(null);
  const meaningOf = (word: string, near?: string) => { try { const hit = lookup(store.lexicon(), word, { near }); return hit.length ? hit.slice(0, 2).map((h) => h.meaning).join(" · ") : null; } catch { return null; } };
  const onPointerDown = (e: React.PointerEvent) => { hold.current = { t: Date.now(), x: e.clientX, y: e.clientY }; };
  const onClick = (e: React.MouseEvent) => {
    const sc = scroller.current!; const t = e.target as HTMLElement; if (t.closest("a[href], button, summary, input, .rd-back")) return;
    if ((window.getSelection()?.toString() ?? "").trim()) return;
    const held = hold.current && Date.now() - hold.current.t > 450 && Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) < 12;
    const line = t.closest<HTMLElement>(".rd-line"); const hit = wordAt(document, e.clientX, e.clientY);
    if (hit && (held || doc.kind !== "story")) { setBubble({ x: e.clientX, y: e.clientY, word: hit.word, sentence: hit.sentence, meaning: meaningOf(hit.word, hit.sentence) }); return; }
    if (bubble) { setBubble(null); return; }
    if (line) { const nxt = line.nextElementSibling as HTMLElement | null; if (nxt?.classList.contains("rd-back")) nxt.remove(); else { const b = document.createElement("div"); b.className = "rd-back"; b.innerHTML = sanitizeHtml(lineBack(line.dataset.nid ?? "")) || "<small>No note on this line.</small>"; line.after(b); } return; }
    const r = sc.getBoundingClientRect(); const fx = (e.clientX - r.left) / r.width;
    if (prefs.tapTurn && prefs.mode === "pages" && fx < 0.22) page(-1); else if (prefs.tapTurn && prefs.mode === "pages" && fx > 0.78) page(1); else setBar((b) => !b);
  };
  const saveWord = () => { if (!bubble) return; addWord(bubble.word, bubble.sentence, doc.title); snackbar(`“${bubble.word}” saved`); setBubble(null); };
  useEffect(() => {
    const onSel = () => { const s = window.getSelection(); const text = s?.toString().trim() ?? ""; const sc = scroller.current; if (!s || !text || !sc || !s.rangeCount || !sc.contains(s.anchorNode)) { setSel(null); return; }
      const r = s.getRangeAt(0).getBoundingClientRect(); const host = (s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode?.parentElement)?.closest<HTMLElement>("[data-sec]"); const para = (s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode?.parentElement)?.closest("p, li, blockquote, div")?.textContent ?? text;
      const at = para.indexOf(text); const from = at < 0 ? 0 : Math.max(0, para.lastIndexOf(". ", at) + 1); const to = at < 0 ? -1 : para.indexOf(". ", at + text.length);
      setSel({ x: r.left + r.width / 2, y: r.top, text, sentence: at < 0 ? text : para.slice(from, to < 0 ? para.length : to + 1).trim(), sec: +(host?.dataset.sec ?? 0) }); setBubble(null); };
    document.addEventListener("selectionchange", onSel); return () => document.removeEventListener("selectionchange", onSel);
  }, []);

  // ---- listen: read on from the first paragraph on screen ----------------------------------------------------------------
  const listen = async () => {
    if (speakingOn) { speakRun.current++; stopSpeaking(); setSpeakingOn(false); scroller.current?.querySelector(".rd-speaking")?.classList.remove("rd-speaking"); return; }
    const sc = scroller.current; if (!sc) return; const run = ++speakRun.current; setSpeakingOn(true); setBar(false);
    const blocks = [...sc.querySelectorAll<HTMLElement>(".rd-text p, .rd-text li, .rd-text h1, .rd-text h2, .rd-text h3, .rd-text blockquote")].filter((b) => !b.closest(".rd-back") && (b.textContent ?? "").trim());
    let i = Math.max(0, blocks.findIndex((b) => b.offsetTop + b.offsetHeight > sc.scrollTop + 4)); const lang = doc.lang || (/[äöüß]/i.test(blocks.slice(i, i + 5).map((b) => b.textContent).join(" ")) ? "de-DE" : "en-US");
    for (; i < blocks.length && speakRun.current === run; i++) { const b = blocks[i]; b.classList.add("rd-speaking"); b.scrollIntoView({ block: "center", behavior: "smooth" }); await speak((b.textContent ?? "").trim(), lang, prefs.rate < 0.85); b.classList.remove("rd-speaking"); }
    if (speakRun.current === run) setSpeakingOn(false);
  };

  // ---- find ---------------------------------------------------------------------------------------------------------------
  const [q, setQ] = useState(""); const [hits, setHits] = useState<Range[]>([]); const [hitAt, setHitAt] = useState(0);
  useEffect(() => { if (panel === "find" || speakingOn) setShown(doc.sections.length); }, [panel, speakingOn]);
  useEffect(() => {
    const H = (CSS as any).highlights; const sc = scroller.current; if (!sc) return; const needle = q.trim().toLowerCase(); const found: Range[] = [];
    if (needle.length >= 2) { const w = document.createTreeWalker(sc, NodeFilter.SHOW_TEXT); let n: Node | null; while ((n = w.nextNode()) && found.length < 2000) { const t = (n.textContent ?? "").toLowerCase(); let at = t.indexOf(needle); while (at >= 0) { const r = document.createRange(); r.setStart(n, at); r.setEnd(n, at + needle.length); found.push(r); at = t.indexOf(needle, at + needle.length); } } }
    setHits(found); setHitAt(0); if (H && typeof (window as any).Highlight === "function") { if (found.length) H.set("rd-find", new (window as any).Highlight(...found)); else H.delete("rd-find"); }
    if (found[0]) reveal(found[0]);
    return () => { H?.delete?.("rd-find"); H?.delete?.("rd-find-now"); };
  }, [q, panel === "find", shown]);
  const reveal = (r: Range) => { const sc = scroller.current; if (!sc) return; const b = r.getBoundingClientRect(); const s = sc.getBoundingClientRect(); sc.scrollTop += b.top - s.top - s.height / 3; const H = (CSS as any).highlights; if (H && typeof (window as any).Highlight === "function") H.set("rd-find-now", new (window as any).Highlight(r)); };
  const step = (d: number) => { if (!hits.length) return; const i = (hitAt + d + hits.length) % hits.length; setHitAt(i); reveal(hits[i]); };

  // ---- commands (the palette and the keyboard share them) -------------------------------------------------------------------
  const commands = useMemo(() => [
    { k: "Contents", key: "t", run: () => setPanel("toc") }, { k: "Find in this text", key: "Ctrl+F", run: () => setPanel("find") }, { k: speakingOn ? "Stop listening" : "Listen from here", key: "l", run: listen },
    { k: "Look: text size, colours, margins", key: "a", run: () => setPanel("look") }, { k: "Highlights and notes", key: "h", run: () => setPanel("marks") },
    { k: prefs.mode === "pages" ? "Scroll continuously" : "Turn page by page", key: "c", run: () => setPrefs({ mode: prefs.mode === "pages" ? "scroll" : "pages" }) },
    { k: "Bigger text", key: "+", run: () => setPrefs({ size: Math.min(40, prefs.size + 1) }) }, { k: "Smaller text", key: "-", run: () => setPrefs({ size: Math.max(12, prefs.size - 1) }) },
    { k: "Go to the beginning", key: "Home", run: () => { if (scroller.current) scroller.current.scrollTop = 0; } }, { k: "Go to the end", key: "End", run: () => { const sc = scroller.current; if (sc) sc.scrollTop = sc.scrollHeight; } },
    ...(onStudy ? [{ k: "Study this deck's cards", key: "", run: onStudy }] : []), ...(onShowAll && hidden ? [{ k: "Show the lines I have not studied yet", key: "", run: async () => { if (await confirmSheet({ title: "Show the whole text?", sub: "Lines you have not studied yet will be shown. In a story this gives away what happens next." })) onShowAll(); } }] : []),
    { k: "Full screen", key: "f", run: () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {}); } }, { k: "Close the book", key: "Esc", run: onClose },
    ...doc.sections.map((s, i) => ({ k: "Go to: " + s.title, key: "", run: () => go(i) })),
  ], [prefs, speakingOn, doc, hidden]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement; const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
      if (document.querySelector(".sheet-backdrop")) return; // a sheet over the book (Keys, a question) has the keys
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (bubble) setBubble(null); else if (panel) setPanel(null); else onClose(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPanel("cmd"); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") { e.preventDefault(); setPanel("find"); return; }
      if (e.key === "F3" || (panel === "find" && e.key === "Enter")) { e.preventDefault(); step(e.shiftKey ? -1 : 1); return; }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return; const sc = scroller.current; if (!sc) return; let used = true;
      // (2.3: a held page key turns at the pad's calm rate; each repeat used to be a whole page, twenty-five a second)
      if (["n", "PageDown", " ", "ArrowRight", "p", "PageUp", "ArrowLeft"].includes(e.key)) { const t = performance.now(); if (e.repeat && t - keyTurnAt < 340) { e.preventDefault(); return; } keyTurnAt = t; }
      switch (e.key) {
        case "j": case "ArrowDown": sc.scrollBy({ top: 60 }); break; case "k": case "ArrowUp": sc.scrollBy({ top: -60 }); break;
        case "n": case "PageDown": case " ": case "ArrowRight": page(e.shiftKey && e.key === " " ? -1 : 1); break; case "p": case "PageUp": case "ArrowLeft": page(-1); break;
        case "Home": sc.scrollTop = 0; break; case "End": sc.scrollTop = sc.scrollHeight; break;
        case "+": case "=": setPrefs({ size: Math.min(40, prefs.size + 1) }); break; case "-": setPrefs({ size: Math.max(12, prefs.size - 1) }); break;
        case "t": setPanel(panel === "toc" ? null : "toc"); break; case "/": setPanel("find"); break; case "a": setPanel(panel === "look" ? null : "look"); break; case "h": setPanel(panel === "marks" ? null : "marks"); break;
        case "c": setPrefs({ mode: prefs.mode === "pages" ? "scroll" : "pages" }); break; case "l": listen(); break; case "f": commands.find((c) => c.k === "Full screen")?.run(); break;
        default: used = false;
      }
      if (used) { e.preventDefault(); e.stopPropagation(); }
    };
    // 2.3: the gamepad (lib/gamepad.ts) says what its buttons mean here; it stays quiet while a panel or the find box is open
    const onPad = (e: Event) => {
      const d = ((e as CustomEvent<ReadMsg>).detail ?? {}) as ReadMsg; const sc = scroller.current; if (!sc) return;
      if (d.page) page(d.page, !!d.repeat); else if (d.step) sc.scrollBy({ top: d.step * 60 }); else if (d.by) sc.scrollTop += d.by;
      else if (d.cmd === "toc") setPanel("toc"); else if (d.cmd === "aloud") listen(); else if (d.cmd === "all") setPanel("cmd");
    };
    window.addEventListener("keydown", onKey, true); window.addEventListener("yuzu-read", onPad);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("yuzu-read", onPad); };
  });

  const paper = PAPER[prefs.paper]; const style = { "--rd-size": prefs.size + "px", "--rd-lead": String(prefs.lead), "--rd-width": prefs.width + "px", "--rd-font": FONT[prefs.font], ...(prefs.bg || paper ? { "--rd-bg": prefs.bg ?? paper![0] } : {}), ...(prefs.fg || paper ? { "--rd-fg": prefs.fg ?? paper![1] } : {}), ...(prefs.hi ? { "--rd-hi": prefs.hi } : {}) } as React.CSSProperties;
  return (
    <div className={"rd-view" + (bar ? " rd-bar-on" : "") + (prefs.mode === "pages" ? " pages" : "")} style={style}>
      <header className="rd-top">
        <button className="rd-ib" onClick={onClose} aria-label="Close the book">‹</button>
        <div className="rd-title"><b>{doc.title}</b><span className="small muted">{doc.sections[sec]?.title} · {Math.round(pct)}%</span></div>
        <button className="rd-ib" onClick={() => setPanel(panel === "toc" ? null : "toc")} aria-label="Contents" data-hint="Contents|Chapters of this text (T · gamepad Y)">☰</button>
        <button className="rd-ib" onClick={() => setPanel(panel === "find" ? null : "find")} aria-label="Find" data-hint="Find|Find a word in this text (Ctrl+F)">⌕</button>
        <button className={"rd-ib" + (speakingOn ? " on" : "")} onClick={listen} aria-label={speakingOn ? "Stop listening" : "Listen"} data-hint="Listen|Reads aloud from the top of the screen (L · gamepad X)">{speakingOn ? "■" : <Art k="play" size={20} />}</button>
        <button className="rd-ib" onClick={() => setPanel(panel === "look" ? null : "look")} aria-label="Look" data-hint="Look|Text size, colours, margins (A)">Aa</button>
        <button className="rd-ib" onClick={() => setPanel("cmd")} aria-label="All commands" data-hint="Commands|Everything the reader can do (Ctrl+K · gamepad Menu). Gamepad: RB / LB turn the page, the stick scrolls.">⋯</button>
      </header>
      <div className="rd-progress"><i style={{ width: pct + "%" }} /></div>
      <div className="rd-scroll" ref={scroller} onScroll={onScroll} onClick={onClick} onPointerDown={onPointerDown} tabIndex={-1}>
        <div className="rd-text">
          {html.slice(0, shown).map((h, i) => <section key={i} data-sec={i} dangerouslySetInnerHTML={{ __html: (doc.kind === "story" ? `<h2 class="rd-chapter">${doc.sections[i].title.replace(/</g, "&lt;")}</h2>` : "") + h }} />)}
          {hidden > 0 && <div className="rd-locked"><b>{hidden} more {hidden === 1 ? "line" : "lines"}</b> open as you study them.{onStudy && <button className="btn primary" onClick={onStudy}>Study on</button>}{onShowAll && <button className="btn" onClick={async () => { if (await confirmSheet({ title: "Show the whole text?", sub: "Lines you have not studied yet will be shown. In a story this gives away what happens next." })) onShowAll(); }}>Show everything</button>}</div>}
        </div>
      </div>
      {bubble && <div className="rd-bubble" style={{ left: Math.min(window.innerWidth - 250, Math.max(8, bubble.x - 120)), top: bubble.y + 18 }} role="dialog" aria-label={bubble.word}><b>{bubble.word}</b><span>{bubble.meaning ?? "not in your word cards"}</span><div className="row"><button className="btn" onClick={saveWord}>Save word</button><button className="btn" onClick={() => { speak(bubble.word, doc.lang || "de-DE"); }}>Hear</button></div></div>}
      {sel && !bubble && <div className="rd-selbar" style={{ left: Math.min(window.innerWidth - 270, Math.max(8, sel.x - 130)), top: Math.max(8, sel.y - 52) }}><button onPointerDown={(e) => { e.preventDefault(); addMark(); }}>Highlight</button><button onPointerDown={(e) => { e.preventDefault(); const n = window.prompt("Note for this highlight") ?? undefined; if (n !== undefined) addMark(n); }}>Note</button><button onPointerDown={(e) => { e.preventDefault(); makeCard(); }}>Make card</button></div>}
      {panel === "toc" && <aside className="rd-panel" role="dialog" aria-label="Contents"><h3>Contents</h3><div className="rd-list">{doc.sections.map((s, i) => <button key={i} className={i === sec ? "on" : ""} onClick={() => go(i)}>{s.title}</button>)}</div></aside>}
      {panel === "marks" && <aside className="rd-panel" role="dialog" aria-label="Highlights and notes"><h3>Highlights and notes</h3>{!marks.length && <p className="small muted">Select text and choose Highlight, Note or Make card.</p>}<div className="rd-list">{marks.map((m) => <div key={m.id} className="rd-markrow"><button onClick={() => go(m.sec)}><span className="small muted">{doc.sections[m.sec]?.title}</span>{m.text.slice(0, 160)}{m.note && <i>{m.note}</i>}</button><button className="rd-x" aria-label="Remove highlight" onClick={() => setMarks(removeMarkFor(doc.id, m.id))}>✕</button></div>)}</div>{marks.length > 0 && <button className="btn block" onClick={sendMarks}>Save as a file for Claude</button>}</aside>}
      {panel === "find" && <div className="rd-find" role="search"><input autoFocus type="search" placeholder="Find in this text" value={q} onChange={(e) => setQ(e.target.value)} /><span className="small muted">{q.trim().length < 2 ? "" : hits.length ? `${hitAt + 1} of ${hits.length}` : "not found"}</span><button className="rd-ib" onClick={() => step(-1)} aria-label="Previous">↑</button><button className="rd-ib" onClick={() => step(1)} aria-label="Next">↓</button><button className="rd-ib" onClick={() => { setPanel(null); setQ(""); }} aria-label="Close find">✕</button></div>}
      {panel === "look" && <LookPanel prefs={prefs} setPrefs={setPrefs} onClose={() => setPanel(null)} />}
      {panel === "cmd" && <Palette commands={commands} onClose={() => setPanel(null)} />}
    </div>
  );
}

export function LookPanel({ prefs, setPrefs, onClose, pdf }: { prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; onClose: () => void; pdf?: boolean }) {
  const [asText, setAsText] = useState(false); const [text, setText] = useState(() => prefsToText(prefs));
  const seg = <K extends keyof Prefs>(k: K, opts: [Prefs[K], string][]) => <div className="seg">{opts.map(([v, label]) => <button key={String(v)} className={prefs[k] === v ? "on" : ""} onClick={() => setPrefs({ [k]: v } as Partial<Prefs>)}>{label}</button>)}</div>;
  return (
    <aside className="rd-panel" role="dialog" aria-label="Look">
      <h3>Look <button className="rd-x" onClick={onClose} aria-label="Close">✕</button></h3>
      {asText ? (<>
        <p className="small muted">Every reader setting as plain text. Change a value and press Apply.</p>
        <textarea className="rd-prefs" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
        <div className="row"><button className="btn primary grow" onClick={() => { const p = prefsFromText(text, prefs); setPrefs(p); setText(prefsToText(p)); snackbar("Reader settings applied"); }}>Apply</button><button className="btn" onClick={() => { setPrefs(DEFAULT_PREFS); setText(prefsToText(DEFAULT_PREFS)); }}>Reset</button><button className="btn" onClick={() => setAsText(false)}>Back</button></div>
      </>) : (<>
        {!pdf && <><label className="rd-row">Text size <input type="range" min={12} max={40} value={prefs.size} onChange={(e) => setPrefs({ size: +e.target.value })} /><span>{prefs.size}</span></label>
        <label className="rd-row">Line spacing <input type="range" min={1.2} max={2.4} step={0.05} value={prefs.lead} onChange={(e) => setPrefs({ lead: +e.target.value })} /><span>{prefs.lead.toFixed(2)}</span></label>
        <label className="rd-row">Column width <input type="range" min={360} max={1200} step={20} value={prefs.width} onChange={(e) => setPrefs({ width: +e.target.value })} /><span>{prefs.width}</span></label>
        <div className="rd-row">Font {seg("font", [["serif", "Serif"], ["sans", "Sans"], ["mono", "Mono"]])}</div>
        <div className="rd-row">Page {seg("paper", [["theme", "Theme"], ["sepia", "Sepia"], ["white", "White"], ["night", "Night"]])}</div>
        <div className="rd-row">Turning {seg("mode", [["scroll", "Scroll"], ["pages", "Pages"]])}</div></>}
        {pdf && <><div className="rd-row">Fit {seg("pdfFit", [["width", "Width"], ["page", "Whole page"]])}</div><div className="rd-row">Colours {seg("pdfInvert", [[false, "As printed"], [true, "Dark"]])}</div><div className="rd-row">Pages {seg("pdfTwo", [[false, "One"], [true, "Two, like a book"]])}</div></>}
        <div className="rd-row">Tap edges to turn {seg("tapTurn", [[true, "On"], [false, "Off"]])}</div>
        <button className="btn block" onClick={() => { setText(prefsToText(prefs)); setAsText(true); }}>Edit all settings as text…</button>
      </>)}
    </aside>
  );
}

export function Palette({ commands, onClose }: { commands: { k: string; key: string; run: () => void }[]; onClose: () => void }) {
  const [q, setQ] = useState(""); const [at, setAt] = useState(0);
  const list = useMemo(() => { const words = q.toLowerCase().split(/\s+/).filter(Boolean); return commands.filter((c) => words.every((w) => c.k.toLowerCase().includes(w))).slice(0, 40); }, [q, commands]);
  const run = (i: number) => { const c = list[i]; if (c) { onClose(); c.run(); } };
  return (
    <div className="rd-cmd-back" onClick={onClose}><div className="rd-cmd" role="dialog" aria-label="Commands" onClick={(e) => e.stopPropagation()}>
      <input autoFocus placeholder="Type a command, a chapter…" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setAt((a) => Math.min(list.length - 1, a + 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setAt((a) => Math.max(0, a - 1)); } else if (e.key === "Enter") { e.preventDefault(); run(at); } }} />
      <div className="rd-list">{list.map((c, i) => <button key={c.k + i} className={i === at ? "on" : ""} onMouseEnter={() => setAt(i)} onClick={() => run(i)}>{c.k}{c.key && <kbd>{c.key}</kbd>}</button>)}{!list.length && <p className="small muted">Nothing matches.</p>}</div>
    </div></div>
  );
}
