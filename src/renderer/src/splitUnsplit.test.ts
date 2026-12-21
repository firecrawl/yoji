// @vitest-environment jsdom
// Split view: the ways out of a split that leave both tabs open, through the real tab strip and split view.
import { act, createElement, useState, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { serializeTabs } from './tabsModel';
import { SPLIT_STORAGE_KEY } from './splitModel';

vi.mock('./agentsUi', () => ({ GridIcon: () => null }));
vi.mock('./integrationsData', () => ({}));
vi.mock('./Captains', () => ({}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.setPointerCapture = () => undefined;
});

let root: Root | null = null, host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  localStorage.clear();
});

async function mount() {
  localStorage.setItem('yoji.tabs', serializeTabs({ tabs: [{ kind: 'home' }, { kind: 'cal' }, { kind: 'tasks' }], active: 'home' }));
  localStorage.setItem(SPLIT_STORAGE_KEY, JSON.stringify({ a: 'home', b: 'cal', axis: 'row', ratio: 0.5 }));
  vi.resetModules();
  const { Tabs, getTabsState } = await import('./Tabs');
  const { SplitView, TabMenu } = await import('./Split');
  const bridgeMod = await import('./splitBridge');
  const { bridge } = await import('./platform');
  const menu = vi.spyOn(bridge, 'splitMenu');
  const { useUI } = await import('./store');
  function Shell(): ReactElement {
    const ui = useUI();
    const [at, setAt] = useState<{ tabKey: string; x: number; y: number } | null>(null);
    return createElement('div', null,
      createElement(Tabs, { onNavigate: () => undefined, onTabMenu: (tabKey: string, x: number, y: number) => setAt({ tabKey, x, y }) }),
      createElement(SplitView, { page: (u: typeof ui) => createElement('section', { className: 'view' }, u.page), paneUI: () => ui }),
      at ? createElement(TabMenu, { ...at, onClose: () => setAt(null) }) : null);
  }
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root!.render(createElement(Shell)));
  const tabs = () => getTabsState().tabs.map((r) => r.kind);
  const { handleNav } = await import('./actions');
  return { split: bridgeMod.getSplit, active: () => getTabsState().active, tabs, menu, leave: bridgeMod.leaveSplitTab, nav: handleNav };
}

const tab = (key: string) => document.querySelector<HTMLElement>(`.tabs-tab[data-tab="${key}"]`)!;
const item = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.includes(label));
const rightClick = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 500, clientY: 20 })));

describe('leaving a split with both tabs open', () => {
  it('starts split, with View > Exit Split View on', async () => {
    const app = await mount();
    expect(app.split()).toEqual({ a: 'home', b: 'cal', axis: 'row', ratio: 0.5 });
    expect(document.querySelectorAll('.split-pane')).toHaveLength(2);
    expect(app.menu).toHaveBeenLastCalledWith('enabled');
  });

  it('a split tab’s right-click menu moves it out of the split, and it stays open as a normal tab', async () => {
    const app = await mount();
    rightClick(tab('cal'));
    expect(item('Move out of split')).toBeTruthy();
    expect(item('Close tab')).toBeTruthy();
    act(() => item('Move out of split')!.click());
    expect(app.split()).toBeNull();
    expect(app.tabs()).toEqual(['home', 'cal', 'tasks']);
    expect(app.active()).toBe('home');
    expect(document.querySelectorAll('.split-pane')).toHaveLength(1);
    expect(tab('cal').classList.contains('paired')).toBe(false);
    expect(app.menu).toHaveBeenLastCalledWith('disabled');
  });

  it('moving the focused tab out leaves the other one filling the view', async () => {
    const app = await mount();
    rightClick(tab('home'));
    act(() => item('Move out of split')!.click());
    expect(app.split()).toBeNull();
    expect(app.tabs()).toEqual(['home', 'cal', 'tasks']);
    expect(app.active()).toBe('cal');
  });

  it('a tab outside the split offers only Close tab', async () => {
    await mount();
    rightClick(tab('tasks'));
    expect(item('Move out of split')).toBeUndefined();
    expect(item('Close tab')).toBeTruthy();
  });

  it('Option-Command-Backslash ends the split and keeps the focused pane', async () => {
    const app = await mount();
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backslash', key: '\\', metaKey: true, altKey: true, bubbles: true, cancelable: true })));
    expect(app.split()).toBeNull();
    expect(app.tabs()).toEqual(['home', 'cal', 'tasks']);
    expect(app.active()).toBe('home');
  });

  it('the View menu’s command (a nav event from the app menu) does the same', async () => {
    const app = await mount();
    act(() => app.nav({ type: 'unsplit' }));
    expect(app.split()).toBeNull();
    expect(app.tabs()).toEqual(['home', 'cal', 'tasks']);
    expect(app.active()).toBe('home');
    let again = true;
    act(() => void (again = app.leave()));
    expect(again).toBe(false);
  });

  it('a pane drag whose release never arrived ends on the next move with no button down, and splits nothing', async () => {
    const app = await mount();
    const grip = document.querySelector<HTMLElement>('.split-pane.b .split-grip')!, at = (type: string, x: number, buttons: number) => new MouseEvent(type, { bubbles: true, button: 0, buttons, clientX: x, clientY: 5 });
    act(() => void grip.dispatchEvent(at('pointerdown', 500, 1)));
    act(() => void grip.dispatchEvent(at('pointermove', 520, 1)));
    expect(document.querySelector('.split')!.classList.contains('dragging')).toBe(true);
    act(() => void grip.dispatchEvent(at('pointermove', 540, 0)));
    expect(document.querySelector('.split')!.classList.contains('dragging')).toBe(false);
    expect(app.split()).toEqual({ a: 'home', b: 'cal', axis: 'row', ratio: 0.5 });
  });

  it('a quick pull whose first move is already off the grip still drags the pane, and lets go when the window loses focus', async () => {
    const app = await mount();
    const grip = document.querySelector<HTMLElement>('.split-pane.b .split-grip')!, at = (type: string, x: number, y: number, buttons: number) => new MouseEvent(type, { bubbles: true, button: 0, buttons, clientX: x, clientY: y });
    act(() => void grip.dispatchEvent(at('pointerdown', 500, 5, 1)));
    act(() => void document.body.dispatchEvent(at('pointermove', 520, 180, 1)));
    expect(document.querySelector('.split')!.classList.contains('dragging')).toBe(true);
    act(() => void window.dispatchEvent(new FocusEvent('blur')));
    expect(document.querySelector('.split')!.classList.contains('dragging')).toBe(false);
    act(() => void document.body.dispatchEvent(at('pointermove', 540, 200, 1)));
    expect(document.querySelector('.split')!.classList.contains('dragging')).toBe(false);
    expect(app.split()).toEqual({ a: 'home', b: 'cal', axis: 'row', ratio: 0.5 });
  });

  it('hides the View menu command once the split view is gone', async () => {
    const app = await mount();
    act(() => root!.unmount());
    root = null;
    expect(app.menu).toHaveBeenLastCalledWith('hidden');
  });
});
