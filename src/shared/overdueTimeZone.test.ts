import { afterAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.TZ = 'America/New_York';
  vi.useFakeTimers({ toFake: ['Date'] });
});

const { Model } = await import('./model');
const { overdueInView } = await import('./tasksModel');
const { todayKey } = await import('./time');
type Task = import('./types').Task;

const T = (num: number, day: string): Task => ({
  _id: 't' + num, _creationTime: 0, num, title: 'Task ' + num, notes: '', status: 'todo', priority: 0, tags: [],
  length: 30, link: '', checklist: [], createdAt: num, updatedAt: num, day,
});

afterAll(() => vi.useRealTimers());

describe('"N overdue" in the person’s own time zone', () => {
  const m = new Model({ tasks: [T(1, '2026-12-04'), T(2, '2026-12-03')], sessions: [], tags: [], nextNum: 3 });

  it('keeps a task planned for Dec 4 off the count all evening in New York, though UTC is already Dec 5', () => {
    vi.setSystemTime(new Date('2026-12-05T04:59:00Z'));
    expect(todayKey()).toBe('2026-12-04');
    expect(overdueInView(m, { hidden: [] }).map((t) => t.num)).toEqual([2]);
  });

  it('counts it from midnight in New York', () => {
    vi.setSystemTime(new Date('2026-12-05T05:00:00Z'));
    expect(todayKey()).toBe('2026-12-05');
    expect(overdueInView(m, { hidden: [] }).map((t) => t.num)).toEqual([1, 2]);
  });
});
