// WP20 (1.16): accepted alternative answers, a choice's own story flags, and story scenes placed mid-chapter.
import test from "node:test"; import assert from "node:assert/strict";
import { checkTyped, splitAlternatives, extraAccepted } from "../src/lib/typed.ts";
import { parseOptions, formatOptions, optionsFromPack } from "../src/lib/mcq.ts";
import { parsePack } from "../src/import/pack.ts";
import type { Note } from "../src/lib/model.ts";

const exp = (shown: string, more: string[] = []) => ({ shown, accept: [...splitAlternatives(shown), ...more] });

test("gern and gerne count alike, and an optional ending in brackets accepts both", () => {
  assert.deepEqual(checkTyped("gerne", exp("gern")), { ok: true });
  assert.deepEqual(checkTyped("Ich esse gern Brot", exp("ich esse gerne Brot")), { ok: true });
  assert.deepEqual(checkTyped("heut", exp("heute")), { ok: true });
  assert.deepEqual(checkTyped("Lange", exp("lang")).ok, false, "lang and lange stay different (an adjective ending)");
  assert.deepEqual(checkTyped("gerne", exp("gern(e)")), { ok: true });
  assert.deepEqual(checkTyped("gern", exp("gern(e)")), { ok: true });
  assert.deepEqual(checkTyped("sehr gern", exp("gern | sehr gern")), { ok: true });
  assert.deepEqual(checkTyped("heart", exp("heart (organ)")), { ok: true }, "a bracket after a space still means a note, not an ending");
});

test("answers added by hand on the note are accepted", () => {
  const fields = ["Wie trinkst du den Kaffee? {{c1::schwarz}}", `<span hidden data-yuzu-accept="ohne Milch; pur"></span>`];
  assert.deepEqual(extraAccepted(fields), ["ohne Milch", "pur"]);
  assert.deepEqual(checkTyped("pur", exp("schwarz", extraAccepted(fields))), { ok: true });
});

test("each option of a choice can set its own story flag, and the editor round trip keeps it", () => {
  const field = `*Mephisto trägt sie <span hidden data-yuzu-set="lantern=mephisto"></span> || Er hebt sie auf.\n*Ich trage sie || Sie ist schwer. <span hidden data-yuzu-set="lantern=me"></span>`;
  const o = parseOptions(field);
  assert.equal(o[0].text, "Mephisto trägt sie"); assert.deepEqual(o[0].set, { lantern: "mephisto" });
  assert.equal(o[1].why, "Sie ist schwer."); assert.deepEqual(o[1].set, { lantern: "me" });
  assert.deepEqual(parseOptions(formatOptions(o)), o);
  assert.deepEqual(parseOptions("*A || why\nB"), [{ text: "A", correct: true, why: "why" }, { text: "B", correct: false, why: "" }], "plain options unchanged");
  const p = optionsFromPack([{ text: "Links", correct: true, set: { door: "left" } }, { text: "Rechts", correct: true, set: { door: "right" } }], undefined);
  assert.deepEqual(p.map((x) => x.set), [{ door: "left" }, { door: "right" }]);
});

test("a pack card with place comes right after that line of the story", () => {
  const story = parsePack({ yuzu_pack: 1, id: "s", ordered: true, category: "G::K1", cards: [{ id: "l1", text: "{{c1::Eins}}" }, { id: "l2", text: "{{c1::Zwei}}" }, { id: "l3", text: "{{c1::Drei}}" }] }, [], 1000);
  const ids = story.notes.map((n) => n.id);
  const scenes = parsePack({ yuzu_pack: 1, id: "w", category: "G::K1", cards: [{ id: "w1", type: "basic", front: "Szene A", back: "x", place: ids[1] }, { id: "w2", type: "basic", front: "Szene B", back: "y", place: ids[1] }] }, story.notes, 5000);
  const all = [...story.notes, ...scenes.notes].sort((a, b) => (a.seq ?? 1e9) - (b.seq ?? 1e9));
  assert.deepEqual(all.map((n) => n.fields[0].replace(/<[^>]+>|\{\{c1::|\}\}/g, "")), ["Eins", "Zwei", "Szene A", "Szene B", "Drei"]);
  // lines without numbers (an Anki deck): placed by time, just after that line
  const old: Note[] = [1, 2, 3].map((i) => ({ id: "a" + i, ntid: "basic", guid: "a" + i, fields: ["L" + i, ""], tags: [], created: i * 1000, modified: 0 }) as unknown as Note);
  const mid = parsePack({ yuzu_pack: 1, id: "m", category: "G::K1", cards: [{ id: "w", type: "basic", front: "Mitte", back: "z", place: "a2" }] }, old, 9e12);
  assert.equal(mid.notes[0].created, 2001); assert.equal(mid.notes[0].seq, undefined);
});
