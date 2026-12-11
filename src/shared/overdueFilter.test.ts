import { describe, expect, it } from 'vitest';
import { Model } from './model';
import { groups, NO_FILTERS, overdueInView, passes, visibleTasks, type Filters } from './tasksModel';
import type { Project, Session, Task } from './types';

const TODAY = '2026-12-04', YESTERDAY = '2026-12-03', NOON = 12 * 60;
const T = (num: number, f: Partial<Task> = {}): Task => ({
  _id: 't' + num, _creationTime: 0, num, title: 'Task ' + num, notes: '', status: 'todo', priority: 0, tags: [],
  length: 30, link: '', checklist: [], createdAt: num, updatedAt: num, ...f,
});
const S = (id: string, day: string): Session => ({ _id: id, _creationTime: 0, day, start: NOON, end: NOON + 30, title: '' }) as Session;
const P = (id: string, name: string): Project => ({ _id: id, _creationTime: 0, name, order: 0 }) as Project;
const nums = (ts: Task[]) => ts.map((t) => t.num).sort((a, b) => a - b);

/** Today, yesterday, a past session, Done and Canceled from yesterday, In progress from yesterday, and no date at all. */
const model = () =>
  new Model({
    tasks: [
      T(1, { day: TODAY }),
      T(2, { day: YESTERDAY, priority: 1, project: 'fc' }),
      T(3, { day: YESTERDAY, status: 'done' }),
      T(4, { day: YESTERDAY, status: 'canceled' }),
      T(5),
      T(6, { day: YESTERDAY, status: 'progress', tags: ['brand'] }),
      T(7, { sessionId: 's1', priority: 2 }),
      T(8, { sessionId: 's2' }),
      T(9, { day: YESTERDAY, parent: 't2' } as Partial<Task>),
    ],
    sessions: [S('s1', YESTERDAY), S('s2', TODAY)], tags: [], projects: [P('fc', 'Firecrawl')], nextNum: 10,
  });
const only = (f: Partial<Filters>): Filters => ({ ...NO_FILTERS, ...f });
const listed = (m: Model, f: Filters, hidden: Task['status'][] = []) => nums(visibleTasks(m, { tag: null, hidden, filters: f }, TODAY));

describe('the Overdue filter reads the same rule as the sidebar\'s "N overdue"', () => {
  it('keeps yesterday\'s open work and a past session, never today, Done, Canceled or no date', () => {
    const m = model();
    expect(listed(m, only({ date: ['overdue'] }))).toEqual([2, 6, 7]);
    expect(nums(overdueInView(m, { hidden: [] }, TODAY, NOON))).toEqual([2, 6, 7]);
  });

  it('agrees with the chip task by task, whatever today is', () => {
    const m = model();
    for (const today of ['2026-12-02', YESTERDAY, TODAY, '2026-12-05']) {
      const chip = nums(overdueInView(m, { hidden: [] }, today, NOON));
      expect(nums(visibleTasks(m, { tag: null, hidden: [], filters: only({ date: ['overdue'] }) }, today))).toEqual(chip);
      expect(nums(m.tasks.filter((t) => passes(m, t, only({ date: ['overdue'] }), today) && !m.parentOf(t)))).toEqual(chip);
    }
  });

  it('counts the same tasks the filtered list shows, with the filter itself in the scope', () => {
    const m = model();
    const scope = { hidden: [], filters: only({ date: ['overdue'] }) };
    expect(nums(overdueInView(m, scope, TODAY, NOON))).toEqual(listed(m, scope.filters));
  });

  it('ANDs with status, priority, tag and project, and ORs with the other dates', () => {
    const m = model();
    expect(listed(m, only({ date: ['overdue'], status: ['progress'] }))).toEqual([6]);
    expect(listed(m, only({ date: ['overdue'], status: ['todo'] }))).toEqual([2, 7]);
    expect(listed(m, only({ date: ['overdue'], prio: [2] }))).toEqual([7]);
    expect(listed(m, only({ date: ['overdue'], tags: ['brand'] }))).toEqual([6]);
    expect(listed(m, only({ date: ['overdue'], projects: ['fc'] }))).toEqual([2]);
    expect(listed(m, only({ date: ['overdue'], status: ['done'] }))).toEqual([]);
    expect(listed(m, only({ date: ['overdue', 'none'] }))).toEqual([2, 5, 6, 7]);
    expect(listed(m, only({ date: ['overdue'] }), ['progress'])).toEqual([2, 7]);
  });

  it('shows every overdue task in the Overdue group of a list grouped by date', () => {
    const m = model();
    const view = { tag: null, group: 'when' as const, order: 'manual' as const, showEmpty: false, hidden: [], filters: only({ date: ['overdue'] }) };
    const shown = groups(m, view);
    expect(shown.map((g) => g.key)).toEqual(['over']);
    expect(nums(shown[0].items)).toEqual(nums(overdueInView(m, { hidden: [] })));
  });
});
