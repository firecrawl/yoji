// @vitest-environment jsdom
// A tab pressed in the strip ends cleanly however the press ends: a release anywhere in the window, a release the page
// never saw, a cancel, Escape, or the window losing focus. Nothing is left floating, and a drop lands where the preview showed.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  globalThis.localStorage.setItem('yoji.tabs', JSON.stringify({ version: 1, tabs: [{ kind: 'home' }, { kind: 'inbox' }, { kind: 'tasks' }, { kind: 'cal' }, { kind: 'documents' }], active: 'tasks' }));
});

import { Tabs, getTabsState } from './Tabs';
import { setSplitHost } from './splitBridge';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

/** The view below the strip starts at y = 40: a tab dragged there would split it. */
const VIEW_TOP = 40;
const host = { move: vi.fn((_x: number, y: number) => y >= VIEW_TOP), drop: vi.fn(() => true), cancel: vi.fn() };
let root: Root | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  host.move.mockClear();
  host.drop.mockClear();
  host.cancel.mockClear();
  setSplitHost(host);
  const el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
  act(() => root!.render(createElement(Tabs, { onNavigate: () => undefined })));
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  setSplitHost(null);
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const tab = (key: string): HTMLElement => document.querySelector<HTMLElement>(`.tabs-tab[data-tab="${key}"]`)!;
const lifted = (): string[] => [...document.querySelectorAll<HTMLElement>('.tabs-tab.lifted')].map((el) => el.dataset.tab!);
const content = (): HTMLElement => document.body;

function pointer(target: EventTarget, type: string, x: number, y: number, buttons: number): void {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons });
  Object.defineProperty(e, 'pointerId', { value: 1 });
  act(() => { target.dispatchEvent(e); });
}
const settle = () => act(() => { vi.advanceTimersByTime(200); });
/** A quick pull down out of the strip: the first move the page sees is already over the view, not over the tab. */
function pullDown(key: string): void {
  pointer(tab(key), 'pointerdown', 20, 12, 1);
  pointer(content(), 'pointermove', 24, 160, 1);
  pointer(content(), 'pointermove', 28, 300, 1);
}

describe('a tab dragged out of the strip', () => {
  it('follows a quick pull down whose first move is already past the tab, and drops where it was let go', () => {
    pullDown('inbox');
    expect(lifted()).toEqual(['inbox']);
    expect(host.move).toHaveBeenLastCalledWith(28, 300, 'inbox', expect.any(String));
    pointer(content(), 'pointerup', 28, 300, 0);
    expect(host.drop).toHaveBeenCalledWith('inbox');
    settle();
    expect(lifted()).toEqual([]);
  });

  it('leaves nothing floating after the release: moving over the strip with no button held moves no tab', () => {
    pullDown('inbox');
    pointer(content(), 'pointerup', 28, 300, 0);
    settle();
    for (const key of ['home', 'tasks', 'cal', 'documents']) pointer(tab(key), 'pointermove', 200, 12, 0);
    expect(lifted()).toEqual([]);
    expect(document.querySelector('.tabs-scroll.dragging')).toBeNull();
    expect(host.move).toHaveBeenCalledTimes(2);
  });

  it('lets go where the preview showed when the release never reached the page, on the next move or press', () => {
    pullDown('cal');
    pointer(content(), 'pointermove', 400, 500, 0);
    expect(host.drop).toHaveBeenCalledTimes(1);
    expect(host.move).toHaveBeenCalledTimes(2);
    settle();
    expect(lifted()).toEqual([]);

    pullDown('documents');
    pointer(content(), 'pointerdown', 400, 500, 1);
    expect(host.drop).toHaveBeenCalledTimes(2);
    settle();
    expect(lifted()).toEqual([]);
  });

  it('puts the tab back and shows no preview after a cancel, Escape, or the window losing focus', () => {
    pullDown('inbox');
    pointer(tab('inbox'), 'pointercancel', 28, 300, 0);
    settle();
    pullDown('inbox');
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    settle();
    pullDown('inbox');
    act(() => { window.dispatchEvent(new Event('blur')); });
    settle();
    expect(host.cancel).toHaveBeenCalledTimes(3);
    expect(host.drop).not.toHaveBeenCalled();
    expect(lifted()).toEqual([]);
    expect(getTabsState().tabs.map((route) => route.kind)).toEqual(['home', 'inbox', 'tasks', 'cal', 'documents']);
  });

  it('a click in the strip after a drag picks the tab clicked', () => {
    pullDown('inbox');
    pointer(content(), 'pointerup', 28, 300, 0);
    settle();
    for (const key of ['home', 'tasks', 'cal']) pointer(tab(key), 'pointermove', 300, 12, 0);
    pointer(tab('cal'), 'pointerdown', 300, 12, 1);
    pointer(tab('cal'), 'pointerup', 300, 12, 0);
    act(() => { tab('cal').querySelector<HTMLElement>('.tabs-select')!.click(); });
    expect(getTabsState().active).toBe('cal');
    expect(lifted()).toEqual([]);
  });

  it('a plain click still picks a tab, with no drag', () => {
    pointer(tab('home'), 'pointerdown', 10, 12, 1);
    pointer(tab('home'), 'pointerup', 10, 12, 0);
    act(() => { tab('home').querySelector<HTMLElement>('.tabs-select')!.click(); });
    expect(getTabsState().active).toBe('home');
    expect(host.move).not.toHaveBeenCalled();
  });
});
