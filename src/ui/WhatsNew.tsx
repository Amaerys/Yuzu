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
  "2.20": [
    ["Made for your tablet too", "On the Tab S8 Ultra, Today uses both halves of the screen: the next step, the tiles and the rings on the left, and search, the week ahead, more ways to study and the categories open on the right. While you study, the card is drawn larger, words and pictures alike. The star, the tag and the small loudspeakers after a sentence are easier to hit with a finger."],
    ["Phone and monitor are unchanged", "The new layout holds only between a phone and the monitor. Nothing about your cards, their dates or how they are stored was touched."],
    ["The weekly review is gone", "As you chose, Yuzu no longer writes a weekly packet to your Drive or shows a review written back: its switch and its group in Settings and its card on Today are taken out. Files already on your Drive are left as they are. Needs a fix or an idea and Cards to improve work as before."],
  ],
  "2.19": [
    ["Needs a fix or an idea", "The last thing in Settings. Type a line about Yuzu itself, add a picture if it helps, and it goes to a folder on your own Drive with the page you were on and the version. Claude reads it there only when you ask, and marks what it read or did. Lines typed while signed out or offline wait on this device and go by themselves."],
    ["Practice with Claude is gone", "The prompt page under More for today is taken out. Nothing in Yuzu opens or calls Claude now. Marking a card as Needs improving and sending the marked cards to Drive work as before."],
    ["Small fixes", "After a long hold, lifting your finger can no longer press a button of the menu that has just opened, or close it. On the start screen the number of ready cards can be seen again, and the loading bar fills as the library is read."],
    ["Library on a phone", "Inside a deck, the Deck options gear and the other buttons no longer lie over the deck's name: the name and its counts get their own line, and the buttons a row under it. The add buttons at the top share one row with room above the tabs."],
    ["Check deck reads properly", "In the list of missing pictures and sounds the card text wraps at words now. Only the file name, which has no spaces, breaks where it has to. The same list in Settings follows. On the start screen a Smart list is called by its name."],
  ],
  "2.18": [
    ["Study while the library loads", "Yuzu now keeps the next cards of the deck you last studied ready on the device. When you open the app, the start screen shows Study now at once: the session opens on those cards while the rest of your library loads behind it, and the rest of the queue joins as soon as it is in."],
    ["Nothing is lost or dated differently", "An answer given in those first seconds is saved at once and gets exactly the date it would get with the whole library loaded. Undo works. Nothing is synced before the library is in. If a card was changed, a deck imported or another device synced since the cards were put ready, they are set aside and the app starts as before."],
    ["Something to look at while it loads", "When loading or a big import takes longer than half a second, Yuzu shows one of six small drawn scenes, a different one each time. Three of them ask something: der, die or das for a noun from your last cards, what a word means, which rhythm a strip shows. The bar still shows the real progress, and nothing is kept on screen once the work is done."],
    ["No AI inside Yuzu", "The \"Check with AI\" button under typed answers is gone, with its line in Settings and its place on Yuzu's server. It was never switched on. Yuzu calls no AI model anywhere. \"Needs improving\" stays as it is: you mark a card, send the marked cards to Drive, and they come back rewritten."],
  ],
  "2.17": [
    ["The word help in Read teaches", "Press a word in a text: under its meaning Yuzu now says why it has this form here. For a verb who it goes with and the tense, for a noun its article, plural and the case in this sentence with the reason, for an adjective its ending. A verb that splits is shown whole from either part. Where Yuzu cannot be sure it says nothing."],
    ["What the sentence means", "The sentence's translation is the first button. Words that only mean something together (es gibt, zum Beispiel, Das Licht ist an) get their own line, and a real trap gets a warning. More holds the verb's table, one more sentence with the word, and the other buttons."],
    ["Looked up twice", "A word you press in a second sentence is offered as a card; nothing is made without your press. Long nouns are taken apart where that is certain. The panel closes when you scroll past its sentence."],
    ["While the library loads", "The start screen shows the numbers Today had when you last looked."],
  ],
  "2.16": [
    ["Quicker with a large library", "A tab you have opened stays ready, so going back to it no longer builds the screen and counts every card again. Today shows the numbers it last had at once and counts again right after. A tab you press is marked straight away."],
    ["A calmer Today", "The tip about overfilled cards is gone from Today: it counted the long answers of imported decks. The Library's Overfilled filter still lists them."],
  ],
  "2.15": [
    ["Story on or off, per deck", "Once you have seen every card of a story deck, Today asks how to go on: Everything, or Learning only, which sets the story pages, decisions and plot questions aside and keeps every learning card. The same choice is in the deck's options at any time, and Everything brings the story back. Nothing is deleted and no card's date changes."],
    ["Read the story", "In a story deck's options, Read the story plays its pages and decisions in order, by themselves. It saves no answer, and it remembers on this device where you stopped."],
    ["For deck makers", "A card now carries the class yz-still when animations are off, so a deck can show its finished picture instead."],
  ],
  "2.14": [
    ["What you type is kept", "A half-typed answer, hook, new card, card edit or capture is still there after a reload, a closed app or Use Yuzu here in another tab. An answer comes back when its card is next shown, a hook when you open its box again."],
    ["Two devices, one card", "Saving a card edit now writes only what you changed, so an edit made on your other device to another part of the card stays. If both changed the same part, yours is saved and the other is kept under Replaced edits. A choice card no longer shuffles again when a sync arrives, which could mark a right pick wrong."],
    ["Sync and colour fixes", "A Sync press during a sync is no longer dropped when automatic sync is off, a pack taken on another device leaves the Inbox notice here, and GitHub sync no longer trips on a second sync within a minute. The answers at the end of a reading part, the shift key under an answer box and a hint on a dark card can be read in every colour setting."],
    ["Drill buttons on light cards", "Show me, It's all correct and the other plain buttons inside a drill or a case were dark on dark on a light card. They now take the card's paper and ink. Find the mistake shows one answer and still accepts every spelling, and a card's source line comes after its solved exercise."],
    ["Read aloud as it is written", "The speaker beside a sentence read lines and word boxes glued together when a deck set them apart with its layout. Now what stands apart is read apart, hidden parts are not read, and the speaker stays on the line of its sentence."],
    ["Easier to read on a light card", "After a wrong pick, the note now stands under the option you picked, not under the right one. Say it, the option letters and the small speakers are clearly readable on light paper. The session list shows the article and the word apart and no longer shows what a card hides."],
    ["The logo plays", "Tap the Yuzu logo at the top of Today: it turns into cards that are answered one after the other, and now and then a whole hand of cards. Tap the name Yuzu to go to the top of the page. With Animations off, the logo only dims for a moment."],
  ],
  "2.13": [
    ["Every card opens at its top", "After a long case the next card, and each next step of a case, used to open scrolled down. The note about missed steps now sits over the top bar and no longer covers the card."],
    ["Play buttons are drawn", "Play, Again and Listen in the drills, and the two line buttons in the story, are drawings now, so no phone turns them into emojis."],
    ["Drawn pictures", "The Seventies print you picked: a picture on Today's tips, on the German level strip, at the end of a session and on two empty screens. One calm picture per row, no emojis."],
  ],
  "2.12": [
    ["Sign in from the top", "Today has a button at the top: Sign in when Google is signed out, a round arrow that syncs when it is signed in."],
    ["One sign-in for all your apps", "A sign-in in any of your apps on this device counts for Yuzu too. If the new sign-in does not finish, Yuzu uses its earlier one for a day, so you are never locked out."],
  ],
  "2.11": [
    ["Six classics as they were written", "In Read, under Classics as they were written: Kafka's The Trial, Dostoevsky's The Double, Storm's Rider on the White Horse and Bulemann's House, Hauff's ghost ship, and thirteen short stories by Hebel. Complete, in parts of about a quarter of an hour."],
    ["English under every sentence, help for every word", "Tap a word in them for its base form and meaning, old and dialect words included. Every sentence has its English."],
  ],
  "2.10": [
    ["Updates can't leave an empty screen", "A new version is taken only when every file of it has arrived and they belong together. Until then the version you have stays."],
    ["A card from Citrus waits safely", "A card that came by a link and waits for your tap is still there after a reload."],
    ["Over 100 new things to read", "The Read tab has new German texts from the first day of A1 to C1: Start here, five mysteries in parts, hospital texts, true stories and everyday scenes. The buttons A1 to C1 on top show only your level."],
    ["Classics, told more simply", "Sherlock Holmes, Pride and Prejudice, Kafka's Metamorphosis and The Trial, Jekyll and Hyde, The Sandman, and Crime and Punishment in 20 parts, from A2 to B2."],
    ["Every word explained", "Tap any word in these texts for its base form and meaning. Each sentence has its English, and each part ends with questions."],
    ["All of it offline", "Open Read once with a connection and wait a moment: everything is then kept on the device."],
  ],
  "2.9": [
    ["Your own Today", "At the bottom of Today, Arrange this page lets you put its parts in your order and hide the ones you don't use. Kept on this device."],
    ["Your own answer buttons", "Settings, Look and sound: bigger answer buttons, and the buttons the other way round, with Easy on the left."],
    ["A card from Citrus", "A card you type in Citrus arrives in a deck called Inbox. One that comes only by a link is shown first and waits for your tap."],
    ["No emojis", "The few emojis on Yuzu's own screens are now drawn icons or words."],
  ],
  "2.8": [
    ["Your place is kept", "After a refresh or an update, Yuzu opens on the tab you were on, scrolled where you were, and the Library is in the same deck with the same search. After six hours away it opens on Today."],
    ["A ⋯ on every row", "Deck and card rows have a ⋯ at the end that opens what a hold or a right click opens. An open deck has one beside Study, with Practice, Timed round and the rest."],
    ["Less text, with a ?", "In the deck options and Settings, an explanation now sits behind a small ? beside its setting. Settings, Look and sound, Show every explanation opens them all."],
    ["Small things", "A right click on a word opens that word. Today's deck menu has Open in Library and Practise today's misses. Review and Drill from Citrus start the session."],
  ],
  "2.7": [
    ["Where you are in German", "Today shows a strip for a deck that is played in order: its levels from A1 up, how much of each you have started, and the level you are in. Tap it for the numbers."],
    ["ä ö ü ß keys", "Every answer box in a German deck has a small row of keys for ä, ö, ü and ß, with ⇧ for a capital. They type where your cursor is."],
    ["Hear it slower", "Press play on a recorded sound a second time within a few seconds and it plays slower. The device voice already did this."],
    ["Practise today's misses", "Library, hold a deck, Practice now starts with Today's misses: the cards you answered Again today, once more, with their dates left alone."],
    ["Fixes", "An ordering exercise with the same piece twice can be finished. Matching pairs accepts either tile of a text that appears twice. A word's “In other cards” count now agrees with the Library's search."],
  ],
  "2.6": [
    ["Your short stories are in Read", "Every story and reading text in your German deck now has its own tile in the Read tab, whatever that deck’s options say. Tap one to read it. The box on top finds a single piece by its title."],
    ["Tap a word", "Its meaning opens at once, with the sentence in English when you want it. From there you can hear it, make a card from it, or highlight it."],
    ["Three ways to read", "At the bottom of a text: German alone, German with English beside it, or Line by line, one sentence at a time like a visual novel. On the controller, left and right walk through the words and A goes on."],
    ["Listen, and say it after", "The play button reads the text aloud from where you are and marks the sentence. Under Aa you choose the speed and a pause to repeat each sentence."],
    ["At the end of a text", "A few questions, the words you looked up, ready to become cards, and the next part. Finished parts get a tick, and your place is kept on every device."],
  ],
  "2.5": [
    ["Harder as you learn", "After two right answers in a row, a multiple-choice card hides its options until you have said the answer. Tap “Always show the options on this card” under the button to undo it for one card, or switch it off in Settings, Daily study. No card is re-dated."],
    ["A perfect drill counts as Good", "A drill with no mistakes now suggests Good. Easy is still there when you press it yourself. The switch is in Settings, Daily study."],
    ["Controller: hear it, look it up", "LB plays the sound again or reads the line. The two triggers step through the words that have a meaning, on the answer side and on story pages. B closes the meaning."],
    ["Tap a story word", "Tapping a word on a story page shows its meaning from that page's own word list first, then from your word cards."],
    ["Study in the Library, clearer", "A deck that is played in order says so beside its Study button, with the line it goes on at. With cards selected, the bar's button reads “Study these” with their number and Cancel sits in the bar. A whole ordered deck selected is studied in its order, paused cards left out."],
    ["Speaking, at your pace", "The speaking exercises listen until you press Stop. A pause no longer ends them, you see what was heard before anything is marked, and you can try again. Recording yourself also runs until Stop."],
    ["Everything in one backup file", "Settings, Backups and data, Back up everything saves one file with your cards, history, settings, pictures, sounds and books. Restore backup puts it back, and the steps are written under the button."],
  ],
  "2.4": [
    ["Controller, steadier", "After you pick an option, A goes on. A never flips a card you have not answered, the D-pad picks on two-way cards, and the tip line says what each button does on each kind of card."],
    ["Grades you meant", "A typed answer marked wrong now suggests Again, not Good. Holding Good or Again no longer does something extra: both extras are plain items in the card menu."],
    ["Story pages read aloud", "The Read button and L work on story pages at once. The Story door goes on in your deck's order, and a chapter's title card leads with the chapter's name."],
    ["Your timing stays put", "Yuzu no longer re-dates your cards by itself. Settings, Daily study says whether your timing is the standard one or fitted to you, and Tune and Back to default timing show what would move before anything does."],
    ["Two devices, safer", "A device with an older Yuzu no longer drops what a newer one saved. When a device has to be updated before it syncs, it says so."],
    ["Clearer cards", "Drill sentences use the reading type, input boxes are dark on dark cards, the card menu opens under its button, and Today sits in the middle of a wide screen."],
    ["Works without Claude", "Wording no longer points to Claude where nothing is set up. Offline, cards that speak use a voice kept on this device."],
  ],
  "2.3": [
    ["A note's two cards, apart", "In Play in order, a note's second card now comes about five lines after its first instead of straight after it, so you have to recall the answer. A deck option turns it off."],
    ["Ask to sync first", "When you start studying and your other device has synced since this one last did, Yuzu asks once whether to sync first, so you don't get cards you already did there. Turn it off in Settings, Sync settings."],
    ["Read with the controller", "The shoulder buttons and triggers turn pages in books, PDFs and stories, the left stick scrolls, Y opens the contents and Menu lists everything else."],
    ["Search in Settings", "Type a word like dark, voice, limit or backup in the box at the top, and Yuzu takes you to that setting and opens its section. The / key jumps to the box."],
  ],
  "2.2": [
    ["Later", "Press 0 (RB on a controller) to put a card at the end of the session without grading it."],
    ["Where you are, A1 to C1", "In a deck played in order, a bar beside the line counter shows your level and how far along you are."],
    ["Stop at the end of a chapter", "A deck option under Play in order: before a new chapter begins, Yuzu asks Go on or Stop here."],
    ["See an import before it happens", "Choosing a card pack or deck file shows what it will change first. Undo import takes the last import back, even after a reload."],
    ["Undo in the Library", "Pause, Flag, Tag and Move show an Undo, and Ctrl+Z works while it shows."],
    ["Stay signed in to Google", "Once the secret is set on the Worker, Drive sync renews by itself instead of waiting for a tap every hour."],
  ],
  "2.1": [
    ["Your progress is safer", "Read-once pages, reset cards and dates you set by hand now stay as they are when Yuzu retunes its timing. A save that fails is shown and tried again."],
    ["Sync says when it needs you", "The chip on Today reads \u201ctap to sync\u201d when Google needs a tap, instead of \u201csynced\u201d. Deleting many cards no longer stops sync, and a full Drive is named as such."],
    ["Studying is steadier", "A missed card comes back once, not several times. Space and Enter press the button you are on, and Enter makes a new line when you write your own answer. One bad card can no longer lock the app."],
    ["Fairer marking", "A wrong answer on a one-part drill counts as wrong. ss for \u00df and ue for \u00fc are accepted, but not the other way round. Table drills move in the order you see."],
    ["Controller", "The D-pad moves through a drill's buttons and A presses them, on the end screen too."],
    ["Imports", "Re-importing a pack keeps cards you edit by hand from now on, and sync waits until an import has finished."],
    ["Reader", "PDFs open offline after an update, highlights from your other device stay, and Back closes the book instead of the app."],
    ["Deck options, Library and Settings", "The deck options sheet is laid out properly and inherited options can be turned off. The Library keeps your place and only acts on cards you can see. An import keeps running when you leave Settings."],
    ["No limits", "Turning it off brings your old limits back, and advice no longer talks about 9,999 cards a day."],
  ],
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
