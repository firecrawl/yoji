// @vitest-environment jsdom
// The bar over picked rows: the count, Status, Date, Done and Delete as quiet buttons with no key caps, More for the
// rest, and the clear button. Keys live in each button's tooltip, nothing on the bar is ever disabled, and More opens the
// picked rows' menu in the right-click menu's style with only what applies to the picks.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../shared/model';
import type { Task } from '../../shared/types';

vi.mock('./actions', async (original) => ({
  ...(await original<typeof import('./actions')>()),
  ...Object.fromEntries(['pickAt', 'pickMenu', 'toggleDone', 'delSel', 'clearPicks', 'duplicateTask', 'copyId'].map((n) => [n, vi.fn()])),
}));
vi.mock('./data', async (original) => ({ ...(await original<typeof import('./data')>()), getModel: vi.fn(), useModel: vi.fn() }));

const actions = await import('./actions');
const { getModel, useModel } = await import('./data');
const { getUI, setUI } = await import('./store');
const { BulkBar } = await import('./BulkBar');
const { Layers } = await import('./layers/Layers');

const task = (n: number, over: Partial<Task> = {}): Task => ({ _id: `t${n}`, _creationTime: n, num: n, title: `Task ${n}`, notes: '', status: 'todo', priority: 2, tags: [], length: 30, link: '', checklist: [{ text: 'Sub', done: false }], createdAt: 1, updatedAt: 1, ...over });
let host: HTMLDivElement, root: Root;

beforeAll(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));
beforeEach(() => {
  vi.clearAllMocks();
  const m = new Model({ tasks: [task(1), task(2), task(3, { status: 'done' })], sessions: [], tags: [], nextNum: 4 });
  vi.mocked(getModel).mockReturnValue(m);
  vi.mocked(useModel).mockReturnValue(m);
  setUI({ sel: null, picked: [], layers: [], page: 'tasks' });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(createElement('div', null, createElement(BulkBar), createElement(Layers))));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const pickRows = (...keys: string[]) => act(() => setUI({ picked: keys }));
const bar = () => document.querySelector<HTMLElement>('.bulk');
const buttons = () => [...bar()!.querySelectorAll<HTMLButtonElement>('button')];
const labels = () => buttons().map((b) => b.querySelector('.lab')?.textContent ?? b.getAttribute('aria-label'));
const tip = (name: string) => buttons().find((b) => (b.querySelector('.lab')?.textContent ?? b.getAttribute('aria-label')) === name)!.querySelector('.bulk-tip')!.textContent;
const button = (name: string) => buttons().find((b) => (b.querySelector('.lab')?.textContent ?? b.getAttribute('aria-label')) === name)!;
const menuRows = () => [...document.querySelectorAll<HTMLElement>('.ctxm:not([data-submenu]) [role="menuitem"]')];
const menuLabels = () => menuRows().map((r) => r.querySelector('.lab')!.textContent);

describe('the bulk bar', () => {
  it('shows nothing until a row is picked', () => {
    expect(bar()).toBeNull();
  });

  it('shows the count, then Status, Date, Done and Delete, More and clear', () => {
    pickRows('t1');
    expect(bar()!.querySelector('.cnt')!.textContent).toBe('1 selected');
    expect(labels()).toEqual(['Status', 'Date', 'Done', 'Delete', 'More actions', 'Clear selection']);
    pickRows('t1', 't2', 't1:0');
    expect(bar()!.querySelector('.cnt')!.textContent).toBe('3 selected');
    expect(labels()).toEqual(['Status', 'Date', 'Done', 'Delete', 'More actions', 'Clear selection']);
  });

  it('never shows a disabled or dimmed item, even for subtasks alone', () => {
    for (const picks of [['t1'], ['t1', 't2'], ['t1:0'], ['t1:0', 't2:0']]) {
      pickRows(...picks);
      expect(buttons().some((b) => b.disabled || b.getAttribute('aria-disabled') === 'true')).toBe(false);
      expect(labels()).toEqual(['Status', 'Date', 'Done', 'Delete', 'More actions', 'Clear selection']);
    }
  });

  it('has no key caps on the bar; each key is in its tooltip', () => {
    pickRows('t1', 't2');
    expect(bar()!.querySelectorAll('kbd')).toHaveLength(0);
    for (const b of buttons()) expect(b.querySelector('.lab')?.textContent ?? '').not.toMatch(/[⇧⌘⌫]/);
    expect(tip('Status')).toBe('StatusS');
    expect(tip('Date')).toBe('Date⇧D');
    expect(tip('Done')).toBe('Mark doneS D');
    expect(tip('Delete')).toBe('Delete⌘⌫');
    expect(tip('More actions')).toBe('More actions');
    expect(tip('Clear selection')).toBe('Clear selectionesc');
    expect(button('Status').getAttribute('aria-keyshortcuts')).toBe('S');
  });

  it('says Reopen when every pick is done', () => {
    pickRows('t3');
    expect(labels()[2]).toBe('Reopen');
  });

  it('opens Status and Date as cards on their own buttons, and runs Done, Delete and clear', () => {
    pickRows('t1', 't2');
    act(() => button('Status').click());
    expect(actions.pickAt).toHaveBeenCalledWith('status', button('Status'));
    act(() => button('Date').click());
    expect(actions.pickAt).toHaveBeenCalledWith('when', button('Date'));
    act(() => button('Done').click());
    act(() => button('Delete').click());
    act(() => button('Clear selection').click());
    expect(actions.toggleDone).toHaveBeenCalledOnce();
    expect(actions.delSel).toHaveBeenCalledOnce();
    expect(actions.clearPicks).toHaveBeenCalledOnce();
  });
});

describe('More', () => {
  it('holds the rest in the right-click menu style, with each key in the row end', () => {
    pickRows('t1');
    act(() => button('More actions').click());
    const top = getUI().layers.at(-1);
    expect(top?.type === 'ctx' && top.bulk && top.el === button('More actions')).toBe(true);
    expect(menuLabels()).toEqual(['Priority', 'Owner', 'Tags', 'Project', 'Copy', 'Make a copy']);
    expect(menuRows().map((r) => [...r.querySelectorAll('kbd')].map((k) => k.textContent).join(''))).toEqual(['P', 'O', 'L', '⇧P', '', '']);
    for (const r of menuRows()) expect([...r.querySelector(':scope > .row-end')!.children].map((c) => c.classList[0])).toEqual(['row-check', 'keys', 'ctx-more']);
    expect(menuLabels()).not.toContain('Status');
    expect(menuLabels()).not.toContain('Date');
    expect(menuLabels()).not.toContain('Delete task');
  });

  it('shows only what applies: Make a copy for one task, task-only properties when a task is picked', () => {
    pickRows('t1', 't2');
    act(() => button('More actions').click());
    expect(menuLabels()).toEqual(['Priority', 'Owner', 'Tags', 'Project', 'Copy']);
    act(() => button('More actions').click());
    expect(getUI().layers).toHaveLength(0);
    pickRows('t1:0', 't2:0');
    act(() => button('More actions').click());
    expect(menuLabels()).toEqual(['Owner']);
    expect(document.querySelectorAll('.ctxm [disabled]')).toHaveLength(0);
  });

  it('makes a copy of the one picked task', () => {
    pickRows('t2');
    act(() => button('More actions').click());
    act(() => menuRows().find((r) => r.textContent?.includes('Make a copy'))!.click());
    expect(getUI().sel).toEqual({ kind: 'task', id: 't2' });
    expect(actions.duplicateTask).toHaveBeenCalledOnce();
  });

  it('closes when the picks are cleared', () => {
    pickRows('t1');
    act(() => button('More actions').click());
    expect(menuRows().length).toBeGreaterThan(0);
    pickRows();
    expect(getUI().layers).toHaveLength(0);
  });
});
