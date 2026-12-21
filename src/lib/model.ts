// Yuzu data model. One note = one fact (its fields), one or more cards per note.
// A card's deck path lives in `source` (the Decks view). Systems / Specialties / Exams are views over the note's auto:: tags.
// A card imported from Anki deck "Medicine::Emergency Medicine::EKG" gets the tag
// "Medicine::Emergency Medicine::EKG" (hierarchical with ::) plus any Anki tags it had.

export type CardState = "new" | "learning" | "review" | "relearning";
export type Rating = 1 | 2 | 3 | 4; // Again, Hard, Good, Easy

export interface Template { name: string; qfmt: string; afmt: string }

export interface Notetype {
  id: string;
  name: string;
  kind: "standard" | "cloze";
  css: string;
  fields: string[];
  templates: Template[];
}

export interface Note {
  id: string;
  ntid: string;
  guid: string;
  fields: string[];
  tags: string[];        // lowercase-insensitive, hierarchical with ::
  created: number;       // ms
  modified: number;      // ms
  /** Anki's own modification time of the version last imported (ms). */
  ankiMod?: number;
  /** Last time the user edited the fields in Yuzu (ms). */
  edited?: number;
  /** 2.1: a hash of the fields as they stood before the first hand edit, so a pack re-import that still carries that text leaves the edit alone. */
  editBase?: string;
  /** Its line number in a deck built in sequence (a pack's "seq", or its position in an ordered pack): new cards of an
   *  ordered deck come in this order, whatever order the notes were imported or merged in. */
  seq?: number;
  /** Part stamps for sync (lib/sync.ts mergeNotes): per field [time, hash of the text it stamps], and per user tag
   *  +time (added) / −time (removed). A stamp whose hash no longer matches was overtaken by a change made elsewhere. */
  pm?: { f?: PartStamp[]; t?: Record<string, number> };
  /** Notes this one rests on (1.15): a fact behind a case step, a word behind a sentence. Missing the note brings them forward. */
  links?: string[];
  /** This note's new cards wait until that note has been started (1.15): a word before its form drills, a fact before its case. */
  after?: string;
  /** Where the fact comes from and when it was last checked against it (1.15): { src: "ERC 2025", checked: "2026-12", region: "UK" }. */
  meta?: { src?: string; checked?: string; region?: string };
  /** Set on a note tagged needs-review::similar when it was added: the existing note it resembles. */
  similarTo?: string;
  /** Other right answers for its typed cards (2.0, lib/accept.ts): { c1: ["gerne"], word: [...], meaning: [...] }. */
  accept?: Record<string, string[]>;
  /** A page to read, not a fact to test (2.0): "once" leaves the reviews after one read; "recap:30" comes back once, 30 days later. */
  read?: string;
}

/** [time of the change (ms), short hash of the value it set]. */
export type PartStamp = [number, string];

export interface Card {
  id: string;
  nid: string;
  ord: number;           // template index, or cloze number - 1
  state: CardState;
  suspended: boolean;
  flag: number;
  due: number;           // ms timestamp when it should be shown (for new: creation order)
  stability: number;     // FSRS S (days)
  difficulty: number;    // FSRS D (1..10)
  reps: number;
  lapses: number;
  lastReview: number;    // ms, 0 if never
  step: number;          // position in learning/relearning steps
  created: number;
  mod: number;           // ms, last change of any kind (review, suspend, flag); used by sync
  source: string;        // original deck path, kept for reference ("Medicine::EKG")
  /** Part stamps for sync (lib/sync.ts mergeCards): s = scheduling, u = suspended/flag, d = deck (source), so a suspend on one
   *  device and a review on another both survive. Optional: cards without it merge whole by `mod`, as before. */
  pm?: { s?: PartStamp; u?: PartStamp; d?: PartStamp };
  /** 2.1: set when the date was chosen by hand (Set due date, postpone, bring forward, a read page parked): [when, hash of the
   *  scheduling it wrote]. While it is newer than the last review and still matches, a re-tune of the scheduler leaves the date alone. */
  hand?: PartStamp;
}

export interface Review {
  id: string;            // `${cid}-${ts}`
  cid: string;
  ts: number;            // ms
  rating: Rating;
  state: CardState;      // state before the review
  elapsedDays: number;
  scheduledDays: number;
  durationMs: number;
  /** What was answered (1.15): the option picked on a pick-one card, the steps of a scene with misses marked, a typed number. */
  a?: string;
}


export interface ImportSummary {
  notetypes: number; notes: number; cards: number; reviews: number;
  tags: number; media: number; skippedNotes: number;
  format: "anki21b" | "anki21" | "anki2";
}

