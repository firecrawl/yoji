// @vitest-environment jsdom
import { act as draw, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../shared/model';
import type { Op } from '../../shared/ops';
import { STATUS_KEY, STATUSES, type Task } from '../../shared/types';
import { t as tr } from '../../shared/i18n';
import { act, getModel, useModel } from './data';
import { DEFAULT_PREFS, getUI, setUI, type MenuSpec } from './store';
import { Home } from './Home';

vi.mock('./data', () => ({ act: vi.fn(), actMany: vi.fn(), actBatch: vi.fn(), getModel: vi.fn(), useModel: vi.fn() }));
vi.mock('./integrationsData', async (original) => ({
  ...(await original<typeof import('./integrationsData')>()),
  useIntegrationsSource: () => null,
  useCaptains: () => ({ captains: [] }),
  useFlight: () => ({ threads: [], crew: [], hides: undefined, issues: [], meta: undefined }),
  useFlightHides: () => new Map(),
}));
vi.mock('./agentsUi', async (original) => ({ ...(await original<typeof import('./agentsUi')>()), useAgents: () => ({ chats: [] }), useKnownChats: () => [], useNow: () => NOW }));
vi.mock('../../shared/integrations', async (original) => ({ ...(await original<typeof import('../../shared/integrations')>()), useHomeZone: () => 'UTC', useHomeStarted: () => new Map(), useHomeShipped: () => [], useHomeWaiting: () => [] }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NOW = Date.parse('2026-12-16T15:00:00Z'), TODAY = '2026-12-16';
const T = (num: number, title: string, x: Partial<Task> = {}): Task => ({
  _id: 't' + num, _creationTime: 0, num, title, notes: '', status: 'todo', priority: 0, tags: [], length: 30, link: '', checklist: [], day: TODAY, createdAt: NOW - 864e5, updatedAt: 0, ...x,
});

let host: HTMLDivElement, root: ReturnType<typeof createRoot>, model: Model;
/** What the backend holds: each setStatus Home sends is applied, then Home draws the new snapshot. */
let stored: Task[];

function show(tasks: Task[]) {
  stored = tasks;
  model = new Model({ tasks, sessions: [], tags: [], nextNum: tasks.length + 1 });
  vi.mocked(getModel).mockReturnValue(model);
  vi.mocked(useModel).mockReturnValue(model);
  draw(() => root.render(createElement(Home, { loading: false })));
}

const rowOf = (title: string) => [...host.querySelectorAll<HTMLElement>('.home-row[data-task]')].find((r) => r.textContent?.includes(title))!;

/** Clicks a row's status and picks In Progress from the menu it opens. */
function setInProgress(title: string) {
  const icon = rowOf(title)?.querySelector<HTMLElement>('[data-act="status"]');
  expect(icon, `${title} has a status control`).toBeTruthy();
  draw(() => icon!.click());
  const menu = getUI().layers.at(-1) as { type: string; spec: MenuSpec } | undefined;
  expect(menu?.type).toBe('menu');
  const item = menu!.spec.items('').find((x) => x.label === tr(STATUS_KEY.progress))!;
  draw(() => item.run());
  draw(() => setUI({ layers: [] }));
}

beforeEach(() => {
  setUI({ ...DEFAULT_PREFS, page: 'home', homeOpen: null, sel: null, picked: [], layers: [] });
  vi.mocked(act).mockReset().mockImplementation((op: Op) => {
    if (op.kind === 'setStatus') show(stored.map((x) => (op.ids.includes(x._id) ? { ...x, status: op.status } : x)));
    return Promise.resolve(null);
  });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  draw(() => root.unmount());
  host.remove();
});

describe("Home's task rows", () => {
  it('set two tasks to In Progress back to back, and both stay In Progress', () => {
    show([T(1, 'Refine the onboarding flow'), T(2, 'Design visual for Job Postings & Hiring Benchmark'), T(3, 'Reply to Tobias')]);
    setInProgress('Refine the onboarding flow');
    setInProgress('Design visual for Job Postings & Hiring Benchmark');
    expect(vi.mocked(act).mock.calls.map(([op]) => op)).toEqual([
      { kind: 'setStatus', ids: ['t1'], status: 'progress' },
      { kind: 'setStatus', ids: ['t2'], status: 'progress' },
    ]);
    expect(stored.map((x) => [x.title, x.status])).toEqual([
      ['Refine the onboarding flow', 'progress'],
      ['Design visual for Job Postings & Hiring Benchmark', 'progress'],
      ['Reply to Tobias', 'todo'],
    ]);
  });

  it('change the row you used, not the task selected before (the one you last opened)', () => {
    show([T(1, 'Refine the onboarding flow', { status: 'progress' }), T(2, 'Design visual for Job Postings & Hiring Benchmark')]);
    draw(() => setUI({ sel: { kind: 'task', id: 't1' } }));
    setInProgress('Design visual for Job Postings & Hiring Benchmark');
    expect(stored.map((x) => x.status)).toEqual(['progress', 'progress']);
  });

  it('offer every status the task list does, each sent for that row', () => {
    for (const [status] of STATUSES) {
      show([T(1, 'Refine the onboarding flow'), T(2, 'Reply to Tobias')]);
      draw(() => setUI({ sel: { kind: 'task', id: 't2' }, layers: [] }));
      draw(() => rowOf('Refine the onboarding flow').querySelector<HTMLElement>('[data-act="status"]')!.click());
      const items = (getUI().layers.at(-1) as { spec: MenuSpec }).spec.items('');
      expect(items.map((x) => x.label)).toEqual(STATUSES.map(([s]) => tr(STATUS_KEY[s])));
      draw(() => items.find((x) => x.label === tr(STATUS_KEY[status]))!.run());
      expect(stored[0]!.status).toBe(status);
      expect(stored[1]!.status).toBe('todo');
    }
  });

  it('carry the task id the row keys act on, so S and right-click reach the row under the pointer', () => {
    show([T(1, 'Refine the onboarding flow'), T(2, 'Reply to Tobias')]);
    expect([...host.querySelectorAll<HTMLElement>('.home-row[data-task]')].map((r) => r.dataset.task)).toEqual(['t1', 't2']);
  });
});

describe("Home's Due today tile", () => {
  const due = (n: number) => Array.from({ length: n }, (_, i) => T(i + 1, 'Task ' + (i + 1)));
  const tile = () => host.querySelector<HTMLElement>('.home-tile.due')!;

  it('lists three tasks and says how many more, which opens the Today list', () => {
    show(due(22));
    expect(tile().querySelectorAll('.home-row[data-task]')).toHaveLength(3);
    const more = [...tile().querySelectorAll<HTMLButtonElement>('.home-more')].find((b) => b.textContent === tr('home.due.more', { count: 19 }))!;
    expect(more).toBeTruthy();
    draw(() => more.click());
    expect(getUI().homeOpen).toBe('today');
  });

  it('says nothing more when every task shows', () => {
    show(due(3));
    expect([...tile().querySelectorAll('.home-more')].map((b) => b.textContent)).toEqual([]);
  });

  it('adds a task from its own row, dated today and in a project; no add bar sits above the tiles', () => {
    show(due(1));
    model = new Model({ tasks: stored, sessions: [], tags: [], nextNum: 2, projects: [{ _id: 'p1', name: 'Work', color: 'blue', order: 0, createdAt: 0 }] } as ConstructorParameters<typeof Model>[0]);
    vi.mocked(getModel).mockReturnValue(model);
    vi.mocked(useModel).mockReturnValue(model);
    draw(() => root.render(createElement(Home, { loading: false })));
    expect(host.querySelector('.home-scroll > label, .home-cap')).toBeNull();
    const input = tile().querySelector<HTMLInputElement>('.home-add input')!;
    expect(input.placeholder).toBe(tr('home.capture'));
    draw(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Write the brief');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    draw(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(vi.mocked(act).mock.calls.at(-1)?.[0]).toMatchObject({ kind: 'createTask', task: { title: 'Write the brief', project: 'p1' }, day: TODAY });
    expect(input.value).toBe('');
  });

  it('counts a parent once with its subtasks as its progress', () => {
    show([
      T(1, 'Confirm launch product facts'),
      ...Array.from({ length: 16 }, (_, i) => T(10 + i, 'Fact ' + (i + 1), { parent: 't1' })),
      ...[2, 3, 4, 5, 6].map((n) => T(n, 'Task ' + n)),
    ]);
    expect(tile().querySelector('.home-line')!.textContent).toBe(tr('home.due.line', { left: 6, done: 0 }));
    const rows = [...tile().querySelectorAll<HTMLElement>('.home-row[data-task]')];
    expect(rows.map((r) => r.dataset.task)).toEqual(['t1', 't2', 't3']);
    expect(rows[0]!.textContent).toContain(tr('home.due.progress', { done: 0, total: 16 }));
    expect([...tile().querySelectorAll('.home-more')].map((b) => b.textContent)).toContain(tr('home.due.more', { count: 3 }));
  });
});

