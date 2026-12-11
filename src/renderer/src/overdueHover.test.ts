// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../shared/model';
import { addDays, dkey } from '../../shared/time';
import type { Task } from '../../shared/types';

const { TasksNav, overdueItems } = await import('./Overdue');
type Item = Parameters<typeof TasksNav>[0]['overdue'][number];

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const onOpen = vi.fn(), onPick = vi.fn();
const items = (n: number): Item[] => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: `Overdue task ${i}`, status: 'todo', when: 'Yesterday', meta: 'Orbit' }));
const draw = (overdue: Item[]) => act(() => root.render(createElement(TasksNav, { on: false, overdue, onOpen, onPick })));
const $ = (sel: string) => host.ownerDocument.querySelector<HTMLElement>(sel);
const card = () => $('[role="dialog"]');
const hit = () => $('.od-hit')!;
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const hover = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body })));
const unhover = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })));
const key = (k: string) => act(() => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));

beforeAll(() => {
  vi.useFakeTimers();
  Object.assign(window, { matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) });
});
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  host.className = 'side';
  root = createRoot(host);
  onOpen.mockClear();
  onPick.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('the overdue card’s hover target', () => {
  it('is only the "N overdue" words, with no task count after them; the rest of the Tasks row opens nothing', () => {
    draw(items(1));
    expect(hit().textContent).toBe('1 overdue');
    expect($('.ni-row .n')!.textContent).toBe('1 overdue');
    expect($('.ni-row .sep')).toBeNull();
    expect($('.ni-row .ni')!.getAttribute('aria-label')).toBe('Tasks, 1 overdue');
    for (const el of [$('.ni-row .ni')!, $('.ni-row .n')!, $('.ni-row')!]) {
      hover(el);
      wait(1000);
      expect(card()).toBeNull();
      unhover(el);
    }
  });

  it('opens on In flight’s delay over the words, and stays through the grace while the pointer moves onto it', () => {
    draw(items(1));
    hover(hit());
    wait(349);
    expect(card()).toBeNull();
    wait(1);
    expect(card()).not.toBeNull();
    expect(hit().getAttribute('aria-expanded')).toBe('true');
    unhover(hit());
    wait(200);
    hover(card()!);
    wait(500);
    expect(card()).not.toBeNull();
    unhover(card()!);
    wait(219);
    expect(card()).not.toBeNull();
    wait(1);
    expect(card()).toBeNull();
  });

  it('draws nothing after Tasks without an overdue task: no count, nothing to hover', () => {
    draw([]);
    expect($('.od-hit')).toBeNull();
    expect($('.ni-row .n')).toBeNull();
    expect($('.ni-row')!.textContent).toBe('Tasks');
    expect($('.ni-row .ni')!.getAttribute('aria-label')).toBeNull();
  });
});

describe('the overdue card', () => {
  it('shows one overdue task in In flight’s card: its title, when it was due and its project', () => {
    draw(items(1));
    hover(hit());
    wait(350);
    const c = card()!;
    expect(c.className).toBe('flight-tip flight-card od-card');
    expect(c.querySelector('.flight-tip-t')!.textContent).toBe('1 overdue');
    const rows = c.querySelectorAll('.od-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.querySelector('.flight-t')!.textContent).toBe('Overdue task 0');
    expect(rows[0]!.querySelector('.flight-w')!.innerHTML).toBe('<span class="over">Yesterday</span> · Orbit');
    expect(c.querySelector('.flight-tip-f')).toBeNull();
    expect(c.textContent).not.toMatch(/open/);
  });

  it('lists three or more, in the order given, under their count', () => {
    draw(items(3));
    hover(hit());
    wait(350);
    expect(hit().textContent).toBe('3 overdue');
    expect(card()!.querySelector('.flight-tip-t')!.textContent).toBe('3 overdue');
    expect([...card()!.querySelectorAll('.od-row .flight-t')].map((t) => t.textContent)).toEqual(['Overdue task 0', 'Overdue task 1', 'Overdue task 2']);
  });

  it('lists many in full in a body that scrolls past the card’s max height, as an issue card’s description does, with no cap', () => {
    draw(items(40));
    hover(hit());
    wait(350);
    const body = card()!.querySelector('.flight-card-body')!;
    expect(body.querySelectorAll('.od-row')).toHaveLength(40);
    expect(card()!.textContent).not.toMatch(/more/);
    const css = readFileSync(resolve(import.meta.dirname, 'InFlight.css'), 'utf8');
    expect(css).toContain('.flight-card{width:340px;max-height:min(460px,calc(100vh - 24px));display:flex;flex-direction:column;');
    expect(css).toContain('.flight-card-body{min-height:0;overflow-y:auto;');
  });

  it('follows the list as it changes, and closes when nothing is overdue', () => {
    draw(items(2));
    hover(hit());
    wait(350);
    draw(items(4));
    expect(card()!.querySelectorAll('.od-row')).toHaveLength(4);
    draw([]);
    expect(card()).toBeNull();
  });

  it('opens a task on a click, as a calendar block does, and closes', () => {
    draw(items(3));
    hover(hit());
    wait(350);
    act(() => (card()!.querySelectorAll('.od-row')[1] as HTMLElement).click());
    expect(onPick).toHaveBeenCalledWith('t1');
    expect(onOpen).not.toHaveBeenCalled();
    expect(card()).toBeNull();
  });

  it('leaves a click on the rest of the row, the words included, opening Tasks', () => {
    draw(items(1));
    act(() => $('.ni-row .n')!.click());
    act(() => hit().click());
    act(() => ($('.ni-row .ni') as HTMLElement).click());
    expect(onOpen).toHaveBeenCalledTimes(3);
    expect(card()).toBeNull();
  });
});

describe('the overdue card from the keyboard', () => {
  it('opens at once when the words take focus, keeps open while Tab moves through its tasks, and closes on Escape with the focus back on the words', () => {
    const app = vi.fn();
    window.addEventListener('keydown', app);
    draw(items(3));
    act(() => hit().focus());
    expect(card()).not.toBeNull();
    expect(hit().getAttribute('aria-controls')).toBe(card()!.id);
    const row = card()!.querySelectorAll<HTMLElement>('.od-row')[2]!;
    act(() => row.focus());
    expect(card()).not.toBeNull();
    key('Escape');
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(hit());
    expect(hit().getAttribute('aria-expanded')).toBe('false');
    expect(app).not.toHaveBeenCalled();
    window.removeEventListener('keydown', app);
  });

  it('opens a focused task on Enter or Space, marking the key handled so the app’s own Enter and Space (keyboard.ts) skip it', () => {
    const app = vi.fn((e: KeyboardEvent) => e.defaultPrevented);
    document.addEventListener('keydown', app);
    draw(items(3));
    act(() => hit().focus());
    act(() => card()!.querySelectorAll<HTMLElement>('.od-row')[1]!.focus());
    key('Enter');
    expect(onPick).toHaveBeenCalledWith('t1');
    act(() => hit().focus());
    act(() => card()!.querySelectorAll<HTMLElement>('.od-row')[2]!.focus());
    key(' ');
    expect(onPick).toHaveBeenLastCalledWith('t2');
    expect(app.mock.results.map((r) => r.value)).toEqual([true, true]);
    document.removeEventListener('keydown', app);
  });

  it('stays closed after Escape until the focus leaves, then opens again on the next focus', () => {
    draw(items(1));
    act(() => hit().focus());
    key('Escape');
    hover(hit());
    wait(1000);
    expect(card()).toBeNull();
    act(() => ($('.ni-row .ni') as HTMLElement).focus());
    act(() => hit().focus());
    expect(card()).not.toBeNull();
  });

  it('opens again on the next focus after a task was opened from it', () => {
    draw(items(2));
    act(() => hit().focus());
    act(() => card()!.querySelector<HTMLElement>('.od-row')!.click());
    expect(card()).toBeNull();
    act(() => ($('.ni-row .ni') as HTMLElement).focus());
    act(() => hit().focus());
    expect(card()).not.toBeNull();
  });

  it('closes on Escape over the card with no focus, and opens on the next hover', () => {
    draw(items(2));
    hover(hit());
    wait(350);
    unhover(hit());
    hover(card()!);
    key('Escape');
    expect(card()).toBeNull();
    hover(hit());
    wait(350);
    expect(card()).not.toBeNull();
  });

  it('closes when the focus moves past the card', () => {
    draw(items(2));
    const after = host.appendChild(document.createElement('button'));
    act(() => hit().focus());
    act(() => card()!.querySelector<HTMLElement>('.od-row')!.focus());
    act(() => after.focus());
    expect(card()).toBeNull();
  });
});

describe('overdueItems', () => {
  it('lists the overdue tasks, the longest overdue first, with when each was due and its project, never its length', () => {
    const day = (n: number) => dkey(addDays(new Date(), n));
    const task = (num: number, title: string, d: string | undefined, status: Task['status'] = 'todo'): Task => ({ _id: `t${num}`, _creationTime: 0, num, title, notes: '', status, priority: 0, tags: [], length: 45, link: '', checklist: [], createdAt: 0, updatedAt: 0, project: num === 2 ? 'p1' : undefined, ...(d ? { day: d } : {}) });
    const m = new Model({ tasks: [task(1, 'Yesterday’s', day(-1)), task(2, 'A week ago', day(-10)), task(3, 'Today', day(0)), task(4, 'Done', day(-4), 'done'), task(5, 'Unscheduled', undefined), task(6, 'Three days', day(-3))], sessions: [], tags: [], projects: [{ _id: 'p1', _creationTime: 0, name: 'Orbit', order: 0 } as never], nextNum: 7 });
    const out = overdueItems(m);
    expect(out.map((t) => t.title)).toEqual(['A week ago', 'Three days', 'Yesterday’s']);
    expect(out[2]).toEqual({ id: 't1', title: 'Yesterday’s', status: 'todo', when: 'Yesterday', meta: '' });
    expect(out[0]!.meta).toBe('Orbit');
  });

  it('lists only what the Tasks list shows: its project tab, filters and hidden statuses', () => {
    const day = (n: number) => dkey(addDays(new Date(), n));
    const task = (num: number, f: Partial<Task>): Task => ({ _id: `t${num}`, _creationTime: 0, num, title: `Task ${num}`, notes: '', status: 'todo', priority: 0, tags: [], length: 30, link: '', checklist: [], createdAt: 0, updatedAt: 0, day: day(-2), ...f });
    const m = new Model({ tasks: [task(1, {}), task(2, { project: 'p1' }), task(3, { project: 'p1', tags: ['brand'] }), task(4, { project: 'p1', status: 'progress' })], sessions: [], tags: [], projects: [{ _id: 'p1', _creationTime: 0, name: 'Orbit', order: 0 } as never], nextNum: 5 });
    const ids = (scope: Parameters<typeof overdueItems>[1]) => overdueItems(m, scope).map((x) => x.id);
    expect(ids({ hidden: [] })).toEqual(['t1', 't2', 't3', 't4']);
    expect(ids({ hidden: [], pjTab: 'p1' })).toEqual(['t2', 't3', 't4']);
    expect(ids({ hidden: ['progress'], pjTab: 'p1', filters: { status: [], prio: [], tags: ['brand'], projects: [], date: [] } })).toEqual(['t3']);
  });
});
