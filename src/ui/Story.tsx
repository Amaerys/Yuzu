// Today's three doors (cards, the story, reading), the short scene before a story session, and the story map.
import { lazy, Suspense, useState } from "react";
import { pref, useMedia } from "./kit";
import { store } from "../lib/store";
import { currentStory, lastRead, readingMinutesToday, readingStats, stories, type StoryNow } from "../lib/story";
const StoryExtras = lazy(() => import("./StoryExtras").then((m) => ({ default: m.StoryExtras })));
type Extra = { root: string; deck?: string; mode: "listen" | "who" } | null;

export function Doors({ ready, mins, onCards, onStory, onRead }: { ready: number; mins: number; onCards: () => void; onStory: (root: string) => void; onRead: (id?: string) => void }) {
  const story = currentStory(); const read = lastRead(); const readMin = readingMinutesToday();
  const [gate, setGate] = useState<StoryNow | null>(null); const [map, setMap] = useState(false); const [extra, setExtra] = useState<Extra>(null);
  return (
    <div className="doors" data-testid="doors">
      <button className="door" onClick={onCards} disabled={!ready} data-hint="Study cards|Everything that is ready today, mixed.">
        <span className="door-k">Cards</span><b>{ready ? `${ready.toLocaleString()} ready` : "All done"}</b><span className="small muted">{ready ? `about ${mins} min` : "nothing due right now"}</span>
      </button>
      <button className="door" onClick={() => (story ? setGate(story) : setMap(true))} disabled={!stories().length} data-hint={story?.play ? "Continue the story|Goes on where your deck stands, in its order: the story and the exercises between its chapters." : "Continue the story|The next lines of your story, in order, on their own."}>
        <span className="door-k">Story</span><b>{story ? story.current?.title ?? story.title : stories().length ? "Story finished" : "No story yet"}</b><span className="small muted">{story ? (story.play && story.play.line > 0 ? `line ${story.play.line.toLocaleString()} of ${story.play.total.toLocaleString()}` : `line ${story.line} of ${story.total}`) : stories().length ? "open the map" : "import a story deck"}</span>
      </button>
      <button className="door" onClick={() => onRead(read?.id)} data-hint="Continue reading|Your books and texts. Opens where you stopped.">
        <span className="door-k">Read</span><b>{read ? read.title : "Open the shelf"}</b><span className="small muted">{read ? `${read.pct}% read` : "books, PDFs, stories"}{readMin ? ` · ${readMin} min today` : ""}</span>
      </button>
      {gate && <StoryGate story={gate} onClose={() => setGate(null)} onBegin={() => { const r = gate.root; setGate(null); onStory(r); }} onMap={() => { setGate(null); setMap(true); }} onExtra={(mode) => { const g = gate; setGate(null); setExtra({ root: g.root, deck: g.current?.deck, mode }); }} />}
      {map && <StoryMap onClose={() => setMap(false)} onStudy={(root) => { setMap(false); onStory(root); }} onExtra={(root, mode) => { setMap(false); setExtra({ root, mode }); }} />}
      {extra && <Suspense fallback={null}><StoryExtras {...extra} onClose={() => setExtra(null)} /></Suspense>}
    </div>
  );
}

/** Before a story session: the chapter, and the last lines you studied as a short scene (the recap is made from the cards). */
function StoryGate({ story, onClose, onBegin, onMap, onExtra }: { story: StoryNow; onClose: () => void; onBegin: () => void; onMap: () => void; onExtra: (mode: "listen" | "who") => void }) {
  const ch = story.current; const first = !!ch && ch.seen === 0;
  return (
    <div className="story-gate" role="dialog" aria-label="Continue the story" onKeyDown={(e) => { if (e.key === "Escape") onClose(); /* 2.1: Enter on Map, Not now or a link presses that button (and only that); elsewhere it begins */ if (e.key === "Enter" && !(e.target as HTMLElement | null)?.closest?.("button, a, input, textarea, select")) onBegin(); }}>
      <div className="story-gate-in">
        <span className="door-k">{ch?.group || story.title}</span>
        <h2>{ch?.title ?? story.title}</h2>
        <p className="small muted">{first ? "A new chapter begins." : story.play && story.play.line > 0 ? `Line ${story.play.line.toLocaleString()} of ${story.play.total.toLocaleString()}` : `Line ${story.line} of ${story.total}`} · {ch ? `${ch.seen} of ${ch.lines} lines in this chapter` : ""}</p>
        {story.play && <p className="small muted" data-testid="story-gate-order">Your deck is played in order: this goes on where it stands, exercises included.</p>}
        {story.last.length > 0 && <div className="story-recap"><span className="door-k">Zuletzt</span>{story.last.map((l, i) => <p key={i}>{l.de}{l.en && <small>{l.en}</small>}</p>)}</div>}
        <div className="row"><button className="btn primary grow" autoFocus onClick={onBegin}>{first ? "Begin the chapter" : "Go on"}</button><button className="btn" onClick={onMap}>Map</button><button className="btn" onClick={onClose}>Not now</button></div>
        {story.seen > 0 && <div className="story-extra-links small"><button className="link-btn" onClick={() => onExtra("listen")}>Listen to the chapter</button><button className="link-btn" onClick={() => onExtra("who")}>Who's who</button></div>}
      </div>
    </div>
  );
}

export function StoryMap({ onClose, onStudy, onExtra }: { onClose: () => void; onStudy: (root: string) => void; onExtra?: (root: string, mode: "listen" | "who") => void }) {
  const all = stories();
  // What was said at each chapter's choice cards, the first time (kept with the settings, so every device shows it).
  const said = new Map<string, { t: string; ok: boolean }[]>();
  for (const [nid, v] of Object.entries(store.settings.storySaid ?? {})) { if (!v) continue; const src = store.cardsOfNote(nid)[0]?.source; if (!src) continue; const a = said.get(src); if (a) a.push(v); else said.set(src, [v]); }
  return (
    <div className="story-gate" role="dialog" aria-label="Story map" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="story-gate-in story-map">
        <div className="row" style={{ justifyContent: "space-between" }}><h2>Story map</h2><button className="btn" autoFocus onClick={onClose}>Close</button></div>
        {!all.length && <p className="small muted">No story deck yet. Any deck can be one: Library → hold the deck → Deck options → Story or course.</p>}
        {all.map((s) => { let group = "\u0000"; return (
          <div key={s.root} className="map-story">
            <div className="row" style={{ justifyContent: "space-between" }}><b>{s.title}</b><span className="small muted">{s.seen} of {s.total} lines</span></div>
            <ol className="map-list">{s.chapters.map((c) => { const head = c.group !== group ? ((group = c.group), c.group) : ""; const done = c.seen >= c.lines; const now = s.current?.deck === c.deck;
              return (<li key={c.deck} className={(done ? "done" : c.open ? "open" : "locked") + (now ? " now" : "")}>
                {head && <span className="map-realm">{head}</span>}
                <span className="map-dot" aria-hidden="true">{done ? "●" : c.open ? "◐" : "○"}</span><span className="map-t">{c.open || s.kind === "course" ? c.title : c.title.replace(/·.*$/, "· …")}</span><span className="small muted">{c.open ? `${c.seen}/${c.lines}` : "closed"}</span>
                {c.open && (said.get(c.deck) ?? []).slice(0, 3).map((v, i) => <div key={i} className="story-said" data-testid="story-said">You said: “{v.t}” {v.ok ? "✓" : "✗"}</div>)}
              </li>); })}</ol>
            {s.line !== null && <button className="btn primary block" onClick={() => onStudy(s.root)}>Go on: {s.current?.title ?? s.title}</button>}
            {onExtra && s.seen > 0 && <div className="story-extra-links small"><button className="link-btn" onClick={() => onExtra(s.root, "listen")}>Listen</button><button className="link-btn" onClick={() => onExtra(s.root, "who")}>Who's who</button></div>}
          </div>); })}
      </div>
    </div>
  );
}

/** The side board on a very wide screen (the 27" monitor): the week ahead, where each story stands, and reading.
 *  Beside Today's main column, never instead of it; phones and tablets never see it. Switch: Settings → Look and sound. */
export function TodayBoard({ onStudy, onRead, week, overdue }: { onStudy: (root: string) => void; onRead: () => void; /** 2.4: Today's own forecast (reviews falling due each day, overdue apart): the board counted learning steps and the backlog into "today", so the two charts on one screen said "today 19" and "today 0" */ week: number[]; overdue: number }) {
  const wide = useMedia("(min-width: 1700px)"); store.getVersion();
  if (!wide || !pref("yuzu-board", true)) return null;
  const max = Math.max(1, ...week); const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]; const today = new Date().getDay();
  const all = stories(); const read = lastRead(); const r = readingStats();
  return (
    <aside className="today-board" data-testid="today-board" aria-label="Board">
      <section><h3>The week ahead</h3>
        <div className="tb-week">{week.map((n, i) => <div key={i} className={i === 0 ? "now" : ""} title={`${n.toLocaleString()} reviews`}><i style={{ height: Math.max(3, Math.round((n / max) * 64)) }} /><b className="num">{n > 999 ? Math.round(n / 100) / 10 + "k" : n}</b><span>{i === 0 ? "today" : names[(today + i) % 7]}</span></div>)}</div>
        <div className="small muted" style={{ marginTop: 6 }}>Reviews falling due each day.{overdue > 0 ? ` Plus ${overdue.toLocaleString()} overdue, in today's session.` : ""}</div>
      </section>
      {all.length > 0 && <section><h3>{all.some((s) => s.kind === "story") ? "Stories" : "Courses"}</h3>
        {all.slice(0, 4).map((s) => <button key={s.root} className="tb-row" disabled={s.line === null} onClick={() => onStudy(s.root)}>
          <span className="tb-t"><b>{s.title}</b><span className="small muted">{s.line === null ? "all lines started" : s.current ? (s.kind === "course" || s.current.open ? s.current.title : s.current.title.replace(/·.*$/, "· …")) : ""}</span></span>
          <span className="tb-bar"><i style={{ width: (s.total ? (s.seen / s.total) * 100 : 0) + "%" }} /></span><span className="small muted num">{s.seen.toLocaleString()} / {s.total.toLocaleString()}</span>
        </button>)}
      </section>}
      <section><h3>Reading</h3>
        {read ? <button className="tb-row" onClick={onRead}><span className="tb-t"><b>{read.title}</b><span className="small muted">{Math.round(read.pct)}% read</span></span><span className="tb-bar"><i style={{ width: read.pct + "%" }} /></span></button> : <p className="small muted" style={{ margin: 0 }}>Nothing open yet. Books, PDFs and your stories are on the Read tab.</p>}
        <div className="small muted" style={{ marginTop: 6 }}>{r.today} min today · {r.week} min this week</div>
      </section>
    </aside>
  );
}
