import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../shared/model';
import type { Task } from '../../shared/types';

vi.hoisted(() => {
  const saved = new Map<string, string>();
  globalThis.requestAnimationFrame = () => 0;
  globalThis.localStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) } as Storage;
});

vi.mock('./data', () => ({ ...Object.fromEntries(['projectAct', 'pushUndo', 'pushUndoStep', 'run', 'tagAct', 'undo', 'useModel', 'getConn', 'useConn', 'getClient', 'subscribeModel', 'errorText', 'uploadImage', 'useAgentConn', 'getAgentConn'].map((k) => [k, vi.fn()])), act: vi.fn(), actMany: vi.fn(), actBatch: vi.fn(), getModel: vi.fn() }));

import { act, actBatch, actMany, getModel } from './data';
import { pickMenu } from './actions';
import { setUI, type MenuSpec } from './store';

const task = (num: number, f: Partial<Task> = {}): Task => ({ _id: `t${num}`, _creationTime: 0, num, title: `Task ${num}`, notes: '', status: 'todo', priority: 0, tags: [], length: 45, link: '', checklist: [], createdAt: 1, updatedAt: 1, ...f });
const model = (tasks: Task[]) => vi.mocked(getModel).mockReturnValue(new Model({ tasks, sessions: [], tags: [], nextNum: 9 }));
const menu = (kind: Parameters<typeof pickMenu>[0] = 'when') => pickMenu(kind) as MenuSpec;
const rows = (q = '') => menu().items(q).map((o) => [o.label, o.sub ?? null, o.num ?? null, o.keys ?? null]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 7, 10));
  vi.mocked(act).mockClear();
  vi.mocked(actMany).mockClear();
  vi.mocked(actBatch).mockClear();
  model([task(1), task(2, { day: '2026-12-08' }), task(3, { due: '2026-12-01' })]);
  setUI({ sel: { kind: 'task', id: 't1' }, picked: [] });
});
afterEach(() => vi.useRealTimers());

describe('the due date picker', () => {
  it('offers Today, Tomorrow and End of week with their dates, and 1, 2 and 3 pick them', () => {
    const m = menu();
    expect(m.placeholder).toBe('Change due date…');
    expect(m.numbers).toBe(true);
    expect(rows()).toEqual([['Today', 'Dec 7', 1, ['1']], ['Tomorrow', 'Dec 8', 2, ['2']], ['End of week', 'Dec 11', 3, ['3']]]);
  });

  it('picks End of week as the coming Friday, today on a Friday and next Friday on a weekend', () => {
    const eow = () => menu().items('').find((o) => o.label === 'End of week')!.sub;
    vi.setSystemTime(new Date(2026, 11, 10, 10));
    expect(eow()).toBe('Dec 11');
    vi.setSystemTime(new Date(2026, 11, 11, 10));
    expect(eow()).toBe('Dec 11');
    vi.setSystemTime(new Date(2026, 11, 12, 10));
    expect(eow()).toBe('Dec 18');
    vi.setSystemTime(new Date(2026, 11, 13, 23));
    expect(eow()).toBe('Dec 18');
  });

  it('sets the day with no time, the same schedule op as before', () => {
    menu().items('').find((o) => o.label === 'End of week')!.run();
    expect(vi.mocked(act).mock.calls[0]![0]).toEqual({ kind: 'schedule', id: 't1', day: '2026-12-11', time: null });
  });

  it('takes a typed date as a custom date, and drops a typed time', () => {
    const typed = menu().items('dec 20 3pm')[0]!;
    expect(typed.keys).toEqual(['↵']);
    typed.run();
    expect(vi.mocked(act).mock.calls[0]![0]).toEqual({ kind: 'schedule', id: 't1', day: '2026-12-20', time: null });
  });

  it('marks the current due date and offers No due date once one is set, clearing an old deadline too', () => {
    setUI({ sel: { kind: 'task', id: 't2' } });
    const items = menu().items('');
    expect(items.find((o) => o.current)?.label).toBe('Tomorrow');
    expect(items.at(-1)!.label).toBe('No due date');
    setUI({ sel: { kind: 'task', id: 't3' } });
    menu().items('').at(-1)!.run();
    expect(vi.mocked(actMany).mock.calls[0]![0]).toEqual([{ kind: 'updateTask', id: 't3', patch: { due: null } }]);
  });

  it('gives picked rows the same quick picks and numbers', () => {
    setUI({ sel: null, picked: ['t1', 't2'] });
    expect(menu().numbers).toBe(true);
    expect(rows()).toEqual([['Today', 'Dec 7', 1, ['1']], ['Tomorrow', 'Dec 8', 2, ['2']], ['End of week', 'Dec 11', 3, ['3']], ['No due date', null, null, null]]);
    menu().items('').find((o) => o.label === 'Today')!.run();
    expect(vi.mocked(actBatch).mock.calls[0]![0]).toEqual([{ kind: 'schedule', id: 't1', day: '2026-12-07', time: null }, { kind: 'schedule', id: 't2', day: '2026-12-07', time: null }]);
  });
});
