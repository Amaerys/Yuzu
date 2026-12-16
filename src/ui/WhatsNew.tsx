// "What's new" (2.0): shown once after an update that changes the first two version numbers, on a device that has cards.
import { Sheet } from "./kit";
declare const __VERSION__: string;
const KEY = "yuzu-seen-version";
const minor = (v: string) => v.split(".").slice(0, 2).join(".");
export function whatsNewDue(hasCards: boolean): boolean {
  try { if ((navigator as any).webdriver) return false; const seen = localStorage.getItem(KEY); if (!hasCards) { localStorage.setItem(KEY, __VERSION__); return false; } return !!NOTES[minor(__VERSION__)] && (!seen || minor(seen) !== minor(__VERSION__)); } catch { return false; }
}
export const markWhatsNewSeen = () => { try { localStorage.setItem(KEY, __VERSION__); } catch { /* fine */ } };

const NOTES: Record<string, [string, string][]> = {
  "2.0": [
    ["Story cards wait for you", "After a choice the answer stays until you go on, and Back returns to the card you just did."],
    ["The cards you went through", "On a wide screen (the Steam Deck too), a panel beside the card shows this session's cards; tap one to read it again. On a phone: the card menu › Cards this session."],
    ["New kinds of cards", "Decks can now hold dictation, rewrite-it, find-the-mistake, fill-the-table, put-in-order, which-did-you-hear, write-it-yourself and say-it cards. Each marks you word by word and waits for you to read the result."],
    ["More than one right answer", "gern and gerne both count, and the back shows \u201cAlso right\u201d so you learn the other form."],
    ["Pages you read once", "Story pages that are for reading come once with a Weiter button, then stay out of your reviews."],
    ["The story's codex", "Who's who now opens people, places and open questions as you meet them in the story."],
    ["A speaker by every sentence", "Tap it to hear that sentence, tap again for slower. S reads the next sentence, A repeats it."],
    ["Language and voice", "Pick the voice and speed in Settings. Dictation, der / die / das colours, the ending tracker and verb forms on hold."],
    ["Listen and Who's who", "From a story's start screen: hear a chapter read in order, and see the people, places and choices so far."],
    ["Check a deck", "Library › Check deck finds duplicates, blank cards and missing pictures, with a fix for each."],
    ["Safer and faster", "Protect my cards keeps the browser from clearing Yuzu, the daily Drive copy shows when it last ran, long lists load as you scroll, and the app opens with a third of the code."],
    ["Easier to read and use", "A Largest text size, Animations off now stills everything, stronger contrast when your system asks for it, and every button is named for screen readers."],
    ["When something breaks", "Settings › Diagnostics keeps the last problems, shows how fast Yuzu runs on this device, and copies a report you can paste to Claude."],
  ],
};

export function WhatsNew({ onClose }: { onClose: () => void }) {
  const notes = NOTES[minor(__VERSION__)] ?? [];
  const close = () => { markWhatsNewSeen(); onClose(); };
  return (
    <Sheet title={`What's new in Yuzu ${minor(__VERSION__)}`} label="What's new" onClose={close} testId="whats-new" style={{ maxHeight: "88vh", overflow: "auto" }}>
      <ul className="whats-new">{notes.map(([h, t]) => <li key={h}><b>{h}.</b> {t}</li>)}</ul>
      <button className="btn primary block" onClick={close}>Got it</button>
    </Sheet>
  );
}
