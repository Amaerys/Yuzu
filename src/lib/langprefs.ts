// 1.16: language-learning switches kept on this device (Settings → Language and voice).
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* fine */ } };
export type DictationMode = "off" | "some" | "all";
/** Dictation: off, about one review card in five of a language deck, or every one. */
export const dictationMode = (): DictationMode => { const v = get("yuzu-dictation"); return v === "off" || v === "all" ? v : "some"; };
export const setDictationMode = (m: DictationMode) => put("yuzu-dictation", m);
/** der / die / das colours on German nouns (blue, red, green). */
export const genderColours = () => get("yuzu-gender") !== "off";
export const setGenderColours = (on: boolean) => { put("yuzu-gender", on ? "on" : "off"); if (typeof document !== "undefined") document.documentElement.dataset.gender = on ? "on" : "off"; };

/** der / die / das (1.16): every German noun on a card that your own vocab cards teach gets its gender's colour
 *  (blue der, red die, green das). Only capitalised words whose dictionary entry has one clear article are coloured. */
export function colourGenders(root: Node, genderOf: (word: string) => "m" | "f" | "n" | undefined): number {
  let n = 0; const doc = root.ownerDocument ?? (root as Document);
  const walk = doc.createTreeWalker(root, 4 /* text */); const texts: Text[] = [];
  for (let t = walk.nextNode() as Text | null; t; t = walk.nextNode() as Text | null) { const p = t.parentElement; if (p && /^(SCRIPT|STYLE|CODE|PRE|BUTTON)$/.test(p.tagName)) continue; if (/\p{Lu}/u.test(t.data)) texts.push(t); }
  const WORD = /\p{Lu}[\p{L}-]{1,}/gu; const NAME = { m: "masculine (der)", f: "feminine (die)", n: "neuter (das)" } as const;
  for (const t of texts) {
    const hits: [number, number, "m" | "f" | "n"][] = []; let m: RegExpExecArray | null; WORD.lastIndex = 0;
    while ((m = WORD.exec(t.data))) { const g = genderOf(m[0]); if (g) hits.push([m.index, m[0].length, g]); }
    for (let k = hits.length - 1; k >= 0; k--) { // from the end, so earlier offsets stay right
      const [at, len, g] = hits[k]; const mid = t.splitText(at); mid.splitText(len);
      const span = doc.createElement("span"); span.className = "yz-g yz-g-" + g; span.title = NAME[g]; mid.replaceWith(span); span.append(mid); n++;
    }
  }
  return n;
}

/** A speaker beside each sentence in the card's language (1.16.1). On unless switched off in Settings → Language and voice. */
export const sayButtons = () => get("yuzu-saybtn") !== "off";
export const setSayButtons = (on: boolean) => put("yuzu-saybtn", on ? "on" : "off");
