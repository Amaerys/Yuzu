// 2.7: level progress for the other apps, the letter keys, slower replays, and two exercises that could not be finished.
// The sentences are invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sequenceMisses, type Sequence } from "../src/lib/engine/drills.ts";
import { charKeysFor } from "../src/ui/CharKeys.tsx";
import { buildLevels, LEVELS } from "../src/lib/levels.ts";

const seq = (items: string[], decoys: string[] = []): Sequence => ({ items, decoys } as Sequence);

test("an ordering exercise with the same piece twice is right when it is in order", () => {
  const s = seq(["die", "Ärztin", "sieht", "die", "Patientin"], ["der"]);
  assert.equal(sequenceMisses(["die", "Ärztin", "sieht", "die", "Patientin"], s), 0);
  assert.equal(sequenceMisses(["die", "Ärztin", "sieht", "der", "Patientin"], s), 2, "a decoy in place of the second die: one missing, one that does not belong");
  assert.equal(sequenceMisses(["Ärztin", "die", "sieht", "die", "Patientin"], s), 1, "two pieces swapped is one out of place");
  assert.equal(sequenceMisses(["die", "die", "Ärztin", "sieht", "Patientin"], s), 1);
  // without a repeat it counts as before
  const t = seq(["ich", "gehe", "nach", "Hause"]);
  assert.equal(sequenceMisses(["ich", "gehe", "nach", "Hause"], t), 0); assert.equal(sequenceMisses(["gehe", "ich", "nach", "Hause"], t), 1); assert.equal(sequenceMisses(["Hause", "nach", "gehe", "ich"], t), 3);
});

test("the letter keys follow the deck's language", () => {
  assert.deepEqual(charKeysFor("de-DE"), ["ä", "ö", "ü", "ß"]); assert.deepEqual(charKeysFor("de"), ["ä", "ö", "ü", "ß"]); assert.deepEqual(charKeysFor("German"), ["ä", "ö", "ü", "ß"]);
  assert.ok(charKeysFor("es-ES")?.includes("ñ")); assert.ok(charKeysFor("fr")?.includes("ç"));
  assert.equal(charKeysFor("en-GB"), null); assert.equal(charKeysFor(null), null); assert.equal(charKeysFor(""), null);
});

test("levels: lines without a level belong to the one before, and one level alone is no bar", () => {
  const tags = [["x::stufe::A1"], [], ["x::stufe::A1"], ["x::stufe::A2"], [], ["x::stufe::B1"]];
  const m = buildLevels(tags.length, (i) => tags[i], () => undefined)!;
  assert.deepEqual(m.present.map((l) => LEVELS[l]), ["A1", "A2", "B1"]); assert.deepEqual([m.counts[0], m.counts[1], m.counts[2]], [3, 2, 1]);
  assert.equal(buildLevels(3, () => ["x::stufe::A1"], () => undefined), null);
});

test("what the status file says about levels and months is spelled as the other apps read it", async () => {
  const fs = await import("node:fs"); const store = fs.readFileSync(new URL("../src/lib/store.ts", import.meta.url), "utf8");
  assert.match(store, /levels: this\.levelProgress\(\)\.map\(\(p\) => \(\{ deck: p\.deck, title: p\.title, lang: p\.lang, current: p\.current, line: p\.line, lines: p\.lines, started: p\.started, finished: p\.finished, levels: p\.levels \}\)\)/);
  assert.match(store, /months: this\.monthTotals\(\)/); assert.match(store, /out\[k\] = \{ minutes: Math\.round\(v\.ms \/ 60000\), reviews: v\.reviews \}/);
});

test("a recording asked for twice in a row plays slower the second time, then at speed again", async () => {
  const g = globalThis as any; const made: any[] = []; const had = g.Audio;
  g.Audio = class { src = ""; preload = ""; playbackRate = 1; defaultPlaybackRate = 1; paused = true; constructor() { made.push(this); } addEventListener() {} removeAttribute() {} getAttribute() { return this.src; } pause() { this.paused = true; } play() { this.paused = false; return Promise.resolve(); } };
  try {
    const { replaySounds, playSounds } = await import("../src/ui/sound.ts");
    assert.equal(replaySounds(["a.mp3"], undefined, 1000), false); assert.equal(made[0].playbackRate, 1);
    assert.equal(replaySounds(["a.mp3"], undefined, 3000), true); assert.equal(made[0].playbackRate, 0.75);
    assert.equal(replaySounds(["a.mp3"], undefined, 5000), false, "the third press is at speed again"); assert.equal(made[0].playbackRate, 1);
    assert.equal(replaySounds(["a.mp3"], undefined, 20000), false, "after a while it starts at speed");
    assert.equal(replaySounds(["b.mp3"], undefined, 21000), false, "another sound starts at speed");
    assert.equal(replaySounds(["b.mp3"], undefined, 22000), true); playSounds(["c.mp3"]); assert.equal(made[0].playbackRate, 1, "an ordinary play is never slowed by the last one");
  } finally { g.Audio = had; }
});
