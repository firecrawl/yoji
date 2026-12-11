// Which clicks on a task or subtask row open it. The whole row is the target: blank space, the title, the ID and the gaps
// between chips. A control in the row (its checkbox, status, each chip, a link in the title) keeps its own action.

/** Elements in a row that act on their own and never open the row. */
export const ROW_CONTROLS = '[data-act], .pk, .sub-add, .subck, .lchip, a, button, input, textarea';

/** How far the pointer may move between press and release for a click to still count as one, in px. */
export const CLICK_SLOP = 4;

export type RowClick = 'open' | 'toggle' | 'range' | 'none';

export interface RowPress {
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  button: number;
  clientX: number;
  clientY: number;
  target: EventTarget | null;
}

/**
 * What a click on a row does: ⌘ or Ctrl adds it to the picks, ⇧ picks a range, and a plain primary click opens it. A
 * click on a control, a press that moved past CLICK_SLOP (a drag, or a text selection by dragging), or one that ends with
 * text selected does nothing to the row.
 */
export function rowClick(e: RowPress, down: { x: number; y: number } | null, selected = ''): RowClick {
  if (e.button !== 0) return 'none';
  if ((e.target as Element | null)?.closest?.(ROW_CONTROLS)) return 'none';
  if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_SLOP) return 'none';
  if (e.metaKey || e.ctrlKey) return 'toggle';
  if (e.shiftKey) return 'range';
  if (selected.trim()) return 'none';
  return 'open';
}

let down: { x: number; y: number } | null = null;

/** Spread on a row: remembers where the press started, so the click can tell a drag from a click. */
export const rowPress = { onPointerDown: (e: { clientX: number; clientY: number }) => void (down = { x: e.clientX, y: e.clientY }) };

/** rowClick for a click event, with the press rowPress saw and the page's selected text. */
export const rowClickOf = (e: RowPress): RowClick => rowClick(e, down, typeof window === 'undefined' ? '' : (window.getSelection?.()?.toString() ?? ''));
