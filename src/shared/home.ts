// Home: the dashboard's numbers, worked out one way for the Mac and the phone. Every tile reads data the apps already
// hold: the task snapshot (each task's date, status, createdAt and completedAt), when a task last went In Progress
// (its Activity), the asks yoji keeps for your agents, the Inbox's items, and your agents' issues closed as done. Days
// are counted in your time zone: the one pinned in Settings, else the device's. The week runs Monday to Sunday; a cycle
// is its business days, Monday to Friday. Launch tasks stay off Home's counts: yoji closes them itself the day after
// launch, so they aren't work you did. Neither are tasks in a project whose "Show in Home and Calendar" is off.
import type { Captain } from './captains';
import { chatKeyOf, countsUnread, type Chat } from './agents';
import { CANVAS } from './canvasAgent';
import { filterInbox, type InboxItem } from './integrations';
import { t as tr } from './i18n';
import type { Model } from './model';
import { newTaskProject, preferredProjectId } from './projects';
import { quickAddOperation, resolveQuickAdd } from './quickAdd';
import { taskProgress } from './tasksModel';
import { blockTime } from './time';
import type { Task } from './types';
import { zoneMinutes } from './timeZone';
import { capyIssueUrl } from './capyLinks';
import extras from '@extensions/home';

const DAY_MS = 864e5;

/** The date key (YYYY-MM-DD) of an instant in a zone. */
export function dayIn(at: number, zone: string): string {
  const mins = zoneMinutes(zone, at) ?? 0;
  return new Date(at + mins * 60_000).toISOString().slice(0, 10);
}

/** The date key `n` days after `key`, counted on the calendar. */
export const addKey = (key: string, n: number): string => new Date(Date.parse(key + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);

/** Monday (0) to Sunday (6) for a date key. */
export const weekdayOf = (key: string): number => (new Date(key + 'T00:00:00Z').getUTCDay() + 6) % 7;

/** The instant a date key's day starts in a zone, across a daylight saving change too. */
export function dayStart(key: string, zone: string): number {
  const wall = Date.parse(key + 'T00:00:00Z');
  let at = wall - (zoneMinutes(zone, wall) ?? 0) * 60_000;
  at = wall - (zoneMinutes(zone, at) ?? 0) * 60_000;
  return at;
}

/** The week a day is in, Monday to Sunday, as seven date keys. */
export const weekOf = (today: string): string[] => Array.from({ length: 7 }, (_, i) => addKey(today, i - weekdayOf(today)));

/** The days a cycle runs: the business week, Monday to Friday. */
export const CYCLE_DAYS = 5;

/** The cycle a day is in, Monday to Friday, as five date keys; a Saturday or Sunday is in the week that just ended. */
export const cycleDays = (today: string): string[] => weekOf(today).slice(0, CYCLE_DAYS);

/** What Home counts in: the zone and the instant now, and today's date key there. */
export interface HomeClock { zone: string; now: number; today: string }
export const homeClock = (zone: string, now = Date.now()): HomeClock => ({ zone, now, today: dayIn(now, zone) });

/** A task's date: the earliest of its day (or its calendar block's day) and its deadline. */
export function taskDate(m: Model, t: Task): string | undefined {
  const day = m.whenDay(t), due = t.due;
  return day && due ? (day < due ? day : due) : (day ?? due);
}

/** Whether a task is still to do: not done, canceled or parked in the backlog. */
export const isOpen = (t: Pick<Task, 'status'>): boolean => t.status !== 'done' && t.status !== 'canceled' && t.status !== 'backlog';

/** Whether a task counts as started: In Progress or In Review. */
export const isStarted = (t: Pick<Task, 'status'>): boolean => t.status === 'progress' || t.status === 'review';

/** Whether a task was finished by you (not closed by yoji after its launch) within [from, to). */
const doneIn = (t: Task, from: number, to: number): boolean => t.status === 'done' && !t.autoClosed && t.completedAt !== undefined && t.completedAt >= from && t.completedAt < to;

/** Home's tasks: every task but launch tasks and tasks in projects kept off Home (Model.onHome). */
export const homeTasks = (m: Model): Task[] => m.tasks.filter((t) => !t.launch && m.onHome(t));

/** The order Due today lists open tasks in: started first, then priority (Urgent to Low, none last), then the calendar. */
function dueOrder(m: Model) {
  const prio = (p: number) => (p > 0 ? p : 9);
  return (a: Task, b: Task) => Number(isStarted(b)) - Number(isStarted(a)) || prio(a.priority) - prio(b.priority) || m.whenSort(a) - m.whenSort(b) || a.num - b.num;
}

export interface DueToday {
  /** Open top-level tasks with work dated today, in the order the tile lists them. */
  left: Task[];
  /** Top-level tasks you finished today, whatever day they were for. */
  done: number;
  /** Today's whole: what's left plus what you finished today. */
  total: number;
  /** Open top-level tasks with work dated tomorrow, in the same order. */
  tomorrow: Task[];
}

/** The top-level task a task sits under, or the task itself. */
function topOf(m: Model, t: Task): Task {
  let x = t;
  for (let up = x.parent ? m.task(x.parent) : undefined; up && up !== t; up = x.parent ? m.task(x.parent) : undefined) x = up;
  return x;
}

/**
 * The open top-level tasks with work on `day`: one dated that day, or one with an open subtask dated that day. A parent
 * stands once for all its subtasks, so the count, the rows and the full list are one set of tasks.
 */
function topOn(m: Model, tasks: readonly Task[], day: string): Task[] {
  const tops = new Map<string, Task>();
  for (const t of tasks) {
    if (!isOpen(t) || taskDate(m, t) !== day) continue;
    const top = topOf(m, t);
    if (isOpen(top) && !top.launch && m.onHome(top)) tops.set(top._id, top);
  }
  return [...tops.values()];
}

/**
 * Due today: what's left today, what you finished today, and what's dated tomorrow, counted in top-level tasks. A task's
 * subtasks show as its progress on its row (dueMeta), never as rows of their own.
 */
export function dueToday(m: Model, clock: HomeClock): DueToday {
  const tasks = homeTasks(m), tomorrowKey = addKey(clock.today, 1), order = dueOrder(m);
  const from = dayStart(clock.today, clock.zone), to = dayStart(tomorrowKey, clock.zone);
  const left = topOn(m, tasks, clock.today).sort(order);
  const done = tasks.filter((t) => !t.parent && doneIn(t, from, to)).length;
  const tomorrow = topOn(m, tasks, tomorrowKey).sort(order);
  return { left, done, total: left.length + done, tomorrow };
}

/** A Due today row's meta: its calendar block's start, then how many of its subtasks are done ("1 PM · 0 of 16"). */
export function dueMeta(m: Model, t: Task): string {
  const s = m.sessionOf(t), p = taskProgress(m, t);
  return [s ? blockTime(s.start) : '', p.total ? tr('home.due.progress', { done: p.done, total: p.total }) : ''].filter(Boolean).join(' · ');
}

/** One row of a further Due today group: its task, and the quiet note it shows where today's rows show their meta. */
export interface DueGroupRow { task: Task; note: string }

/**
 * A group Due today lists after today's tasks, which a build adds through `@extensions/home`: its name and rows, and
 * `clear` when a row may come off Home, which takes its task off its day (the label and tip of the row's button, and
 * what the toast says after).
 */
export interface DueGroup {
  key: string;
  name: string;
  rows: DueGroupRow[];
  clear?: { tip: string; label: (title: string) => string; toast: (id: string) => string };
}

/** What a build's `@extensions/home` may add to Home. */
export interface HomeExtras {
  /** Further groups for Due today, given the tasks it already lists today and tomorrow. */
  dueGroups?: (m: Model, clock: HomeClock, listed: ReadonlySet<string>) => DueGroup[];
}

/** The groups a build adds to Due today, none without `@extensions/home`, and none left empty. */
export function dueGroups(m: Model, clock: HomeClock, due: Pick<DueToday, 'left' | 'tomorrow'>): DueGroup[] {
  const add = (extras as HomeExtras).dueGroups;
  if (!add) return [];
  return add(m, clock, new Set([...due.left, ...due.tomorrow].map((t) => t._id))).filter((g) => g.rows.length);
}

/** One day of the burn-up: the scope, started (finished included) and completed counts at that day's end. */
export interface CyclePoint { scope: number; started: number; completed: number }

export interface Cycle {
  /** Monday to Friday, as date keys. */
  days: string[];
  /** Today's place in `days` (0 for Monday); Friday's on a weekend, once the cycle has ended. */
  todayAt: number;
  /** Business days left after today. */
  left: number;
  /** Everything in the cycle: open tasks dated in the week, and tasks finished in it. */
  scope: Task[];
  started: Task[];
  notStarted: Task[];
  completed: Task[];
  /** Completed as a share of scope, and started the same way, in whole percent. */
  pct: number;
  startedPct: number;
  /** The burn-up from Monday through today; later days are null. */
  series: (CyclePoint | null)[];
  /** Per day through today, the started tasks that went In Progress that day, and the tasks finished that day. */
  startedOn: Task[][];
  completedOn: Task[][];
}

/**
 * This business week as a cycle, Monday to Friday. Scope is the open tasks dated in it plus the tasks finished in it;
 * started is the scope's tasks In Progress or In Review; completed is what you finished in it. The burn-up counts, at
 * the end of each day up to now, the scope tasks that existed then (by createdAt), the ones finished by then
 * (completedAt), and those finished or started by then, where `startedAt` says when each started task last went In
 * Progress (now, when that isn't known). On a weekend the cycle is the week that just ended, with every day counted.
 */
export function cycleOf(m: Model, clock: HomeClock, startedAt: ReadonlyMap<string, number> = new Map()): Cycle {
  const days = cycleDays(clock.today), last = days.length - 1;
  const live = weekdayOf(clock.today) <= last, todayAt = live ? days.indexOf(clock.today) : last;
  const from = dayStart(days[0]!, clock.zone), to = dayStart(addKey(days[last]!, 1), clock.zone);
  const tasks = homeTasks(m);
  const completed = tasks.filter((t) => doneIn(t, from, to)).sort((a, b) => a.completedAt! - b.completedAt!);
  const open = tasks.filter((t) => isOpen(t) && (taskDate(m, t) ?? '') >= days[0]! && (taskDate(m, t) ?? '') <= days[last]!);
  const order = (a: Task, b: Task) => (taskDate(m, a) ?? '').localeCompare(taskDate(m, b) ?? '') || a.num - b.num;
  const started = open.filter(isStarted).sort(order), notStarted = open.filter((t) => !isStarted(t)).sort(order);
  const scope = [...started, ...notStarted, ...completed];
  const startOf = (t: Task) => startedAt.get(t._id) ?? Math.min(clock.now, to - 1);
  const series = days.map((d, i): CyclePoint | null => {
    if (i > todayAt) return null;
    const end = i === todayAt && live ? clock.now : dayStart(addKey(d, 1), clock.zone);
    const finished = completed.filter((t) => t.completedAt! < end).length;
    return {
      scope: scope.filter((t) => t.createdAt < end).length,
      completed: finished,
      started: finished + started.filter((t) => startOf(t) <= end).length,
    };
  });
  const within = (at: number, i: number) => at >= dayStart(days[i]!, clock.zone) && at < dayStart(addKey(days[i]!, 1), clock.zone);
  const upTo = days.slice(0, todayAt + 1);
  const startedOn = upTo.map((_, i) => started.filter((t) => within(startOf(t), i)).sort((a, b) => startOf(b) - startOf(a)));
  const completedOn = upTo.map((_, i) => completed.filter((t) => within(t.completedAt!, i)).reverse());
  const pct = (n: number) => (scope.length ? Math.round((n / scope.length) * 100) : 0);
  return { days, todayAt, left: last - todayAt, scope, started, notStarted, completed, pct: pct(completed.length), startedPct: pct(started.length), series, startedOn, completedOn };
}

/** The rows a hover card lists before its "+N more" line. */
export const CARD_ROWS = 6;

/** The first `max` of a hover card's items, and how many more there are. */
export function capRows<T>(items: readonly T[], max = CARD_ROWS): { shown: T[]; more: number } {
  return { shown: items.slice(0, max), more: Math.max(0, items.length - max) };
}

/** One row of a hover card that isn't a task: a pull request or an ask, with where it opens and when it happened. */
export interface HomeCardItem { key: string; title: string; subtitle?: string; href?: string; at?: number }

/** A pull request that landed: its owner/name#number and when it merged. */
export interface Landed { key: string; at: number }

/** A pull request's page on GitHub from its owner/name#number key. */
export const pullUrl = (key: string): string => `https://github.com/${repoOf(key)}/pull/${key.split('#').pop()}`;

/** A landed pull request as a hover card row: its title over its key when the source has a title, else its key alone, and its page. */
export function landedItem(p: Landed & { title?: string; url?: string }): HomeCardItem {
  const title = p.title?.trim();
  return { key: p.key, title: title || p.key, ...(title ? { subtitle: p.key } : {}), href: p.url ?? pullUrl(p.key), at: p.at };
}

/** The pull requests that landed on each of `days`, newest first, as hover card rows. */
export function landedByDay(landed: readonly (Landed & { title?: string; url?: string })[], days: readonly string[], zone: string): HomeCardItem[][] {
  return days.map((d) => landed.filter((p) => dayIn(p.at, zone) === d).sort((a, b) => b.at - a.at).map(landedItem));
}

export interface Shipped {
  /** Landed this week so far. */
  count: number;
  /** This week and last week, Monday to Sunday; this week's days after today stay 0. */
  week: number[];
  lastWeek: number[];
  /** Against last week up to the same weekday. */
  diff: number;
  /** Repositories by how many landed this week, most first. */
  repos: { repo: string; count: number }[];
}

/** The repository a pull request key names: "owner/name". */
export const repoOf = (key: string): string => key.replace(/#\d+$/, '');

/** Shipped this week: the pull requests that landed by day, against last week. */
export function shippedOf(landed: readonly Landed[], clock: HomeClock): Shipped {
  const days = weekOf(clock.today), todayAt = days.indexOf(clock.today), last = days.map((d) => addKey(d, -7));
  const byDay = (keys: string[]) => keys.map((d) => landed.filter((p) => dayIn(p.at, clock.zone) === d).length);
  const week = byDay(days), lastWeek = byDay(last);
  const count = week.reduce((a, b) => a + b, 0), upTo = lastWeek.slice(0, todayAt + 1).reduce((a, b) => a + b, 0);
  const inWeek = landed.filter((p) => days.includes(dayIn(p.at, clock.zone)));
  const counts = new Map<string, number>();
  for (const p of inWeek) counts.set(repoOf(p.key), (counts.get(repoOf(p.key)) ?? 0) + 1);
  const repos = [...counts].map(([repo, n]) => ({ repo, count: n })).sort((a, b) => b.count - a.count || a.repo.localeCompare(b.repo));
  return { count, week, lastWeek, diff: count - upTo, repos };
}

/** An agent's issue Capy closed as done (home:done): its code and title, the agent whose crew did it, and when it closed. */
export interface AgentDone { id: string; code: string; title: string; at: number; agent?: string }

/**
 * One thing done: a task finished (by you or an agent) or an agent's issue closed as done. `task` is the task's id, which
 * opens it in yoji; `href` opens an issue on the web. The title, subtitle, href and time are what a day's list shows.
 */
export interface DoneItem { key: string; title: string; subtitle?: string; at: number; task?: string; href?: string }

export interface Done {
  /** Done this week so far. */
  count: number;
  /** This week and last week, Monday to Sunday, by completion time in your zone; this week's days after today stay 0. */
  week: number[];
  lastWeek: number[];
  /** This week's items per day, Monday to Sunday, each day in the order they were done. */
  days: DoneItem[][];
  /** Against last week up to the same weekday and time of day. */
  diff: number;
  /** This week's items, the newest first. */
  recent: DoneItem[];
}

const sameTitle = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Done this week: the tasks finished in it (yoji's launch closes left out, as everywhere on Home) and your agents' issues
 * closed as done, by completion time in your zone, against last week at the same point. An issue a finished task names
 * (its code in the task's link or title) or shares a title with is the same piece of work, so it counts once, as the task.
 */
export function doneOf(m: Model, agents: readonly AgentDone[], clock: HomeClock): Done {
  const days = weekOf(clock.today), last = days.map((d) => addKey(d, -7));
  const from = dayStart(last[0]!, clock.zone), to = dayStart(addKey(days[6]!, 1), clock.zone);
  const tasks = homeTasks(m).filter((t) => doneIn(t, from, to));
  const items: DoneItem[] = tasks.map((t) => {
    const project = m.project(t.project)?.name;
    return { key: `task:${t._id}`, title: t.title, ...(project ? { subtitle: project } : {}), at: t.completedAt!, task: t._id };
  });
  for (const a of agents) {
    if (a.at < from || a.at >= to) continue;
    if (tasks.some((t) => t.link.includes(a.code) || t.title.includes(a.code) || sameTitle(t.title, a.title))) continue;
    items.push({ key: `issue:${a.id}`, title: a.title, subtitle: a.agent ? `${a.code} · ${a.agent}` : a.code, at: a.at, href: capyIssueUrl(a.code) });
  }
  items.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
  const lists = (keys: string[]) => keys.map((d) => items.filter((x) => dayIn(x.at, clock.zone) === d));
  const thisWeek = lists(days), week = thisWeek.map((d) => d.length), lastWeek = lists(last).map((d) => d.length);
  const count = week.reduce((a, b) => a + b, 0);
  const cut = dayStart(addKey(clock.today, -7), clock.zone) + (clock.now - dayStart(clock.today, clock.zone));
  const upTo = items.filter((x) => x.at >= from && x.at < cut).length;
  return { count, week, lastWeek, days: thisWeek, diff: count - upTo, recent: thisWeek.flat().reverse() };
}

/**
 * An open ask as the backend lists it (home:waiting): the agent waiting, the thread that asked, the ask yoji pinned it to
 * (`anchor`, which clearing it names), its wording, since when it was asked, what kind of answer it wants (Capy's ask
 * kind, such as conversation or environment) and a line of context when Capy gave one.
 */
export interface HomeAsk { threadId: string; anchor?: string; agent: Pick<Captain, 'id' | 'name' | 'color' | 'avatar'>; thread?: string; text?: string; at: number; kind?: string; context?: string }

/** One row of Waiting on you: an agent's ask, or an agent chat waiting on you. */
export interface WaitingItem { key: string; title: string; agent: string; thread?: string; at: number; captain?: HomeAsk['agent']; chat?: string; kind?: string; context?: string; anchor?: string }

/** Waiting on you: every open ask and every agent chat that needs you, the oldest first. */
export function waitingOf(asks: readonly HomeAsk[], chats: readonly Chat[], fallback: string): WaitingItem[] {
  const items: WaitingItem[] = [
    ...asks.map((a): WaitingItem => ({ key: a.threadId, title: a.text?.trim() || fallback, agent: a.agent.name, ...(a.thread ? { thread: a.thread } : {}), at: a.at, captain: a.agent, ...(a.anchor ? { anchor: a.anchor } : {}), ...(a.kind ? { kind: a.kind } : {}), ...(a.context ? { context: a.context } : {}) })),
    ...chats.filter((c) => !c.archived && c.state === 'needs').map((c): WaitingItem => ({ key: c.key, title: c.line.trim() || c.title, agent: c.title, at: c.at, chat: c.key })),
  ];
  return items.sort((a, b) => a.at - b.at);
}

/** An ask as its hover card shows it: the whole ask, who's waiting and on which thread, and since when. */
export function waitingCard(item: WaitingItem): HomeCardItem {
  return { key: item.key, title: item.title, subtitle: item.thread ? `${item.agent} · ${item.thread}` : item.agent, at: item.at };
}

/** The Inbox on Home: its newest items, how many it holds and how many of those are unread. */
export interface InboxFeed {
  /** The newest items, at most the tile's rows. */
  rows: InboxItem[];
  /** Everything the Inbox's Primary tab lists now. */
  total: number;
  unread: number;
}

/**
 * The Inbox as Home's feed: what its Primary tab lists (filterInbox: not archived, not in Later, agent turns only while
 * they need you), newest first with pinned items in their place by time, and the first `limit` of them.
 */
export function inboxFeed(items: readonly InboxItem[], limit: number, now = Date.now()): InboxFeed {
  const list = filterInbox(items, 'all', null, 'primary', now).filter((i) => !i.archived);
  const newest = [...list].sort((a, b) => b.createdAt - a.createdAt || (a._id < b._id ? 1 : a._id > b._id ? -1 : 0));
  return { rows: newest.slice(0, limit), total: list.length, unread: list.filter(countsUnread).length };
}

/**
 * Where a feed row goes: the item in the Inbox (`id`), and for an agent's turn, its chat (`chat`). The Mac's Inbox draws
 * agent turns itself, so it opens `id`; the phone's Inbox opens an agent turn in its chat, so the phone opens `chat` when set.
 */
export function feedTarget(item: Pick<InboxItem, '_id' | 'provider' | typeof CANVAS>): { id: string; chat?: string } {
  const chat = item.provider === CANVAS ? chatKeyOf(item) : undefined;
  return chat ? { id: item._id, chat } : { id: item._id };
}

/** The points of a burn-up chart `w` by `h`, with `top` kept clear, for the Mac's SVG and the phone's. */
export interface BurnupPaths { scope: string; scopeAhead: string; started: string; startedArea: string; completed: string; completedArea: string; ideal: [number, number, number, number]; now: number; dots: { scope: [number, number]; started: [number, number]; completed: [number, number] } | null; grid: number[]; at: ({ x: number; scope: number; started: number; completed: number } | null)[] }

export function burnupPaths(c: Pick<Cycle, 'series' | 'scope' | 'todayAt' | 'days'>, w: number, h: number, top = 6): BurnupPaths {
  const n = c.days.length - 1;
  const pts = c.series.flatMap((s, i) => (s ? [[i, s] as const] : []));
  const max = Math.max(1, c.scope.length, ...pts.map(([, s]) => s.scope));
  const x = (i: number) => +((i / n) * w).toFixed(1), y = (v: number) => +(top + (1 - v / max) * (h - top)).toFixed(1);
  const line = (k: keyof CyclePoint) => pts.map(([i, s], j) => `${j ? 'L' : 'M'}${x(i)},${y(s[k])}`).join(' ');
  const area = (k: keyof CyclePoint) => (pts.length ? `M${x(pts[0]![0])},${h} ${pts.map(([i, s]) => `L${x(i)},${y(s[k])}`).join(' ')} L${x(pts[pts.length - 1]![0])},${h}Z` : '');
  const last = pts[pts.length - 1];
  return {
    scope: line('scope'),
    scopeAhead: last ? `M${x(last[0])},${y(last[1].scope)} L${x(n)},${y(last[1].scope)}` : '',
    started: line('started'),
    startedArea: area('started'),
    completed: line('completed'),
    completedArea: area('completed'),
    ideal: [x(0), h, x(n), y(c.scope.length)],
    now: x(c.todayAt),
    dots: last ? { scope: [x(last[0]), y(last[1].scope)], started: [x(last[0]), y(last[1].started)], completed: [x(last[0]), y(last[1].completed)] } : null,
    grid: [y(max / 2), y(max)],
    at: c.series.map((s, i) => (s ? { x: x(i), scope: y(s.scope), started: y(s.started), completed: y(s.completed) } : null)),
  };
}

/**
 * The task Due today's add row makes from what you typed: quick add's own parse and defaults, in your default project
 * as quick add picks it, and dated today when the text names no day or calendar block, so it lands in Due today. Null
 * when there's no title.
 */
export function captureOperation(text: string, m: Model, today: string): ReturnType<typeof quickAddOperation> | null {
  const q = resolveQuickAdd(text, m, { project: newTaskProject(m.projects, null, preferredProjectId()) ?? null }, 'todo');
  if (!q.title) return null;
  const op = quickAddOperation(!q.day && !q.sessionId ? { ...q, day: today } : q, '');
  if (!m.project(op.task.project)) delete op.task.project;
  return op;
}
