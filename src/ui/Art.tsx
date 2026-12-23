import { PRINT, printSvg } from "../lib/seventies.js";

/**
 * One drawing of the Seventies print, by its key. The markup comes from Yuzu's own drawings file and the key from Yuzu's own
 * code, never from a deck or anything read. A key the file does not have draws nothing.
 * Beside words it is hidden from screen readers; `label` is for a picture that stands alone.
 */
export function Art({ k, size = 28, label, block = false }: { k: string; size?: number; label?: string; block?: boolean }) {
  if (!Object.hasOwn(PRINT, k)) return null;
  return <span className={"art-box" + (block ? " art-block" : "")} data-art={k} style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: printSvg(k, { size, label }) }} />;
}
