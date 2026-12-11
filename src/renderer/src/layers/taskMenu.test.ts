// @vitest-environment jsdom
// The task right-click menu: one row per task property with its key, then the actions, Delete last; a submenu per value
// item that opens on hover or →: a short list (status, priority) with no field where a number or a first letter picks, a
// long list (owner, project) that filters as you type with an empty state that says what was looked for, and a typed
// value (a link) with no list until there is something to add; ↑↓, Return and Esc one level at a time; and the menu's
// own keys while it shows.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../../shared/model';
import type { Task } from '../../../shared/types';
import type { MenuItem, Picker } from '../store';

const picked: string[] = [];
const STATUS = ['Backlog', 'Todo', 'In Progress', 'In Review', 'Blocked', 'Done', 'Canceled'];
const short = (kind: string) => kind === 'status' || kind === 'prio';
const link: Picker = {
  placeholder: 'Paste a link…',
  empty: (q) => (q ? 'Type or paste a web address' : null),
  items: (q) => (/^\S+\.\S+$/.test(q) ? [{ label: 'Add link', sub: q, keys: ['↵'], run: () => void picked.push(`link:${q}`) }] : []),
};
const picker = (kind: string): Picker =>
  kind === 'link'
    ? link
    : {
        placeholder: kind === 'status' ? 'Change status…' : `Set ${kind}…`,
        bare: short(kind),
        numbers: true,
        letters: kind === 'status',
        empty: short(kind) ? undefined : (q) => `No ${kind} matches “${q}”`,
        items: (q) => (kind === 'status' ? STATUS : ['None', 'Urgent', 'High']).filter((s) => s.toLowerCase().includes(q.toLowerCase())).map((s, i): MenuItem => ({ label: s, letter: s[0], num: kind === 'status' ? STATUS.indexOf(s) + 1 : i, current: s === 'In Progress', run: () => picked.push(`${kind}:${s}`) })),
      };

vi.mock('../actions', () => ({
  pickMenu: vi.fn((kind: string) => picker(kind)),
  ...Object.fromEntries(['addToBlock', 'delSel', 'duplicateTask', 'openBlockPop', 'removeFromCalendar', 'renameSel', 'toggleDone'].map((n) => [n, vi.fn()])),
}));
vi.mock('../data', () => ({ getModel: vi.fn(), useModel: vi.fn() }));
vi.mock('../store', async (original) => ({ ...(await original<typeof import('../store')>()), closeTop: vi.fn() }));

const actions = await import('../actions');
const { getModel, useModel } = await import('../data');
const { closeTop, setUI } = await import('../store');
const { ContextMenu, TASK_PROPERTIES } = await import('./ContextMenu');

const task: Task = { _id: 'task', _creationTime: 1, num: 12, title: 'Fix sync on reconnect', notes: '', status: 'progress', priority: 2, tags: [], length: 30, link: '', checklist: [], createdAt: 1, updatedAt: 1 };
let host: HTMLDivElement, root: Root;

beforeAll(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));
beforeEach(() => {
  vi.useFakeTimers();
  picked.length = 0;
  vi.clearAllMocks();
  const m = new Model({ tasks: [task], sessions: [], tags: [], nextNum: 13 });
  vi.mocked(getModel).mockReturnValue(m);
  vi.mocked(useModel).mockReturnValue(m);
  setUI({ sel: { kind: 'task', id: 'task' }, picked: [], page: 'tasks' });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(createElement(ContextMenu, { x: 40, y: 40 })));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.querySelectorAll('[data-submenu]').forEach((el) => el.remove());
  vi.useRealTimers();
});

const menu = () => document.querySelector<HTMLElement>('.ctxm:not([data-submenu])')!;
const card = () => document.querySelector<HTMLElement>('[data-submenu]');
const rows = () => [...menu().querySelectorAll<HTMLElement>('[role="menuitem"]')];
const labels = () => rows().map((r) => r.querySelector('.lab')!.textContent);
const hint = (r: HTMLElement) => [...r.querySelectorAll('kbd')].map((k) => k.textContent).join('');
const on = () => labels()[rows().findIndex((r) => r.classList.contains('on'))];
const key = (k: string, mods: Partial<KeyboardEventInit> = {}, target: EventTarget = document.body) => act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods })));
const cardKey = (k: string) => key(k, {}, card()!.querySelector('input') ?? card()!);
const type = (text: string) =>
  act(() => {
    const input = card()!.querySelector('input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const cardRows = () => [...card()!.querySelectorAll('.opt .lab')].map((o) => o.textContent);

describe('the task menu’s rows', () => {
  it('lists each task property once, in order, with its key and a submenu', () => {
    const props = rows().slice(0, TASK_PROPERTIES.length);
    expect(props.map((r) => r.querySelector('.lab')!.textContent)).toEqual(['Status', 'Priority', 'Owner', 'Date', 'Tags', 'Project', 'Add link']);
    expect(props.map(hint)).toEqual(['S', 'P', 'O', '⇧D', 'L', '⇧P', '']);
    expect(props.every((r) => r.getAttribute('aria-haspopup') === 'menu')).toBe(true);
    expect(TASK_PROPERTIES.map((p) => p.pick)).not.toContain('len');
  });

  it('follows the properties with the actions, and ends on Delete', () => {
    expect(labels().slice(TASK_PROPERTIES.length)).toEqual(['Mark done', 'Copy', 'Make a copy', 'Rename', 'Delete task']);
    expect(rows().slice(TASK_PROPERTIES.length).map(hint)).toEqual(['', '', '', 'R', '⌘⌫']);
    expect(labels()).not.toContain('Open');
    expect(rows().at(-1)!.classList.contains('danger')).toBe(true);
    expect(menu().querySelectorAll('.ctx-sec')).toHaveLength(4);
  });
});

describe('the task menu’s row ends', () => {
  it('end alike on every row, so the keys of a value item and an action sit in one column', () => {
    const ends = rows().map((r) => [...r.querySelector(':scope > .row-end')!.children].map((c) => [...c.classList].sort().join('.')));
    for (const e of ends) expect(e).toEqual(['row-check', 'keys', 'ctx-more']);
    expect(rows().filter((r) => r.querySelector('.ctx-more svg')).length).toBeGreaterThanOrEqual(TASK_PROPERTIES.length);
  });
});

describe('the task menu’s keyboard', () => {
  it('moves with ↑ and ↓, wrapping, and Return runs the item and closes the menu', () => {
    expect(on()).toBe('Status');
    key('ArrowUp');
    expect(on()).toBe('Delete task');
    key('ArrowDown');
    key('ArrowDown');
    expect(on()).toBe('Priority');
    for (let i = 0; i < 9; i++) key('ArrowDown');
    expect(on()).toBe('Rename');
    key('Enter');
    expect(actions.renameSel).toHaveBeenCalledOnce();
    expect(closeTop).toHaveBeenCalledOnce();
  });

  it('opens a short list on → with no field, a tick on the current value, 1 to N on the options and the keyboard on the current one', () => {
    key('ArrowRight');
    expect(card()!.querySelector('input')).toBeNull();
    expect(document.activeElement).toBe(card());
    const opts = [...card()!.querySelectorAll('.opt')];
    expect(opts.map((o) => o.querySelector('.keys')!.textContent)).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    expect(opts.map((o) => !!o.querySelector('.ctx-check'))).toEqual([false, false, true, false, false, false, false]);
    expect(card()!.querySelector('.opt.on .lab')!.textContent).toBe('In Progress');
    expect(card()!.textContent).not.toContain('No matches');
  });

  it('picks from a short list by number and closes the whole menu', () => {
    key('ArrowRight');
    cardKey('6');
    expect(picked).toEqual(['status:Done']);
    expect(closeTop).toHaveBeenCalledOnce();
  });

  it('picks from a short list by first letter; items sharing one take turns, and Return picks', () => {
    key('p');
    cardKey('h');
    expect(picked).toEqual(['prio:High']);
    key('s');
    cardKey('i');
    expect(card()!.querySelector('.opt.on .lab')!.textContent).toBe('In Review');
    cardKey('i');
    expect(card()!.querySelector('.opt.on .lab')!.textContent).toBe('In Progress');
    expect(picked).toEqual(['prio:High']);
    cardKey('Enter');
    expect(picked).toEqual(['prio:High', 'status:In Progress']);
  });

  it('filters a long list as you type, says what it looked for when nothing matches, and a number picks', () => {
    key('o');
    expect(document.activeElement).toBe(card()!.querySelector('input'));
    type('ur');
    expect(cardRows()).toEqual(['Urgent']);
    type('zz');
    expect(card()!.querySelector('.opts')).toBeNull();
    expect(card()!.querySelector('.ctx-none')!.textContent).toBe('No owner matches “zz”');
    type('');
    cardKey('2');
    expect(picked).toEqual(['owner:High']);
    expect(closeTop).toHaveBeenCalledOnce();
  });

  it('takes a typed link with no list until it is one, then one Add link row that Return adds', () => {
    for (let i = 0; i < 6; i++) key('ArrowDown');
    key('ArrowRight');
    expect(card()!.querySelector('input')!.placeholder).toBe('Paste a link…');
    expect(card()!.querySelector('.opts')).toBeNull();
    expect(card()!.querySelector('.ctx-none')).toBeNull();
    type('not a link');
    expect(card()!.querySelector('.ctx-none')!.textContent).toBe('Type or paste a web address');
    type('example.com/brief');
    expect(cardRows()).toEqual(['Add link']);
    expect(card()!.querySelector('.opt .sub')!.textContent).toBe('example.com/brief');
    cardKey('Enter');
    expect(picked).toEqual(['link:example.com/brief']);
    expect(closeTop).toHaveBeenCalledOnce();
  });

  it('closes one level per Esc: the submenu, then the menu', () => {
    key('ArrowRight');
    cardKey('Escape');
    expect(card()).toBeNull();
    expect(on()).toBe('Status');
    expect(closeTop).not.toHaveBeenCalled();
    key('Escape');
    expect(closeTop).toHaveBeenCalledOnce();
  });

  it('opens the submenu a hover rests on; → then moves the keyboard into it and ← closes it', () => {
    act(() => void rows()[1]!.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 50, clientY: 60 })));
    act(() => void vi.advanceTimersByTime(400));
    expect(card()!.querySelector('input')).toBeNull();
    expect(on()).toBe('Priority');
    expect(card()!.contains(document.activeElement)).toBe(false);
    key('ArrowRight');
    expect(document.activeElement).toBe(card());
    expect(card()!.querySelector('.opt.on .lab')!.textContent).toBe('None');
    cardKey('Escape');
    act(() => void rows()[1]!.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 50, clientY: 60 })));
    act(() => void vi.advanceTimersByTime(400));
    expect(card()).not.toBeNull();
    key('ArrowLeft');
    expect(card()).toBeNull();
    expect(closeTop).not.toHaveBeenCalled();
  });

  it('leaves letters to a long list’s filter: a letter types and never picks', () => {
    key('o');
    cardKey('h');
    expect(picked).toEqual([]);
    expect(closeTop).not.toHaveBeenCalled();
  });

  it('takes the menu’s keys while it shows: a property key opens its submenu, and ⌘⌫ deletes', () => {
    key('P', { shiftKey: true });
    expect(card()!.querySelector('input')!.placeholder).toBe('Set project…');
    cardKey('Escape');
    key('p');
    expect(on()).toBe('Priority');
    cardKey('2');
    expect(picked).toEqual(['prio:High']);
    vi.mocked(closeTop).mockClear();
    key('Backspace', { metaKey: true });
    expect(actions.delSel).toHaveBeenCalledOnce();
    expect(closeTop).toHaveBeenCalledOnce();
  });

  it('runs an action by its key, like R to rename', () => {
    key('r');
    expect(actions.renameSel).toHaveBeenCalledOnce();
  });
});
