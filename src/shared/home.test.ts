import { describe, expect, it } from 'vitest';
import { Model } from './model';
import { addKey, burnupPaths, capRows, CARD_ROWS, captureOperation, cycleDays, cycleOf, dayIn, dayStart, doneOf, dueMeta, dueToday, feedTarget, homeClock, inboxFeed, landedByDay, landedItem, pullUrl, shippedOf, taskDate, waitingCard, waitingOf, weekOf, type AgentDone, type HomeAsk } from './home';
import type { Chat } from './agents';
import { setPreferredProject } from './projects';
import { CANVAS } from './canvasAgent';
import type { InboxItem } from './integrations';
import type { Session, Task } from './types';

/** UTC-7 all year, so the instants below read the same on every tz database. */
const PHX = 'America/Phoenix';
const at = (iso: string) => Date.parse(iso);

const T = (num: number, x: Partial<Task> = {}): Task => ({
  _id: 't' + num, _creationTime: 0, num, title: 'Task ' + num, notes: '', status: 'todo', priority: 0, tags: [], length: 30, link: '', checklist: [],
  createdAt: at('2026-12-01T12:00:00Z'), updatedAt: 0, ...x,
});
const model = (tasks: Task[], sessions: Session[] = []) => new Model({ tasks, sessions, tags: [], nextNum: tasks.length + 1 });

describe('days in a time zone', () => {
  it('keeps an evening west of UTC on its own day while UTC is already tomorrow', () => {
    expect(dayIn(at('2026-12-16T06:30:00Z'), PHX)).toBe('2026-12-15');
    expect(dayIn(at('2026-12-16T07:00:00Z'), PHX)).toBe('2026-12-16');
    expect(dayIn(at('2026-12-16T06:30:00Z'), 'Asia/Tokyo')).toBe('2026-12-16');
  });

  it('finds where a day starts, across a daylight saving change too', () => {
    expect(dayStart('2026-12-15', PHX)).toBe(at('2026-12-15T07:00:00Z'));
    expect(dayStart('2026-03-08', 'America/New_York')).toBe(at('2026-03-08T05:00:00Z'));
    expect(dayStart('2026-03-09', 'America/New_York')).toBe(at('2026-03-09T04:00:00Z'));
    expect(dayStart('2026-12-15', 'Asia/Kolkata')).toBe(at('2026-12-14T18:30:00Z'));
  });

  it('runs the week Monday to Sunday, over a month and a year', () => {
    expect(weekOf('2026-12-15')).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
    expect(weekOf('2026-12-20')[0]).toBe('2026-12-14');
    expect(weekOf('2026-12-21')[0]).toBe('2026-12-21');
    expect(weekOf('2027-01-01')).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
    expect(addKey('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('Due today', () => {
  const clock = homeClock(PHX, at('2026-12-15T22:00:00Z'));

  it('lists open tasks dated today, started first, then by priority, and counts today’s done against today’s whole', () => {
    const m = model([
      T(1, { day: '2026-12-15' }),
      T(2, { day: '2026-12-15', status: 'progress' }),
      T(3, { day: '2026-12-15', priority: 2 }),
      T(4, { day: '2026-12-15', status: 'done', completedAt: at('2026-12-15T16:00:00Z') }),
      T(5, { day: '2026-12-14', status: 'done', completedAt: at('2026-12-15T08:00:00Z') }),
      T(6, { day: '2026-12-15', status: 'done', completedAt: at('2026-12-15T06:00:00Z') }),
      T(7, { day: '2026-12-16' }),
      T(8, { due: '2026-12-16', day: '2026-12-18' }),
      T(9, { day: '2026-12-15', launch: true }),
      T(10, { day: '2026-12-15', status: 'canceled' }),
      T(11, { day: '2026-12-15', status: 'backlog' }),
      T(12, { day: '2026-12-14' }),
      T(13, { day: '2026-12-15', status: 'done', completedAt: at('2026-12-15T17:00:00Z'), autoClosed: { at: at('2026-12-15T17:00:00Z'), day: '2026-12-14' } }),
    ]);
    const d = dueToday(m, clock);
    expect(d.left.map((x) => x.num)).toEqual([2, 3, 1]);
    expect(d.done).toBe(2);
    expect(d.total).toBe(5);
    expect(d.tomorrow.map((x) => x.num)).toEqual([7, 8]);
  });

  it('dates a task by its calendar block, else by the earlier of its day and its deadline', () => {
    const block: Session = { _id: 's1', _creationTime: 0, day: '2026-12-15', start: 540, end: 600, title: '' };
    const m = model([T(1, { sessionId: 's1', day: '2026-12-20' }), T(2, { due: '2026-12-15' }), T(3, { day: '2026-12-17', due: '2026-12-16' })], [block]);
    expect(m.tasks.map((x) => taskDate(m, x))).toEqual(['2026-12-15', '2026-12-15', '2026-12-16']);
    expect(dueToday(m, clock).left.map((x) => x.num)).toEqual([1, 2]);
  });

  it('turns over at midnight in your zone, not in UTC', () => {
    const m = model([T(1, { day: '2026-12-15' }), T(2, { day: '2026-12-16' })]);
    expect(dueToday(m, homeClock(PHX, at('2026-12-16T06:59:00Z'))).left.map((x) => x.num)).toEqual([1]);
    expect(dueToday(m, homeClock(PHX, at('2026-12-16T07:00:00Z'))).left.map((x) => x.num)).toEqual([2]);
  });
});

describe('Cycle', () => {
  const clock = homeClock(PHX, at('2026-12-15T22:00:00Z'));
  const tasks = [
    T(1, { day: '2026-12-15', status: 'progress' }),
    T(2, { day: '2026-12-17' }),
    T(3, { day: '2026-12-20', createdAt: at('2026-12-15T18:00:00Z') }),
    T(4, { day: '2026-12-21' }),
    T(5, { day: '2026-12-13' }),
    T(6, { day: '2026-12-10', status: 'done', completedAt: at('2026-12-14T17:00:00Z') }),
    T(7, { day: '2026-12-15', status: 'done', completedAt: at('2026-12-15T16:00:00Z') }),
    T(8, { day: '2026-12-15', status: 'done', completedAt: at('2026-12-14T06:30:00Z') }),
    T(9, { day: '2026-12-16', launch: true }),
    T(10, { day: '2026-12-18', status: 'canceled' }),
    T(11, { day: '2026-12-16', status: 'review' }),
  ];

  it('runs a cycle over the business week, Monday to Friday', () => {
    expect(cycleDays('2026-12-16')).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
    expect(cycleDays('2026-12-20')[4]).toBe('2026-12-18');
    expect(cycleDays('2026-12-21')[0]).toBe('2026-12-21');
  });

  it('reads Dec 14 to Dec 18 with 2 days left on Wednesday the 16th, and ends the ideal line on Friday', () => {
    const c = cycleOf(model([T(1, { day: '2026-12-18' })]), homeClock('America/New_York', at('2026-12-16T17:00:00Z')));
    expect([c.days[0], c.days[c.days.length - 1], c.days.length, c.todayAt, c.left]).toEqual(['2026-12-14', '2026-12-18', 5, 2, 2]);
    expect(c.series).toHaveLength(5);
    const p = burnupPaths(c, 280, 96);
    expect(p.ideal[2]).toBe(280);
    expect(p.now).toBe(140);
  });

  it('scopes open tasks dated Monday to Friday plus what you finished in them, in your zone', () => {
    const c = cycleOf(model(tasks), clock);
    expect(c.days[0]).toBe('2026-12-14');
    expect(c.todayAt).toBe(1);
    expect(c.left).toBe(3);
    expect(c.started.map((x) => x.num)).toEqual([1, 11]);
    expect(c.notStarted.map((x) => x.num)).toEqual([2]);
    expect(c.completed.map((x) => x.num)).toEqual([6, 7]);
    expect(c.scope).toHaveLength(5);
    expect([c.pct, c.startedPct]).toEqual([40, 40]);
  });

  it('counts a task finished late on Friday, leaves the weekend out, and on a weekend shows the week that ended', () => {
    const late = [
      T(1, { day: '2026-12-18', status: 'done', completedAt: at('2026-12-19T06:30:00Z') }),
      T(2, { day: '2026-12-19', status: 'done', completedAt: at('2026-12-19T18:00:00Z') }),
      T(3, { day: '2026-12-20' }),
      T(4, { day: '2026-12-21' }),
    ];
    const sunday = cycleOf(model(late), homeClock(PHX, at('2026-12-21T06:45:00Z')));
    expect([sunday.days[0], sunday.todayAt, sunday.left, sunday.completed.map((x) => x.num), sunday.scope.length]).toEqual(['2026-12-14', 4, 0, [1], 1]);
    expect(sunday.series[4]).toEqual({ scope: 1, started: 1, completed: 1 });
    const monday = cycleOf(model(late), homeClock(PHX, at('2026-12-21T07:05:00Z')));
    expect([monday.days[0], monday.todayAt, monday.left, monday.completed.length, monday.notStarted.map((x) => x.num)]).toEqual(['2026-12-21', 0, 4, 0, [4]]);
    expect(monday.series[0]).toEqual({ scope: 1, started: 0, completed: 0 });
  });

  it('puts the same instant in a different week in a zone that is already on Monday', () => {
    const c = cycleOf(model([T(1, { day: '2026-12-21' })]), homeClock('Asia/Tokyo', at('2026-12-20T16:00:00Z')));
    expect([c.days[0], c.todayAt, c.scope.length]).toEqual(['2026-12-21', 0, 1]);
  });

  it('draws the burn-up from real created, started and completed times, up to now', () => {
    const started = new Map([['t1', at('2026-12-15T17:00:00Z')], ['t11', at('2026-12-14T20:00:00Z')]]);
    const c = cycleOf(model(tasks), clock, started);
    expect(c.series).toEqual([
      { scope: 5, started: 2, completed: 1 },
      { scope: 5, started: 4, completed: 2 },
      null, null, null,
    ]);
  });

  it('lists, for each day up to today, the tasks that started and the tasks finished on it', () => {
    const started = new Map([['t1', at('2026-12-15T17:00:00Z')], ['t11', at('2026-12-14T20:00:00Z')]]);
    const c = cycleOf(model(tasks), clock, started);
    expect(c.startedOn.map((d) => d.map((x) => x.num))).toEqual([[11], [1]]);
    expect(c.completedOn.map((d) => d.map((x) => x.num))).toEqual([[6], [7]]);
    const unknown = cycleOf(model(tasks), clock, new Map([['t11', at('2026-12-07T20:00:00Z')]]));
    expect(unknown.startedOn.map((d) => d.map((x) => x.num))).toEqual([[], [1]]);
  });

  it('lists the newest first on a day with several', () => {
    const day = [
      T(1, { day: '2026-12-15', status: 'done', completedAt: at('2026-12-15T15:00:00Z') }),
      T(2, { day: '2026-12-15', status: 'done', completedAt: at('2026-12-15T19:00:00Z') }),
      T(3, { day: '2026-12-15', status: 'progress' }),
      T(4, { day: '2026-12-15', status: 'review' }),
    ];
    const c = cycleOf(model(day), clock, new Map([['t3', at('2026-12-15T16:00:00Z')], ['t4', at('2026-12-15T21:00:00Z')]]));
    expect(c.completedOn[1]!.map((x) => x.num)).toEqual([2, 1]);
    expect(c.startedOn[1]!.map((x) => x.num)).toEqual([4, 3]);
  });

  it('counts a started task with no known start only from now', () => {
    const c = cycleOf(model([T(1, { day: '2026-12-15', status: 'progress' })]), clock);
    expect(c.series.slice(0, 2)).toEqual([{ scope: 1, started: 0, completed: 0 }, { scope: 1, started: 1, completed: 0 }]);
  });

  it('lays the chart out: scope dotted ahead of today, an ideal line to the scope on Sunday, today’s marker', () => {
    const c = cycleOf(model(tasks), clock, new Map([['t1', 0], ['t11', 0]]));
    const p = burnupPaths(c, 280, 96);
    expect(p.now).toBe(70);
    expect(p.ideal).toEqual([0, 96, 280, 6]);
    expect(p.scope.split(' ')).toHaveLength(2);
    expect(p.scopeAhead).toMatch(/ L280,6$/);
    expect(p.completedArea.startsWith('M0,96 ')).toBe(true);
    expect(p.dots?.completed[1]).toBeCloseTo(6 + (1 - 2 / 5) * 90, 1);
    expect(p.at.map((d) => d?.x ?? null)).toEqual([0, 70, null, null, null]);
    expect(p.at[1]).toEqual({ x: 70, scope: p.dots!.scope[1], started: p.dots!.started[1], completed: p.dots!.completed[1] });
  });

  it('shows an empty week as 0% with nothing on the chart but today', () => {
    const c = cycleOf(model([]), homeClock(PHX, at('2026-12-14T15:00:00Z')));
    expect([c.pct, c.scope.length, c.series[0]]).toEqual([0, 0, { scope: 0, started: 0, completed: 0 }]);
    expect(burnupPaths(c, 280, 96).scope).toBe('M0,96');
  });
});

describe('Shipped this week', () => {
  it('buckets landed pull requests by day in your zone, against last week up to the same weekday', () => {
    const landed = [
      { key: 'acme/app#1', at: at('2026-12-14T18:00:00Z') },
      { key: 'acme/app#2', at: at('2026-12-15T06:30:00Z') },
      { key: 'acme/site#3', at: at('2026-12-15T20:00:00Z') },
      { key: 'acme/app#4', at: at('2026-12-07T18:00:00Z') },
      { key: 'acme/app#5', at: at('2026-12-09T18:00:00Z') },
      { key: 'acme/app#6', at: at('2026-12-02T18:00:00Z') },
    ];
    const s = shippedOf(landed, homeClock(PHX, at('2026-12-15T22:00:00Z')));
    expect(s.week).toEqual([2, 1, 0, 0, 0, 0, 0]);
    expect(s.lastWeek).toEqual([1, 0, 1, 0, 0, 0, 0]);
    expect([s.count, s.diff]).toEqual([3, 2]);
    expect(s.repos).toEqual([{ repo: 'acme/app', count: 2 }, { repo: 'acme/site', count: 1 }]);
  });

  it('keeps Shipped on the whole week, Saturday and Sunday too', () => {
    expect(weekOf('2026-12-16')).toHaveLength(7);
  });

  it('lists each day’s pull requests for its bar’s card, newest first, with their pages', () => {
    const landed = [
      { key: 'acme/app#1', at: at('2026-12-14T18:00:00Z') },
      { key: 'acme/app#2', at: at('2026-12-15T06:30:00Z') },
      { key: 'acme/site#3', at: at('2026-12-14T20:00:00Z'), title: 'Faster search', url: 'https://example.com/pr/3' },
    ];
    const days = landedByDay(landed, weekOf('2026-12-15'), PHX);
    expect(days).toHaveLength(7);
    expect(days[0]!.map((x) => x.key)).toEqual(['acme/app#2', 'acme/site#3', 'acme/app#1']);
    expect(days[1]).toEqual([]);
    expect(days[0]![1]).toEqual({ key: 'acme/site#3', title: 'Faster search', subtitle: 'acme/site#3', href: 'https://example.com/pr/3', at: at('2026-12-14T20:00:00Z') });
    expect(landedItem(landed[0]!)).toEqual({ key: 'acme/app#1', title: 'acme/app#1', href: 'https://github.com/acme/app/pull/1', at: at('2026-12-14T18:00:00Z') });
    expect(pullUrl('acme/site#12')).toBe('https://github.com/acme/site/pull/12');
  });
});

describe('hover cards', () => {
  it('lists at most six rows, then how many more', () => {
    const items = Array.from({ length: 9 }, (_, i) => i);
    expect(CARD_ROWS).toBe(6);
    expect(capRows(items)).toEqual({ shown: [0, 1, 2, 3, 4, 5], more: 3 });
    expect(capRows(items.slice(0, 6))).toEqual({ shown: [0, 1, 2, 3, 4, 5], more: 0 });
    expect(capRows([])).toEqual({ shown: [], more: 0 });
    expect(capRows(items, 2).more).toBe(7);
  });

  it('caps the Scope card at six of the cycle’s tasks with the rest as +N more', () => {
    const many = Array.from({ length: 10 }, (_, i) => T(i + 1, { day: '2026-12-16' }));
    const c = cycleOf(model(many), homeClock(PHX, at('2026-12-16T18:00:00Z')));
    const { shown, more } = capRows(c.scope);
    expect([shown.map((x) => x.num), more]).toEqual([[1, 2, 3, 4, 5, 6], 4]);
  });

  it('shows an ask whole, with who asked, on which thread and since when', () => {
    const agent = { id: 'c1', name: 'Juniper', color: '#5AAB6B', avatar: { emoji: '🌿' } };
    const [withThread, alone] = waitingOf([{ threadId: 'th2', agent, thread: 'Orbit launch', text: 'Pick a cover for the launch post', at: 300 }, { threadId: 'c1', agent, at: 100 }], [], 'Waiting for your answer').reverse();
    expect(waitingCard(withThread!)).toEqual({ key: 'th2', title: 'Pick a cover for the launch post', subtitle: 'Juniper · Orbit launch', at: 300 });
    expect(waitingCard(alone!)).toEqual({ key: 'c1', title: 'Waiting for your answer', subtitle: 'Juniper', at: 100 });
  });
});

describe('Done this week', () => {
  const done = (num: number, iso: string, x: Partial<Task> = {}) => T(num, { status: 'done', completedAt: at(iso), ...x });
  const issue = (id: string, iso: string, x: Partial<AgentDone> = {}): AgentDone => ({ id, code: id.toUpperCase(), title: `Issue ${id}`, at: at(iso), ...x });

  it('starts the week at Monday midnight in your zone, so a Sunday evening there stays in last week', () => {
    const m = model([done(1, '2026-12-14T06:30:00Z'), done(2, '2026-12-14T07:00:00Z')]);
    const d = doneOf(m, [], homeClock(PHX, at('2026-12-16T15:00:00Z')));
    expect([d.count, d.week, d.lastWeek]).toEqual([1, [1, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 1]]);
    const tokyo = doneOf(m, [], homeClock('Asia/Tokyo', at('2026-12-16T15:00:00Z')));
    expect([tokyo.count, tokyo.week]).toEqual([2, [2, 0, 0, 0, 0, 0, 0]]);
  });

  it('buckets tasks and agents’ issues by the day they were done in your zone, each day in order, newest first in recent', () => {
    const m = model([done(1, '2026-12-15T05:30:00Z', { title: 'Late Monday' }), done(2, '2026-12-15T18:00:00Z'), done(3, '2026-12-16T16:00:00Z'), done(4, '2026-12-15T19:00:00Z', { launch: true }), done(5, '2026-12-15T20:00:00Z', { autoClosed: { at: 0, day: '2026-12-14' } }), T(6, { status: 'todo' })]);
    const d = doneOf(m, [issue('is1', '2026-12-15T17:00:00Z', { agent: 'Juniper' }), issue('is2', '2026-12-16T15:00:00Z')], homeClock(PHX, at('2026-12-16T18:00:00Z')));
    expect(d.week).toEqual([1, 2, 2, 0, 0, 0, 0]);
    expect(d.days.map((day) => day.map((x) => x.title))).toEqual([['Late Monday'], ['Issue is1', 'Task 2'], ['Issue is2', 'Task 3'], [], [], [], []]);
    expect(d.days[1]![0]).toEqual({ key: 'issue:is1', title: 'Issue is1', subtitle: 'IS1 · Juniper', at: at('2026-12-15T17:00:00Z'), href: 'https://capy.ai/issues/IS1' });
    expect(d.days[1]![1]).toMatchObject({ key: 'task:t2', task: 't2' });
    expect(d.recent.map((x) => x.key)).toEqual(['task:t3', 'issue:is2', 'task:t2', 'issue:is1', 'task:t1']);
  });

  it('compares with last week up to the same weekday and time of day', () => {
    const m = model([done(1, '2026-12-08T16:00:00Z'), done(2, '2026-12-09T15:00:00Z'), done(3, '2026-12-09T20:00:00Z'), done(4, '2026-12-15T16:00:00Z')]);
    const d = doneOf(m, [issue('is1', '2026-12-10T16:00:00Z')], homeClock(PHX, at('2026-12-16T18:00:00Z')));
    expect([d.count, d.lastWeek, d.diff]).toEqual([1, [0, 1, 2, 1, 0, 0, 0], -1]);
  });

  it('counts an issue and the task that names it, or shares its title, once, as the task', () => {
    const m = model([done(1, '2026-12-15T18:00:00Z', { link: 'https://capy.ai/issues/IS1' }), done(2, '2026-12-15T19:00:00Z', { title: 'Fix the  login page' }), done(3, '2026-12-15T20:00:00Z', { title: 'IS3: tidy' })]);
    const d = doneOf(m, [issue('is1', '2026-12-15T17:00:00Z'), issue('is2', '2026-12-15T17:30:00Z', { title: 'fix the login page' }), issue('is3', '2026-12-15T17:40:00Z'), issue('is4', '2026-12-15T17:50:00Z')], homeClock(PHX, at('2026-12-16T18:00:00Z')));
    expect(d.count).toBe(4);
    expect(d.recent.map((x) => x.key).sort()).toEqual(['issue:is4', 'task:t1', 'task:t2', 'task:t3']);
  });
});

describe('Waiting on you', () => {
  const agent = { id: 'c1', name: 'Juniper', color: '#5AAB6B', avatar: { emoji: '🌿' } };
  it('lists every open ask and every agent chat that needs you, oldest first', () => {
    const asks: HomeAsk[] = [{ threadId: 'th2', agent, thread: 'Orbit launch', text: 'Pick a cover', at: 300 }, { threadId: 'c1', agent, at: 100 }];
    const chats = [{ key: 'k1', title: 'Board', line: 'Which layout?', state: 'needs', archived: false, at: 200 }, { key: 'k2', title: 'Other', line: '', state: 'needs', archived: true, at: 50 }, { key: 'k3', title: 'Busy', line: '', state: 'working', archived: false, at: 10 }] as unknown as Chat[];
    expect(waitingOf(asks, chats, 'Waiting for your answer').map((x) => [x.key, x.title, x.thread ?? '', x.at])).toEqual([
      ['c1', 'Waiting for your answer', '', 100],
      ['k1', 'Which layout?', '', 200],
      ['th2', 'Pick a cover', 'Orbit launch', 300],
    ]);
  });
});

describe('the Inbox on Home', () => {
  const NOW = at('2026-12-16T18:00:00Z');
  const I = (id: string, createdAt: number, x: Partial<InboxItem> = {}): InboxItem => ({
    _id: id, provider: 'slack', connectionId: 'k', externalId: 'C1:' + id, kind: 'mention', title: 'Item ' + id, body: '', author: 'Ana', context: '#design', url: '', createdAt, read: false, archived: false, ...x,
  });
  const turn = (id: string, createdAt: number, x: Partial<InboxItem> = {}): InboxItem =>
    I(id, createdAt, { provider: CANVAS, kind: 'question', [CANVAS]: { eventId: 'e' + id, canvasId: 'cv1', chatId: 'main', turnId: id, outputs: [] }, ...x });

  it('lists the newest first, pinned items in their place by time', () => {
    const items = [I('a', NOW - 5000, { pinnedAt: NOW }), I('b', NOW - 1000), I('c', NOW - 3000, { read: true })];
    expect(inboxFeed(items, 4, NOW).rows.map((i) => i._id)).toEqual(['b', 'c', 'a']);
  });

  it('keeps the tile to its rows and counts the whole Inbox and its unread', () => {
    const items = Array.from({ length: 6 }, (_, n) => I('i' + n, NOW - n * 1000, { read: n % 2 === 1 }));
    const f = inboxFeed(items, 3, NOW);
    expect(f.rows.map((i) => i._id)).toEqual(['i0', 'i1', 'i2']);
    expect([f.total, f.unread]).toEqual([6, 3]);
    expect(inboxFeed(items, 3, NOW).rows).toHaveLength(3);
    expect(inboxFeed([], 3, NOW)).toEqual({ rows: [], total: 0, unread: 0 });
  });

  it('leaves out what the Inbox leaves out: Later, archived and agent turns that no longer need you', () => {
    const items = [
      I('later', NOW - 100, { snoozedUntil: NOW + 3_600_000 }),
      I('back', NOW - 200, { snoozedUntil: NOW - 1 }),
      I('gone', NOW - 300, { archived: true }),
      turn('asks', NOW - 400),
      turn('answered', NOW - 500, { [CANVAS]: { eventId: 'e', canvasId: 'cv1', chatId: 'main', turnId: 't', outputs: [], answeredAt: NOW - 450 } }),
      turn('working', NOW - 600, { kind: 'working' }),
    ];
    const f = inboxFeed(items, 4, NOW);
    expect(f.rows.map((i) => i._id)).toEqual(['back', 'asks']);
    expect([f.total, f.unread]).toEqual([2, 2]);
  });

  it('opens an item in the Inbox, and an agent turn in its chat where the Inbox does that', () => {
    expect(feedTarget(I('a', NOW))).toEqual({ id: 'a' });
    expect(feedTarget(turn('t1', NOW))).toEqual({ id: 't1', chat: `${CANVAS}:cv1:main` });
    expect(feedTarget(I('x', NOW, { provider: CANVAS, kind: 'failed' }))).toEqual({ id: 'x' });
  });
});

describe("Due today's add row", () => {
  it('makes the task quick add would, dated today unless the text says when', () => {
    const m = model([]);
    expect(captureOperation('Call Tobias !high', m, '2026-12-15')).toMatchObject({ kind: 'createTask', task: { title: 'Call Tobias', priority: 2, status: 'todo' }, day: '2026-12-15' });
    expect(captureOperation('Call Tobias tomorrow', m, '2026-12-15')?.day).not.toBe('2026-12-15');
    expect(captureOperation('   ', m, '2026-12-15')).toBeNull();
  });

  it('puts a task added from Due today in your default project, else the first, dated today', () => {
    const projects = [{ _id: 'p2', _creationTime: 0, name: 'Work', color: 'blue', order: 1, createdAt: 0 }, { _id: 'p1', _creationTime: 0, name: 'Home', color: 'red', order: 0, createdAt: 0 }];
    const m = new Model({ tasks: [], sessions: [], tags: [], projects, nextNum: 1 });
    expect(captureOperation('Write the brief', m, '2026-12-15')).toMatchObject({ task: { title: 'Write the brief', project: 'p1' }, day: '2026-12-15' });
    setPreferredProject('p2');
    try {
      expect(captureOperation('Write the brief', m, '2026-12-15')).toMatchObject({ task: { project: 'p2' }, day: '2026-12-15' });
    } finally {
      setPreferredProject(undefined);
    }
  });
});

describe('Due today counts top-level tasks', () => {
  const clock = homeClock(PHX, at('2026-12-16T18:00:00Z'));

  it('shows a parent once with its subtasks as progress, so the count, the rows and the more line agree', () => {
    const parent = T(1, { title: 'Confirm launch product facts', day: '2026-12-16' });
    const subs = Array.from({ length: 16 }, (_, i) => T(10 + i, { parent: 't1', day: '2026-12-16' }));
    const others = [2, 3, 4, 5, 6].map((n) => T(n, { day: '2026-12-16' }));
    const launch = T(7, { day: '2026-12-16', launch: true });
    const m = model([parent, ...subs, ...others, launch]);
    const due = dueToday(m, clock);
    expect(due.left.map((x) => x._id)).toEqual(['t1', 't2', 't3', 't4', 't5', 't6']);
    expect(dueMeta(m, parent)).toBe('0 of 16');
    expect(dueMeta(m, others[0]!)).toBe('');
  });

  it('brings in a parent through a subtask dated today, and counts only top-level tasks finished today', () => {
    const m = model([
      T(1, { title: 'Write the brief', day: '2026-12-20' }),
      T(2, { parent: 't1', day: '2026-12-16' }),
      T(3, { parent: 't1', status: 'done', completedAt: at('2026-12-16T17:00:00Z') }),
      T(4, { status: 'done', completedAt: at('2026-12-16T17:30:00Z') }),
      T(5, { parent: 't9', day: '2026-12-16' }),
      T(9, { status: 'done', completedAt: at('2026-12-15T17:00:00Z') }),
    ]);
    const due = dueToday(m, clock);
    expect(due.left.map((x) => x._id)).toEqual(['t1']);
    expect([due.done, due.total]).toEqual([1, 2]);
    expect(dueMeta(m, m.task('t1')!)).toBe('1 of 2');
  });
});

