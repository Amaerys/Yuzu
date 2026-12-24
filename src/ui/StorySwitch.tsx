// 2.15: the story switch. A deck with story cards can go on as it is (Everything), without its story (Learning only: the
// story cards are paused, nothing is deleted or re-dated), and the story can be read through by itself at any time (a run
// that saves no answer). Offered on Today once every card of the deck has been seen, and always in the deck's options.
import { useEffect, useSyncExternalStore } from "react";
import { store, type StoryDeck } from "../lib/store";
import { snackbar, Help } from "./kit";

const nameOf = (home: string) => home.split("::").pop() ?? home;
const cards = (n: number) => `${n.toLocaleString()} card${n === 1 ? "" : "s"}`;
/** Start the read-through (App listens): from where the last one stopped, or from the first page. */
export const readStory = (home: string, fresh = false) => { window.dispatchEvent(new CustomEvent("yuzu-story-read", { detail: { home, fresh } })); };
/** Where the last read-through of this deck stopped (this device only). */
export const storyPlaceKey = (home: string) => "yuzu-story-at:" + home;

async function choose(home: string, mode: "all" | "learning") {
  try { const n = await store.setStoryMode(home, mode); snackbar(mode === "learning" ? `Learning only: ${cards(n)} of the story set aside. Nothing is deleted.` : `The story is back: ${cards(n)}.`); }
  catch (e: any) { snackbar(e?.message ?? String(e)); }
}

/** Today: every card of a deck with a story has been seen, so the choice is put once (until it is answered). */
export function StoryOffer() {
  useSyncExternalStore(store.subscribe, () => store.getVersion(), () => store.getVersion());
  const sv = store.structureVersion;
  useEffect(() => { void store.storyAfterImport(); }, [sv]); // a deck set to learning only: story cards an import brought are set aside too
  let decks: StoryDeck[] = []; try { decks = [...store.storyDecks().values()].filter((d) => !d.asked && d.mode === "all" && d.story.length > 0 && d.total > 0 && d.newLeft === 0); } catch { decks = []; }
  if (!decks.length) return null;
  return (<>{decks.map((d) => (
    <div key={d.home} className="card-box story-offer" data-testid="story-offer" style={{ margin: "12px 0" }}>
      <b>You have seen every card of {nameOf(d.home)}</b>
      <p className="small muted" style={{ margin: "4px 0 10px" }}>Go on with everything, with the learning cards only, or read the story through by itself. You can change this at any time in the deck's options. Nothing is deleted and no card's date changes.</p>
      <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
        <button className="btn" data-testid="story-keep" onClick={() => { void store.keepStory(d.home); }}>Everything</button>
        <button className="btn" data-testid="story-learning" onClick={() => { void choose(d.home, "learning"); }}>Learning only</button>
        <button className="btn" data-testid="story-read" onClick={() => readStory(d.home, true)}>Read the story</button>
      </div>
    </div>))}</>);
}

/** Deck options: the same choice at any time, for the deck the story belongs to. */
export function StoryRow({ path, onClose }: { path: string; onClose: () => void }) {
  useSyncExternalStore(store.subscribe, () => store.getVersion(), () => store.getVersion());
  let d: StoryDeck | undefined; let home = ""; try { home = store.storyHome(path); d = store.storyDecks().get(home); } catch { d = undefined; }
  if (!d || !(path === home || path.startsWith(home + "::"))) return null;
  const left = d.story.length + d.check.length; let at = false; try { at = !!localStorage.getItem(storyPlaceKey(home)); } catch { at = false; }
  return (<>
    <div className="opt-row" data-testid="opt-story-mode"><span className="grow"><b>Story cards</b>{path !== home && <span className="small muted"> · for all of {nameOf(home)}</span>}
      <Help>Learning only sets this deck's story aside: {cards(d.story.length)} of the story{d.check.length ? ` and ${cards(d.check.length)} that ask about the plot` : ""}. They are paused, not deleted, and no card's date changes; Everything brings exactly those back. The learning cards go on as they are, and none waits for a story card.{d.newLeft ? ` ${cards(d.newLeft)} of this deck ${d.newLeft === 1 ? "is" : "are"} still new.` : ""}</Help></span>
      <div className="seg" role="radiogroup" aria-label="Story cards">{([["all", "Everything"], ["learning", "Learning only"]] as const).map(([k, l]) => <button key={k} role="radio" aria-checked={d!.mode === k} className={d!.mode === k ? "on" : ""} disabled={left === 0} data-testid={"opt-story-" + k} onClick={() => { if (d!.mode !== k) void choose(home, k); }}>{l}</button>)}</div></div>
    {d.story.length > 0 && <div className="opt-row sub-row"><span className="grow"><b>Read the story</b><Help>Plays the story's {cards(d.story.length)} in order, page by page, with the story on or off. It saves no answer and changes no date.</Help></span>
      <span className="row" style={{ gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
        {at && <button className="btn" data-testid="opt-story-resume" onClick={() => { onClose(); setTimeout(() => readStory(home), 60); }}>Go on</button>}
        <button className="btn" data-testid="opt-story-read" onClick={() => { onClose(); setTimeout(() => readStory(home, true), 60); }}>{at ? "From the start" : "Read it"}</button></span></div>}
  </>);
}
