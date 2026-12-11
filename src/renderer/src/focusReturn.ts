// Closing a picker, menu or modal puts focus back where it was, so the keys carry on from there (J/K from the same
// row). Putting it back is not the keyboard moving: it lights no ring and no keyboard highlight, and the page looks as it
// did before the layer opened.

/** Where focus was when a layer opened, and whether the pointer was driving (the root's `.pointer`, which keeps rings off). */
export interface FocusSpot {
  el: HTMLElement;
  pointer: boolean;
}

let returning = false;

/** True while `returnFocus` is putting focus back, so focus handlers can tell it from the keyboard moving it. */
export const focusReturning = (): boolean => returning;

/** The focused element now, to go back to later; null when nothing but the page has focus. */
export function focusSpot(doc: Document | undefined = globalThis.document): FocusSpot | null {
  const el = doc?.activeElement as HTMLElement | null | undefined;
  if (!el || el === doc!.body || typeof el.focus !== 'function') return null;
  return { el, pointer: doc!.documentElement.classList.contains('pointer') };
}

/** Puts focus back on `spot` as quietly as it left: no ring and no keyboard highlight that weren't showing before. */
export function returnFocus(spot: FocusSpot): void {
  if (!spot.el.isConnected) return;
  const root = spot.el.ownerDocument.documentElement;
  returning = true;
  try {
    spot.el.focus({ preventScroll: true });
  } finally {
    returning = false;
  }
  if (spot.pointer) root.classList.add('pointer');
}
