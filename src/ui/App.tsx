import { saveFile } from "./solo";
import { isBusy, onBusyChange, whenIdle } from "../lib/busywork";
import { logError } from "../lib/errlog";
import { WhatsNew, whatsNewDue } from "./WhatsNew";
import { copyReport } from "../lib/report";
import { Activity, Component, Suspense, lazy, startTransition, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useStudyGate, studyLookWanted } from "./SyncGate";
import { keepWaiting, parseOutboxHash, waitingCard, type OutboxCard } from "../lib/outbox";
import { loadPlace, savePlace, keepScroll, restoreScroll, scrollBusy, clearPlace } from "./place";
import { store, type View } from "../lib/store";
import { Today, loadTodayLast } from "./Today";
import { Study, loadSession, clearSavedSession, type StudyScope } from "./Study";
import { Waiting } from "./Waiting";
import { startFeedback } from "../lib/fix";
import { IconToday, IconLibrary, IconProgress, IconSettings, YuzuMark } from "./icons";
import { Boss } from "./Boss";
import { startGamepad } from "../lib/gamepad";
const Reader = lazy(() => import("../reader/Reader"));
// 1.16: screens that aren't the first one load as their own parts, fetched while the app sits idle after start-up, so the
// first screen comes up sooner and a tab still opens at once (the parts are in the offline copy too).
const loadLibrary = () => import("./Library"), loadSettings = () => import("./Settings"), loadProgress = () => import("./Progress"), loadInbox = () => import("./Inbox"), loadKeys = () => import("./Shortcuts");
const Library = lazy(() => loadLibrary().then((m) => ({ default: m.Library })));
const Settings = lazy(() => loadSettings().then((m) => ({ default: m.Settings })));
const Progress = lazy(() => loadProgress().then((m) => ({ default: m.Progress })));
const Inbox = lazy(() => loadInbox().then((m) => ({ default: m.Inbox })));
const ShortcutsSheet = lazy(() => loadKeys().then((m) => ({ default: m.ShortcutsSheet })));
let warmed = false;
/** Fetch and parse the other screens once the first one is up and the browser is idle. */
function warmScreens() { if (warmed) return; warmed = true; const go = () => { for (const f of [loadLibrary, loadSettings, loadProgress, loadInbox, loadKeys]) f().catch(() => {}); }; const ric = (globalThis as any).requestIdleCallback; if (ric) ric(go, { timeout: 4000 }); else setTimeout(go, 1500); }
const Wait = () => <div className="screen" aria-busy="true" />;
/** Not inside a tab that is kept but hidden (React hides it with display: none on its outermost elements). */
const shownEl = (el: Element) => { for (let e: Element | null = el; e; e = e.parentElement) if ((e as HTMLElement).style?.display === "none") return false; return true; };
/**
 * 2.16: a tab that was opened stays built while another one shows. With a large library every tab press used to build its
 * screen from nothing and count over all cards again; now the screen is only hidden, and coming back shows it at once.
 * While hidden it is frozen: it gets the element it last showed, so nothing in it is drawn again, and React takes its
 * effects down (its key handlers, its timers, its reading of the store), which come back when it shows.
 */
function Kept({ on, children }: { on: boolean; children: ReactNode }) {
  const last = useRef(children); if (on) last.current = children;
  return <Activity mode={on ? "visible" : "hidden"}>{last.current}</Activity>;
}
/** The tabs that stay built. Not Read: an open book is looked for on the whole page (the pad, the keys), and it holds a lot. */
const KEPT_TABS: readonly string[] = ["today", "library", "progress", "settings"];
/** An open book. */
const IconRead = () => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true"><path d="M3 5h7a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H3zM21 5h-7a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h7z" /></svg>;
import { ConfirmHost, FieldLabels, HintLayer, PickHost, SnackbarHost, TabSwipe, confirmSheet, tellSheet, snackbar, Sheet } from "./kit";

type Tab = "today" | "library" | "read" | "progress" | "settings";
const TAB_HINTS: Record<Tab, string> = {
  today: "Today|What's ready to study, your goal, the week ahead and suggestions.",
  library: "Library|Every card by deck, system, specialty, exam or tag. Filters, search, preview, edit.",
  read: "Read|Your books and stories: EPUB, PDF, text, and every deck built in sequence, opened as a book.",
  progress: "Progress|Your areas side by side, mastery by system, recaps, mastered cards and how well the scheduler knows you.",
  settings: "Settings|Studying, look and sound, media, sync, backups.",
};

/** Wipe caches and the service worker, then reload: fixes a broken update without touching the data. */
export async function repairApp() {
  // 2.1: repairing throws away the copy of the app kept on this device, so it needs the internet to fetch a fresh one. Offline it
  // used to leave Yuzu unable to open at all until the device was online again.
  try { const r = await fetch("./index.html?repair=" + Date.now(), { method: "HEAD", cache: "no-store" }); /* HEAD: the service worker only answers GET, so this really asks the network */ if (!r.ok) throw new Error(String(r.status)); }
  catch { alert("Repair needs the internet: it downloads a fresh copy of Yuzu. You are offline (or the site can't be reached), so nothing was changed. Your cards are safe."); return; }
  try { await store.flushWrites(); } catch { /* reload anyway */ }
  try { const regs = await navigator.serviceWorker?.getRegistrations?.() ?? []; await Promise.all(regs.map((r) => r.unregister())); } catch { /* ignore */ }
  try { const keys = await caches.keys(); await Promise.all(keys.map((k) => caches.delete(k))); } catch { /* ignore */ }
  location.reload();
}

async function downloadBackup() {
  try {
    const blob = await store.backupBlob();
    await saveFile(blob, `yuzu-backup-${new Date().toISOString().slice(0, 10)}.json`);
  } catch (e) { tellSheet("Backup failed", (e as any)?.message); }
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { clearSavedSession(); clearPlace(); // 2.1: a card that can't be drawn was reopened by every reload for up to 6 hours
    logError("render", error); import("../lib/db").then((db) => db.setMeta("lastError", { at: Date.now(), where: "render", message: error.message, stack: error.stack }).catch(() => {})); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="screen">
        <h1>Something went wrong</h1>
        <div className="card-box">
          <p className="small">Yuzu hit an error while drawing the screen. Your cards and reviews are safe in the database; this only affects the display.</p>
          <pre className="small muted" style={{ whiteSpace: "pre-wrap", userSelect: "text" }}>{this.state.error.message}</pre>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn primary grow" autoFocus onClick={() => this.setState({ error: null })}>Back to Today</button>
            <button className="btn grow" onClick={() => location.reload()}>Reload</button>
            {store.loaded && <button className="btn grow" onClick={downloadBackup}>Download backup</button>}
          </div>
          <button className="btn block" style={{ marginTop: 10 }} onClick={repairApp}>Repair app (clear cached version and reload)</button>
          <button className="btn block" style={{ marginTop: 10 }} onClick={async () => { const r = await copyReport("the screen showed Something went wrong"); alert(r === "copied" ? "Report copied. Paste it to Claude." : "Report saved as a file. Send it to Claude."); }}>Copy a report for Claude</button>
        </div>
      </div>
    );
  }
}

function Recovery({ error }: { error: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="screen">
      <h1>Yuzu couldn't start</h1>
      <div className="card-box">
        <p className="small">The database on this device could not be opened.</p>
        <pre className="small muted" style={{ whiteSpace: "pre-wrap", userSelect: "text" }}>{error}</pre>
        <p className="small muted">Usual causes: another Yuzu tab is open with an older version (close it), the browser is in a private window, or storage is full.</p>
        <button className="btn primary block" disabled={busy} onClick={() => location.reload()}>Try again</button>
        <button className="btn block" style={{ marginTop: 10 }} onClick={repairApp}>Repair app (clear cached version and reload)</button>
        <button className="btn danger block" style={{ marginTop: 10 }} disabled={busy} onClick={async () => { if (await confirmSheet({ title: "Reset this device?", sub: "The database here is deleted and the app starts empty. You can then restore a backup or sync from your repository.", yes: "Delete and start empty" })) { setBusy(true); try { await new Promise<void>((done) => { const rq = indexedDB.deleteDatabase("yuzu"); rq.onsuccess = () => done(); rq.onerror = () => done(); rq.onblocked = () => setTimeout(done, 1500); }); } finally { location.reload(); } } }}>Reset this device</button>
      </div>
    </div>
  );
}

export function App() { return <ErrorBoundary><AppInner /><HintLayer /><SnackbarHost /><ConfirmHost /><PickHost /><FieldLabels /></ErrorBoundary>; }

/** A deck's own name for the start screen (the last part of its path, without a leading number). */
/* 2.19.3: a Smart list is kept by its code, so its name is looked up (settings are read whole before the library); one that is gone gets no name */
const quickName = (p: string, view?: string) => (view === "smart" ? (store.settings.smart ?? []).find((x) => x.id === p)?.name ?? "" : (p.split("::").pop() || p).replace(/^\d+\s*·\s*/, ""));

function AppInner() {
  useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
  // 2.8: the tab you were on comes back after a reload (a link that asks for something still starts on Today)
  const [tab, setTab] = useState<Tab>(() => { try { if (new URLSearchParams(location.search).get("do")) return "today"; } catch { /* no address to read */ } return loadPlace().tab ?? "today"; });
  // A session interrupted by a reload comes back where it was.
  const [study, setStudy] = useState<(StudyScope & { boss?: string }) | null>(() => { const r = loadSession(); return r ? { ...r.scope, path: r.scope.path, resume: r } : null; });
  // 2.3: a session is looked at first (SyncGate: one cheap look at the other device, a question only when it is ahead). With
  // nothing to look at the session opens in the same tick, as before. A fixed list (a drill, missed cards) and practice open directly.
  const gate = useStudyGate<StudyScope>((scope, fresh) => { if (fresh && scope.resume) { clearSavedSession(); const { resume: _old, ...rest } = scope; void _old; setStudy(rest); } else setStudy(scope); });
  const startStudy = (path: string, view: View = "decks", extra: Partial<StudyScope> = {}) => { const scope: StudyScope = { path, view, ...extra }; if (scope.preset || scope.practice) { gate.cancel(); setStudy(scope); } else gate.start(scope); };
  // (a session a reload brought back with nothing answered in it yet is a start like any other)
  const resumeSeen = useRef(false); const resumeWaits = useRef<StudyScope | null>(null);
  if (store.loaded && !resumeSeen.current) { resumeSeen.current = true; const r = study?.resume; if (study && !study.quick && study.boss === undefined && r && !r.fixed && !r.done && !r.results.length && studyLookWanted()) { resumeWaits.current = study; setStudy(null); } }
  useEffect(() => { const s = resumeWaits.current; if (s) { resumeWaits.current = null; gate.start(s); } });
  const startBoss = (path: string, view: View, name: string) => { gate.cancel(); setStudy({ path, view, boss: name }); };
  const [update, setUpdate] = useState<(() => void) | null>(null);
  const busyNow = useSyncExternalStore(onBusyChange, isBusy, isBusy); // an import running: the update waits for it
  const [inbox, setInbox] = useState(false);
  const [take, setTakeNow] = useState<OutboxCard | null>(null);
  const setTake = (c: OutboxCard | null) => { keepWaiting(c); setTakeNow(c); }; // kept for this tab, so a reload does not lose a card that waits for a tap
  // 2.9: one quiet line when something came in from Citrus, with Undo (a card taken back stays away: it is deleted like any other)
  useEffect(() => { const f = store.fromCitrus; if (!f) return; store.fromCitrus = null; snackbar(`From Citrus: ${f.n === 1 ? "a card" : f.n + " cards"} in the Inbox deck`, f.noteIds.length ? () => { void store.deleteNotes(f.noteIds); } : undefined); });
  // 2.8: each tab keeps how far it was scrolled, across tab changes and a reload. While a session, the Inbox or a sheet covers
  // the tab, scrolling is not the tab's.
  const where = useRef({ tab, covered: false }); where.current = { tab, covered: study !== null || inbox };
  useEffect(() => { savePlace({ tab }); if (!store.loaded || study !== null || inbox) return; return restoreScroll(tab); }, [tab, store.loaded, study === null, inbox]);
  useEffect(() => {
    const onScroll = () => { const w = where.current; if (!w.covered && !scrollBusy() && !document.querySelector(".sheet-backdrop, [role=dialog], .rd-view")) keepScroll(w.tab, window.scrollY); };
    const onHide = () => savePlace({}, true); const onVis = () => { if (document.visibilityState === "hidden") onHide(); };
    window.addEventListener("scroll", onScroll, { passive: true }); window.addEventListener("pagehide", onHide); document.addEventListener("visibilitychange", onVis);
    return () => { window.removeEventListener("scroll", onScroll); window.removeEventListener("pagehide", onHide); document.removeEventListener("visibilitychange", onVis); };
  }, []);
  const [libraryTarget, setLibraryTarget] = useState<{ view: View; path: string; query?: string; only?: "flagged" | "improve" | "suspended" | "leech" | "overfilled"; n: number } | null>(null);
  // 2.19: "Needs a fix or an idea" (the last thing in Settings) sends the open page along, in plain words
  const fixScreen = useRef(""); fixScreen.current = study ? "Study" : inbox ? "Inbox" : tab === "today" ? "Today" : tab === "library" ? "Library" : tab === "read" ? "Read" : tab === "progress" ? "Progress" : "Settings";
  useEffect(() => { if (store.loaded) startFeedback(() => fixScreen.current); });
  const browse = (view: View, path: string, query?: string, only?: "flagged" | "improve" | "suspended" | "leech" | "overfilled") => { setStudy(null); setInbox(false); setTab("library"); setLibraryTarget({ view, path, query, only, n: Date.now() }); };
  const browseTag = (tag: string) => {
    if (tag.startsWith("auto::System::")) browse("systems", tag.slice(14));
    else if (tag.startsWith("auto::Specialty::")) browse("specialties", tag.slice(17));
    else if (tag.startsWith("auto::Exam::")) browse("exams", tag.slice(12));
    else browse("tags", tag);
  };

  // Keyboard everywhere (study has its own keys), the gamepad, and the "?" list of both.
  const [keysOpen, setKeysOpen] = useState(false);
  const [news, setNews] = useState(false); useEffect(() => { if (store.loaded && whatsNewDue(store.cards.size > 0)) setNews(true); }, [store.loaded]);
  // 2.4: a line to hear with no voice able to read it (offline, and only online voices on this device): said once, in words.
  useEffect(() => { const f = (e: Event) => { const lang = String((e as CustomEvent).detail?.lang ?? ""); const de = /^de\b/i.test(lang); snackbar(typeof navigator !== "undefined" && navigator.onLine === false ? `No sound: you are offline and this device has no ${de ? "German " : ""}voice of its own. Cards still work; type or read instead.` : `No sound: the online voice did not start and this device has no ${de ? "German " : ""}voice of its own.`); }; window.addEventListener("yuzu-voice-silent", f); return () => window.removeEventListener("yuzu-voice-silent", f); }, []);
  const [, swipePref] = useState(0); useEffect(() => { const f = () => swipePref((n) => n + 1); window.addEventListener("yuzu-tabswipe", f); return () => window.removeEventListener("yuzu-tabswipe", f); }, []);
  useEffect(() => { startGamepad(); warmScreens(); }, []);
  useEffect(() => {
    const tabs: Tab[] = ["today", "library", "read", "progress", "settings"];
    const onTab = (e: Event) => { if (study || document.querySelector(".sheet-backdrop, [role=dialog], .rd-view")) return; /* not behind a sheet */ const d = (e as CustomEvent).detail as number; setInbox(false); setTab((t) => tabs[(tabs.indexOf(t) + d + tabs.length) % tabs.length]); };
    const onStudy = () => { if (!study && store.loaded && !document.querySelector(".sheet-backdrop, [role=dialog], .rd-view")) startStudy(""); }; // 2.1: not behind an open book
    const onKeys = () => setKeysOpen(true);
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null; if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      // Esc (pad B) in a text field outside a sheet: a search box empties first; then the field lets go of the keys.
      if (e.key === "Escape" && !study && t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA") && !/^(range|checkbox|radio)$/.test((t as HTMLInputElement).type) && !t.closest(".sheet-backdrop, [role=dialog]")) {
        const f = t as HTMLInputElement; e.preventDefault();
        if (f.value && (f.type === "search" || /^search/i.test(f.placeholder))) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(f, ""); f.dispatchEvent(new Event("input", { bubbles: true })); }
        else f.blur();
        return;
      }
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      // The hold menu of the focused row: the ContextMenu key, Shift+F10 or M (right-click and pad Y do the same).
      const holder = (document.activeElement as HTMLElement | null)?.closest?.("[data-hold]");
      if (holder && !study && (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10") || e.key.toLowerCase() === "m")) {
        e.preventDefault(); const r = holder.getBoundingClientRect(); holder.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + Math.min(40, r.width / 2), clientY: r.bottom - 4 })); return;
      }
      if (e.key === "?") { e.preventDefault(); if (!document.querySelector('[role=dialog][aria-label="Controls"]')) setKeysOpen(true); return; } // on top of any sheet; Esc unwinds one at a time
      if (study || document.querySelector(".sheet-backdrop, [role=dialog], .rd-view")) return; // 2.1: an open book keeps its own keys (S, G, L and W used to act behind it)
      const k = e.key.toLowerCase(); const go = (x: Tab) => { e.preventDefault(); setInbox(false); setTab(x); };
      if (k === "t") go("today"); else if (k === "l") go("library"); else if (k === "r") go("read"); else if (k === "p") go("progress"); else if (k === "s") go("settings"); // 2.4: R opens Read (free outside a study session and an open book, which keep their own R)
      else if (k === "/") { e.preventDefault(); const q = [...document.querySelectorAll<HTMLInputElement>('input[type=search], input[placeholder^="Search"]')].find(shownEl); if (q) q.focus(); else { setTab("library"); setTimeout(() => document.querySelector<HTMLInputElement>('input[type=search], input[placeholder^="Search"]')?.focus(), 80); } }
      else if (k === "n" || k === "c" || k === "w") { e.preventDefault(); setTab("today"); store.openOnToday(k === "n" ? "add" : k === "c" ? "capture" : "workload"); }
      else if (k === "g") { e.preventDefault(); startStudy(""); }
      else if (e.key === "Enter" && tab === "today" && (!t || t === document.body || !!t.closest('nav.tabs [aria-current="page"]'))) { e.preventDefault(); startStudy(""); } // 2.1: Enter on another tab's button opens that tab
    };
    // 2.15: "Read the story" (ui/StorySwitch.tsx): the deck's story cards in order, as a run that saves nothing
    const onStory = (e: Event) => { const d = (e as CustomEvent).detail ?? {}; const home = String(d.home ?? ""); if (!home || study) return; let cards = store.storyCards(home); if (!cards.length) return;
      if (!d.fresh) { let at = ""; try { at = localStorage.getItem("yuzu-story-at:" + home) ?? ""; } catch { at = ""; } const i = cards.findIndex((c) => c.id === at); if (i > 0) cards = cards.slice(i); }
      startStudy(home, "decks", { preset: cards, practice: true, story: true, title: "The story of " + (home.split("::").pop() ?? home) }); };
    window.addEventListener("yuzu-story-read", onStory);
    window.addEventListener("keydown", onKey); window.addEventListener("yuzu-tab", onTab); window.addEventListener("yuzu-study", onStudy); window.addEventListener("yuzu-keys", onKeys);
    return () => { window.removeEventListener("yuzu-story-read", onStory); window.removeEventListener("keydown", onKey); window.removeEventListener("yuzu-tab", onTab); window.removeEventListener("yuzu-study", onStudy); window.removeEventListener("yuzu-keys", onKeys); };
  });

  // Sketchy out, once (the user's call, 12/11/2026): after start-up settles, with Undo while the app is open.
  useEffect(() => {
    if (!store.loaded || store.keepSketchy) return;
    let live = true; // waits for a pause in tapping and an idle moment (a walk over every note)
    store.whenIdle(async () => { if (!live) return; const r = await store.stripSketchyOnce().catch(() => null); if (r && r.notes) snackbar(`Sketchy removed from ${r.notes.toLocaleString()} notes (${r.tags.toLocaleString()} tags)`, async () => { const n = await store.restoreSketchy(); snackbar(`Sketchy put back on ${n.toLocaleString()} notes`); }); }, 4000);
    return () => { live = false; };
  }, [store.loaded]);

  // Deep links from Citrus (HUB.md): ?from=citrus&do=<id> jumps straight there, then the address is cleaned up.
  useEffect(() => {
    const q = new URLSearchParams(location.search); const act = q.get("do"); const from = q.get("from");
    // ← Citrus only while this visit came from Citrus: a plain open of Yuzu clears it. Back goes to the page that opened Yuzu.
    try {
      if (from === "citrus") { sessionStorage.setItem("yuzu-from", "citrus"); const ref = document.referrer ? new URL(document.referrer) : null; if (ref && /^https?:$/.test(ref.protocol) && ref.origin + ref.pathname !== location.origin + location.pathname) sessionStorage.setItem("yuzu-from-url", ref.origin + ref.pathname); }
      else { sessionStorage.removeItem("yuzu-from"); sessionStorage.removeItem("yuzu-from-url"); }
    } catch { /* fine */ }
    if (!store.loaded) return; // (the lines above run at mount, before Today first shows the chip)
    if (act !== "take") { const w = waitingCard(); if (w) { if (store.outboxTaken[w.id]) keepWaiting(null); else setTakeNow(w); } } // a card that was waiting for a tap when the page reloaded
    if (!act && !from) return;
    const hash = location.hash; // (read before the address is cleaned: a hand-over link carries its item there)
    try { history.replaceState(history.state, "", location.pathname + (act === "take" ? "" : location.hash)); } catch { /* fine */ }
    const exam = (store.settings.deadlines ?? []).filter((d) => d.date >= store.isoToday()).sort((a, b) => (a.date < b.date ? -1 : 1))[0];
    // 2.9: one thing handed over from Citrus by link. Its text came in the address, which anyone can write: it is saved at
    // once only when Citrus's own file on Drive lists the same id; otherwise it is shown and waits for a tap.
    if (act === "take") { const item = parseOutboxHash(hash); if (!item) snackbar("That link from Citrus carried nothing Yuzu can take"); else if (store.outboxTaken[item.id]) snackbar("Already in Yuzu"); else if (store.outboxKnows(item.id)) void store.takeOutbox([item], false); else setTake(item); return; }
    if (act === "open") { const id = (q.get("id") ?? "").slice(0, 400); let there = false; try { there = !!id && store.cardsIn(id, "decks").length > 0; } catch { /* not a deck */ } if (there) browse("decks", id); else { setStudy(null); setInbox(false); setTab("library"); if (id) snackbar("That deck is not in Yuzu on this device"); } return; }
    if (act === "review" || act === "study") startStudy("");
    else if (act === "drill") startStudy("", "decks", { preset: store.drillQueue(30), title: "Mixed drill" });
    else if (act === "exam" && exam) startStudy(exam.path, exam.view, { preset: store.examWeakest(exam), title: exam.name + " · weakest" });
    else if (act === "leeches") browse("decks", "", undefined, "leech");
    else if (act === "practice") { setStudy(null); setInbox(false); setTab("today"); /* 2.19: an old link from Citrus; the sheet is gone */ }
    else if (act === "capture" || act === "workload" || act === "add") { setStudy(null); setInbox(false); setTab("today"); store.openOnToday(act); }
    else if (act === "settings") { setStudy(null); setTab("settings"); }
    else if (act === "exam") snackbar("No exam date set yet (Settings → Exam countdown)");
    else if (act) snackbar(`This link asks for “${act.slice(0, 40)}”, which Yuzu doesn't know — opened Today`);
  }, [store.loaded]);

  useEffect(() => {
    const onUpdate = (e: Event) => setUpdate(() => (e as CustomEvent).detail as () => void);
    window.addEventListener("yuzu:update", onUpdate);
    return () => window.removeEventListener("yuzu:update", onUpdate);
  }, []);

  const kept = useRef<Set<Tab>>(new Set()); const lastTab = useRef<Tab | null>(null);
  // 2.16: the tab that was pressed is marked in the bar at once; its screen follows (a first visit builds it, which can take a moment)
  const [wish, setWish] = useState<Tab | null>(null); useEffect(() => { setWish(null); }, [tab]);
  const pressTab = (k: Tab) => { if (k === tab) { setTab(k); return; } setWish(k); startTransition(() => setTab(k)); };
  // 2.17: while a large library is being read, the start screen shows the numbers Today last had (kept on this device)
  const [lastToday] = useState(() => loadTodayLast());
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 8000); return () => clearTimeout(t); }, []);
  if (store.tabBusy || store.movedAway) return <div className="screen" style={{ display: "flex", flexDirection: "column", gap: 14, alignItems: "center", justifyContent: "center", minHeight: "80dvh", textAlign: "center" }}><YuzuMark size={56} /><h1 style={{ margin: 0 }}>Open in another tab</h1><p className="muted" style={{ maxWidth: 340, margin: 0 }}>Yuzu is already open in another tab or window on this device. One copy at a time keeps your reviews and edits from overwriting each other.</p><button className="btn primary" disabled={store.movedAway} onClick={() => store.useHere()}>Use Yuzu here</button></div>;
  if (store.loadError) return <Recovery error={store.loadError} />;
  // 2.18: a session on the ready cards runs while the library is still being read (the same Study stays up when it is in).
  const quickOpen = !store.loaded && !!store.quick && study !== null && study.quick === true && study.boss === undefined;
  /** The ready cards still to study: one answered meanwhile (a session opened and left before the library was in) is not offered twice. */
  const quickIds = (now = Date.now()) => (store.quick ? store.quick.ids.filter((id) => { const c = store.cards.get(id); return !!c && !c.suspended && (c.state === "new" || c.due <= now); }) : []);
  const startQuick = () => { const q = store.quick; if (!q) return; const now = Date.now(); const ids = quickIds(now); if (!ids.length) return; const scope = { path: q.path, view: q.view, only: q.only }; gate.start({ ...scope, quick: true, resume: { scope, ids, idx: 0, plan: ids.length, done: 0, results: [], startedAt: now, savedAt: now } }); };
  if (!store.loaded && !quickOpen) {
    return <div className="screen" style={{ display: "flex", flexDirection: "column", gap: 16, alignItems: "center", justifyContent: "center", minHeight: "80dvh" }}><YuzuMark size={64} /><div className="px muted" style={{ fontSize: 10, lineHeight: "10px" }}>loading…{store.loadProgress > 0 && ` ${Math.round(store.loadProgress * 100)}%`}</div>{store.loadProgress > 0 && <div className="load-bar" role="progressbar" aria-label="Loading your cards" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(store.loadProgress * 100)}><i style={{ width: `${Math.round(store.loadProgress * 100)}%` }} /></div>}<Waiting progress={store.loadProgress} />{lastToday && <div className="small muted" data-testid="start-last" style={{ textAlign: "center", lineHeight: 1.5 }}><b style={{ fontSize: 22, color: "var(--text, inherit)" /* 2.19.1: it was drawn in the page's own ground colour, so the number could not be seen */ }}>{lastToday.ready.toLocaleString()}</b> ready when you last looked<br />{lastToday.review.toLocaleString()} due · {lastToday.learning.toLocaleString()} learning · {lastToday.fresh.toLocaleString()} new · {lastToday.done.toLocaleString()} done that day</div>}{store.quick && study === null && (() => { const n = quickIds().length; return n > 0 && <div style={{ textAlign: "center" }} data-testid="quick"><button className="btn primary" data-testid="quick-study" data-pad-first="" disabled={gate.busy} onClick={startQuick}>Study now</button><div className="small muted" style={{ marginTop: 8, maxWidth: 300 }}>{n.toLocaleString()} card{n === 1 ? " is" : "s are"} ready{store.quick!.path && quickName(store.quick!.path, store.quick!.view) ? ` in ${quickName(store.quick!.path, store.quick!.view)}` : ""}. The rest of your library loads meanwhile.</div></div>; })()}{gate.node}{slow && !store.quick && <div className="small muted" style={{ textAlign: "center" }}>Still loading… a large collection can take a few seconds.<br /><button className="btn" style={{ marginTop: 10 }} onClick={repairApp}>Repair app</button></div>}</div>;
  }
  // 2.16: which tabs stay built. A session or a boss fight takes the whole page, as before, so nothing is kept across one.
  // A tab left with a sheet or a dialog open is not kept either: its sheet must not stay on the page behind the next tab.
  if (study !== null) { kept.current.clear(); lastTab.current = null; }
  else {
    if (lastTab.current && lastTab.current !== tab && document.querySelector(".sheet-backdrop, [role=dialog]")) kept.current.delete(lastTab.current);
    if (!inbox && KEPT_TABS.includes(tab)) kept.current.add(tab);
    lastTab.current = tab;
  }
  const has = (k: Tab) => kept.current.has(k), on = (k: Tab) => !inbox && tab === k;
  if (study !== null && study.boss !== undefined) return <Boss path={study.path} view={study.view ?? "decks"} name={study.boss} onExit={() => setStudy(null)} />;
  if (study !== null) return <><Study {...study} onExit={() => setStudy(null)} onBrowseTag={browseTag} onSearch={(q) => browse("decks", "", q)} />{keysOpen && <Suspense fallback={null}><ShortcutsSheet onClose={() => setKeysOpen(false)} /></Suspense>}</>;

  return (
    <div className="app">
      <main id="main" className="app-main">
      <Suspense fallback={<Wait />}>{inbox && <Inbox onClose={() => setInbox(false)} />}
      {has("today") && <Kept on={on("today")}><Today onStudy={startStudy} onInbox={() => setInbox(true)} onSearch={(q) => browse("decks", "", q)} onBoss={startBoss} onFilter={(f) => browse("decks", "", undefined, f)} onTab={setTab} onBrowse={(v, p) => browse(v, p)} /></Kept>}
      {has("library") && <Kept on={on("library")}><Library key={libraryTarget?.n ?? 0} onStudy={startStudy} onBoss={startBoss} initial={libraryTarget} /></Kept>}
      {!inbox && tab === "read" && <Suspense fallback={<div className="screen"><p className="small muted">Opening the reader…</p></div>}><Reader onStudy={(path) => startStudy(path)} /></Suspense>}
      {has("progress") && <Kept on={on("progress")}><Progress onBoss={startBoss} /></Kept>}
      {!inbox && keysOpen && <Suspense fallback={null}><ShortcutsSheet onClose={() => setKeysOpen(false)} /></Suspense>}
      {!inbox && news && !keysOpen && <WhatsNew onClose={() => setNews(false)} />}
      {has("settings") && <Kept on={on("settings")}><Settings onInbox={() => setInbox(true)} /></Kept>}
      </Suspense>
      </main>
      {store.saveError && <div className="toast row" role="alert" style={{ borderColor: "var(--again)" }}>Changes are not being saved ({store.saveError}). <button className="btn" style={{ minHeight: 32, padding: "4px 12px" }} onClick={downloadBackup}>Back up now</button></div>}
      {update && <div className="toast row" role="status">{busyNow ? "New version ready: it installs once the import finishes" : "New version ready"} <button className="btn primary" style={{ minHeight: 32, padding: "4px 12px" }} disabled={busyNow} onClick={() => whenIdle(update)}>Update</button></div>}
      {gate.node}
      {take && <Sheet title="From Citrus: a card" onClose={() => setTake(null)} testId="take-sheet">
        <p className="small muted" style={{ marginTop: 0 }}>This came in by a link. Save it only if you sent it from Citrus.</p>
        <div className="card-box" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }} data-testid="take-front">{take.front}</div>
        {take.back && <div className="card-box" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginTop: 8 }} data-testid="take-back">{take.back}</div>}
        <div className="row" style={{ marginTop: 12 }}><button className="btn primary grow" data-testid="take-save" onClick={() => { const it = take; setTake(null); void store.takeOutbox([it], false); }}>Save to the Inbox deck</button><button className="btn" data-testid="take-no" onClick={() => setTake(null)}>Not now</button></div>
      </Sheet>}
      <TabSwipe enabled={!study && !inbox &&(() => { try { return localStorage.getItem("yuzu-tabswipe") !== "0"; } catch { return true; } })()} onSwipe={(d) => { const order: Tab[] = ["today", "library", "read", "progress", "settings"]; const i = order.indexOf(tab) + d; if (i < 0 || i >= order.length || document.querySelector(".sheet-backdrop, [role=dialog]")) return; setTab(order[i]); }} />
      <nav className="tabs" aria-label="Sections">
        {([["today", "Today", <IconToday />], ["library", "Library", <IconLibrary />], ["read", "Read", <IconRead />], ["progress", "Progress", <IconProgress />], ["settings", "Settings", <IconSettings />]] as const).map(([k, label, icon]) => (
          <button key={k} className={"tab" + ((wish ?? tab) === k ? " active" : "")} aria-current={(wish ?? tab) === k ? "page" : undefined} data-hint={TAB_HINTS[k]} onClick={() => { if (tab === k && !inbox) { keepScroll(k, 0); window.scrollTo(0, 0); } /* 2.8: the tab you are on, pressed again, goes to its top; another tab opens where you left it */ if (inbox) { setTab(k); setInbox(false); } else pressTab(k); }}>{icon}{label}</button>
        ))}
      <button className="tab rail-only" aria-label="Keyboard and gamepad" data-hint="Controls|Keyboard, mouse and gamepad all work at once. Press ? (or View on a pad) any time." onClick={() => setKeysOpen(true)}><b style={{ fontSize: 20, lineHeight: "20px" }}>?</b><span>Keys</span></button></nav>
    </div>
  );
}
