// Where Home's hover cards go (HomeCard.tsx): under or over their trigger, always inside the window.
export interface Box { left: number; top: number; right: number; bottom: number }

/** The space between a trigger and its card, and the least a card keeps from the window's edges, in px. */
export const CARD_GAP = 6;
export const CARD_MARGIN = 12;

/**
 * Where a card of `size` goes for a trigger at `anchor` in a window of `view`: centred under the trigger, or above it
 * when it doesn't fit below and fits above (or has more room there), then moved in to keep CARD_MARGIN from every edge.
 */
export function placeCard(anchor: Box, size: { w: number; h: number }, view: { w: number; h: number }, gap = CARD_GAP, margin = CARD_MARGIN): { left: number; top: number; above: boolean } {
  const below = anchor.bottom + gap, over = anchor.top - gap - size.h;
  const above = below + size.h > view.h - margin && (over >= margin || anchor.top > view.h - anchor.bottom);
  const top = Math.max(margin, Math.min(above ? over : below, view.h - margin - size.h));
  const left = Math.max(margin, Math.min((anchor.left + anchor.right) / 2 - size.w / 2, view.w - margin - size.w));
  return { left: Math.round(left), top: Math.round(top), above };
}
