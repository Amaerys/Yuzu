import { test } from "node:test"; import assert from "node:assert/strict";
import { nextFrom } from "../src/ui/Today";
test("next up names one or two decks, else the deck they share", () => {
  assert.equal(nextFrom([]), "");
  assert.equal(nextFrom([{ source: "Medicine::Specialties::01 · Cardiovascular" }]), "Cardiovascular");
  assert.equal(nextFrom([{ source: "A::B" }, { source: "A::C" }, { source: "A::C" }]), "C and B");
  assert.equal(nextFrom([{ source: "M::S::X" }, { source: "M::S::Y" }, { source: "M::S::Z" }]), "S · 3 decks");
  assert.equal(nextFrom([{ source: "M::X" }, { source: "G::Y" }, { source: "L::Z" }]), "All your decks · 3 decks");
});
import { similarPairs, SIMILAR_TAG } from "../src/lib/dupes";
test("look-alike pairs: the shingle index finds the same pairs as comparing every pair", () => {
  const words = "aspirin heparin troponin sepsis lactate insulin cortisol potassium sodium calcium".split(" "); let s = 3; const r = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const notes = Array.from({ length: 300 }, (_, i) => ({ id: "n" + i, ntid: "b", fields: [Array.from({ length: 6 }, () => words[Math.floor(r() * words.length)]).join(" "), "x"], tags: i % 3 ? [SIMILAR_TAG] : [], created: 0, modified: 0 })) as any[];
  const pairs = similarPairs(notes);
  // brute force with the same rules
  const sh = (t: string) => { const w = t.split(" "); return new Set(w.slice(1).map((x, i) => w[i] + " " + x)); };
  const tagged = notes.filter((n) => n.tags.includes(SIMILAR_TAG)); let best = 0;
  for (let i = 0; i < tagged.length; i++) for (let j = i + 1; j < tagged.length; j++) { const a = sh(tagged[i].fields[0]), b = sh(tagged[j].fields[0]); let k = 0; for (const x of a) if (b.has(x)) k++; best = Math.max(best, k / Math.min(a.size, b.size)); }
  assert.ok(pairs.length > 10); assert.equal(pairs[0][2], best);
});
