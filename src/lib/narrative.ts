// 2.4: one test for "is this note a line of the story", shared by the line before (store.lineOf), Today's "Zuletzt" recap,
// Listen and the reader's story text. Each of them used to take every note that sorted before the card as a line, so a drill's
// instruction ("Welches Wort hören Sie?") or a pick-one question stood above a story page as if Mephisto had said it.
// No store in here: the store itself uses it.
import type { Note, Notetype } from "./model";
import { VOCAB_NT } from "./typed";
import { MCQ_ID } from "./mcq";
import { IO_ID } from "./occlusion";
import { MATCH_ID } from "./games";
import { findPayloads, type Kind } from "./engine/payload";

/** Drills whose line is a sentence of their own (what was dictated or said, the right rewrite, the corrected text). */
const SENTENCE_DRILLS: ReadonlySet<Kind> = new Set<Kind>(["dictate", "say", "transform", "hunt"]);

/**
 * A line of the story: a read-once page, a gap sentence, a plain front/back line, a "build the sentence" note, or a drill
 * that is about one sentence (dictation, say it, rewrite, find the mistake). Not a line: pick-one questions, picture cards,
 * match the pairs, word cards, and drills whose front is an instruction (sound pairs, order, table, write it, scenes, faces).
 */
export function isNarrative(note: Note | undefined, nt: Notetype | undefined): boolean {
  if (!note) return false;
  if (note.read) return true;
  const id = nt?.id ?? note.ntid;
  if (id === MCQ_ID || id === IO_ID || id === MATCH_ID || id === VOCAB_NT) return false;
  if (note.fields.some((f) => !!f && f.includes("data-yuzu"))) {
    const p = findPayloads(note.fields).find((x) => x.kind !== "accept"); // ("accept" only lists other right answers of an ordinary card)
    if (p) return SENTENCE_DRILLS.has(p.kind);
  }
  return true;
}

const SENTENCE_END = /[.!?…]["»“”')\]]*\s+(?=[\p{Lu}\p{N}„"«(–—-])/gu;
/**
 * The end of a long line: its last sentence or two, at most `max` characters, with "… " in front when something was cut.
 * A line that fits is returned as it is. (A page of 400 characters used to be dropped from the recap altogether.)
 */
export function lastSentences(text: string, max = 240): string {
  const t = text.replace(/\s+/g, " ").trim(); if (t.length <= max) return t;
  const starts: number[] = [0]; SENTENCE_END.lastIndex = 0;
  for (let m = SENTENCE_END.exec(t); m; m = SENTENCE_END.exec(t)) starts.push(m.index + m[0].length);
  // the earliest sentence start from which the rest still fits
  let from = -1; for (const s of starts) if (s > 0 && t.length - s <= max - 2) { from = s; break; }
  if (from >= 0) return "… " + t.slice(from);
  // one sentence longer than the room: its end, cut at a word
  const tail = t.slice(t.length - (max - 2)); const sp = tail.indexOf(" ");
  return "… " + (sp >= 0 && sp < 40 ? tail.slice(sp + 1) : tail);
}
