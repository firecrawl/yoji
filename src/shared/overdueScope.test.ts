import { describe, expect, it } from 'vitest';
import { Model } from './model';
import { trayState, tasksScopeFrom } from './menubar';
import { NO_FILTERS, overdueInView, type TasksScope } from './tasksModel';
import { addDays, dkey } from './time';
import type { Project, Session, Status, Task } from './types';

const TODAY = '2026-12-04', NOON = 12 * 60;
const T = (num: number, f: Partial<Task> = {}): Task => ({
  _id: 't' + num, _creationTime: 0, num, title: 'Task ' + num, notes: '', status: 'todo', priority: 0, tags: [],
  length: 30, link: '', checklist: [], createdAt: num, updatedAt: num, ...f,
});
const S = (id: string, day: string, start = NOON, end = NOON + 30): Session => ({ _id: id, _creationTime: 0, day, start, end, title: '' }) as Session;
const P = (id: string, name: string): Project => ({ _id: id, _creationTime: 0, name, order: 0 }) as Project;
const nums = (ts: Task[]) => ts.map((t) => t.num);
const all: TasksScope = { hidden: [] };

describe('overdueInView: what "N overdue" counts', () => {
  it('counts only open work (Todo and In progress), never Done, Canceled, Backlog, In review or Blocked', () => {
    const statuses: Status[] = ['todo', 'progress', 'done', 'canceled', 'backlog', 'review', 'blocked'];
    const m = new Model({ tasks: statuses.map((status, i) => T(i + 1, { status, day: '2026-12-01' })), sessions: [], tags: [], nextNum: 8 });
    expect(nums(overdueInView(m, all, TODAY, NOON))).toEqual([1, 2]);
  });

  it('leaves out tasks the project tab hides, so tasks with no project are not counted on a project tab', () => {
    const m = new Model({
      tasks: [T(1, { day: '2026-12-01' }), T(2, { day: '2026-12-01', project: 'fc' }), T(3, { day: '2026-12-01', project: 'home' })],
      sessions: [], tags: [], projects: [P('fc', 'Firecrawl'), P('home', 'Home')], nextNum: 4,
    });
    expect(nums(overdueInView(m, { hidden: [], pjTab: 'fc' }, TODAY, NOON))).toEqual([2]);
    expect(nums(overdueInView(m, { hidden: [], pjTab: null }, TODAY, NOON))).toEqual([1, 2, 3]);
    expect(nums(overdueInView(m, { hidden: [], pjTab: 'gone' }, TODAY, NOON))).toEqual([1, 2, 3]);
  });

  it('leaves out tasks the filter bar or the hidden statuses hide', () => {
    const m = new Model({
      tasks: [T(1, { day: '2026-12-01', tags: ['brand'], priority: 1 }), T(2, { day: '2026-12-01', status: 'progress' }), T(3, { day: '2026-12-02', project: 'fc' })],
      sessions: [], tags: [], projects: [P('fc', 'Firecrawl')], nextNum: 4,
    });
    expect(nums(overdueInView(m, { hidden: [], filters: { ...NO_FILTERS, tags: ['brand'] } }, TODAY, NOON))).toEqual([1]);
    expect(nums(overdueInView(m, { hidden: [], filters: { ...NO_FILTERS, prio: [1] } }, TODAY, NOON))).toEqual([1]);
    expect(nums(overdueInView(m, { hidden: [], filters: { ...NO_FILTERS, projects: ['fc'] } }, TODAY, NOON))).toEqual([3]);
    expect(nums(overdueInView(m, { hidden: [], filters: { ...NO_FILTERS, date: ['today'] } }, TODAY, NOON))).toEqual([]);
    expect(nums(overdueInView(m, { hidden: ['progress'] }, TODAY, NOON))).toEqual([1, 3]);
  });

  it('counts a date-only task from the day after it, and a past session only once its day is over', () => {
    const m = new Model({
      tasks: [T(1, { day: '2026-12-03' }), T(2, { day: TODAY }), T(3, { sessionId: 'y' }), T(4, { sessionId: 'e' }), T(5, { due: '2026-11-01' }), T(6, { day: '2026-12-05' })],
      sessions: [S('y', '2026-12-03'), S('e', TODAY, 8 * 60, 9 * 60)], tags: [], nextNum: 7,
    });
    expect(nums(overdueInView(m, all, TODAY, 23 * 60 + 59))).toEqual([1, 3]);
  });
});

/** The shape of the list behind the report: five overdue launch tasks with no project, and Firecrawl's tasks all on time or closed. */
function launchWeek(): Model {
  const day = (n: number) => dkey(addDays(new Date(), n));
  const sessions = [S('s109', day(-10)), S('s110', day(-9)), S('s113', day(-2)), S('s116', day(-1)), S('s129', day(3))];
  return new Model({
    tasks: [
      T(109, { title: 'Launch: Live flight tracking', sessionId: 's109' }),
      T(110, { title: 'Launch: Black Friday deals', sessionId: 's110' }),
      T(113, { title: 'Launch: Local crawl', sessionId: 's113' }),
      T(116, { title: 'Launch: PDF fixes', sessionId: 's116' }),
      T(119, { title: 'Design new og.png share image', day: day(-3) }),
      T(124, { status: 'progress', day: day(0), project: 'fc' }),
      T(125, { day: day(3), project: 'fc' }),
      T(129, { sessionId: 's129', project: 'fc' }),
      T(90, { status: 'progress', project: 'fc' }),
      T(60, { status: 'done', day: day(-20), project: 'fc' }),
      T(61, { status: 'canceled', day: day(-20), project: 'fc' }),
      T(62, { status: 'backlog', day: day(-20), project: 'fc' }),
    ],
    sessions, tags: [], projects: [P('fc', 'Firecrawl')], nextNum: 130,
  });
}

describe('the list behind the report', () => {
  const firecrawl: TasksScope = { hidden: ['canceled', 'done'], filters: NO_FILTERS, pjTab: 'fc' };

  it('counts nothing on the Firecrawl tab, where none of the five overdue tasks show', () => {
    expect(overdueInView(launchWeek(), firecrawl)).toEqual([]);
  });

  it('counts the five on the All tab, where they show under No project', () => {
    expect(nums(overdueInView(launchWeek(), { ...firecrawl, pjTab: null }))).toEqual([109, 110, 113, 116, 119]);
  });
});

describe('the menu bar title', () => {
  it('counts what the main window’s Tasks list shows, as the sidebar does', () => {
    const m = launchWeek();
    expect(trayState(m, all).title).toBe('5 overdue');
    expect(trayState(m, { hidden: [], pjTab: 'fc' }).title).not.toMatch(/overdue/);
  });

  it('reads the scope the main window sends, dropping anything malformed', () => {
    expect(tasksScopeFrom({ hidden: ['done', 3], pjTab: 'fc', filters: { tags: ['brand', null], prio: [1, 'x'], status: 'todo' } })).toEqual({
      hidden: ['done'], pjTab: 'fc', filters: { status: [], prio: [1], tags: ['brand'], projects: [], date: [] },
    });
    expect(tasksScopeFrom(null)).toEqual({ hidden: [], pjTab: null, filters: NO_FILTERS });
  });
});

describe('overdueInView follows Show in Home and Calendar', () => {
  const m = new Model({
    tasks: [T(1, { day: '2026-12-01', project: 'fc' }), T(2, { day: '2026-12-01', project: 'side' }), T(3, { day: '2026-12-02', project: 'side', status: 'progress' }), T(4, { day: '2026-12-02' })],
    sessions: [], tags: [], projects: [P('fc', 'Firecrawl'), { ...P('side', 'Side'), homeAndCalendar: false }], nextNum: 5,
  });

  it('leaves out an off project on the All tab and with no tab', () => {
    expect(nums(overdueInView(m, all, TODAY, NOON))).toEqual([1, 4]);
    expect(nums(overdueInView(m, { hidden: [], pjTab: null }, TODAY, NOON))).toEqual([1, 4]);
  });

  it('counts the off project on its own project tab, where its tasks are what the list shows', () => {
    expect(nums(overdueInView(m, { hidden: [], pjTab: 'side' }, TODAY, NOON))).toEqual([2, 3]);
    expect(nums(overdueInView(m, { hidden: [], pjTab: 'fc' }, TODAY, NOON))).toEqual([1]);
  });

  it('sets the menu bar title the same way', () => {
    const day = dkey(addDays(new Date(), -2));
    const tray = (side: boolean) => trayState(new Model({ tasks: [T(1, { day, project: 'fc' }), T(2, { day, project: 'side' }), T(3, { day, project: 'side' })], sessions: [], tags: [], projects: [P('fc', 'Firecrawl'), { ...P('side', 'Side'), homeAndCalendar: side }], nextNum: 4 }), all).title;
    expect(tray(true)).toBe('3 overdue');
    expect(tray(false)).toBe('1 overdue');
  });

  it('counts it again once the project is back on', () => {
    const on = new Model({ tasks: m.tasks, sessions: [], tags: [], projects: [P('fc', 'Firecrawl'), { ...P('side', 'Side'), homeAndCalendar: true }], nextNum: 5 });
    expect(nums(overdueInView(on, all, TODAY, NOON))).toEqual([1, 2, 3, 4]);
  });
});

