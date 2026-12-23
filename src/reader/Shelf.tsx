// 2.6: the shelf of the Read tab. Your own stories first, then the library by kind, each with its level, length and how far you are.
// Everything on it is found by the search box, single pieces included ("Vor dem Gesetz").
import { useMemo, useState, type ReactNode } from "react";
import { store } from "../lib/store";
import { loadLocal } from "./books";
import { listDeckTexts, type DeckText } from "./deckdoc";
import { libId, library, type Kind, type LibBook } from "./library";
import { doneKey } from "./TextView";

export interface Item { id: string; title: string; en?: string; level?: string; note?: string; parts: { title: string; en?: string }[]; minutes?: number; deck?: DeckText; lib?: LibBook }
const LEVELS = ["A1", "A2", "B1", "B2", "C1"] as const;
const PER = 6;
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/ß/g, "ss");
const min = (words: number) => Math.max(1, Math.round(words / 90));
const time = (m: number) => (m < 100 ? `${m} min` : `${Math.round(m / 60)} h`);
const libItem = (b: LibBook): Item => ({ id: libId(b.id), title: b.title, en: b.en, level: b.level, note: b.author ? `${b.author}${b.year ? ", " + b.year : ""}` : b.parts.length === 1 ? undefined : b.intro, parts: b.parts.map(([title, en]) => ({ title, en })), minutes: min(b.words), lib: b });
const deckItem = (t: DeckText): Item => ({ id: "s:" + t.root, title: t.title, level: t.level, minutes: min(t.words), note: t.chapters.length > 1 && !/^(Teil|\d)/.test(t.chapters[0].title) ? t.chapters.slice(0, 3).map((c) => c.title).join(", ") : undefined, parts: t.chapters.map((c) => ({ title: c.title })), deck: t });
const SHELVES: { title: string; of: (b: LibBook) => boolean }[] = [
  { title: "Start here", of: (b) => b.pack === "a0" },
  { title: "Mysteries in parts", of: (b) => b.kind === "mystery" && b.parts.length > 1 },
  { title: "Classics, told more simply", of: (b) => b.kind === "classic" && !!b.adapted },
  { title: "Classics as they were written", of: (b) => b.kind === "classic" && !b.adapted },
  { title: "Hospital", of: (b) => /klinik/.test(b.id) || b.kind === "hospital" },
  { title: "True stories", of: (b) => b.kind === "knowledge" },
  { title: "Everyday life", of: () => true },
];
export interface Status { pct: number; done: number; at: number }
export function statusOf(it: Item, places: Record<string, { pct: number; at: number }>): Status { const p = places[it.id]; let done = 0; for (let i = 0; i < it.parts.length; i++) if ((places[doneKey(it.id, i)]?.pct ?? 0) >= 97) done++; return { pct: done === it.parts.length ? 100 : Math.max(Math.min(p?.pct ?? 0, 99), Math.round((done / it.parts.length) * 100)), done, at: p?.at ?? 0 }; }

export function useShelf() {
  return useMemo(() => {
    const mine = listDeckTexts(); const order = (a: Item, b: Item) => (a.level ?? "Z").localeCompare(b.level ?? "Z"); const stories = mine.filter((t) => t.group).map(deckItem), texts = mine.filter((t) => !t.group).map(deckItem);
    const left = new Set(library()); const shelves: { title: string; items: Item[] }[] = []; if (stories.length) shelves.push({ title: "Your stories", items: stories.sort((a, b) => Number(/^Kafka/.test(a.title)) - Number(/^Kafka/.test(b.title)) || order(a, b)) });
    const lib = SHELVES.map((s) => { const items = [...left].filter(s.of); for (const b of items) left.delete(b); return { title: s.title, items: items.map(libItem).sort(order) }; }).filter((s) => s.items.length); shelves.push(...lib);
    if (texts.length) shelves.push({ title: "Reading texts in your decks", items: texts });
    return shelves;
  }, [store.structureVersion]);
}
export const allItems = (shelves: { items: Item[] }[]) => shelves.flatMap((s) => s.items);

export function Shelf({ shelves, places, onOpen, head, children }: { shelves: { title: string; items: Item[] }[]; places: Record<string, { pct: number; at: number }>; onOpen: (it: Item, part?: number) => void; head: ReactNode; children: ReactNode }) {
  const [level, setLevelState] = useState(() => { try { return localStorage.getItem("yuzu-read-level") ?? ""; } catch { return ""; } }); const setLevel = (l: string) => { setLevelState(l); try { localStorage.setItem("yuzu-read-level", l); } catch { /* fine */ } };
  const [q, setQ] = useState(""); const [more, setMore] = useState<Set<string>>(() => new Set()); const [parts, setParts] = useState<string | null>(null);
  const levels = useMemo(() => new Set(allItems(shelves).map((i) => i.level).filter(Boolean)), [shelves]); const words = fold(q).split(/\s+/).filter(Boolean);
  const found = useMemo(() => { if (!words.length) return null; const hit = (s: string) => words.every((w) => fold(s).includes(w)); const out: { it: Item; part?: number }[] = [];
    for (const it of allItems(shelves)) { if (hit(`${it.title} ${it.en ?? ""} ${it.note ?? ""} ${it.level ?? ""}`)) out.push({ it }); if (it.parts.length > 1) it.parts.forEach((p, i) => { if (hit(`${p.title} ${p.en ?? ""}`)) out.push({ it, part: i }); }); if (out.length > 60) break; } return out; }, [q, shelves]);
  const shown = shelves.map((s) => ({ ...s, items: level ? s.items.filter((i) => i.level === level) : s.items })).filter((s) => s.items.length);
  const tile = (it: Item) => { const st = statusOf(it, places); const many = it.parts.length > 1; const listed = parts === it.id;
    return (<div key={it.id} className={"rt-tile" + (listed ? " listed" : "") + (st.pct >= 100 ? " done" : "")}>
      <button className="rt-tile-open" onClick={() => onOpen(it)}><span className="rt-tile-top">{it.level && <span className={"rt-lv l-" + it.level}>{it.level}</span>}<span className="small muted">{st.pct >= 100 ? "✓ read" : [many ? `${it.parts.length} parts` : "", it.minutes ? time(it.minutes) : ""].filter(Boolean).join(" · ")}</span></span>
        <b lang="de">{it.title}</b>{(it.en || it.note) && <span className="small muted rt-tile-sub">{it.lib?.author ? it.note : it.en ?? it.note}</span>}{st.pct > 0 && st.pct < 100 && <span className="rd-bar"><i style={{ width: st.pct + "%" }} /></span>}</button>
      {many && <button className="rt-tile-parts" aria-expanded={listed} onClick={() => setParts(listed ? null : it.id)}>{listed ? "Close the list" : `All ${it.parts.length} parts`}</button>}
      {listed && <ol className="rt-parts">{it.parts.map((p, i) => <li key={i}><button lang="de" onClick={() => onOpen(it, i)}>{(places[doneKey(it.id, i)]?.pct ?? 0) >= 97 ? "✓ " : ""}{p.title}</button></li>)}</ol>}
    </div>); };
  return (<>
    {head}
    <div className="rt-find"><input type="search" placeholder="Find a story or text" aria-label="Find a story or text" value={q} onChange={(e) => setQ(e.target.value)} />
      {!found && levels.size > 1 && <div className="rt-levels" role="group" aria-label="Level"><button aria-pressed={!level} className={level ? "" : "on"} onClick={() => setLevel("")}>All</button>{LEVELS.filter((l) => levels.has(l)).map((l) => <button key={l} aria-pressed={level === l} className={level === l ? "on" : ""} onClick={() => setLevel(level === l ? "" : l)}>{l}</button>)}</div>}</div>
    {found ? <div className="rt-found" role="list">{found.map(({ it, part }) => <button role="listitem" key={it.id + (part ?? "")} onClick={() => onOpen(it, part)}>{it.level && <span className={"rt-lv l-" + it.level}>{it.level}</span>}<span><b lang="de">{part === undefined ? it.title : it.parts[part].title}</b><span className="small muted">{part === undefined ? it.en ?? it.note : it.title}</span></span></button>)}{!found.length && <p className="small muted">Nothing with these words. Try one word of the title, in German or English.</p>}</div>
      : <>{shown.map((s) => { const all = more.has(s.title) || s.title === "Your stories" || s.items.length <= PER + 1; return (<section key={s.title} className="rt-shelf"><h2 className="rd-h">{s.title}</h2><div className="rt-tiles">{(all ? s.items : s.items.slice(0, PER)).map(tile)}</div>{!all && <button className="btn rt-more" onClick={() => setMore((m) => new Set(m).add(s.title))}>Show all {s.items.length}</button>}</section>); })}
        {!shown.length && level && <p className="small muted">Nothing at {level} here yet.</p>}{children}</>}
  </>);
}
