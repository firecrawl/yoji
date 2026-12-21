import { describe, expect, it } from 'vitest';
import { Model } from './model';
import { anytimeSubtasks, anytimeTasks, monthItems } from './calendar';
import { cycleOf, doneOf, dueToday, homeClock, homeTasks } from './home';
import type { Project, Session, Task } from './types';

const PHX = 'America/Phoenix';
const at = (iso: string) => Date.parse(iso);
const clock = homeClock(PHX, at('2026-12-16T20:00:00Z'));

const P = (id: string, x: Partial<Project> = {}): Project => ({ _id: id, _creationTime: 0, name: id, color: 'blue', order: 0, createdAt: 0, ...x });
const T = (num: number, project: string, x: Partial<Task> = {}): Task => ({
  _id: 't' + num, _creationTime: 0, num, title: 'Task ' + num, notes: '', status: 'todo', priority: 0, tags: [], length: 30, link: '', checklist: [],
  createdAt: at('2026-12-01T12:00:00Z'), updatedAt: 0, project, ...x,
});
const S = (id: string, day: string): Session => ({ _id: id, _creationTime: 0, day, start: 540, end: 600, title: '' } as Session);

const projects = [P('work'), P('side', { homeAndCalendar: false }), P('older')];
const model = (tasks: Task[], sessions: Session[] = []) => new Model({ tasks, sessions, tags: [], projects, nextNum: tasks.length + 1 });

describe('Show in Home and Calendar', () => {
  it('reads unset and true as shown, and only false as off', () => {
    const m = model([]);
    expect(m.onHome({ project: 'work' })).toBe(true);
    expect(m.onHome({ project: 'older' })).toBe(true);
    expect(m.onHome({ project: 'side' })).toBe(false);
    expect(m.onHome({ project: undefined })).toBe(true);
  });

  it('keeps an off project out of Due today, the cycle and Done this week, and leaves every task in the model', () => {
    const done = at('2026-12-16T16:00:00Z');
    const m = model([
      T(1, 'work', { day: '2026-12-16' }),
      T(2, 'side', { day: '2026-12-16' }),
      T(3, 'side', { day: '2026-12-17' }),
      T(4, 'work', { day: '2026-12-17', status: 'progress' }),
      T(5, 'side', { day: '2026-12-16', status: 'done', completedAt: done }),
      T(6, 'work', { day: '2026-12-16', status: 'done', completedAt: done }),
      T(7, 'side', { day: '2026-12-18', status: 'progress' }),
    ]);
    const due = dueToday(m, clock);
    expect(due.left.map((t) => t.num)).toEqual([1]);
    expect(due.tomorrow.map((t) => t.num)).toEqual([4]);
    expect(due.done).toBe(1);
    const cycle = cycleOf(m, clock);
    expect(cycle.scope.map((t) => t.num).sort()).toEqual([1, 4, 6]);
    expect(cycle.started.map((t) => t.num)).toEqual([4]);
    expect(doneOf(m, [], clock).recent.map((x) => x.task)).toEqual(['t6']);
    expect(homeTasks(m).map((t) => t.num)).toEqual([1, 4, 6]);
    expect(m.tasks).toHaveLength(7);
  });

  it('leaves a subtask dated today out when its parent is in an off project', () => {
    const m = model([T(1, 'side', { day: '2026-12-20' }), T(2, 'work', { parent: 't1', day: '2026-12-16' })]);
    expect(dueToday(m, clock).left).toEqual([]);
  });

  it('keeps an off project’s dated tasks, subtask chips and blocks off the Calendar', () => {
    const day = '2026-12-16';
    const m = model(
      [
        T(1, 'work', { day }),
        T(2, 'side', { day }),
        T(3, 'side', { checklist: [{ text: 'Chip', done: false, date: day }] } as Partial<Task>),
        T(4, 'side', { sessionId: 'sSide' }),
        T(5, 'work', { sessionId: 'sMixed' }),
        T(6, 'side', { sessionId: 'sMixed' }),
      ],
      [S('sSide', day), S('sMixed', day), S('sEmpty', day)],
    );
    expect(anytimeTasks(m, day).map((t) => t.num)).toEqual([1]);
    expect(anytimeSubtasks(m, day)).toEqual([]);
    expect(m.calendarSessions.map((s) => s._id)).toEqual(['sMixed', 'sEmpty']);
    expect(monthItems(m, [], day).map((x) => x.id)).toEqual(['sMixed', 'sEmpty']);
    expect(m.session('sSide')?._id).toBe('sSide');
  });

  it('shows everything again once the project is back on', () => {
    const on = new Model({ tasks: [T(2, 'side', { day: '2026-12-16' })], sessions: [], tags: [], projects: [P('side', { homeAndCalendar: true })], nextNum: 3 });
    expect(dueToday(on, clock).left.map((t) => t.num)).toEqual([2]);
    expect(anytimeTasks(on, '2026-12-16').map((t) => t.num)).toEqual([2]);
  });
});
