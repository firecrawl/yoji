// @vitest-environment jsdom
// The Tasks list's row highlight goes out whenever the pointer can't be over a row (it leaves the row or the list, leaves
// the window, the window loses focus, the list scrolls), stays out while the keyboard moves, and the selected row is a
// soft fill (never a ring) that shows only while the keyboard is moving.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearRowHover, endKeyNav, HOV, KEY_NAV, keyNav, litRow, trackRowHover } from './rowHover';

let list: HTMLElement, rows: HTMLElement[], outside: HTMLElement, stop: () => void;

const fire = (target: EventTarget, type: string, move = 0): void => {
  const e = new MouseEvent(type, { bubbles: !type.endsWith('leave'), cancelable: true });
  Object.defineProperty(e, 'movementX', { value: move });
  Object.defineProperty(e, 'movementY', { value: 0 });
  target.dispatchEvent(e);
};
/** A real pointer move onto `el`: over, then move, both with movement. */
const point = (el: Element): void => {
  fire(el, 'pointerover', 2);
  fire(el, 'pointermove', 2);
};
const lit = (): string[] => [...document.querySelectorAll(`[${HOV}]`)].map((e) => e.id);

beforeEach(() => {
  document.body.innerHTML = '<div id="out">header</div><div class="tl" id="tl"><div class="row" id="a"><span class="ti" id="a-title">A</span></div><div class="row" id="b"></div></div>';
  list = document.getElementById('tl')!;
  rows = [document.getElementById('a')!, document.getElementById('b')!];
  outside = document.getElementById('out')!;
  stop = trackRowHover(list, window);
});

afterEach(() => {
  stop();
  clearRowHover();
  document.documentElement.classList.remove(KEY_NAV);
  point(outside);
});

describe('row highlight follows the pointer', () => {
  it('lights the row under the pointer, from any element inside it, and swaps on the next row', () => {
    point(document.getElementById('a-title')!);
    expect(lit()).toEqual(['a']);
    point(rows[1]);
    expect(lit()).toEqual(['b']);
    expect(litRow()).toBe(rows[1]);
  });

  it('goes out when the pointer leaves the list', () => {
    point(rows[0]);
    fire(list, 'pointerleave');
    expect(lit()).toEqual([]);
  });

  it('goes out when the pointer moves onto something outside the list, even with no leave event', () => {
    point(rows[0]);
    point(outside);
    expect(lit()).toEqual([]);
  });

  it('goes out when the window loses focus', () => {
    point(rows[0]);
    window.dispatchEvent(new Event('blur'));
    expect(lit()).toEqual([]);
  });

  it('goes out when the pointer leaves the document', () => {
    point(rows[0]);
    fire(document.documentElement, 'mouseleave');
    expect(lit()).toEqual([]);
  });

  it('goes out on scroll and stays out until the pointer really moves', () => {
    point(rows[0]);
    list.dispatchEvent(new Event('scroll'));
    expect(lit()).toEqual([]);
    fire(rows[1], 'pointerover');
    fire(rows[1], 'pointermove');
    expect(lit()).toEqual([]);
    fire(rows[1], 'pointermove', 1);
    expect(lit()).toEqual(['b']);
  });

  it('a row that re-renders keeps the highlight, and a removed row drops it', () => {
    point(rows[0]);
    rows[0].className = 'row sel';
    expect(lit()).toEqual(['a']);
    rows[0].remove();
    expect(litRow()).toBe(null);
  });

  it('stops listening once the list goes away', () => {
    point(rows[0]);
    stop();
    expect(lit()).toEqual([]);
    point(rows[1]);
    expect(lit()).toEqual([]);
    stop = trackRowHover(list, window);
  });
});

describe('keyboard navigation', () => {
  it('unmarks the root on a mouse move anywhere, with no list on the page', () => {
    stop();
    keyNav();
    fire(outside, 'pointermove');
    expect(document.documentElement.classList.contains(KEY_NAV)).toBe(true);
    fire(outside, 'pointermove', 2);
    expect(document.documentElement.classList.contains(KEY_NAV)).toBe(false);
    keyNav();
    endKeyNav();
    expect(document.documentElement.classList.contains(KEY_NAV)).toBe(false);
    stop = trackRowHover(list, window);
  });

  it('puts the pointer highlight out and marks the root until the mouse moves', () => {
    point(rows[0]);
    keyNav();
    expect(lit()).toEqual([]);
    expect(document.documentElement.classList.contains(KEY_NAV)).toBe(true);
    fire(rows[1], 'pointerover');
    fire(rows[1], 'pointermove');
    expect(lit()).toEqual([]);
    expect(document.documentElement.classList.contains(KEY_NAV)).toBe(true);
    fire(rows[1], 'pointermove', 3);
    expect(document.documentElement.classList.contains(KEY_NAV)).toBe(false);
    expect(lit()).toEqual(['b']);
  });
});

describe('row styles', () => {
  const css = readFileSync(resolve(__dirname, 'styles.css'), 'utf8');
  const sub = readFileSync(resolve(__dirname, 'subtasks.css'), 'utf8');
  const rule = (sel: string): string => {
    const at = css.indexOf(`${sel}{`);
    expect(at, sel).toBeGreaterThanOrEqual(0);
    return css.slice(at + sel.length + 1, css.indexOf('}', at));
  };

  it('never lights a row card from :hover, only from the tracked row', () => {
    expect(css + sub).not.toMatch(/\.row:hover/);
    expect(css + sub).not.toMatch(/\.row:not\(:hover\)/);
    expect(css).toContain('.row[data-hov]::before');
  });

  it('draws the selected row with the same soft fill as the hover, never a ring', () => {
    const hover = rule('.row::before'), sel = rule(`:root.${KEY_NAV} .row.sel::before`);
    expect(hover).toContain('background:var(--row-hover)');
    expect(sel).toBe('opacity:1');
    expect(css).not.toContain(`:root.${KEY_NAV} .row.sel:not(.picked)::before`);
  });

  it('defines no ring for rows in either theme', () => {
    expect(css).not.toContain('--row-ring');
    expect(css).not.toContain('--row-sel');
  });

  it('shows the selected row only while the keyboard is moving', () => {
    const sels = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)].flatMap(([, s]) => s!.split(',')).map((s) => s.trim()).filter((s) => s.includes('.row.sel'));
    expect(sels.length).toBeGreaterThan(0);
    for (const s of sels) expect(s, s).toMatch(new RegExp(`^:root\\.${KEY_NAV} `));
  });
});
