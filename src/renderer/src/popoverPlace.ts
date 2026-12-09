/** A box on screen: what a popover hangs from (a line of text, a caret) or the popover itself. */
export interface Anchor { left: number; top: number; bottom: number }
export interface Size { width: number; height: number }

/** The gap between a popover and the line it belongs to, and the margin it keeps from the window's edges. */
export const POP_GAP = 6, POP_MARGIN = 8;

/**
 * Where a popover goes for `anchor`: under it, or above it when there isn't room under it and there is more above,
 * so it never covers the line it belongs to. It starts at the anchor's left edge and stays inside the window.
 */
export function placePopover(anchor: Anchor, size: Size, view: Size): { left: number; top: number; above: boolean } {
  const below = view.height - POP_MARGIN - (anchor.bottom + POP_GAP), over = anchor.top - POP_GAP - POP_MARGIN;
  const above = size.height > below && over > below;
  const top = above ? Math.max(POP_MARGIN, anchor.top - POP_GAP - size.height) : Math.min(anchor.bottom + POP_GAP, view.height - POP_MARGIN - size.height);
  return { left: Math.max(POP_MARGIN, Math.min(anchor.left, view.width - POP_MARGIN - size.width)), top: Math.max(POP_MARGIN, top), above };
}

/** The line of a link that wraps: the one at `y` (the pointer, or the caret's line), else its first. */
export function lineAt<T extends { top: number; bottom: number }>(lines: readonly T[], y?: number): T | undefined {
  if (y === undefined) return lines[0];
  return lines.find((line) => y >= line.top && y <= line.bottom) ?? lines.reduce<T | undefined>((best, line) => (!best || Math.abs((line.top + line.bottom) / 2 - y) < Math.abs((best.top + best.bottom) / 2 - y) ? line : best), undefined);
}
