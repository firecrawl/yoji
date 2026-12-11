// What each task property's picker is, as its right-click submenu, the S/P/O menus and the bulk bar open it: a short
// fixed list (status, priority) has no field; a long or open list (owner, tags, project) filters and its empty state says
// what to do; a typed value (due date, link) has a field and no list until there is something to apply, never "No matches".
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../shared/model';
import type { Task } from '../../shared/types';

vi.hoisted(() => {
  const saved = new Map<string, string>();
  globalThis.requestAnimationFrame = () => 0;
  globalThis.localStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) } as Storage;
});

vi.mock('./data', () => ({ ...Object.fromEntries(['projectAct', 'pushUndo', 'pushUndoStep', 'run', 'undo', 'useModel', 'getConn', 'useConn', 'getClient', 'subscribeModel', 'errorText', 'uploadImage', 'useAgentConn', 'getAgentConn'].map((k) => [k, vi.fn()])), tagAct: vi.fn(() => Promise.resolve({ id: 'tag-new', error: null })), act: vi.fn(), actMany: vi.fn(), actBatch: vi.fn(), getModel: vi.fn() }));
vi.mock('./integrationsData', async (original) => ({
  ...(await original<typeof import('./integrationsData')>()),
  getIntegrationsSource: () => ({ owners: () => Promise.resolve([{ id: 'u1', name: 'Mara Quinn' }, { id: 'u2', name: 'Theo Park' }]) }),
}));

import { act, actMany, getModel, tagAct } from './data';
import { loadOwners, pickMenu, type PickKind } from './actions';
import { setUI, type MenuSpec } from './store';

const task = (num: number, f: Partial<Task> = {}): Task => ({ _id: `t${num}`, _creationTime: 0, num, title: `Task ${num}`, notes: '', status: 'todo', priority: 0, tags: [], length: 45, link: '', checklist: [], createdAt: 1, updatedAt: 1, ...f });
const DESIGN = { _id: 'g1', _creationTime: 0, name: 'design', color: 'red', order: 0 };
let tags = [DESIGN];
const model = (tasks: Task[]) => vi.mocked(getModel).mockReturnValue(new Model({ tasks, sessions: [], tags, nextNum: 9 } as ConstructorParameters<typeof Model>[0]));
const menu = (kind: PickKind) => pickMenu(kind) as MenuSpec;
const labels = (kind: PickKind, q = '') => menu(kind).items(q).map((o) => o.label);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 7, 10));
  vi.mocked(act).mockClear();
  vi.mocked(actMany).mockClear();
  tags = [DESIGN];
  model([task(1), task(2, { link: 'https://example.com/brief' })]);
  setUI({ sel: { kind: 'task', id: 't1' }, picked: [] });
  await loadOwners();
});
afterEach(() => vi.useRealTimers());

describe('a short fixed list', () => {
  it.each(['status', 'prio'] as const)('%s has no field, and numbers pick', (kind) => {
    const m = menu(kind);
    expect(m.bare).toBe(true);
    expect(m.numbers).toBe(true);
    expect(m.items('').length).toBeLessThanOrEqual(9);
  });

  it('keeps a letter per status, so Blocked is K beside Backlog', () => {
    expect(menu('status').items('').map((o) => o.letter)).toEqual(['B', 'T', 'P', 'R', 'K', 'D', 'C']);
  });

  it('is the same with rows picked in the list', () => {
    setUI({ sel: null, picked: ['t1', 't2'] });
    expect(menu('status').bare).toBe(true);
    expect(menu('prio').bare).toBe(true);
  });
});

describe('a long or open list', () => {
  it.each(['owner', 'tags', 'project'] as const)('%s filters as you type and has its own empty state', (kind) => {
    const m = menu(kind);
    expect(m.bare).toBeFalsy();
    expect(m.empty).toBeTypeOf('function');
  });

  it('names who was looked for when no one matches', () => {
    expect(labels('owner', 'theo')).toEqual(['Theo Park']);
    expect(labels('owner', 'zed')).toEqual([]);
    expect(menu('owner').empty!('zed')).toBe('No one matches “zed”');
  });

  it('offers to create a tag no one has yet, and puts it on the task once made', async () => {
    expect(labels('tags', 'des')).toEqual(['design', 'Create tag “des”']);
    expect(labels('tags', 'design')).toEqual(['design']);
    expect(labels('tags', 'Garden beds')).toEqual(['Create tag “garden-beds”']);
    menu('tags').items('Garden beds')[0]!.run();
    await vi.waitFor(() => expect(actMany).toHaveBeenCalled());
    expect(tagAct).toHaveBeenCalledWith(expect.objectContaining({ kind: 'create', name: 'garden-beds' }), expect.anything());
    expect(vi.mocked(actMany).mock.calls[0]![0]).toEqual([{ kind: 'updateTask', id: 't1', patch: { tags: ['garden-beds'] } }]);
  });

  it('says how to start when there are no tags or projects yet', () => {
    tags = [];
    model([task(1)]);
    expect(labels('tags')).toEqual([]);
    expect(menu('tags').empty!('')).toBe('No tags yet. Type a name to create one.');
    expect(labels('project')).toEqual([]);
    expect(menu('project').empty!('')).toBe('No projects yet. Type a name to create one.');
    expect(labels('project', 'Garden')).toEqual(['Create project “Garden”']);
  });
});

describe('a typed value', () => {
  it('link: no list before you type, one Add link row with where it goes, and a hint while it is not a link', () => {
    const m = menu('link');
    expect(m.bare).toBeFalsy();
    expect(m.items('')).toEqual([]);
    expect(m.empty!('')).toBeNull();
    expect(m.items('not a link')).toEqual([]);
    expect(m.empty!('not a link')).toBe('Type or paste a web address');
    const [row, ...rest] = m.items('www.example.com/brief');
    expect(rest).toEqual([]);
    expect([row!.label, row!.sub, row!.keys]).toEqual(['Add link', 'example.com/brief', ['↵']]);
    row!.run();
    expect(act).toHaveBeenCalledWith({ kind: 'updateTask', id: 't1', patch: { link: 'https://www.example.com/brief' } }, 'Link added');
  });

  it('link: a task that has one offers Open, Copy and Remove, and a typed one replaces it', () => {
    setUI({ sel: { kind: 'task', id: 't2' }, picked: [] });
    expect(labels('link')).toEqual(['Open link', 'Copy link', 'Remove link']);
    expect(labels('link', 'https://example.com/v2')).toEqual(['Replace link']);
  });

  it('due date: previews the typed day once, keeps the quick picks, and says when it can’t read it', () => {
    const m = menu('when');
    expect(labels('when')).toEqual(['Today', 'Tomorrow', 'End of week']);
    expect(labels('when', 'tomorrow')).toEqual(['Tue, Dec 8']);
    expect(labels('when', 'end')).toEqual(['End of week']);
    expect(labels('when', 'zzzz')).toEqual([]);
    expect(m.empty!('zzzz')).toBe('Can’t read “zzzz” as a date');
    expect(m.empty!('')).toBeNull();
  });
});
