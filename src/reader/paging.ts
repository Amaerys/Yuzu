// 2.3: page turns in a view that scrolls (a text book in "scroll" mode, a PDF fitted to the width). Shared by the keyboard, the
// tap zones and the gamepad, so a page is the same distance whichever one turns it.

/** One "page" in a view that scrolls: a screen less a small overlap, so the last lines read stay in sight. Never less than half
 *  a screen (a very short window would otherwise turn by nothing, or backwards). */
export function screenStep(clientHeight: number, overlap = 48): number {
  return Math.max(Math.round(clientHeight / 2), clientHeight - overlap);
}

/** The page turn made last: from where, to where, and when. */
export interface Turn { from: number; target: number; at: number }
/** How long a gliding page turn can still be under way. */
export const GLIDE_MS = 700;

/**
 * Where a page turn lands. A turn made while the one before is still gliding counts from where that one will end, not from where
 * the page happens to be at that moment: three quick presses (or a held button) are three whole pages, not one and two halves.
 * A scroll made by hand since (the page is no longer between the last turn's two ends) starts from where the page is.
 */
export function turnTarget(top: number, last: Turn | null, now: number, dir: number, step: number, max: number): number {
  const gliding = !!last && now - last.at < GLIDE_MS && top >= Math.min(last.from, last.target) - 1 && top <= Math.max(last.from, last.target) + 1;
  const from = gliding ? last!.target : top;
  return Math.min(Math.max(0, max), Math.max(0, Math.round(from + (dir < 0 ? -1 : 1) * step)));
}
