// The cards of this session, beside the card on wide screens (1.16): a path from the first card to the one before this
// one. Each stop shows how it went (and, on a story choice, what you chose); a click opens its back to read again.
// Read-only: nothing here grades, and undo stays the way to take an answer back.
import { htmlText, hiddenClasses } from "../lib/htmltext";
import { flagTest } from "../lib/engine/flags";
import { useEffect, useMemo, useRef, useState } from "react";
import { store } from "../lib/store";
import type { Rating } from "../lib/model";
import { renderCard } from "../lib/render";
import { plainField } from "../lib/typed";
import { CardView } from "./Study";

export interface Step { id: string; g: Rating; ms: number; sure?: boolean; /** the option picked */ pick?: string; /** what that option said */ why?: string; /** a story choice (every option right) */ choice?: boolean }

const GRADE: Record<number, string> = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" };
const SHOWN = 150; // the newest steps; an all-day session keeps the rest in its results but not on screen

function render(id: string) {
  const c = store.cards.get(id); const n = c && store.notes.get(c.nid); const nt = n && store.notetypes.get(n.ntid);
  if (!(c && n && nt)) return null;
  return { card: c, r: renderCard({ note: n, notetype: nt, ord: c.ord, deck: c.source, resolveMedia: store.mediaUrl }) };
}

function title(id: string): string {
  const x = render(id); if (!x) return "(card deleted)";
  // 2.14.1: a part the card keeps out of sight (a closed hint, a story part the save file hides, a class the deck's styles
  // hide) is not printed here either: the list must not give away what the card asks.
  const src = x.card.source; const flags = src !== undefined && x.r.front.includes("data-yuzu-if") ? store.deckFlags(src) : null;
  const hid = hiddenClasses(x.r.css + "\n" + (src !== undefined ? store.lookFor(src).css : ""));
  const attr = (attrs: string, name: string) => { const m = new RegExp(`\\s${name}=(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(attrs); return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null; };
  const drop = (_tag: string, attrs: string) => {
    if (flags && attrs.includes("data-yuzu-if")) { const v = attr(attrs, "data-yuzu-if"); if (v !== null && !flagTest(v, flags)) return true; }
    if (hid.size && attrs.includes("class")) { const v = attr(attrs, "class"); if (v && v.split(/\s+/).some((c) => hid.has(c))) return true; }
    return false;
  };
  const t = htmlText(x.r.front, { skipLabels: true, closed: true, drop }) || htmlText(x.r.front, { closed: true, drop });
  return t.length > 90 ? t.slice(0, 88) + "…" : t || "(picture card)";
}

export function History({ steps, dark, onHide, inSheet }: { steps: Step[]; dark: boolean; onHide: () => void; /** 2.0: shown in a sheet on narrower screens */ inSheet?: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  const from = Math.max(0, steps.length - SHOWN);
  const shown = steps.slice(from);
  const titles = useRef(new Map<string, string>());
  const label = (id: string) => { let t = titles.current.get(id); if (t === undefined) { t = title(id); titles.current.set(id, t); } return t; };
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [steps.length]);
  useEffect(() => { if (open !== null && open >= steps.length) setOpen(null); }, [steps.length]); // an undo took it back
  const opened = useMemo(() => (open === null || !steps[open] ? null : render(steps[open].id)), [open, steps]);
  return (
    <aside className={"hist" + (inSheet ? " in-sheet" : "")} aria-label="Cards this session" data-testid={inSheet ? "history-sheet" : "history"}>
      <div className="hist-head"><b>This session</b><span className="small muted">{steps.length} card{steps.length === 1 ? "" : "s"}</span><div className="grow" /><button className="icon-btn small" onClick={onHide} aria-label="Hide the list of past cards" title="Hide">×</button></div>
      {!steps.length && <p className="small muted hist-empty">The cards you answer show up here, in order. Click one to read it again.</p>}
      <ol className="hist-path" start={from + 1}>
        {shown.map((s, k) => { const i = from + k; const on = open === i; return (
          <li key={i} className={"hist-step g" + s.g + (s.choice ? " fork" : "") + (on ? " open" : "")}>
            <button className="hist-row" onClick={() => setOpen(on ? null : i)} aria-expanded={on}>
              <i className="hist-dot" aria-hidden="true">{s.choice ? "⑂" : ""}</i>
              <span className="hist-text">{label(s.id)}{s.pick && <span className="hist-pick">{s.choice ? "You chose: " : "You picked: "}{s.pick}</span>}</span>
              <span className="hist-g small">{s.choice ? "" : GRADE[s.g]}</span>
            </button>
            {on && opened && <div className="hist-card">
              <CardView html={opened.r.mcqBack !== undefined ? opened.r.mcqBack + (opened.r.mcqTail ?? "") : opened.r.back} css={opened.r.css} dark={dark} side="back" quiet deck={opened.card.source} />
              {s.why && <p className="mcq-why small">{s.why}</p>}
            </div>}
            {on && !opened && <p className="small muted">This card was deleted.</p>}
          </li>); })}
      </ol>
      <div ref={end} />
    </aside>
  );
}
