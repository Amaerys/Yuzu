// Values that come from outside (card packs, curation files, backups, other devices) are checked here before they
// reach the collection: one number where text belongs ("tags": [2026], "extra": 5) used to crash Yuzu at every launch.
import type { Card, Note } from "./model";

/** Text, whatever came in: a string stays, null/undefined become "", numbers and booleans become their text, anything else "". */
export function str(x: unknown): string {
  if (typeof x === "string") return x;
  if (x == null) return "";
  if (typeof x === "number" || typeof x === "boolean" || typeof x === "bigint") return String(x);
  return "";
}
/** Tags: an array keeps its non-empty strings (numbers become text); one string is one tag (not split into letters). */
export function strTags(t: unknown): string[] {
  const one = (x: unknown) => (typeof x === "string" ? x.trim() : typeof x === "number" && Number.isFinite(x) ? String(x) : "");
  if (Array.isArray(t)) return t.map(one).filter(Boolean);
  const s = one(t); return s ? [s] : [];
}
/** A deck path: parts split on "::", trimmed (stray colons too), empty parts dropped, each part at most 80 characters. */
export function normCategory(x: unknown, fallback = ""): string {
  const parts = str(x).split("::").map((p) => p.replace(/^[\s:]+|[\s:]+$/g, "").slice(0, 80).trim()).filter(Boolean);
  return parts.length ? parts.join("::") : fallback;
}
/** A list of ids (strings only). */
export function strList(x: unknown): string[] { return Array.isArray(x) ? x.filter((v): v is string => typeof v === "string" && !!v) : []; }

/** A stored note made safe to render: every field and tag text. `changed` says whether anything had to be fixed. */
export function cleanNote(n: Note): { note: Note; changed: boolean } {
  const fieldsOk = Array.isArray(n.fields) && n.fields.every((f) => typeof f === "string");
  const tagsOk = Array.isArray(n.tags) && n.tags.every((t) => typeof t === "string" && t.trim() === t && !!t);
  const idsOk = typeof n.ntid === "string";
  if (fieldsOk && tagsOk && idsOk) return { note: n, changed: false };
  return { note: { ...n, ntid: str(n.ntid), fields: Array.isArray(n.fields) ? n.fields.map(str) : [str(n.fields)], tags: strTags(n.tags) }, changed: true };
}
/** A stored card's deck path made text (the Library tree and filters call string methods on it). */
export function cleanCardSource(c: Card): Card { return typeof c.source === "string" ? c : { ...c, source: normCategory(c.source, "Medicine::Inbox") }; }

/** Decode a data: URL without fetch() (fetch fails the whole import with "Failed to fetch" on one bad picture). Throws on bad data. */
export function dataUrlToBytes(u: string): { mime: string; bytes: Uint8Array } {
  // 2.1: valid data URLs that used to be refused are read too: no type ("data:,text" is plain text), a parameter without a
  // value (";utf8") or with a quoted one, base64 written URL-safe, without padding or percent-encoded, and text holding a bare "%".
  const m = /^data:([^,]*),(.*)$/s.exec(u);
  if (!m) throw new Error("not a data URL");
  const head = m[1].split(";").map((p) => p.trim()); const type = head[0];
  if (type && !/^[\w.+-]+\/[\w.+-]+$/.test(type)) throw new Error("not a data URL");
  const mime = type || "text/plain";
  if (head.slice(1).some((p) => p.toLowerCase() === "base64")) {
    let b64 = m[2]; if (b64.includes("%")) { try { b64 = decodeURIComponent(b64); } catch { throw new Error("bad base64"); } }
    b64 = b64.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
    if (!b64.length || !/^[A-Za-z0-9+/]*$/.test(b64) || b64.length % 4 === 1) throw new Error("bad base64");
    const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { mime, bytes };
  }
  // Percent-decoding byte by byte: "%FF" is a byte (not always UTF-8 text), and a "%" that isn't followed by two hex digits stays as it is.
  const src = new TextEncoder().encode(m[2]); const out = new Uint8Array(src.length); let n = 0;
  const hex = (c: number) => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);
  for (let i = 0; i < src.length; i++) {
    if (src[i] === 37 && i + 2 < src.length && hex(src[i + 1]) >= 0 && hex(src[i + 2]) >= 0) { out[n++] = hex(src[i + 1]) * 16 + hex(src[i + 2]); i += 2; }
    else out[n++] = src[i];
  }
  return { mime, bytes: out.subarray(0, n) };
}
export function dataUrlOk(u: string): boolean { try { dataUrlToBytes(u); return true; } catch { return false; } }
