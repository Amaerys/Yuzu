// Today's three doors (cards, the story, reading), the short scene before a story session, and the story map.
import { useState } from "react";
import { store } from "../lib/store";
import { currentStory, lastRead, readingMinutesToday, stories, type StoryNow } from "../lib/story";

export function Doors({ ready, mins, onCards, onStory, onRead }: { ready: number; mins: number; onCards: () => void; onStory: (root: string) => void; onRead: (id?: string) => void }) {
  const story = currentStory(); const read = lastRead(); const readMin = readingMinutesToday();
  const [gate, setGate] = useState<StoryNow | null>(null); const [map, setMap] = useState(false);
  return (
    <div className="doors" data-testid="doors">
      <button className="door" onClick={onCards} disabled={!ready} data-hint="Study cards|Everything that is ready today, mixed.">
        <span className="door-k">Cards</span><b>{ready ? `${ready.toLocaleString()} ready` : "All done"}</b><span className="small muted">{ready ? `about ${mins} min` : "nothing due right now"}</span>
      </button>
      <button className="door" onClick={() => (story ? setGate(story) : setMap(true))} disabled={!stories().length} data-hint="Continue the story|The next lines of your story, in order, on their own.">
        <span className="door-k">Story</span><b>{story ? story.current?.title ?? story.title : stories().length ? "Story finished" : "No story yet"}</b><span className="small muted">{story ? `line ${story.line} of ${story.total}` : stories().length ? "open the map" : "import a story deck"}</span>
      </button>
      <button className="door" onClick={() => onRead(read?.id)} data-hint="Continue reading|Your books and texts. Opens where you stopped.">
        <span className="door-k">Read</span><b>{read ? read.title : "Open the shelf"}</b><span className="small muted">{read ? `${read.pct}% read` : "books, PDFs, stories"}{readMin ? ` · ${readMin} min today` : ""}</span>
      </button>
      {gate && <StoryGate story={gate} onClose={() => setGate(null)} onBegin={() => { const r = gate.root; setGate(null); onStory(r); }} onMap={() => { setGate(null); setMap(true); }} />}
      {map && <StoryMap onClose={() => setMap(false)} onStudy={(root) => { setMap(false); onStory(root); }} />}
    </div>
  );
}

/** Before a story session: the chapter, and the last lines you studied as a short scene (the recap is made from the cards). */
function StoryGate({ story, onClose, onBegin, onMap }: { story: StoryNow; onClose: () => void; onBegin: () => void; onMap: () => void }) {
  const ch = story.current; const first = !!ch && ch.seen === 0;
  return (
    <div className="story-gate" role="dialog" aria-label="Continue the story" onKeyDown={(e) => { if (e.key === "Escape") onClose(); if (e.key === "Enter") onBegin(); }}>
      <div className="story-gate-in">
        <span className="door-k">{ch?.group || story.title}</span>
        <h2>{ch?.title ?? story.title}</h2>
        <p className="small muted">{first ? "A new chapter begins." : `Line ${story.line} of ${story.total}`} · {ch ? `${ch.seen} of ${ch.lines} lines in this chapter` : ""}</p>
        {story.last.length > 0 && <div className="story-recap"><span className="door-k">Zuletzt</span>{story.last.map((l, i) => <p key={i}>{l.de}{l.en && <small>{l.en}</small>}</p>)}</div>}
        <div className="row"><button className="btn primary grow" autoFocus onClick={onBegin}>{first ? "Begin the chapter" : "Go on"}</button><button className="btn" onClick={onMap}>Map</button><button className="btn" onClick={onClose}>Not now</button></div>
      </div>
    </div>
  );
}

export function StoryMap({ onClose, onStudy }: { onClose: () => void; onStudy: (root: string) => void }) {
  const all = stories();
  // What was said at each chapter's choice cards, the first time (kept with the settings, so every device shows it).
  const said = new Map<string, { t: string; ok: boolean }[]>();
  for (const [nid, v] of Object.entries(store.settings.storySaid ?? {})) { if (!v) continue; const src = store.cardsOfNote(nid)[0]?.source; if (!src) continue; const a = said.get(src); if (a) a.push(v); else said.set(src, [v]); }
  return (
    <div className="story-gate" role="dialog" aria-label="Story map" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="story-gate-in story-map">
        <div className="row" style={{ justifyContent: "space-between" }}><h2>Story map</h2><button className="btn" autoFocus onClick={onClose}>Close</button></div>
        {!all.length && <p className="small muted">No story deck yet. A story is a deck built in sequence on a shelf called “Geschichte” or “Story”.</p>}
        {all.map((s) => { let group = "\u0000"; return (
          <div key={s.root} className="map-story">
            <div className="row" style={{ justifyContent: "space-between" }}><b>{s.title}</b><span className="small muted">{s.seen} of {s.total} lines</span></div>
            <ol className="map-list">{s.chapters.map((c) => { const head = c.group !== group ? ((group = c.group), c.group) : ""; const done = c.seen >= c.lines; const now = s.current?.deck === c.deck;
              return (<li key={c.deck} className={(done ? "done" : c.open ? "open" : "locked") + (now ? " now" : "")}>
                {head && <span className="map-realm">{head}</span>}
                <span className="map-dot" aria-hidden="true">{done ? "●" : c.open ? "◐" : "○"}</span><span className="map-t">{c.open ? c.title : c.title.replace(/·.*$/, "· …")}</span><span className="small muted">{c.open ? `${c.seen}/${c.lines}` : "closed"}</span>
                {c.open && (said.get(c.deck) ?? []).slice(0, 3).map((v, i) => <div key={i} className="story-said" data-testid="story-said">You said: “{v.t}” {v.ok ? "✓" : "✗"}</div>)}
              </li>); })}</ol>
            {s.line !== null && <button className="btn primary block" onClick={() => onStudy(s.root)}>Go on: {s.current?.title ?? s.title}</button>}
          </div>); })}
      </div>
    </div>
  );
}
