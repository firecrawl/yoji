// Due today's further groups come only from a build's `@extensions/home`: without one, Home lists today, done and
// tomorrow alone, and a group the build leaves empty isn't listed.
import { describe, expect, it, vi } from 'vitest';
import { Model } from './model';
import { dueGroups, dueToday, homeClock, type HomeExtras } from './home';
import type { Task } from './types';

const ext = vi.hoisted(() => ({ default: {} as HomeExtras }));
vi.mock('@extensions/home', () => ext);

const clock = homeClock('UTC', Date.parse('2026-12-23T15:00:00Z'));
const T = (num: number, x: Partial<Task> = {}): Task => ({
  _id: 't' + num, _creationTime: 0, num, title: 'Task ' + num, notes: '', status: 'todo', priority: 0, tags: [], length: 30, link: '', checklist: [], createdAt: 0, updatedAt: 0, ...x,
});
const m = new Model({ tasks: [T(1, { day: '2026-12-23' }), T(2, { day: '2026-12-22' })], sessions: [], tags: [], nextNum: 3 });

describe('Due today groups', () => {
  it('adds none without a build’s extension', () => {
    ext.default = {};
    expect(dueGroups(m, clock, dueToday(m, clock))).toEqual([]);
  });

  it('passes the tasks already listed, and drops a group with no rows', () => {
    const seen: string[][] = [];
    ext.default = {
      dueGroups: (model, _clock, listed) => {
        seen.push([...listed]);
        return [{ key: 'a', name: 'A', rows: [{ task: model.task('t2')!, note: 'n' }] }, { key: 'b', name: 'B', rows: [] }];
      },
    };
    expect(dueGroups(m, clock, dueToday(m, clock)).map((g) => g.key)).toEqual(['a']);
    expect(seen).toEqual([['t1']]);
  });
});
