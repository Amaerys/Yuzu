// A story codex (2.0): a page per story deck that grows as the learner reads. People, places, objects, open threads; a
// medicine deck's concepts met so far, a programming deck's glossary, a language deck's grammar map. Locked entries show
// as "???". Written by a curation file's top-level "codex": { root, entries: [...] } and kept with the settings (it syncs).
import { flagTest } from "./engine/flags";
import { unknownKeys } from "./deckopts";

export type CodexKind = "person" | "place" | "thing" | "thread" | "concept" | "other";
export interface CodexEntry { id: string; kind: CodexKind; title: string; body: string; unlock: string; update?: { unlock: string; body: string }[]; img?: string }
const KINDS: CodexKind[] = ["person", "place", "thing", "thread", "concept", "other"];
const UNLOCK = /^(always|note:[^\s]{1,200}|flag:.{1,300})$/;

/** Kept within bounds: 300 entries a deck, 4,000 characters a text, 8 updates an entry. */
export function cleanCodex(v: unknown): CodexEntry[] {
  const out: CodexEntry[] = []; if (!Array.isArray(v)) return out; const seen = new Set<string>();
  for (const e0 of v.slice(0, 300)) {
    if (!e0 || typeof e0 !== "object") continue; const e = e0 as Record<string, unknown>;
    const id = typeof e.id === "string" ? e.id.trim().slice(0, 80) : ""; const title = typeof e.title === "string" ? e.title.trim().slice(0, 120) : "";
    if (!id || !title || seen.has(id)) continue; seen.add(id);
    const unlock = typeof e.unlock === "string" && UNLOCK.test(e.unlock.trim()) ? e.unlock.trim() : "always";
    const body = typeof e.body === "string" ? e.body.slice(0, 4000) : "";
    const update = Array.isArray(e.update) ? e.update.filter((u): u is Record<string, unknown> => !!u && typeof u === "object").map((u) => ({ unlock: typeof u.unlock === "string" && UNLOCK.test(u.unlock.trim()) ? u.unlock.trim() : "", body: typeof u.body === "string" ? u.body.slice(0, 4000) : "" })).filter((u) => u.unlock && u.body).slice(0, 8) : [];
    const img = typeof e.img === "string" && e.img.trim() && e.img.length <= 400 ? e.img.trim() : undefined;
    out.push({ ...unknownKeys(e, ["id", "kind", "title", "body", "unlock", "update", "img"], 4000, 10), id, kind: KINDS.includes(e.kind as CodexKind) ? (e.kind as CodexKind) : "other", title, body, unlock, ...(update.length ? { update } : {}), ...(img ? { img } : {}) }); // (2.4: a part this Yuzu has no name for is kept as it came)
  }
  return out;
}

/** Whether an unlock rule holds: "always", "note:<id>" (that note has been seen), "flag:<expr>" (the story's save file). */
export function unlocked(rule: string, seen: (nid: string) => boolean, flags: Record<string, string>): boolean {
  if (!rule || rule === "always") return true;
  if (rule.startsWith("note:")) return seen(rule.slice(5));
  if (rule.startsWith("flag:")) { try { return flagTest(rule.slice(5), flags); } catch { return false; } }
  return false;
}

/** What the learner can see of each entry right now: the body plus every update that has opened, or locked. */
export function codexView(entries: CodexEntry[], seen: (nid: string) => boolean, flags: Record<string, string>) {
  return entries.map((e) => { const open = unlocked(e.unlock, seen, flags); return { ...e, open, bodies: open ? [e.body, ...(e.update ?? []).filter((u) => unlocked(u.unlock, seen, flags)).map((u) => u.body)].filter(Boolean) : [] }; });
}

/**
 * 2.1: the codex that belongs to a story. A deck file may key it at the deck's top ("German::Mephisto") while the story
 * itself lives one level down ("German::Mephisto::Geschichte"), so the story's own path is tried first, then each deck
 * above it, then any deck inside it (those joined, an entry id kept once).
 */
export function codexFor(map: Record<string, CodexEntry[] | null | undefined> | null | undefined, root: string): CodexEntry[] {
  if (!map || !root) return [];
  const parts = root.split("::");
  for (let n = parts.length; n > 0; n--) { const e = map[parts.slice(0, n).join("::")]; if (Array.isArray(e) && e.length) return e; }
  const out: CodexEntry[] = []; const seen = new Set<string>();
  for (const k of Object.keys(map).sort()) { if (!k.startsWith(root + "::")) continue; const e = map[k]; if (!Array.isArray(e)) continue; for (const x of e) { if (x && !seen.has(x.id)) { seen.add(x.id); out.push(x); } } }
  return out;
}
