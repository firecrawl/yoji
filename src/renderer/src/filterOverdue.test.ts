// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../shared/model';
import { addDays, dkey } from '../../shared/time';
import type { Task } from '../../shared/types';

const fixture = vi.hoisted(() => ({ model: null as unknown }));
vi.mock('./data', async (original) => ({ ...(await original<typeof import('./data')>()), getModel: () => fixture.model, useModel: () => fixture.model }));
vi.mock('./motion', () => ({ useFlip: vi.fn() }));

const { openFilters } = await import('./actions');
const { DEFAULT_PREFS, getUI, loadPrefs, setUI } = await import('./store');
const { overdueItems } = await import('./Overdue');
const { TasksView } = await import('./TasksView');
const { tasksScope } = await import('./tasksScope');
const { NO_FILTERS } = await import('../../shared/tasksModel');
type MenuItem = import('./store').MenuItem;

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const day = (n: number) => dkey(addDays(new Date(), n));
const T = (num: number, f: Partial<Task> = {}): Task => ({ _id: 't' + num, _creationTime: 0, num, title: 'Task ' + num, notes: '', status: 'todo', priority: 0, tags: [], length: 30, link: '', checklist: [], createdAt: num, updatedAt: num, ...f });
fixture.model = new Model({
  tasks: [T(1, { day: day(0) }), T(2, { day: day(-1) }), T(3, { day: day(-1), status: 'done' }), T(4, { day: day(-2), status: 'canceled' }), T(5), T(6, { day: day(-3), status: 'progress', priority: 1 }), T(7, { day: day(-1), project: 'fc' }), T(8, { day: day(2), project: 'fc' })],
  sessions: [], tags: [{ _id: 'g1', _creationTime: 0, name: 'brand', color: 'oklch(70% .14 50)' }], nextNum: 9, projects: [{ _id: 'fc', _creationTime: 0, name: 'Firecrawl', order: 0, createdAt: 0 }],
} as ConstructorParameters<typeof Model>[0]);
const m = fixture.model as Model;

function menuItems(q = ''): MenuItem[] {
  openFilters();
  const top = getUI().layers.at(-1);
  if (top?.type !== 'menu') throw new Error('no filter menu');
  return top.spec.items(q);
}
const pick = (label: string) => menuItems().find((o) => o.label === label)!.run();

let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const draw = () => act(() => root.render(createElement(TasksView)));
const rows = () => [...host.querySelectorAll('[data-task]')].map((el) => el.getAttribute('data-task')).filter((id, i, all) => all.indexOf(id) === i).sort();
const chips = () => [...host.querySelectorAll('.fchip .fbody')].map((el) => `${el.querySelector('.fk')?.textContent} ${el.querySelector('.fv')?.textContent}`);

beforeEach(() => {
  localStorage.clear();
  setUI({ ...DEFAULT_PREFS, page: 'tasks', layers: [], tag: null, project: null, pjTab: null, hidden: [], filters: NO_FILTERS, collapsed: {}, picked: [] });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Tasks › Filter: Overdue', () => {
  it('has a Date section right under Status, so Overdue shows when the menu opens', () => {
    const secs = [...new Set(menuItems().map((o) => o.sec))];
    expect(secs).toEqual(['Status', 'Date', 'Priority', 'Tag', 'Project']);
    expect(menuItems().filter((o) => o.sec === 'Date').map((o) => o.label)).toEqual(['Overdue', 'Today', 'Next 7 days', 'No due date']);
  });

  it('is found by typing "over" in Filter by…', () => {
    expect(menuItems('over').map((o) => [o.sec, o.label])).toEqual([['Date', 'Overdue']]);
    expect(menuItems('Over').map((o) => o.label)).toEqual(['Overdue']);
  });

  it('shows the tasks the sidebar counts, and shows checked in the menu', () => {
    pick('Overdue');
    expect(getUI().filters.date).toEqual(['overdue']);
    expect(menuItems('over')[0].checked).toBe(true);
    draw();
    const counted = overdueItems(m, tasksScope(getUI())).map((x) => x.id).sort();
    expect(counted).toEqual(['t2', 't6', 't7']);
    expect(rows()).toEqual(counted);
    setUI({ layout: 'board' });
    draw();
    expect(rows()).toEqual(counted);
  });

  it('combines with a status filter as two chips', () => {
    pick('Overdue');
    pick('In Progress');
    draw();
    expect(chips()).toEqual(['Status In Progress', 'Date Overdue']);
    expect(rows()).toEqual(['t6']);
    expect(overdueItems(m, tasksScope(getUI())).map((x) => x.id)).toEqual(['t6']);
  });

  it('comes off with its chip and leaves the other filters', () => {
    pick('Overdue');
    pick('In Progress');
    draw();
    const x = [...host.querySelectorAll<HTMLButtonElement>('.fchip')].find((c) => c.textContent?.includes('Overdue'))!.querySelector<HTMLButtonElement>('.fx')!;
    act(() => x.click());
    draw();
    expect(getUI().filters).toEqual({ ...NO_FILTERS, status: ['progress'] });
    expect(chips()).toEqual(['Status In Progress']);
    expect(rows()).toEqual(['t6']);
  });

  it('narrows a project view the same way, through the same filter bar', () => {
    pick('Overdue');
    setUI({ project: 'fc' });
    draw();
    expect(chips()).toEqual(['Date Overdue']);
    expect(rows()).toEqual(['t7']);
  });

  it('is kept across launches like the other filters', () => {
    pick('Overdue');
    pick('Urgent');
    expect(loadPrefs().filters).toEqual({ ...NO_FILTERS, date: ['overdue'], prio: [1] });
  });
});
