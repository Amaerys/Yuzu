// Who's who for a story deck (1.16.0): the people, places and names met so far, taken only from lines already seen.
// A deck can mark them itself: <span data-yuzu-who="person|place|thing" data-yuzu-name="Faust">Faustens</span>.
// Without marks Yuzu looks for names: capitalised words that come up 3 times or more, are never written small, seldom follow
// an article or a possessive, and are not words your vocab cards teach. That finds most names and a few ordinary nouns.
import { htmlText } from "./htmltext";
export type WhoKind = "person" | "place" | "thing" | "name";
export interface WhoLine { deck: string; html: string; text: string; /** false: an exercise, not a line of the story: marked names in it count, no names are guessed from it (2.4) */ guess?: boolean }
export interface Who { name: string; kind: WhoKind; n: number; first: { deck: string; line: string }; last: { deck: string; line: string } }

const DET = new Set("der die das den dem des ein eine einen einem einer eines kein keine keinen keinem keiner keines mein meine meinen meinem meiner meines dein deine deinen deinem deiner deines sein seine seinen seinem seiner seines ihr ihre ihren ihrem ihrer ihres unser unsere unseren unserem unserer euer eure euren eurem eurer jeder jede jedes jeden jedem dieser diese dieses diesen diesem jener jene jenes welche welcher welches manche solche im am zum zur vom beim ins ans aufs alle viele wenige zwei drei vier fünf zehn hundert".split(" "));
const SUFFIX = /(ung|heit|keit|schaft|nis|tion|tät|ismus|ment|enz|anz|ik|ie|ei|ling|tum|ur)$/;
const STOP = /^[.!?:;„“"»«–—(]$/;
const plain = (html: string) => html.replace(/<small[^>]*>[\s\S]*?<\/small>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&[a-z]+;/g, " ").replace(/\{\{c\d+::([^}]*?)(::[^}]*)?\}\}/g, "$1");
const labelFree = (html: string) => htmlText(html.replace(/<small[^>]*>[\s\S]*?<\/small>/gi, " ").replace(/\{\{c\d+::([^}]*?)(::[^}]*)?\}\}/g, "$1"), { skipLabels: true }) || plain(html);
const snippet = (text: string, name: string) => {
  const parts = text.replace(/([.!?])\s+/g, "$1\u0001").split("\u0001") /* no lookbehind: an iPhone before iOS 16.4 cannot read the file */; const s = parts.find((p) => p.includes(name)) ?? text; const t = s.replace(/\s+/g, " ").trim();
  return t.length > 150 ? t.slice(0, 147).trimEnd() + "…" : t;
};

export function whoIsWho(lines: WhoLine[], known: (word: string) => boolean): Who[] {
  const marked = new Map<string, Who>();
  const count = new Map<string, Who>(); const det = new Map<string, number>(); const small = new Set<string>();
  const note = (map: Map<string, Who>, name: string, kind: WhoKind, l: WhoLine, text: string) => {
    const w = map.get(name); const at = { deck: l.deck, line: snippet(text, name) };
    if (w) { w.n++; w.last = at; } else map.set(name, { name, kind, n: 1, first: at, last: at });
  };
  for (const l of lines) {
    const text = l.text || plain(l.html);
    for (const m of l.html.matchAll(/<[^>]*data-yuzu-who=["'](person|place|thing)["'][^>]*>([^<]*)</gi)) {
      const named = /data-yuzu-name=["']([^"']+)["']/i.exec(m[0])?.[1]; const name = (named ?? m[2]).trim(); if (name) note(marked, name, m[1].toLowerCase() as WhoKind, l, text.includes(m[2]) ? text : labelFree(l.html)); // (2.4: without the page's label: "✠ Kapitel 01b · Das Köhlerfeuer Der Alte …" was the snippet)
    }
    if (l.guess === false) continue;
    const toks = text.match(/[\p{L}-]+|[.!?:;„“"»«–—(]/gu) ?? [];
    toks.forEach((w, i) => {
      if (/^\p{Ll}/u.test(w)) { small.add(w.toLowerCase()); return; }
      if (!/^\p{Lu}\p{Ll}[\p{L}-]*$/u.test(w)) return;
      const prev = i ? toks[i - 1] : ".";
      const p = prev.toLowerCase(); if (DET.has(p)) det.set(w, (det.get(w) ?? 0) + 1);
      note(count, w, "name", l, text);
    });
  }
  // a genitive (Mephistos, Gretchens) counts for the name itself
  for (const [w, v] of [...count]) { if (w.endsWith("s") && count.has(w.slice(0, -1))) { const base = count.get(w.slice(0, -1))!; base.n += v.n; base.last = v.last; det.set(base.name, (det.get(base.name) ?? 0) + (det.get(w) ?? 0)); count.delete(w); } }
  const out: Who[] = [...marked.values()];
  const have = new Set(out.map((w) => w.name.toLowerCase()));
  for (const w of count.values()) {
    if (w.n < 3 || (det.get(w.name) ?? 0) * 4 > w.n || small.has(w.name.toLowerCase()) || have.has(w.name.toLowerCase())) continue;
    if (SUFFIX.test(w.name.toLowerCase()) || known(w.name)) continue;
    out.push(w);
  }
  const order: Record<WhoKind, number> = { person: 0, place: 1, thing: 2, name: 3 };
  return out.sort((a, b) => order[a.kind] - order[b.kind] || b.n - a.n || a.name.localeCompare(b.name));
}
