// 2.15: which cards of a deck are its story. The user's ask: once every card of a deck has been seen, the story can be turned
// off for that deck (learning only), or read through by itself. A deck says it with two tags on a note (the contract for deck
// authors is finished-decks/STORY-SWITCH.md in the project files):
//   yuzu::story        the story itself: a page, a chapter title, a "your decision" card
//   yuzu::story-check  a question about the plot, or any card that makes no sense without a story page
// A deck without the tags (Mephisto up to v11.1) is read by what its cards already carry, and only under a deck set as a story.
// No store in here: the store uses it.
import { parseOptions } from "./mcq";

export const STORY_TAG = "yuzu::story";
export const CHECK_TAG = "yuzu::story-check";
export type StoryPart = "story" | "check";

/** What the deck itself says about a note. */
export function markedPart(tags: readonly string[]): StoryPart | null {
  let check = false;
  for (const t of tags) { const k = t.toLowerCase(); if (k === STORY_TAG) return "story"; if (k === CHECK_TAG) check = true; }
  return check ? "check" : null;
}

const ENDS_STORY = /::(page|title|choice)$/i, ENDS_CHECK = /::check$/i;
/**
 * A note with no mark, under a deck set as a story: a page that is read once, a card that sets or asks a story flag, a
 * pick-one card where every option is right (a decision), or a tag ending in ::page, ::title or ::choice is story; a tag
 * ending in ::check is a plot question. Everything else (gap lines, dictation, order, say it) is learning.
 */
export function guessedPart(note: { tags: readonly string[]; fields: readonly string[]; read?: unknown }, isMcq: boolean): StoryPart | null {
  if (note.read) return "story";
  let check = false;
  for (const t of note.tags) { if (ENDS_STORY.test(t)) return "story"; if (ENDS_CHECK.test(t)) check = true; }
  if (note.fields.some((f) => !!f && (f.includes("data-yuzu-set") || f.includes("data-yuzu-if")))) return "story";
  if (isMcq) { let o: { correct: boolean }[] = []; try { o = parseOptions(note.fields[1] ?? ""); } catch { o = []; } if (o.length > 1 && o.every((x) => x.correct)) return "story"; }
  return check ? "check" : null;
}

/** The deck a story card's switch belongs to when no deck is played in order or set as a story: the second level of its path. */
export const secondLevel = (source: string) => source.split("::").slice(0, 2).join("::");
