// Coming back to a list draws it where you left it on its first frame, with the row you came from in view.

import { endKeyNav } from './rowHover';
import { liveQuery } from './splitBridge';

type Held = { page: string; sel: string; top: number };
let held: Held | null = null, reveal: string | null = null, left: { key: string; top: number } | null = null;

/** Remembers where the task list in the tab `key` is scrolled as a task opens from it. */
export function leaveList(key: string): void {
  const el = liveQuery<HTMLElement>('.views .tl');
  left = el ? { key, top: el.scrollTop } : null;
}

/** Back from a task to the list in the tab `key`: it opens where it was left, with the row of `id` (the task you were on) in view, unmarked. */
export function returnToList(key: string, id: string): void {
  held = left?.key === key ? { page: 'tasks', sel: '.tl', top: left.top } : null;
  left = null;
  reveal = id;
  endKeyNav();
}

/** Keeps where a page's scroller should open until that page mounts (App's tab views hand it over). */
export function holdScroll(next: Held | null): void {
  held = next;
}

export const heldScroll = (): Held | null => held;

/** Where `page`'s `sel` scroller is about to open, so a windowed list renders those rows on its first pass. */
export const heldTop = (page: string, sel: string): number => (held && held.page === page && held.sel === sel ? held.top : 0);

/** Keeps the task whose row should be in view when its list mounts. */
export function holdReveal(id: string | null): void {
  reveal = id;
}

export const heldReveal = (): string | null => reveal;

/**
 * Called by a list's scroller as it mounts, before the first paint: scrolls to the held position, then moves only as far
 * as needed to show the held row. Returns whether it took anything.
 */
export function takeReturn(el: HTMLElement, page: string, sel: string): boolean {
  if (el.closest('.split-pane:not(.live)')) return false;
  let took = false;
  if (held && held.page === page && held.sel === sel) {
    el.scrollTop = held.top;
    held = null;
    took = true;
  }
  const id = reveal;
  const row = id ? el.querySelector<HTMLElement>(`.row[data-task="${CSS.escape(id)}"]`) : null;
  if (row) {
    reveal = null;
    took = true;
    const box = el.getBoundingClientRect(), r = row.getBoundingClientRect(), pad = 8;
    if (r.top < box.top + pad) el.scrollTop -= box.top + pad - r.top;
    else if (r.bottom > box.bottom - pad) el.scrollTop += r.bottom - (box.bottom - pad);
  }
  return took;
}
