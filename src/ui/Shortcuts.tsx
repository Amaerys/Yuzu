// "?" — every way to drive Yuzu without touching the screen: keyboard, mouse and gamepad, all active at once.
import { Sheet } from "./kit";

const ROWS: [string, [string, string, string][]][] = [
  ["Anywhere", [["Today · Library · Read · Progress · Settings", "T · L · R · P · S", "LB / RB"], ["Start studying everything", "G · Enter on Today", "Menu"], ["Search (Today, Library, Settings; elsewhere it opens Library)", "/", "—"], ["Write a card · Capture", "N · C", "—"], ["Why so many reviews?", "W", "—"],
    ["Move between buttons · press", "Tab / Shift+Tab · Enter", "D-pad or stick · A"], ["Change a slider or a dropdown", "← / →", "D-pad ← / → (A lists a dropdown's choices)"],
    ["Menu of a deck, category or card row (what holding opens)", "Right-click · M · Shift+F10", "Y"], ["Back / close", "Esc", "B"], ["Leave a text box (a search box empties first)", "Esc", "B"],
    ["Type (Steam Deck)", "—", "Steam + X opens the on-screen keyboard"], ["Undo outside studying", "the Undo button on the message", "D-pad to it · A"], ["This list (also in Settings → Controls)", "?", "View"]]],
  ["Studying", [["Show the answer", "Space", "A"], ["Again · Hard · Good · Easy", "1 · 2 · 3 · 4", "D-pad ← ↓ → ↑"], ["The suggested grade after the answer (Good; Again after a wrong, skipped or mistyped answer)", "Space / Enter", "A"], ["Back to the last card (undo)", "U · Backspace · Ctrl+Z", "X"], ["Hear it again: the drill's sound, the card's recording, or the whole line read aloud (again: slower)", "L · R", "LB"], ["A word's meaning (answer side, or a page that is read once): next · previous word that has one", "tap the word", "RT · LT (any button closes it)"], ["Read the next sentence · the same again (slower)", "S · A", "—"], ["Star the card · tag it", "F · T", "—"], ["Card info", "I", "Y"], ["Card menu", "M · right-click the card", "Menu"], ["Later: the card goes to the end of the session, ungraded", "0", "RB"], ["End of a chapter (when the deck stops there): go on · stop here", "Space / Enter · Esc / S", "A · B"], ["First-letter hint", "H", "—"], ["Replay sound", "R", "—"], ["Pick an option (multiple choice)", "1–9 · ↑↓ then Enter", "D-pad ↑↓ choose · A confirm (the first A highlights the first option)"], ["A two-way choice: pick a side", "← → · 1–2", "D-pad ← →"], ["Card menu: move · press · close", "↑↓ · Enter · Esc", "D-pad · A · B"], ["Drill cards: hear again · slower · pick · take the last back · check", "R · Shift+R · 1–9 · Backspace · Enter", "D-pad moves through the buttons · A presses (the first A goes to the first button)"], ["Skip a drill, or see the answer unplayed", "Space", "Menu, then Skip to the answer"], ["A page to read once: go on", "Space / Enter", "A"], ["Draw on the card", "D", "Menu, then Draw on the card"]]],
  // 2.3: reading with the pad
  ["Reading (a book, a PDF or a story open)", [["Next page", "Space · N · Page Down · →", "RB · right trigger · A · D-pad → (hold: keeps turning)"], ["Previous page", "Shift+Space · P · Page Up · ←", "LB · left trigger · D-pad ← (hold: keeps turning)"],
    ["Scroll a few lines", "↑ ↓ · J K", "D-pad ↑ ↓ (hold: keeps scrolling) · left stick, faster the further you push"], ["Contents", "T", "Y"], ["Listen from here (PDF: the page pictures)", "L (PDF: S)", "X"], ["Everything the reader can do", "Ctrl+K", "Menu"],
    ["Find · look · highlights", "Ctrl+F · A · H", "Menu, then pick it"], ["Close a panel, then the book", "Esc", "B"], ["In a panel or the find box", "Tab · Enter · Esc", "D-pad moves · A presses · B closes"]]],
];

export function ShortcutsSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Keyboard, mouse and gamepad" label="Controls" onClose={onClose} testId="controls" style={{ maxHeight: "92vh", overflow: "auto" }}>
      <p className="small muted" style={{ marginTop: 4 }}>All three work at the same time. With a mouse, hover anything with a hint to read it; right-click a card or a row for its menu (the same as holding it).</p>
      {ROWS.map(([h, rows]) => <div key={h}><h2>{h}</h2>
        <table className="keys"><thead><tr className="keys-row head"><th scope="col">What</th><th scope="col">Keyboard</th><th scope="col">Gamepad</th></tr></thead>
          <tbody>{rows.map(([w, k, g]) => <tr key={w} className="keys-row"><td>{w}</td><td><kbd>{k}</kbd></td><td><kbd>{g}</kbd></td></tr>)}</tbody></table></div>)}
    </Sheet>
  );
}
