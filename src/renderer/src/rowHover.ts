// The Tasks list's row highlight. Script decides which row is lit, not :hover, so the highlight goes out whenever the
// pointer can no longer be over a row: it leaves the row or the list, leaves the window, the window loses focus, or the
// list scrolls under it. While the keyboard moves through the list, the pointer's highlight stays off until the mouse moves.
// The selected row shows only while the keyboard is moving (the root's KEY_NAV class): never just because you came back.

/** The attribute on the lit row. React never writes it, so a row re-rendering keeps it. */
export const HOV = 'data-hov';
/** The root's class while the keyboard is moving through a list. */
export const KEY_NAV = 'key-nav';

let lit: Element | null = null;
/** Set by a scroll or a keyboard move: the pointer lights nothing until it really moves. */
let still = false;

function light(row: Element | null): void {
  if (row === lit && row?.isConnected) return;
  lit?.removeAttribute(HOV);
  lit = row;
  row?.setAttribute(HOV, '');
}

/** Turns the highlight off; it comes back on the next pointer event over a row. */
export const clearRowHover = (): void => light(null);

/** The row lit now, if any. */
export const litRow = (): Element | null => (lit?.isConnected ? lit : null);

type Move = Event & { movementX?: number; movementY?: number };

const moved = (e: Move): boolean => !!(e.movementX || e.movementY);

/** The keyboard is done moving (the mouse moved, or you went to another page): the selected row's fill goes. */
export function endKeyNav(root: Element = document.documentElement): void {
  root.classList.remove(KEY_NAV);
  still = false;
}

let watching: Document | null = null;
const onDocMove = (e: Move): void => {
  if (moved(e)) endKeyNav((e.currentTarget as Document).documentElement);
};

/** A key moved the selection in a list: the pointer's highlight goes out and the selected row shows until the mouse moves. */
export function keyNav(root: Element = document.documentElement): void {
  root.classList.add(KEY_NAV);
  still = true;
  light(null);
  const doc = root.ownerDocument;
  if (watching === doc) return;
  watching?.removeEventListener('pointermove', onDocMove, true);
  watching = doc;
  doc.addEventListener('pointermove', onDocMove, true);
}

/** Lights the row (`rows`) under the pointer in `list` and puts it out on leave, window blur, leaving the document and
 * scroll. A row lit in another list (the sidebar's overdue card over the Tasks list) is that list's to put out. */
export function trackRowHover(list: HTMLElement, win: Window = window, rows = '.row'): () => void {
  const doc = list.ownerDocument, root = doc.documentElement;
  const onMove = (e: Move): void => {
    if (moved(e)) endKeyNav(root);
    if (still) return;
    const t = e.target as Element | null;
    const row = typeof t?.closest === 'function' && list.contains(t) ? t.closest(rows) : null;
    if (row || !lit?.isConnected || list.contains(lit)) light(row);
  };
  const off = (): void => light(null);
  const onScroll = (): void => {
    still = true;
    light(null);
  };
  doc.addEventListener('pointerover', onMove, true);
  doc.addEventListener('pointermove', onMove, true);
  list.addEventListener('pointerleave', off);
  list.addEventListener('scroll', onScroll, { passive: true });
  root.addEventListener('mouseleave', off);
  win.addEventListener('blur', off);
  return () => {
    doc.removeEventListener('pointerover', onMove, true);
    doc.removeEventListener('pointermove', onMove, true);
    list.removeEventListener('pointerleave', off);
    list.removeEventListener('scroll', onScroll);
    root.removeEventListener('mouseleave', off);
    win.removeEventListener('blur', off);
    if (lit && list.contains(lit)) light(null);
  };
}
