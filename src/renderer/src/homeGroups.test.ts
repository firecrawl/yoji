// @vitest-environment jsdom
// A group a build adds to Due today (src/shared/home.ts dueGroups), drawn on the Mac's Home: on the tile under a quiet
// heading after today's rows, each row with its note, a × that takes the task off its day (unschedule) and the toast
// the group gives, and in the full list as its own group. Here the build's extension is a stand-in that lists open
// tasks from earlier days.
import { act as draw, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../shared/model';
import type { Op } from '../../shared/ops';
import type { Task } from '../../shared/types';
import { act, getModel, useModel } from './data';
import { DEFAULT_PREFS, setUI } from './store';
import { Home } from './Home';
import type { HomeExtras } from '../../shared/home';

vi.mock('@extensions/home', () => ({
  default: {
    dueGroups: (m, clock, listed) => [{
      key: 'earlier',
      name: 'Earlier',
      rows: m.tasks.filter((x) => x.day && x.day < clock.today && x.status !== 'done' && !listed.has(x._id)).map((task) => ({ task, note: 'since ' + task.day })),
      clear: { tip: 'Take off', label: (title) => `Take ${title} off`, toast: (id) => `Took ${id} off` },
    }],
  } satisfies HomeExtras,
}));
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

const NOW = Date.parse('2026-12-23T15:00:00Z'), TODAY = '2026-12-23';
const T = (num: number, title: string, x: Partial<Task> = {}): Task => ({
  _id: 't' + num, _creationTime: 0, num, title, notes: '', status: 'todo', priority: 0, tags: [], length: 30, link: '', checklist: [], day: TODAY, createdAt: NOW - 864e5, updatedAt: 0, ...x,
});

let host: HTMLDivElement, root: ReturnType<typeof createRoot>, stored: Task[];

function show(tasks: Task[]) {
  stored = tasks;
  const model = new Model({ tasks, sessions: [], tags: [], nextNum: tasks.length + 1 });
  vi.mocked(getModel).mockReturnValue(model);
  vi.mocked(useModel).mockReturnValue(model);
  draw(() => root.render(createElement(Home, { loading: false })));
}

const group = () => host.querySelector<HTMLElement>('.home-tile.due .home-dg');

beforeEach(() => {
  setUI({ ...DEFAULT_PREFS, page: 'home', homeOpen: null, sel: null, picked: [], layers: [] });
  vi.mocked(act).mockReset().mockImplementation((op: Op) => {
    if (op.kind === 'unschedule') show(stored.map((x) => (x._id === op.id ? { ...x, day: undefined } : x)));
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

describe('Due today groups from a build', () => {
  it('lists the group on the tile after today, and its × takes the task off its day', () => {
    show([T(1, 'Write the launch post'), T(2, 'Call Tobias', { day: '2026-12-22' })]);
    expect(group()?.querySelector('.home-dg-h')?.textContent).toBe('Earlier');
    const row = group()!.querySelector<HTMLElement>('.home-row')!;
    expect(row.textContent).toContain('Call Tobias');
    expect(row.querySelector('.flight-prog')?.textContent).toBe('since 2026-12-22');
    expect(host.querySelector('.home-tile.due .home-line')?.textContent).toContain('1 left');
    const x = group()!.querySelector<HTMLButtonElement>('.home-x')!;
    expect(x.getAttribute('aria-label')).toBe('Take Call Tobias off');
    draw(() => x.click());
    expect(vi.mocked(act).mock.calls.map(([op, msg]) => [op, msg])).toEqual([[{ kind: 'unschedule', id: 't2' }, 'Took YJ-2 off']]);
    expect(group()).toBeNull();
  });

  it('shows the group in the full list, and drops it once its task is done', () => {
    show([T(2, 'Call Tobias', { day: '2026-12-22' })]);
    draw(() => setUI({ homeOpen: 'today' }));
    const names = [...host.querySelectorAll('.flight-group .flight-gname')].map((n) => n.textContent);
    expect(names).toEqual(['Earlier']);
    draw(() => setUI({ homeOpen: null }));
    show(stored.map((x) => ({ ...x, status: 'done' as const, completedAt: NOW })));
    expect(group()).toBeNull();
  });
});
