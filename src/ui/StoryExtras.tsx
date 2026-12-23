// Story extras (1.16.0), loaded only when opened: listen to a chapter line by line, and who's who so far.
// Both use only lines you have already seen, so nothing ahead of you in the story is given away.
import { Art } from "./Art";
import { htmlText } from "../lib/htmltext";
import { useEffect, useMemo, useRef, useState } from "react";
import { store } from "../lib/store";
import { deckLang } from "../lib/deckopts";
import { lineText } from "../lib/line";
import { canSpeak, speak, stopSpeaking } from "../lib/voice";
import { normWord } from "../lib/lexicon";
import { whoIsWho, type Who } from "../lib/whoswho";
import { stories } from "../lib/story";
import { SayIt, canRecord } from "./SayIt";
import { codexView, codexFor } from "../lib/codex";
import { isNarrative } from "../lib/narrative";
import { sanitizeHtml } from "../lib/sanitize";

interface Seen { nid: string; deck: string; de: string; en: string; html: string; /** a line of the story (not an exercise's instruction or a quiz question) */ story: boolean }
const strip = (html: string) => htmlText(html.replace(/<(small|span)\b[^>]*>/gi, " "), { skipLabels: true });

/** The lines of a story already seen, in story order. */
function seenLines(root: string): Seen[] {
  const lang = deckLang(store.settings.deckOpts ?? {}, root); const deckOf = new Map<string, string>(); const seen = new Set<string>();
  for (const c of store.cardsIn(root, "decks")) { if (!deckOf.has(c.nid)) deckOf.set(c.nid, c.source); if (c.state !== "new") seen.add(c.nid); }
  const out: Seen[] = [];
  for (const nid of store.lineOrder(root, true).nids) {
    if (!seen.has(nid)) continue; const n = store.notes.get(nid); if (!n) continue; const nt = store.notetypes.get(n.ntid);
    const de = lineText(n, nt, { lang }).replace(/\[tts:[^\]]*\]/g, "").trim(); if (!de) continue;
    out.push({ nid, deck: deckOf.get(nid) ?? root, de, en: nt?.kind === "cloze" ? strip(n.fields[1] ?? "").slice(0, 240) : "", html: n.fields.join(" "), story: isNarrative(n, nt) });
  }
  return out;
}
const chapterName = (root: string, deck: string) => (deck === root ? root.split("::").pop()! : deck.slice(root.length + 2).split("::").pop()!);

export function StoryExtras({ root, deck, mode, onClose }: { root: string; deck?: string; mode: "listen" | "who"; onClose: () => void }) {
  const [tab, setTab] = useState(mode);
  const lines = useMemo(() => seenLines(root), [root]);
  // 2.4: Listen reads the story: its pages and sentences, not the instruction of every exercise between them
  const told = useMemo(() => lines.filter((l) => l.story), [lines]);
  const title = root.split("::").pop();
  return (
    <div className="story-gate" role="dialog" aria-label={tab === "listen" ? "Listen to the story" : "Who's who"} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="story-gate-in story-map story-extras">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div className="row"><button className={"btn" + (tab === "listen" ? " primary" : "")} onClick={() => setTab("listen")}>Listen</button><button className={"btn" + (tab === "who" ? " primary" : "")} onClick={() => setTab("who")}>Who's who</button></div>
          <button className="btn" autoFocus onClick={onClose}>Close</button>
        </div>
        <span className="door-k">{title}</span>
        {!lines.length && !(tab === "who" && codexFor(store.settings.codex, root).length) ? <p className="small muted">Nothing seen yet. Study a few story lines first; both pages fill in as you read.</p>
          : tab === "listen" ? (told.length ? <Listen root={root} lines={told} start={deck} /> : <p className="small muted">No story lines seen yet. Listen fills in as you read the story.</p>) : <WhoPage root={root} lines={lines} />}
      </div>
    </div>
  );
}

/** Listening mode: each line read aloud, then a pause long enough to say it yourself. */
function Listen({ root, lines, start }: { root: string; lines: Seen[]; start?: string }) {
  const lang = deckLang(store.settings.deckOpts ?? {}, root) ?? "de-DE";
  const decks = useMemo(() => [...new Set(lines.map((l) => l.deck))], [lines]);
  const [deck, setDeck] = useState(() => (start && decks.includes(start) ? start : decks[decks.length - 1]));
  const ch = useMemo(() => lines.filter((l) => l.deck === deck), [lines, deck]);
  const [i, setI] = useState(0); const [playing, setPlaying] = useState(false); const [shadow, setShadow] = useState(true); const [words, setWords] = useState(false); const [heard, setHeard] = useState(-1);
  const run = useRef(0);
  useEffect(() => { setI(0); setHeard(-1); }, [deck]);
  useEffect(() => () => { run.current++; stopSpeaking(); }, []);
  async function play(from: number) {
    const me = ++run.current; stopSpeaking(); setPlaying(true);
    for (let k = from; k < ch.length; k++) {
      if (run.current !== me) return; setI(k); await speak(ch[k].de, lang); if (run.current !== me) return; setHeard(k);
      const wait = shadow ? Math.min(9000, 1400 + ch[k].de.length * 75) : 700; await new Promise((r) => setTimeout(r, wait));
    }
    if (run.current === me) setPlaying(false);
  }
  const pause = () => { run.current++; stopSpeaking(); setPlaying(false); };
  const go = (k: number) => { const n = Math.max(0, Math.min(ch.length - 1, k)); if (playing) void play(n); else { setI(n); setHeard(-1); } };
  const once = async () => { pause(); await speak(ch[i]?.de ?? "", lang); setHeard(i); };
  const line = ch[i]; const show = words || heard >= i;
  return (
    <div className="listen" data-testid="story-listen" onKeyDown={(e) => { if (e.target instanceof HTMLSelectElement) return; if (e.key === " ") { e.preventDefault(); playing ? pause() : void play(i); } else if (e.key === "ArrowRight") go(i + 1); else if (e.key === "ArrowLeft") go(i - 1); }}>
      {!canSpeak() && <p className="small muted">This browser can't read aloud. Chrome or Edge can.</p>}
      <label className="small">Chapter <select value={deck} onChange={(e) => { pause(); setDeck(e.target.value); }}>{decks.map((d) => <option key={d} value={d}>{chapterName(root, d)}</option>)}</select></label>
      <div className="story-recap listen-line" aria-live="polite">
        <span className="door-k">Line {i + 1} of {ch.length}</span>
        {line && (show ? <p>{line.de}{line.en && <small>{line.en}</small>}</p> : <p className="muted">Listen first. The words show once the line has been read.</p>)}
      </div>
      <div className="row">
        <button className="btn" onClick={() => go(i - 1)} disabled={i === 0} aria-label="Line before"><Art k="prev" size={18} /></button>
        {playing ? <button className="btn primary grow" onClick={pause}>Pause</button> : <button className="btn primary grow" onClick={() => void play(i)} disabled={!canSpeak()}>{i === 0 && heard < 0 ? "Play the chapter" : "Play from here"}</button>}
        <button className="btn" onClick={() => void once()} disabled={!canSpeak()}>Again</button>
        <button className="btn" onClick={() => go(i + 1)} disabled={i >= ch.length - 1} aria-label="Next line"><Art k="next" size={18} /></button>
      </div>
      <label className="small"><input type="checkbox" checked={shadow} onChange={(e) => setShadow(e.target.checked)} /> Pause after each line so I can say it myself</label>
      <label className="small"><input type="checkbox" checked={words} onChange={(e) => setWords(e.target.checked)} /> Show the words before they're read</label>
      {line && !playing && canRecord() && canSpeak() && <SayIt key={line.nid} model={() => speak(line.de, lang)} />}
      <p className="small muted">Space plays and pauses, the arrows move a line. Voice and speed are in Settings → Language and voice.</p>
    </div>
  );
}

function WhoPage({ root, lines }: { root: string; lines: Seen[] }) {
  const hideKey = "yuzu-notname-" + root; const [hidden, setHidden] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(hideKey) ?? "[]"); } catch { return []; } });
  const who = useMemo<Who[]>(() => {
    const lex = store.lexicon(); return whoIsWho(lines.map((l) => ({ deck: l.deck, html: l.html, text: l.de, guess: l.story })), (w) => lex.has(normWord(w)));
  }, [lines]);
  const hide = (name: string) => { const next = [...hidden, name]; setHidden(next); try { localStorage.setItem(hideKey, JSON.stringify(next)); } catch { /* fine */ } };
  const shown = who.filter((w) => !hidden.includes(w.name));
  const marked = shown.filter((w) => w.kind !== "name"); const found = shown.filter((w) => w.kind === "name");
  // 2.4: a deck that marks its people and places is the list; Yuzu's own guesses ("Kapitel 10×, Abend, Guten") stay folded away
  const [guesses, setGuesses] = useState(false); const showFound = found.length > 0 && (marked.length === 0 || guesses);
  const s = stories().find((x) => x.root === root);
  const said: { deck: string; t: string }[] = [];
  for (const [nid, v] of Object.entries(store.settings.storySaid ?? {})) { if (!v) continue; const src = store.cardsOfNote(nid)[0]?.source; if (src && (src === root || src.startsWith(root + "::"))) said.push({ deck: src, t: v.t }); }
  const flags = Object.entries(store.deckFlags(root)).filter(([, v]) => v !== "" && v !== "0");
  const kindName: Record<string, string> = { person: "People", place: "Places", thing: "Things" };
  const row = (w: Who) => (
    <li key={w.name} className="who-row">
      <b>{w.name}</b><span className="small muted">{w.n}× · first in {chapterName(root, w.first.deck)}</span>
      <p>{w.first.line}</p>
      {w.kind === "name" && <button className="link-btn small" onClick={() => hide(w.name)}>Not a name</button>}
    </li>);
  return (
    <div className="who" data-testid="whos-who">
      <Codex root={root} />
      <p className="small muted">From the {lines.length.toLocaleString()} lines you've seen{s ? ` of ${s.total.toLocaleString()}` : ""}. Nothing from further on.</p>
      {(["person", "place", "thing"] as const).map((k) => { const ws = marked.filter((w) => w.kind === k); return ws.length ? <section key={k}><h3>{kindName[k]}</h3><ol className="who-list">{ws.map(row)}</ol></section> : null; })}
      {showFound && <section><h3>Names that come up</h3><p className="small muted">Found by Yuzu: capitalised words that keep coming back and aren't on your vocab cards. A few may be ordinary words; tap Not a name to drop one.</p><ol className="who-list">{found.slice(0, 60).map(row)}</ol></section>}
      {found.length > 0 && marked.length > 0 && !guesses && <button className="link-btn small" data-testid="who-guesses" onClick={() => setGuesses(true)}>Show {found.length.toLocaleString()} more {found.length === 1 ? "name" : "names"} Yuzu guessed</button>}
      {said.length > 0 && <section><h3>Your choices</h3><ol className="who-list">{said.map((v, k) => <li key={k} className="who-row"><span>“{v.t}”</span><span className="small muted">{chapterName(root, v.deck)}</span></li>)}</ol></section>}
      {flags.length > 0 && <section><h3>What the story remembers</h3><ul className="who-list">{flags.map(([k, v]) => <li key={k} className="who-row"><span>{k.replace(/[_-]+/g, " ")}</span><span className="small muted">{v === "1" ? "yes" : v.replace(/[_-]+/g, " ")}</span></li>)}</ul></section>}
      {hidden.length > 0 && <button className="link-btn small" onClick={() => { setHidden([]); try { localStorage.removeItem(hideKey); } catch { /* fine */ } }}>Show the {hidden.length} hidden</button>}
    </div>
  );
}

/** The story's codex (2.0), when its deck file has one: entries open as you read; the rest show as "???". */
function Codex({ root }: { root: string }) {
  // 2.1: found along the path (the story, then the decks above it), with the flags of the story's own save file
  const all = store.settings.codex; const save = store.settings.deckSave;
  const entries = useMemo(() => codexFor(all, root), [all, root]);
  const view = useMemo(() => { if (!entries.length) return []; const seen = (nid: string) => store.cardsOfNote(nid).some((c) => c.state !== "new"); return codexView(entries, seen, store.deckFlags(root)); }, [entries, root, save]);
  const [open, setOpen] = useState<string | null>(null);
  if (!view.length) return null;
  const names: Record<string, string> = { person: "People", place: "Places", thing: "Things", thread: "Open threads", concept: "Ideas", other: "More" };
  const img = (x?: string) => (!x ? null : /^https:\/\//.test(x) ? x : store.mediaUrl(x));
  const opened = view.filter((e) => e.open).length;
  return (
    <section className="codex" data-testid="codex">
      <h3>Codex <span className="small muted">{opened} of {view.length} found</span></h3>
      {(["person", "place", "thing", "thread", "concept", "other"] as const).map((k) => { const all = view.filter((e) => e.kind === k); const es = all.filter((e) => e.open); /* 2.4: the found ones, and how many of the kind there are; one "???" tile per entry not found yet was 193 tiles at chapter 2 */ return all.length ? <div key={k} className="codex-kind"><h4>{names[k]} <span className="small muted" data-testid="codex-count">{es.length} of {all.length}</span></h4>{es.length > 0 && <ul className="codex-list">{es.map((e) => e.open
        ? <li key={e.id} className={"codex-e" + (open === e.id ? " on" : "")}><button className="codex-t" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>{img(e.img) && <img src={img(e.img)!} alt="" loading="lazy" />}<b>{e.title}</b>{e.bodies.length > 1 && <span className="chip small">{e.bodies.length - 1} new</span>}</button>
          {open === e.id && <div className="codex-b">{e.bodies.map((b, i) => <div key={i} dangerouslySetInnerHTML={{ __html: sanitizeHtml(b) }} />)}</div>}</li>
        : null)}</ul>}</div> : null; })}
      {opened < view.length && <p className="small muted" data-testid="codex-more">{(view.length - opened).toLocaleString()} more to find as you read.</p>}
    </section>
  );
}
