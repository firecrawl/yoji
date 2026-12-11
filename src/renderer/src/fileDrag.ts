// Which drop target files held over the window would land in. The highlight follows the pointer, not the
// dragenter/dragleave pairs, so moving between a composer's children never flickers it; the pairs only count whether
// the drag is still in the window at all, and a count that reaches 0 waits LEAVE_GRACE for the drag to show up again
// before it clears, so one unmatched dragleave can't blink the highlight off.

/** How close, in px, the pointer has to come to a drop target before it highlights and takes the drop. */
export const NEAR = 32;

/** How long, in ms, a drag that seems to have left the window keeps its highlight, in case its next dragover follows. */
export const LEAVE_GRACE = 50;

export type Box = { left: number; top: number; right: number; bottom: number };
export type Spot<K> = { key: K; box: Box };

/** How far the point x,y is from a box: 0 on or inside it. */
export const gap = (x: number, y: number, b: Box): number => Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom));

/**
 * The spot a file held at x,y drops into: the nearest one within `near` (inside counts as 0), and on a tie the smaller
 * one, so a reply box inside a thread wins over a box around it. Null anywhere else.
 */
export function nearest<K>(x: number, y: number, spots: readonly Spot<K>[], near = NEAR): K | null {
  let best: { key: K; d: number; area: number } | null = null;
  for (const s of spots) {
    const d = gap(x, y, s.box), area = (s.box.right - s.box.left) * (s.box.bottom - s.box.top);
    if (d > near) continue;
    if (!best || d < best.d || (d === best.d && area < best.area)) best = { key: s.key, d, area };
  }
  return best?.key ?? null;
}

/** `depth`: dragenters not yet matched by a dragleave, 0 once the drag seems to have left the window. `on`: the target highlighted. */
export type DragState<K> = { depth: number; on: K | null };

export type DragStep<K> =
  | { kind: 'enter' }
  | { kind: 'over'; on: K | null }
  | { kind: 'leave' }
  | { kind: 'drop' }
  | { kind: 'cancel' };

export const IDLE: DragState<never> = { depth: 0, on: null };

/**
 * Entering a child counts up before leaving its parent counts down, so only leaving the window brings the count to 0,
 * which keeps the highlight for LEAVE_GRACE (see leaving). A drop, Esc or a drag that ends clears it at once.
 */
export function stepDrag<K>(s: DragState<K>, e: DragStep<K>): DragState<K> {
  switch (e.kind) {
    case 'enter':
      return { ...s, depth: s.depth + 1 };
    case 'over':
      return { depth: Math.max(s.depth, 1), on: e.on };
    case 'leave':
      return { ...s, depth: Math.max(s.depth - 1, 0) };
    case 'drop':
    case 'cancel':
      return IDLE;
  }
}

/** Whether the drag seems to have left the window with a target still highlighted: it clears unless the drag returns within LEAVE_GRACE. */
export const leaving = <K>(s: DragState<K>): boolean => s.depth === 0 && s.on !== null;
