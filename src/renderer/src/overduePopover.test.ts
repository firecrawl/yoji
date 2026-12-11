// @vitest-environment jsdom
// The sidebar's overdue card is a place to work on overdue tasks, not only a list of them: it stays open while the
// pointer crosses from "N overdue" to it and while a menu or card opened from it shows, and its rows act like the Tasks
// list's rows (the right-click menu, the list's keys, the status card from the status icon, a click that opens the task).
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../shared/model';
import type { Task } from '../../shared/types';

vi.mock('./data', () => ({ ...Object.fromEntries(['projectAct', 'pushUndo', 'pushUndoStep', 'run', 'undo', 'getConn', 'useConn', 'getClient', 'subscribeModel', 'errorText', 'uploadImage', 'useAgentConn', 'getAgentConn', 'tagAct'].map((k) => [k, vi.fn()])), act: vi.fn(), actMany: vi.fn(), actBatch: vi.fn(), getModel: vi.fn(), useModel: vi.fn() }));

const data = await import('./data');
const { AIM_HOLD, TasksNav, headingTo } = await import('./Overdue');
const { CARD_GRACE, TIP_DELAY } = await import('./InFlight');
const { getUI, setUI, useUI } = await import('./store');
const { PropCard } = await import('./layers/Submenu');
const { ContextMenu } = await import('./layers/ContextMenu');
const { installKeyboard } = await import('./keyboard');
const { SLIDE_MS } = await import('../../shared/motion');
type Item = Parameters<typeof TasksNav>[0]['overdue'][number];

const task = (n: number): Task => ({ _id: `t${n}`, _creationTime: 0, num: n, title: `Overdue task ${n}`, notes: '', status: 'todo', priority: 0, tags: [], length: 30, link: '', checklist: [], createdAt: 0, updatedAt: 0, day: '2026-12-01' });
const model = new Model({ tasks: [0, 1, 2, 3].map(task), sessions: [], tags: [], nextNum: 4 } as ConstructorParameters<typeof Model>[0]);
const items = (ids: number[]): Item[] => ids.map((i) => ({ id: `t${i}`, title: `Overdue task ${i}`, status: 'todo', when: 'Yesterday', meta: 'Orbit' }));

/** The layers the card's rows open, as Layers draws them, in #layer. */
function Layer() {
  const ui = useUI();
  return createElement(
    'div',
    { id: 'layer' },
    ui.layers.map((l) => (l.type === 'prop' ? createElement(PropCard, { key: l.key, el: l.el, picker: l.picker, keys: l.keys, onClose: () => setUI((s) => ({ layers: s.layers.filter((x) => x.key !== l.key) })) }) : l.type === 'ctx' ? createElement(ContextMenu, { key: l.key, x: l.x, y: l.y }) : null)),
  );
}

let host: HTMLDivElement, root: Root, layerHost: HTMLDivElement, layerRoot: Root, unkeys: () => void;
const onOpen = vi.fn(), onPick = vi.fn();
const draw = (ids: number[]) => act(() => root.render(createElement(TasksNav, { on: false, overdue: items(ids), onOpen, onPick })));
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const card = () => $('[role="dialog"]');
const hit = () => $('.od-hit')!;
const row = (i: number) => $(`.od-row[data-task="t${i}"]`)!;
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const hover = (el: Element, x = 0, y = 0) => act(() => void el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body, clientX: x, clientY: y })));
const unhover = (el: Element, x = 0, y = 0) => act(() => void el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body, clientX: x, clientY: y })));
const move = (x: number, y: number) => act(() => void document.body.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y })));
const key = (k: string, at: Element = document.activeElement ?? document.body, mods: KeyboardEventInit = {}) => act(() => void at.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods })));
const rect = (el: Element, left: number, top: number, width: number, height: number) => {
  const r = { left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) };
  (el as HTMLElement).getBoundingClientRect = () => r as DOMRect;
  (el as HTMLElement).getClientRects = () => [r] as unknown as DOMRectList;
};
const layers = () => getUI().layers;
/** Opens the card from a hover on the words, and gives the words and the card their places: the words at 150–210 × 100–116
 * in a sidebar 240 wide, the card right of it at 248, from y 40 to 340. */
const open = () => {
  rect(hit(), 150, 100, 60, 16);
  hover(hit(), 180, 108);
  wait(TIP_DELAY);
  rect(card()!, 248, 40, 340, 300);
};

beforeAll(() => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, { innerWidth: 1440, innerHeight: 900, matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) });
  unkeys = installKeyboard();
});
afterAll(() => {
  unkeys();
  vi.useRealTimers();
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(data.getModel).mockReturnValue(model);
  vi.mocked(data.useModel).mockReturnValue(model);
  setUI({ sel: null, picked: [], layers: [], page: 'cal' });
  host = document.body.appendChild(document.createElement('div'));
  host.className = 'side';
  rect(host, 0, 0, 240, 900);
  root = createRoot(host);
  layerHost = document.body.appendChild(document.createElement('div'));
  layerRoot = createRoot(layerHost);
  act(() => layerRoot.render(createElement(Layer)));
  delete document.documentElement.dataset.input;
});
afterEach(() => {
  act(() => setUI({ layers: [] }));
  act(() => root.unmount());
  act(() => layerRoot.unmount());
  host.remove();
  layerHost.remove();
});

describe('moving from "N overdue" into the card', () => {
  it('stays open while the pointer heads for the card, pausing on the way, and stays while it is on the card', () => {
    draw([0, 1, 2]);
    open();
    unhover(hit(), 210, 108);
    for (const [x, y] of [[214, 100], [222, 90], [230, 78], [240, 66]]) {
      wait(AIM_HOLD - 20);
      move(x, y);
    }
    wait(AIM_HOLD - 20);
    expect(card()).not.toBeNull();
    hover(card()!, 260, 60);
    wait(2000);
    expect(card()).not.toBeNull();
  });

  it('closes CARD_GRACE after the pointer leaves for anywhere but the card', () => {
    draw([0, 1]);
    open();
    unhover(hit(), 150, 108);
    move(120, 140);
    wait(CARD_GRACE - 1);
    expect(card()).not.toBeNull();
    wait(1);
    expect(card()).toBeNull();
  });

  it('closes when the pointer rests short of the card for AIM_HOLD, and CARD_GRACE after it turns away on the way', () => {
    draw([0, 1]);
    open();
    unhover(hit(), 210, 108);
    move(220, 104);
    wait(AIM_HOLD - 1);
    expect(card()).not.toBeNull();
    wait(1);
    expect(card()).toBeNull();

    hover(hit(), 180, 108);
    wait(TIP_DELAY);
    rect(card()!, 248, 40, 340, 300);
    unhover(hit(), 210, 108);
    move(220, 104);
    wait(100);
    move(222, 400);
    wait(CARD_GRACE - 1);
    expect(card()).not.toBeNull();
    wait(1);
    expect(card()).toBeNull();
  });

  it('counts only the triangle from where the pointer left the words to the card’s near edge', () => {
    const r = { left: 248, top: 40, bottom: 340 };
    expect(headingTo({ x: 210, y: 108 }, r, 230, 70)).toBe(true);
    expect(headingTo({ x: 210, y: 108 }, r, 247, 338)).toBe(true);
    expect(headingTo({ x: 210, y: 108 }, r, 212, 140)).toBe(false);
    expect(headingTo({ x: 210, y: 108 }, r, 190, 108)).toBe(false);
    expect(headingTo({ x: 210, y: 108 }, r, 240, 380)).toBe(false);
  });

  it('turns the window’s drag areas off while it shows, so the chrome row under it never takes the pointer', () => {
    draw([0]);
    open();
    expect(document.documentElement.classList.contains('od-open')).toBe(true);
    unhover(hit(), 150, 108);
    move(120, 140);
    wait(CARD_GRACE);
    expect(document.documentElement.classList.contains('od-open')).toBe(false);
  });

  it('closes on a click anywhere else, but not on a click in a menu or card it opened', () => {
    draw([0, 1]);
    open();
    hover(card()!);
    act(() => void $('#layer')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    expect(card()).not.toBeNull();
    act(() => void row(1).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    expect(card()).not.toBeNull();
    act(() => void document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    expect(card()).toBeNull();
  });
});

describe('a menu or card opened from a row', () => {
  it('keeps the card open while the right-click menu shows and after, until the pointer moves away', () => {
    draw([0, 1, 2]);
    open();
    hover(card()!);
    act(() => void row(1).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 400, clientY: 120 })));
    expect(layers().map((l) => l.type)).toEqual(['ctx']);
    expect(getUI().sel).toEqual({ kind: 'task', id: 't1' });
    expect($('.ctxm')).not.toBeNull();
    unhover(card()!);
    wait(2000);
    expect(card()).not.toBeNull();
    key('Escape', document.body);
    expect(layers()).toEqual([]);
    wait(2000);
    expect(card()).not.toBeNull();
    move(700, 600);
    wait(CARD_GRACE - 1);
    expect(card()).not.toBeNull();
    wait(1);
    expect(card()).toBeNull();
  });

  it('stays open when the menu closes over the card, with the pointer still on it', () => {
    draw([0, 1, 2]);
    open();
    hover(card()!);
    act(() => void row(1).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 400, clientY: 120 })));
    unhover(card()!);
    move(420, 140);
    wait(1000);
    key('Escape', document.body);
    expect(layers()).toEqual([]);
    wait(2000);
    expect(card()).not.toBeNull();
    unhover(card()!);
    wait(CARD_GRACE);
    expect(card()).toBeNull();
  });

  it('closes the menu first on Escape, then the card on the next', () => {
    draw([0, 1]);
    open();
    hover(card()!);
    act(() => void row(0).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 400, clientY: 120 })));
    key('Escape', document.body);
    expect(layers()).toEqual([]);
    expect(card()).not.toBeNull();
    key('Escape', document.body);
    expect(card()).toBeNull();
  });
});

describe('the status icon', () => {
  it('opens the status card under the icon, the same compact card a task page property opens, and changes nothing by itself', () => {
    draw([0, 1]);
    open();
    hover(card()!);
    const icon = row(1).querySelector<HTMLElement>('.od-st')!;
    rect(icon, 260, 120, 16, 16);
    act(() => icon.click());
    expect(onPick).not.toHaveBeenCalled();
    expect(data.act).not.toHaveBeenCalled();
    expect(data.actMany).not.toHaveBeenCalled();
    const l = layers()[0]!;
    expect(l.type === 'prop' && l.el).toBe(icon);
    expect(l.type === 'prop' && l.keys).toEqual(['S']);
    expect(getUI().sel).toEqual({ kind: 'task', id: 't1' });
    const sub = $('[data-submenu]')!;
    expect(sub.querySelector<HTMLInputElement>('input')!.placeholder).toBe('Change status…');
    expect([...sub.querySelectorAll('.opt .lab')].map((x) => x.textContent)).toContain('Done');
    unhover(card()!);
    wait(2000);
    expect(card()).not.toBeNull();
    act(() => icon.click());
    expect(layers()).toEqual([]);
  });

  it('leaves the card open after a pick from the status card that takes the task off the list, even with the pointer off the card', () => {
    draw([0, 1, 2]);
    open();
    hover(card()!);
    const icon = row(1).querySelector<HTMLElement>('.od-st')!;
    rect(icon, 260, 120, 16, 16);
    act(() => icon.click());
    unhover(card()!);
    move(300, 500);
    const done = [...$('[data-submenu]')!.querySelectorAll<HTMLElement>('.opt')].find((o) => o.textContent?.includes('Done'))!;
    act(() => void done.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    expect(card()).not.toBeNull();
    act(() => done.click());
    expect(data.act).toHaveBeenCalled();
    expect(layers()).toEqual([]);
    draw([0, 2]);
    move(300, 500);
    wait(2000);
    expect(card()).not.toBeNull();
    expect(hit().textContent).toBe('2 overdue');
    move(700, 600);
    wait(CARD_GRACE);
    expect(card()).toBeNull();
  });
});

describe('a row', () => {
  it('opens its task on a click, and the card closes', () => {
    draw([0, 1, 2]);
    open();
    hover(card()!);
    act(() => row(2).click());
    expect(onPick).toHaveBeenCalledWith('t2');
    expect(onOpen).not.toHaveBeenCalled();
    expect(card()).toBeNull();
  });

  it('takes the list’s keys while it has the focus: S opens the status card under its icon', () => {
    draw([0, 1, 2]);
    act(() => hit().focus());
    const icon = row(2).querySelector<HTMLElement>('.od-st')!;
    rect(icon, 260, 200, 16, 16);
    act(() => row(2).focus());
    key('s');
    expect(getUI().sel).toEqual({ kind: 'task', id: 't2' });
    const l = layers()[0]!;
    expect(l.type === 'prop' && l.el).toBe(icon);
    expect(card()).not.toBeNull();
  });

  it('has the task’s id for the list’s keys and right-click menu, and draws its highlight the Tasks list’s way', () => {
    draw([0]);
    open();
    expect(row(0).dataset.task).toBe('t0');
    act(() => void row(0).querySelector('.flight-t')!.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    expect(row(0).hasAttribute('data-hov')).toBe(true);
    act(() => void document.body.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
    expect(row(0).hasAttribute('data-hov')).toBe(false);
  });
});

describe('a task that stops being overdue', () => {
  it('leaves its row in place, marked out, until it has played out, while the count follows at once and the card holds still', () => {
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    let h = 300;
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return (this as HTMLElement).classList.contains('od-card') ? h : 0; } });
    try {
      draw([0, 1, 2, 3]);
      rect(hit(), 150, 400, 60, 16);
      hover(hit(), 180, 408);
      wait(TIP_DELAY);
      const top = card()!.style.top;
      expect(top).toBe(`${408 - 150}px`);
      h = 250;
      draw([0, 2, 3]);
      expect(hit().textContent).toBe('3 overdue');
      expect(card()!.querySelector('.flight-tip-t')!.textContent).toBe('3 overdue');
      const out = card()!.querySelectorAll('.od-row')[1]!;
      expect(out.classList.contains('out')).toBe(true);
      expect(out.hasAttribute('data-task')).toBe(false);
      expect(card()!.style.top).toBe(top);
      wait(SLIDE_MS);
      expect([...card()!.querySelectorAll('.od-row')].map((r) => r.getAttribute('data-task'))).toEqual(['t0', 't2', 't3']);
      expect(card()!.style.top).toBe(top);
    } finally {
      if (height) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', height);
    }
  });
});
