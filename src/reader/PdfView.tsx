// PDF pages, the SumatraPDF way: the pages fill the window, one thin bar that hides, the place is remembered, and
// everything is on a key. pdf.js is imported here and nowhere else, so nobody pays for it until a PDF is opened.
// Light on memory: only the pages on screen (and their neighbours) hold a canvas; the others are empty boxes of the right size.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { store } from "../lib/store";
import { lookup } from "../lib/lexicon";
import { speak, stopSpeaking } from "../lib/voice";
import { wordAt } from "../ui/Word";
import { snackbar } from "../ui/kit";
import { useBack } from "../ui/useBack";
import { hashId, loadLocal, saveLocal, addMarkFor, removeMarkFor, addWord, touchBook, type BookInfo, type Mark, type Prefs } from "./books";
import { LookPanel, Palette } from "./Reader";
import { screenStep, turnTarget, type Turn } from "./paging";
import type { ReadMsg } from "../lib/gamepad";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("./assets/pdf.worker.min.mjs", document.baseURI).href;
type Pdf = Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>;
interface Outline { title: string; page: number; depth: number }
type Panel = null | "toc" | "look" | "find" | "cmd" | "marks" | "thumbs";
const today = () => new Date().toISOString().slice(0, 10);

/** When a page key last turned a page (a held key is throttled). */
let keyTurnAt = 0;
export default function PdfView({ book, blob, onClose, syncTick = 0 }: { book: BookInfo; blob: Blob; onClose: () => void; /** goes up when highlights arrived from another device */ syncTick?: number }) {
  const [pdf, setPdf] = useState<Pdf | null>(null); const [error, setError] = useState("");
  const [size, setSize] = useState<{ w: number; h: number }[]>([]);          // page sizes at scale 1 (points)
  const [prefs, setPrefsState] = useState<Prefs>(() => loadLocal().prefs);
  const setPrefs = (p: Partial<Prefs>) => setPrefsState((cur) => { const n = { ...cur, ...p }; saveLocal({ prefs: n }); return n; });
  const [zoom, setZoom] = useState(1);                                         // on top of the fit
  const [panel, setPanel] = useState<Panel>(null); const [bar, setBar] = useState(true);
  const [pageNo, setPageNo] = useState(1); const [box, setBox] = useState({ w: 800, h: 600 });
  const [outline, setOutline] = useState<Outline[]>([]);
  const [marks, setMarks] = useState<Mark[]>(() => loadLocal().marks[book.id] ?? []);
  const [bubble, setBubble] = useState<{ x: number; y: number; word: string; sentence: string; meaning: string | null } | null>(null);
  const [sel, setSel] = useState<{ x: number; y: number; text: string; page: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null); const rendered = useRef(new Map<number, { cancel: () => void }>()); const restoring = useRef(true);
  // 2.1: the phone's Back button closes the word bubble, then the open panel, then the book (it used to leave the app), like Esc
  useBack(true, () => { if (bubble) setBubble(null); else if (panel) setPanel(null); else onClose(); });

  // ---- open ---------------------------------------------------------------------------------------------------------------
  useEffect(() => {
    let dead = false; let doc: Pdf | null = null;
    (async () => {
      try {
        doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise; if (dead) { doc.destroy(); return; }
        const first = (await doc.getPage(1)).getViewport({ scale: 1 }); const sizes = Array.from({ length: doc.numPages }, () => ({ w: first.width, h: first.height }));
        setSize(sizes); setPdf(doc); touchBook(book.id).catch(() => {});
        // the real size of every page, a few at a time (most books have one size; a scan can differ page by page)
        (async () => { for (let i = 2; i <= doc!.numPages && !dead; i++) { const v = (await doc!.getPage(i)).getViewport({ scale: 1 }); if (Math.abs(v.width - sizes[i - 1].w) > 1 || Math.abs(v.height - sizes[i - 1].h) > 1) { sizes[i - 1] = { w: v.width, h: v.height }; if (i % 20 === 0) setSize([...sizes]); } if (i % 40 === 0) await new Promise((r) => setTimeout(r, 0)); } if (!dead) setSize([...sizes]); })();
        try { const out: Outline[] = []; const walk = async (items: any[], depth: number) => { for (const it of items ?? []) { let page = 0; try { const dest = typeof it.dest === "string" ? await doc!.getDestination(it.dest) : it.dest; if (dest?.[0]) page = (await doc!.getPageIndex(dest[0])) + 1; } catch { /* a broken bookmark is just not a link */ } out.push({ title: String(it.title ?? "").trim() || "…", page, depth }); if (depth < 3) await walk(it.items, depth + 1); } }; await walk(await doc.getOutline() as any[], 0); if (!dead) setOutline(out); } catch { /* no outline */ }
      } catch (e) { if (!dead) setError((e as Error)?.message || "This PDF could not be opened"); }
    })();
    return () => { dead = true; for (const r of rendered.current.values()) r.cancel(); rendered.current.clear(); doc?.destroy(); };
  }, [blob, book.id]);

  // ---- layout: the scale that fits, and each page's box -------------------------------------------------------------------
  // 2.1: the size is read once the window has stopped changing (every step of a resize used to throw away and redraw every page on screen)
  useEffect(() => {
    const sc = scroller.current; if (!sc) return; let t = 0;
    const read = () => setBox((b) => (b.w === sc.clientWidth && b.h === sc.clientHeight ? b : { w: sc.clientWidth, h: sc.clientHeight }));
    const ro = new ResizeObserver(() => { clearTimeout(t); t = window.setTimeout(read, 150); }); ro.observe(sc); read();
    return () => { clearTimeout(t); ro.disconnect(); };
  }, [pdf]);
  const scaleOf = useCallback((i: number) => { const s = size[i]; if (!s) return 1; const pad = box.w < 600 ? 0 : 24; const two = !!prefs.pdfTwo && box.w >= 900; const fitW = two ? (box.w - pad - 8) / 2 / s.w : (box.w - pad) / s.w; const fit = prefs.pdfFit === "page" ? Math.min(fitW, (box.h - 12) / s.h) : Math.min(fitW, box.w > 1100 ? 1100 / s.w : fitW); return Math.max(0.2, fit * zoom); }, [size, box.w, prefs.pdfFit === "page" ? box.h : 0, prefs.pdfFit, prefs.pdfTwo, zoom]); // 2.1: the height matters only when the whole page is fitted (the bar hiding no longer redraws the pages)

  // Two fingers zoom the page: the pages stretch under the fingers, and the sharp redraw comes once on release.
  useEffect(() => {
    const sc = scroller.current; if (!sc || !pdf) return; let d0 = 0, live = 1;
    const pages = () => sc.querySelector<HTMLElement>(".rd-pages"); const dist = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const ts = (e: TouchEvent) => { if (e.touches.length === 2) { d0 = dist(e); live = 1; } };
    const tm = (e: TouchEvent) => { if (e.touches.length !== 2 || !d0) return; if (e.cancelable) e.preventDefault(); live = Math.max(0.4, Math.min(3, dist(e) / d0)); const el = pages(); if (el) { el.style.transformOrigin = `50% ${sc.scrollTop + sc.clientHeight / 2}px`; el.style.transform = `scale(${live})`; } };
    const te = (e: TouchEvent) => { if (!d0 || e.touches.length >= 2) return; d0 = 0; const el = pages(); if (el) el.style.transform = ""; if (Math.abs(live - 1) > 0.04) setZoom((z) => Math.max(0.3, Math.min(5, z * live))); };
    sc.addEventListener("touchstart", ts, { passive: true }); sc.addEventListener("touchmove", tm, { passive: false }); sc.addEventListener("touchend", te); sc.addEventListener("touchcancel", te);
    return () => { sc.removeEventListener("touchstart", ts); sc.removeEventListener("touchmove", tm); sc.removeEventListener("touchend", te); sc.removeEventListener("touchcancel", te); };
  }, [pdf]);

  // ---- draw only what is on screen --------------------------------------------------------------------------------------------
  const draw = useCallback(async (i: number, host: HTMLElement) => {
    if (!pdf || rendered.current.has(i)) return; let cancelled = false; let task: any = null; rendered.current.set(i, { cancel: () => { cancelled = true; try { task?.cancel(); } catch { /* done already */ } } });
    try {
      const page = await pdf.getPage(i + 1); if (cancelled) return; const scale = scaleOf(i); const dpr = Math.min(2, window.devicePixelRatio || 1);
      let out = scale * dpr; const vp1 = page.getViewport({ scale: 1 }); const maxPx = 16e6; if (vp1.width * vp1.height * out * out > maxPx) out = Math.sqrt(maxPx / (vp1.width * vp1.height));   // a huge page never exhausts the phone's memory
      const vp = page.getViewport({ scale: out }); const canvas = document.createElement("canvas"); canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height); canvas.className = "rd-canvas";
      task = page.render({ canvasContext: canvas.getContext("2d", { alpha: false })!, viewport: vp }); await task.promise; if (cancelled) return;
      const text = document.createElement("div"); text.className = "textLayer"; const tvp = page.getViewport({ scale }); text.style.setProperty("--scale-factor", String(scale));
      host.replaceChildren(canvas, text);
      try { await new pdfjs.TextLayer({ textContentSource: await page.getTextContent(), container: text, viewport: tvp }).render(); } catch { /* a scanned page has no text: it still reads */ }
      paintMarks(i, text);
    } catch (e) { if (!cancelled && (e as any)?.name !== "RenderingCancelledException") host.textContent = "This page could not be drawn."; }
  }, [pdf, scaleOf]);
  const undraw = (i: number, host: HTMLElement) => { const r = rendered.current.get(i); if (r) { r.cancel(); rendered.current.delete(i); } host.replaceChildren(); };
  useEffect(() => {
    const sc = scroller.current; if (!sc || !pdf) return; for (const r of rendered.current.values()) r.cancel(); rendered.current.clear(); sc.querySelectorAll<HTMLElement>(".rd-page").forEach((h) => h.replaceChildren());
    const io = new IntersectionObserver((entries) => { for (const e of entries) { const host = e.target as HTMLElement; const i = +host.dataset.page!; if (e.isIntersecting) draw(i, host); else undraw(i, host); } }, { root: sc, rootMargin: "120% 0px" });
    sc.querySelectorAll(".rd-page").forEach((h) => io.observe(h)); return () => io.disconnect();
  }, [pdf, draw, size.length]);

  // ---- place ---------------------------------------------------------------------------------------------------------------------
  const pageEl = (i: number) => scroller.current?.querySelector<HTMLElement>(`[data-page="${i}"]`) ?? null;
  const goPage = (n: number, frac = 0) => { const el = pageEl(Math.min(size.length, Math.max(1, n)) - 1); if (el && scroller.current) scroller.current.scrollTop = el.offsetTop + frac * el.offsetHeight - 6; };
  useEffect(() => { if (!pdf || !size.length) return; const p = loadLocal().places[book.id]; requestAnimationFrame(() => { if (p) goPage(p.sec + 1, p.frac); requestAnimationFrame(() => { restoring.current = false; }); }); }, [pdf]);
  // keep the same page (and place on it) when the zoom or the fit changes
  const keep = useRef<{ i: number; frac: number } | null>(null);
  useEffect(() => { const k = keep.current; if (k && !restoring.current) goPage(k.i + 1, k.frac); }, [zoom, prefs.pdfFit, prefs.pdfTwo, box.w]);
  const raf = useRef(0); const lastY = useRef(0);
  const onScroll = () => {
    const sc = scroller.current; if (!sc) return; const y = sc.scrollTop; if (Math.abs(y - lastY.current) > 24) { if (y > lastY.current && y > 80 && !panel) setBar(false); lastY.current = y; } setBubble(null);
    cancelAnimationFrame(raf.current); raf.current = requestAnimationFrame(() => {
      if (restoring.current || !sc.isConnected) return; /* 2.1: not after the book was closed (a last scroll step used to save "the last page" as the place) */ const mid = sc.scrollTop + 8; let i = 0; const pages = sc.querySelectorAll<HTMLElement>(".rd-page"); let lo = 0, hi = pages.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (pages[m].offsetTop <= mid) { i = m; lo = m + 1; } else hi = m - 1; }
      const el = pages[i]; const frac = el ? Math.min(0.999, Math.max(0, (sc.scrollTop - el.offsetTop) / Math.max(1, el.offsetHeight))) : 0; keep.current = { i, frac }; setPageNo(sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4 ? pages.length : i + 1);   // at the very end the last page counts, even when it is too short to reach the top
      const l = loadLocal(); saveLocal({ places: { ...l.places, [book.id]: { sec: i, frac, pct: ((i + frac) / Math.max(1, pages.length)) * 100, at: Date.now(), title: book.title } } });
    });
  };
  // 2.1: to the next or the previous ROW of pages. Side by side, both pages of a row are one step (the keys for "previous page" used
  // to land on the row already shown and stay there); counted from the page at the top of the screen, also at the very end.
  const stepPage = (d: number) => {
    const sc = scroller.current; if (!sc) return; const pages = sc.querySelectorAll<HTMLElement>(".rd-page"); if (!pages.length) return;
    let j = Math.min(pages.length - 1, Math.max(0, keep.current?.i ?? pageNo - 1)); const top = pages[j].offsetTop; const by = d > 0 ? 1 : -1;
    do { j += by; } while (pages[j] && Math.abs(pages[j].offsetTop - top) < 2);
    if (pages[j]) goPage(j + 1);
  };
  // 2.3: fitted to the width, a turn made while the one before still glides counts from where that one ends, and a held pad
  // button's repeats jump (see paging.ts); fitted to the page, a turn is the next row of pages as before.
  const lastTurn = useRef<Turn | null>(null);
  const turn = (d: number, instant = false) => {
    const sc = scroller.current; if (!sc) return; if (prefs.pdfFit === "page") { stepPage(d); return; }
    const now = performance.now(), top = sc.scrollTop; const target = turnTarget(top, lastTurn.current, now, d, screenStep(sc.clientHeight, 60), sc.scrollHeight - sc.clientHeight);
    lastTurn.current = { from: top, target, at: now }; sc.scrollTo({ top: target, behavior: instant ? "auto" : "smooth" });
  };

  // ---- highlights, word meaning, cards --------------------------------------------------------------------------------------------
  const paintMarks = (i: number, layer: HTMLElement) => {
    const H = (CSS as any).highlights; if (!H || typeof (window as any).Highlight !== "function") return; const mine = (loadLocal().marks[book.id] ?? []).filter((m) => m.sec === i); const set: any = H.get("rd-mark") ?? new (window as any).Highlight();
    for (const m of mine) { const key = m.text.slice(0, 60); const w = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT); let n: Node | null; while ((n = w.nextNode())) { const t = n.textContent ?? ""; const at = t.indexOf(key.slice(0, Math.min(key.length, t.length))); if (at >= 0 && t.length > 1 && key.startsWith(t.slice(at, at + key.length))) { const r = document.createRange(); r.setStart(n, at); r.setEnd(n, Math.min(t.length, at + m.text.length)); set.add(r); break; } } }
    H.set("rd-mark", set);
  };
  const repaint = () => { (CSS as any).highlights?.delete?.("rd-mark"); scroller.current?.querySelectorAll<HTMLElement>(".rd-page").forEach((h) => { const t = h.querySelector<HTMLElement>(".textLayer"); if (t) paintMarks(+h.dataset.page!, t); }); };
  // 2.1: one highlight is added to, or taken from, what is stored now, so the ones that came in from another device while the book
  // was open are kept (the list loaded at opening used to be written back, and the others were deleted on every device)
  const putMark = (m: Mark) => { setMarks(addMarkFor(book.id, m)); repaint(); };
  const dropMark = (id: string) => { setMarks(removeMarkFor(book.id, id)); repaint(); };
  useEffect(() => { if (!syncTick) return; setMarks(loadLocal().marks[book.id] ?? []); repaint(); }, [syncTick]);
  useEffect(() => () => { (CSS as any).highlights?.delete?.("rd-mark"); (CSS as any).highlights?.delete?.("rd-find"); cancelAnimationFrame(raf.current); stopSpeaking(); }, []);
  useEffect(() => {
    const onSel = () => { const s = window.getSelection(); const text = s?.toString().replace(/\s+/g, " ").trim() ?? ""; const sc = scroller.current; if (!s || !text || !sc || !s.rangeCount || !sc.contains(s.anchorNode)) { setSel(null); return; } const r = s.getRangeAt(0).getBoundingClientRect(); const host = (s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode?.parentElement)?.closest<HTMLElement>(".rd-page"); setSel({ x: r.left + r.width / 2, y: r.top, text, page: +(host?.dataset.page ?? 0) }); setBubble(null); };
    document.addEventListener("selectionchange", onSel); return () => document.removeEventListener("selectionchange", onSel);
  }, []);
  const addMark = (note?: string) => { if (!sel) return; putMark({ id: hashId(sel.text + Date.now()), sec: sel.page, text: sel.text.slice(0, 600), note, at: Date.now() }); window.getSelection()?.removeAllRanges(); setSel(null); snackbar("Highlighted"); };
  const makeCard = async () => {
    if (!sel) return; const s = sel.text; const gap = s.length <= 40 && !/\s.*\s.*\s/.test(s) ? s : (s.match(/[\p{L}]{4,}/gu) ?? [s.split(/\s+/)[0]]).sort((a, b) => b.length - a.length)[0];
    const text = s === gap ? `{{c1::${gap}}}` : s.replace(gap, `{{c1::${gap}}}`); const src = `${book.title} · p. ${sel.page + 1}`;
    const msg = await store.importPack({ yuzu_pack: 1, id: "reader-" + book.id, name: `From reading · ${book.title}`, category: `Reading::${book.title.replace(/::/g, " ")}`, cards: [{ id: hashId(s), type: "cloze", text, extra: `<small>${src}</small>`, source: src }] });
    window.getSelection()?.removeAllRanges(); setSel(null); snackbar(/added|updated/i.test(msg) ? `Card made: “${gap}” is the gap` : msg);
  };
  const sendMarks = () => { const data = { yuzu_reader_highlights: 1, for_claude: "Highlights the owner made while reading. Turn them into a Yuzu pack (gap cards, in reading order).", book: book.title, highlights: marks.map((m) => ({ page: m.sec + 1, text: m.text, note: m.note })) }; const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" })); a.download = `yuzu-highlights-${book.title.replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 40)}-${today()}.json`; a.click(); const u = a.href; setTimeout(() => URL.revokeObjectURL(u), 30000); };
  const onClick = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement; if (t.closest("button, a, input")) return; if ((window.getSelection()?.toString() ?? "").trim()) return;
    const hit = t.closest(".textLayer") ? wordAt(document, e.clientX, e.clientY) : null;
    if (hit) { let meaning: string | null = null; try { const f = lookup(store.lexicon(), hit.word, { near: hit.sentence }); meaning = f.length ? f.slice(0, 2).map((h) => h.meaning).join(" · ") : null; } catch { /* no word cards */ } setBubble({ x: e.clientX, y: e.clientY, word: hit.word, sentence: hit.sentence, meaning }); return; }
    if (bubble) { setBubble(null); return; }
    const r = scroller.current!.getBoundingClientRect(); const fx = (e.clientX - r.left) / r.width;
    if (prefs.tapTurn && fx < 0.18) turn(-1); else if (prefs.tapTurn && fx > 0.82) turn(1); else setBar((b) => !b);
  };
  const saveWord = () => { if (!bubble) return; addWord(bubble.word, bubble.sentence, book.title); snackbar(`“${bubble.word}” saved`); setBubble(null); };

  // ---- find: the pages that contain the words, then the words on the page ----------------------------------------------------------
  const [q, setQ] = useState(""); const [found, setFound] = useState<number[]>([]); const [foundAt, setFoundAt] = useState(0); const [searching, setSearching] = useState(false); const texts = useRef(new Map<number, string>());
  useEffect(() => {
    const needle = q.trim().toLowerCase(); if (!pdf || needle.length < 2) { setFound([]); return; } let dead = false; setSearching(true);
    const t = setTimeout(async () => { const hits: number[] = []; for (let i = 1; i <= pdf.numPages && !dead; i++) { let txt = texts.current.get(i); if (txt === undefined) { try { txt = (await (await pdf.getPage(i)).getTextContent()).items.map((it: any) => it.str ?? "").join(" ").toLowerCase(); } catch { txt = ""; } texts.current.set(i, txt); } if (txt.includes(needle)) hits.push(i); if (i % 25 === 0) { setFound([...hits]); await new Promise((r) => setTimeout(r, 0)); } } if (!dead) { setFound(hits); setFoundAt(0); setSearching(false); if (hits[0]) goPage(hits[0]); } }, 250);
    return () => { dead = true; clearTimeout(t); };
  }, [q, pdf]);
  useEffect(() => {   // mark the words on the pages that are drawn
    const H = (CSS as any).highlights; if (!H || typeof (window as any).Highlight !== "function") return; const needle = q.trim().toLowerCase(); if (needle.length < 2 || panel !== "find") { H.delete("rd-find"); return; }
    const id = setInterval(() => { const rs: Range[] = []; scroller.current?.querySelectorAll(".textLayer").forEach((layer) => { const w = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT); let n: Node | null; while ((n = w.nextNode())) { const t = (n.textContent ?? "").toLowerCase(); let at = t.indexOf(needle); while (at >= 0) { const r = document.createRange(); r.setStart(n, at); r.setEnd(n, at + needle.length); rs.push(r); at = t.indexOf(needle, at + needle.length); } } }); H.set("rd-find", new (window as any).Highlight(...rs)); }, 500);
    return () => { clearInterval(id); H.delete("rd-find"); };
  }, [q, panel]);
  const step = (d: number) => { if (!found.length) return; const i = (foundAt + d + found.length) % found.length; setFoundAt(i); goPage(found[i]); };

  // ---- commands and keys ---------------------------------------------------------------------------------------------------------------
  const askPage = () => { const v = window.prompt(`Go to page (1–${size.length})`, String(pageNo)); const n = v ? parseInt(v, 10) : NaN; if (Number.isFinite(n)) goPage(n); };
  const commands = useMemo(() => [
    { k: "Contents", key: "t", run: () => setPanel("toc") }, { k: "Pages (small pictures)", key: "s", run: () => setPanel("thumbs") }, { k: "Find in this book", key: "Ctrl+F", run: () => setPanel("find") }, { k: "Go to page…", key: "g", run: askPage },
    { k: "Highlights and notes", key: "h", run: () => setPanel("marks") }, { k: "Look: fit and colours", key: "a", run: () => setPanel("look") },
    { k: "Fit the width", key: "w", run: () => { setZoom(1); setPrefs({ pdfFit: "width" }); } }, { k: prefs.pdfTwo ? "One page at a time" : "Two pages side by side (wide screens)", key: "d", run: () => setPrefs({ pdfTwo: !prefs.pdfTwo }) }, { k: "Fit the whole page", key: "c", run: () => { setZoom(1); setPrefs({ pdfFit: "page" }); } },
    { k: "Zoom in", key: "+", run: () => setZoom((z) => Math.min(5, z * 1.2)) }, { k: "Zoom out", key: "-", run: () => setZoom((z) => Math.max(0.3, z / 1.2)) }, { k: "Zoom back to fit", key: "0", run: () => setZoom(1) },
    { k: prefs.pdfInvert ? "Colours as printed" : "Dark pages", key: "i", run: () => setPrefs({ pdfInvert: !prefs.pdfInvert }) },
    { k: "First page", key: "Home", run: () => goPage(1) }, { k: "Last page", key: "End", run: () => goPage(size.length) },
    { k: "Full screen", key: "f", run: () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {}); } }, { k: "Close the book", key: "Esc", run: onClose },
    ...outline.filter((o) => o.page).map((o) => ({ k: "Go to: " + o.title, key: "p. " + o.page, run: () => goPage(o.page) })),
  ], [prefs, outline, size.length, pageNo]);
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
        case "j": case "ArrowDown": sc.scrollBy({ top: 80 }); break; case "k": case "ArrowUp": sc.scrollBy({ top: -80 }); break;
        case " ": turn(e.shiftKey ? -1 : 1); break; case "n": case "PageDown": case "ArrowRight": stepPage(1); break; case "p": case "PageUp": case "ArrowLeft": stepPage(-1); break;
        case "Home": goPage(1); break; case "End": goPage(size.length); break; case "g": askPage(); break;
        case "+": case "=": setZoom((z) => Math.min(5, z * 1.2)); break; case "-": setZoom((z) => Math.max(0.3, z / 1.2)); break; case "0": setZoom(1); break;
        case "w": setZoom(1); setPrefs({ pdfFit: "width" }); break; case "c": setZoom(1); setPrefs({ pdfFit: prefs.pdfFit === "page" ? "width" : "page" }); break; case "i": setPrefs({ pdfInvert: !prefs.pdfInvert }); break; case "d": setPrefs({ pdfTwo: !prefs.pdfTwo }); break;
        case "t": setPanel(panel === "toc" ? null : "toc"); break; case "s": setPanel(panel === "thumbs" ? null : "thumbs"); break; case "/": setPanel("find"); break; case "a": setPanel(panel === "look" ? null : "look"); break; case "h": setPanel(panel === "marks" ? null : "marks"); break;
        case "f": commands.find((c) => c.k === "Full screen")?.run(); break; default: used = false;
      }
      if (used) { e.preventDefault(); e.stopPropagation(); }
    };
    // 2.3: the gamepad (lib/gamepad.ts): shoulder buttons and triggers turn the page, the stick scrolls, Y contents, X the page pictures
    const onPad = (e: Event) => {
      const d = ((e as CustomEvent<ReadMsg>).detail ?? {}) as ReadMsg; const sc = scroller.current; if (!sc) return;
      if (d.page) turn(d.page, !!d.repeat); else if (d.step) sc.scrollBy({ top: d.step * 80 }); else if (d.by) sc.scrollTop += d.by;
      else if (d.cmd === "toc") setPanel("toc"); else if (d.cmd === "aloud") setPanel("thumbs"); else if (d.cmd === "all") setPanel("cmd");
    };
    window.addEventListener("keydown", onKey, true); window.addEventListener("yuzu-read", onPad);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("yuzu-read", onPad); };
  });
  // pinch and Ctrl+wheel zoom
  useEffect(() => { const sc = scroller.current; if (!sc) return; const onWheel = (e: WheelEvent) => { if (!e.ctrlKey) return; e.preventDefault(); setZoom((z) => Math.min(5, Math.max(0.3, z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)))); }; sc.addEventListener("wheel", onWheel, { passive: false }); return () => sc.removeEventListener("wheel", onWheel); }, [pdf]);

  if (error) return <div className="rd-wait"><p>Could not open “{book.title}”.</p><p className="small">{error}</p><button className="btn" onClick={onClose}>Back</button></div>;
  return (
    <div className={"rd-view rd-pdf" + (bar ? " rd-bar-on" : "") + (prefs.pdfInvert ? " invert" : "")}>
      <header className="rd-top">
        <button className="rd-ib" onClick={onClose} aria-label="Close the book">‹</button>
        <div className="rd-title"><b>{book.title}</b><span className="small muted">{size.length ? `page ${pageNo} of ${size.length}` : "opening…"}{zoom !== 1 ? ` · ${Math.round(zoom * 100)}%` : ""}</span></div>
        <button className="rd-ib" onClick={() => setPanel(panel === "toc" ? null : "toc")} aria-label="Contents" data-hint="Contents|The book's chapters (T · gamepad Y)">☰</button>
        <button className="rd-ib" onClick={() => setPanel(panel === "thumbs" ? null : "thumbs")} aria-label="Pages" data-hint="Pages|Small pictures of every page (S · gamepad X)">▦</button>
        <button className="rd-ib" onClick={() => setPanel(panel === "find" ? null : "find")} aria-label="Find" data-hint="Find|Find a word in this book (Ctrl+F)">⌕</button>
        <button className="rd-ib" onClick={() => setPanel(panel === "look" ? null : "look")} aria-label="Look" data-hint="Look|Fit and colours (A)">Aa</button>
        <button className="rd-ib" onClick={() => setPanel("cmd")} aria-label="All commands" data-hint="Commands|Everything the reader can do (Ctrl+K · gamepad Menu). Gamepad: RB / LB turn the page, the stick scrolls.">⋯</button>
      </header>
      <div className="rd-progress"><i style={{ width: (size.length ? (pageNo / size.length) * 100 : 0) + "%" }} /></div>
      <div className="rd-scroll" ref={scroller} onScroll={onScroll} onClick={onClick} tabIndex={-1}>
        {!pdf && <p className="rd-opening small muted">Opening…</p>}
        <div className={"rd-pages" + (prefs.pdfTwo && box.w >= 900 ? " two" : "")}>{size.map((s, i) => { const sc = scaleOf(i); return <div key={i} className="rd-page" data-page={i} style={{ width: Math.floor(s.w * sc), height: Math.floor(s.h * sc) }} />; })}</div>
      </div>
      {bubble && <div className="rd-bubble" style={{ left: Math.min(window.innerWidth - 250, Math.max(8, bubble.x - 120)), top: bubble.y + 18 }} role="dialog" aria-label={bubble.word}><b>{bubble.word}</b><span>{bubble.meaning ?? "not in your word cards"}</span><div className="row"><button className="btn" onClick={saveWord}>Save word</button><button className="btn" onClick={() => { speak(bubble.word, "de-DE"); }}>Hear</button></div></div>}
      {sel && !bubble && <div className="rd-selbar" style={{ left: Math.min(window.innerWidth - 270, Math.max(8, sel.x - 130)), top: Math.max(8, sel.y - 52) }}><button onPointerDown={(e) => { e.preventDefault(); addMark(); }}>Highlight</button><button onPointerDown={(e) => { e.preventDefault(); const n = window.prompt("Note for this highlight") ?? undefined; if (n !== undefined) addMark(n); }}>Note</button><button onPointerDown={(e) => { e.preventDefault(); makeCard(); }}>Make card</button></div>}
      {panel === "toc" && <aside className="rd-panel" role="dialog" aria-label="Contents"><h3>Contents</h3>{!outline.length && <p className="small muted">This PDF has no list of chapters. Use Pages or Go to page (G).</p>}<div className="rd-list">{outline.map((o, i) => <button key={i} disabled={!o.page} style={{ paddingLeft: 10 + o.depth * 14 }} onClick={() => { goPage(o.page); setPanel(null); }}>{o.title}{o.page > 0 && <span className="small muted">p. {o.page}</span>}</button>)}</div></aside>}
      {panel === "thumbs" && pdf && <Thumbs pdf={pdf} size={size} current={pageNo} onGo={(n) => { goPage(n); setPanel(null); }} />}
      {panel === "marks" && <aside className="rd-panel" role="dialog" aria-label="Highlights and notes"><h3>Highlights and notes</h3>{!marks.length && <p className="small muted">Select text and choose Highlight, Note or Make card.</p>}<div className="rd-list">{marks.map((m) => <div key={m.id} className="rd-markrow"><button onClick={() => { goPage(m.sec + 1); setPanel(null); }}><span className="small muted">page {m.sec + 1}</span>{m.text.slice(0, 160)}{m.note && <i>{m.note}</i>}</button><button className="rd-x" aria-label="Remove highlight" onClick={() => dropMark(m.id)}>✕</button></div>)}</div>{marks.length > 0 && <button className="btn block" onClick={sendMarks}>Save as a file for Claude</button>}</aside>}
      {panel === "find" && <div className="rd-find" role="search"><input autoFocus type="search" placeholder="Find in this book" value={q} onChange={(e) => setQ(e.target.value)} /><span className="small muted">{q.trim().length < 2 ? "" : searching && !found.length ? "searching…" : found.length ? `page ${found[foundAt]} · ${foundAt + 1} of ${found.length} pages` : "not found"}</span><button className="rd-ib" onClick={() => step(-1)} aria-label="Previous">↑</button><button className="rd-ib" onClick={() => step(1)} aria-label="Next">↓</button><button className="rd-ib" onClick={() => { setPanel(null); setQ(""); }} aria-label="Close find">✕</button></div>}
      {panel === "look" && <LookPanel pdf prefs={prefs} setPrefs={setPrefs} onClose={() => setPanel(null)} />}
      {panel === "cmd" && <Palette commands={commands} onClose={() => setPanel(null)} />}
    </div>
  );
}

function Thumbs({ pdf, size, current, onGo }: { pdf: Pdf; size: { w: number; h: number }[]; current: number; onGo: (n: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current; if (!root) return; let dead = false; const done = new Set<number>();
    const io = new IntersectionObserver(async (entries) => { for (const e of entries) { if (!e.isIntersecting) continue; const host = e.target as HTMLElement; const i = +host.dataset.t!; if (done.has(i)) continue; done.add(i);
      try { const page = await pdf.getPage(i + 1); if (dead) return; const vp = page.getViewport({ scale: 120 / size[i].w }); const c = document.createElement("canvas"); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height); await page.render({ canvasContext: c.getContext("2d", { alpha: false })!, viewport: vp }).promise; if (!dead) host.querySelector(".rd-thumb")?.replaceChildren(c); } catch { /* an empty box is fine */ } } }, { root, rootMargin: "300px 0px" });
    root.querySelectorAll("[data-t]").forEach((el) => io.observe(el)); root.querySelector(".on")?.scrollIntoView({ block: "center" }); return () => { dead = true; io.disconnect(); };
  }, [pdf]);
  return <aside className="rd-panel rd-thumbs" role="dialog" aria-label="Pages" ref={ref}><h3>Pages</h3><div className="rd-thumbgrid">{size.map((s, i) => <button key={i} data-t={i} className={i + 1 === current ? "on" : ""} onClick={() => onGo(i + 1)}><span className="rd-thumb" style={{ aspectRatio: `${s.w} / ${s.h}` }} /><span className="small">{i + 1}</span></button>)}</div></aside>;
}
