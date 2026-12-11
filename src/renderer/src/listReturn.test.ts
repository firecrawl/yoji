// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { heldReveal, heldScroll, heldTop, holdReveal, holdScroll, leaveList, returnToList, takeReturn } from './listReturn';

const box = (el: Element, top: number, height: number) => {
  el.getBoundingClientRect = () => ({ top, bottom: top + height, height, left: 0, right: 800, width: 800, x: 0, y: top, toJSON: () => null }) as DOMRect;
};

/** A task list scroller in the live view with rows at the given viewport tops (each 40 px tall). */
function list(rows: Record<string, number>, scrollTop = 0, pane = '') {
  document.body.innerHTML = `<div class="${pane}"><div class="views"><div class="tl"></div></div></div>`;
  const tl = document.querySelector<HTMLElement>('.tl')!;
  tl.scrollTop = scrollTop;
  box(tl, 100, 600);
  for (const [id, top] of Object.entries(rows)) {
    const r = document.createElement('div');
    r.className = 'row';
    r.dataset.task = id;
    box(r, top, 40);
    tl.append(r);
  }
  return tl;
}

afterEach(() => {
  holdScroll(null);
  holdReveal(null);
  document.body.innerHTML = '';
});

describe('coming back to the task list', () => {
  it('opens at the scroll it was left at, without moving for a row already in view', () => {
    leaveList('tasks');
    list({ a: 300 }, 1400);
    leaveList('tasks');
    returnToList('tasks', 'a');
    expect(heldTop('tasks', '.tl')).toBe(1400);
    const tl = list({ a: 300 }, 0);
    expect(takeReturn(tl, 'tasks', '.tl')).toBe(true);
    expect(tl.scrollTop).toBe(1400);
    expect(heldScroll()).toBeNull();
    expect(heldReveal()).toBeNull();
  });

  it('moves only as far as it takes to show the row of the task you ended on', () => {
    holdScroll({ page: 'tasks', sel: '.tl', top: 1000 });
    holdReveal('b');
    const tl = list({ b: 720 }, 0);
    takeReturn(tl, 'tasks', '.tl');
    expect(tl.scrollTop).toBe(1000 + (760 - (700 - 8)));
    holdReveal('c');
    const above = list({ c: 60 }, 500);
    takeReturn(above, 'tasks', '.tl');
    expect(above.scrollTop).toBe(500 - (108 - 60));
  });

  it('does not reuse a position from another list', () => {
    list({}, 900);
    leaveList('project:p1');
    returnToList('tasks', 'a');
    expect(heldScroll()).toBeNull();
    expect(heldTop('tasks', '.tl')).toBe(0);
  });

  it('leaves what it holds for the live pane when a split pane mounts first', () => {
    holdScroll({ page: 'tasks', sel: '.tl', top: 640 });
    const side = list({}, 0, 'split-pane');
    expect(takeReturn(side, 'tasks', '.tl')).toBe(false);
    expect(side.scrollTop).toBe(0);
    expect(heldTop('tasks', '.tl')).toBe(640);
  });
});
