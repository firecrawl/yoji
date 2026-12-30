// Home: the first page, a dashboard of tiles over the data yoji already has (src/shared/home.ts): Due today, Waiting on
// you and the Inbox's newest items, then Done this week and Cycle. Each leads with one number and one small visual and
// lists at most three items; its title opens the full list in place, and Esc comes back to the tiles. Due today ends in an
// add row that makes a task through quick add's own parse, dated today unless the text says when. A task row is a task as
// anywhere else: its status opens the status menu, and S, right-click and the other row keys act on the row under the
// pointer. The cards, rows and type are In flight's (InFlight.css), so Home reads like the rest of the app. Hovering or
// focusing what a number is made of opens In flight's card listing it (HomeCard.tsx): Cycle's Scope, Started and
// Completed, a day on its burn-up (that day's numbers and the tasks started or finished on it), a day's bar on Done this
// week (what was done that day) and an ask on Waiting on you (the whole ask). A card lists at most CARD_ROWS, then "+N
// more", which opens the full list; a row opens what it names, as the tile's own rows do.
import { Fragment, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { act, getModel, pushUndoStep, useModel } from './data';
import { CaptainFace } from './Captains';
import { I, StatusIcon } from './icons';
import { openAgents, openInboxItem, pick, revealTask } from './actions';
import { AgentAvatar, agentFor, useAgents, useNow } from './agentsUi';
import { integrationError, openExternal, relativeTime, rowContext, sentVia, useInbox, useIntegrationsSource, type InboxItem, type IntegrationsSource } from './integrationsData';
import { Avatar } from './Inbox';
import { openTab } from './Tabs';
import { setUI, toast, useUI, type HomeOpen } from './store';
import { getIntegrationsSource, useHomeDone, useHomeStarted, useHomeWaiting, useHomeZone } from '../../shared/integrations';
import { addKey, burnupPaths, capRows, captureOperation, cycleOf, dayStart, doneOf, dueGroups, dueMeta, dueToday, feedTarget, homeClock, homeTasks, inboxFeed, isStarted, taskDate, waitingCard, waitingOf, weekdayOf, weekOf, type Cycle, type DoneItem, type DueGroup, type HomeClock, type WaitingItem } from '../../shared/home';
import { flightElapsed } from '../../shared/inFlight';
import { previewText } from '../../shared/markdown';
import { formatDate, fromKey, hourOpt, monthDay, weekdayMonthDay } from '../../shared/time';
import { PREFIX, STATUS_KEY, type Task } from '../../shared/types';
import { useHeld, useHomeCards, type HomeCards } from './HomeCard';
import type { Model } from '../../shared/model';
import { CANVAS } from '../../shared/canvasAgent';
import { useT } from '../../shared/i18n/react';
import { t as tr } from '../../shared/i18n';
import './InFlight.css';
import './Home.css';

/** The rows a tile lists before its "more" line. */
const TILE_ROWS = 3;

const chevron = (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
    <path d="M3.5 2 6.5 5l-3 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** The quiet × a row shows on hover or keyboard focus. */
const xMark = <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="m2.5 2.5 5 5m0-5-5 5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>;

/** A weekday's one letter, in the language in use. */
const dayLetter = (key: string): string => formatDate(fromKey(key), { weekday: 'narrow' });

/** "Dec 14 to Dec 18". */
export const weekRange = (days: readonly string[]): string => tr('home.range', { from: monthDay(fromKey(days[0]!)), to: monthDay(fromKey(days[days.length - 1]!)) });

/** Everything Home shows, read once for the tiles and the lists. */
function useHome() {
  const m = useModel(), source = useIntegrationsSource(), now = useNow(30_000);
  const zone = useHomeZone(source);
  const clock = useMemo(() => homeClock(zone, now), [zone, now]);
  const startedIds = useMemo(() => homeTasks(m).filter(isStarted).map((x) => x._id), [m]);
  const startedAt = useHomeStarted(source, startedIds);
  const due = useMemo(() => dueToday(m, clock), [m, clock]);
  const groups = useMemo(() => dueGroups(m, clock, due), [m, clock, due]);
  const cycle = useMemo(() => cycleOf(m, clock, startedAt), [m, clock, startedAt]);
  const from = dayStart(addKey(weekOf(clock.today)[0]!, -7), zone);
  const agentsDone = useHomeDone(source, from);
  const shipped = useMemo(() => doneOf(m, agentsDone ?? [], clock), [m, agentsDone, clock]);
  const asks = useHomeWaiting(source);
  const agents = useAgents(now);
  const t = useT();
  const waiting = useMemo(() => waitingOf(asks ?? [], agents.chats, t('home.wait.ask')), [asks, agents.chats, t]);
  const { items, source: inboxSource } = useInbox();
  const inbox = useMemo(() => inboxFeed(items, TILE_ROWS, now), [items, now]);
  const week = useMemo(() => weekOf(clock.today), [clock.today]);
  return { m, clock, due, groups, cycle, shipped, shippedDays: shipped.days, week, waiting, asksRead: asks !== null, inbox, inboxSource, now };
}

type HomeData = ReturnType<typeof useHome>;

export function Home({ loading }: { loading: boolean }): ReactElement {
  const open = useUI().homeOpen;
  const data = useHome();
  return (
    <section className={`view home${loading ? ' loading' : ''}`}>
      {open ? <HomeList open={open} data={data} /> : (
        <div className="home-scroll">
          <div className="home-grid">
            <DueTile data={data} />
            <WaitingTile data={data} />
            <InboxTile data={data} />
            <ShippedTile data={data} />
            <CycleTile data={data} />
          </div>
        </div>
      )}
    </section>
  );
}

/** Due today's add row: type a task and press Enter; it's made as quick add makes one, dated today unless you said when. */
function AddRow({ today }: { today: string }): ReactElement {
  const t = useT();
  const [text, setText] = useState('');
  const add = () => {
    const m = getModel(), op = captureOperation(text, m, today);
    if (!op) return;
    const num = m.nextNum;
    void act(op);
    toast(t('tasks.toast.created', { id: `${PREFIX}-${num}` }), true);
    setText('');
  };
  return (
    <label className="flight-row home-row home-add">
      <span className="home-add-ic">{I.plus}</span>
      <input
        className="flight-t"
        value={text}
        placeholder={t('home.capture')}
        aria-label={t('home.capture')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            add();
          }
        }}
      />
    </label>
  );
}

/** A tile: In flight's card, its title a button that opens the full list. */
function Tile({ cls, title, meta, onOpen, children, foot }: { cls: string; title: string; meta?: string; onOpen?: () => void; children: ReactNode; foot?: ReactNode }): ReactElement {
  const t = useT();
  return (
    <section className={`flight home-tile ${cls}`} aria-label={title}>
      {onOpen ? (
        <button type="button" className="flight-head home-head" onClick={onOpen} aria-label={t('home.openTile', { title })}>
          <span className="flight-title">{title}</span>
          <span className="home-sp" />
          {meta ? <span className="flight-n">{meta}</span> : null}
          <span className="home-go">{chevron}</span>
        </button>
      ) : (
        <div className="flight-head home-head">
          <span className="flight-title">{title}</span>
          <span className="home-sp" />
          {meta ? <span className="flight-n">{meta}</span> : null}
        </div>
      )}
      <div className="home-body">{children}</div>
      {foot ? <div className="home-foot">{foot}</div> : null}
    </section>
  );
}

function Big({ n, unit, sub }: { n: number | string; unit?: string; sub?: string }): ReactElement {
  return (
    <div className="home-big">
      <div className="home-stat">
        <span className="home-num">{n}</span>
        {unit ? <span className="home-unit">{unit}</span> : null}
      </div>
      {sub ? <div className="flight-w home-sub">{sub}</div> : null}
    </div>
  );
}

/** Today's ring: what you finished today against today's whole, green once it's all done. */
function Ring({ done, total, label, size = 44 }: { done: number; total: number; label: string; size?: number }): ReactElement {
  const r = 17, c = 2 * Math.PI * r, f = total ? Math.min(1, done / total) : 0;
  return (
    <svg className="home-ring" width={size} height={size} viewBox="0 0 44 44" role="img" aria-label={label}>
      <circle cx="22" cy="22" r={r} fill="none" stroke="var(--muted)" strokeWidth="4" />
      {f > 0 ? <circle cx="22" cy="22" r={r} fill="none" stroke={f >= 1 ? 'var(--green)' : 'var(--text)'} strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(c * f).toFixed(2)} ${c.toFixed(2)}`} transform="rotate(-90 22 22)" /> : null}
    </svg>
  );
}

function TaskRow({ task, meta, done }: { task: Task; meta?: string; done?: boolean }): ReactElement {
  const t = useT();
  const status = (e: React.MouseEvent) => {
    e.stopPropagation();
    setUI({ sel: { kind: 'task', id: task._id }, picked: [] });
    pick('status');
  };
  return (
    <button type="button" className={`flight-row home-row${done ? ' done' : ''}`} data-task={task._id} onClick={() => revealTask(task)}>
      <span className="home-st" data-act="status" title={`${t('tasks.statusLabel')}  S`} onClick={status}>
        <StatusIcon s={task.status} />
      </span>
      <span className="flight-t">{task.title}</span>
      {meta ? <span className="flight-prog">{meta}</span> : null}
    </button>
  );
}

/** A row of a group a build adds to Due today: its note where today's rows show their meta, and, when the group allows, a quiet × that takes the task off its day. */
function GroupRow({ group, row }: { group: DueGroup; row: DueGroup['rows'][number] }): ReactElement {
  const { clear } = group, { task } = row;
  return (
    <div className="home-xrow">
      <TaskRow task={task} meta={row.note} />
      {clear ? (
        <button type="button" className="home-x" aria-label={clear.label(task.title)} title={clear.tip} onClick={() => void act({ kind: 'unschedule', id: task._id }, clear.toast(`${PREFIX}-${task.num}`))}>
          {xMark}
        </button>
      ) : null}
    </div>
  );
}

/** A group a build adds to Due today, under a quiet heading: `max` rows of it at most. */
function DueGroupRows({ group, max }: { group: DueGroup; max?: number }): ReactElement {
  return (
    <section className="home-dg" aria-label={group.name}>
      <div className="flight-w home-dg-h">{group.name}</div>
      {group.rows.slice(0, max).map((r) => <GroupRow key={r.task._id} group={group} row={r} />)}
    </section>
  );
}

function More({ label, onClick }: { label: string; onClick: () => void }): ReactElement {
  return (
    <button type="button" className="home-more" onClick={onClick}>
      {label}
      {chevron}
    </button>
  );
}

const openList = (open: HomeOpen) => setUI({ homeOpen: open });

function DueTile({ data }: { data: HomeData }): ReactElement {
  const t = useT(), { m, due, groups, clock } = data;
  const more = Math.max(0, due.left.length - TILE_ROWS) + groups.reduce((n, g) => n + Math.max(0, g.rows.length - TILE_ROWS), 0);
  return (
    <Tile
      cls="due"
      title={t('home.due.title')}
      meta={weekdayMonthDay(fromKey(clock.today))}
      onOpen={() => openList('today')}
      foot={more || due.tomorrow.length ? (
        <>
          {more ? <More label={t('home.due.more', { count: more })} onClick={() => openList('today')} /> : null}
          {due.tomorrow.length ? <More label={t('home.due.tomorrow', { count: due.tomorrow.length })} onClick={() => openList('tomorrow')} /> : null}
        </>
      ) : null}
    >
      <div className="home-line">
        <Ring done={due.done} total={due.total} label={t('home.due.ring', { done: due.done, total: due.total })} size={14} />
        <span className="flight-w">{t('home.due.line', { left: due.left.length, done: due.done })}</span>
      </div>
      <div className="home-rows">
        {due.left.length ? due.left.slice(0, TILE_ROWS).map((x) => <TaskRow key={x._id} task={x} meta={dueMeta(m, x)} />) : <div className="flight-w home-none">{t('home.due.none')}</div>}
        {groups.map((g) => <DueGroupRows key={g.key} group={g} max={TILE_ROWS} />)}
        <AddRow today={clock.today} />
      </div>
    </Tile>
  );
}

/** An agent's face: its Captain face without badges, or the agent's own mark for one of its chats. */
function WaitFace({ item }: { item: WaitingItem }): ReactElement {
  return item.captain ? <CaptainFace c={{ ...item.captain, status: 'idle', needsYou: false, crewNeedsYou: 0, crewCount: 0, unread: false, lastActivityAt: 0 }} size={16} plain /> : <AgentAvatar agent={agentFor(CANVAS)} size={16} />;
}

const openWaiting = (item: WaitingItem) => openAgents(item.captain ? `capy:${item.captain.id}` : item.chat);

/** Hides an agent's ask from Waiting on you on every device until its thread asks something new; Capy still holds it. */
const clearWaiting = (item: WaitingItem) => {
  if (item.anchor) void getIntegrationsSource()?.clearAsk?.(item.key, item.anchor)?.catch(() => toast(tr('home.wait.clearFailed')));
};

function WaitRow({ item, now, cards }: { item: WaitingItem; now: number; cards: HomeCards }): ReactElement {
  const t = useT(), key = `wait:${item.key}`;
  return (
    <div className="home-xrow">
      <button type="button" className="flight-row two home-row" {...cards.trigger(key)} onClick={() => openWaiting(item)}>
        <WaitFace item={item} />
        <span className="flight-tx">
          <span className="flight-t">{item.title}</span>
          <span className="flight-w">{item.thread ? `${item.agent} · ${item.thread}` : item.agent}</span>
        </span>
        <span className="flight-prog">{flightElapsed(item.at, now)}</span>
      </button>
      {item.captain && item.anchor ? (
        <button type="button" className="home-x" aria-label={t('home.wait.clear', { title: item.title })} title={t('home.wait.clearTip')} onClick={() => clearWaiting(item)}>
          {xMark}
        </button>
      ) : null}
      {cards.card(key, item.title, () => <WaitCard item={item} now={now} cards={cards} />)}
    </div>
  );
}

function WaitingTile({ data }: { data: HomeData }): ReactElement {
  const t = useT(), { waiting, now } = data, cards = useHomeCards();
  const oldest = waiting[0];
  return (
    <Tile cls="wait" title={t('home.wait.title')} onOpen={() => openList('waiting')} foot={waiting.length > TILE_ROWS ? <More label={t('home.wait.more', { count: waiting.length - TILE_ROWS })} onClick={() => openList('waiting')} /> : null}>
      <Big n={waiting.length} unit={t('home.wait.unit', { count: waiting.length })} sub={oldest ? t('home.wait.oldest', { age: flightElapsed(oldest.at, now) }) : t('home.wait.none')} />
      {waiting.length ? <div className="home-rows">{waiting.slice(0, TILE_ROWS).map((x) => <WaitRow key={x.key} item={x} now={now} cards={cards} />)}</div> : null}
    </Tile>
  );
}

const openInbox = () => openTab({ kind: 'inbox' });

/** Archives an item as the Inbox's own Archive does: at once, with Undo (toast or ⌘Z) bringing it back. */
function archiveItem(source: IntegrationsSource, item: InboxItem): void {
  const drop = pushUndoStep(() => source.archive([item._id], false).then(() => true, (e: unknown) => (toast(integrationError(e), false, 'error'), false)));
  toast(tr('inbox.toast.archived'), true);
  source.archive([item._id]).catch((e: unknown) => {
    drop();
    toast(integrationError(e), false, 'error');
  });
}

/** An Inbox item as a feed row: the newest message, who and where, its age; × on hover archives it. */
function FeedRow({ item, now, source }: { item: InboxItem; now: number; source: IntegrationsSource | null }): ReactElement {
  const t = useT();
  const who = item.latest ? { ...item, author: item.latest.author, authorAvatar: item.latest.authorAvatar } : item;
  const where = rowContext(item);
  return (
    <div className={`home-feed${item.read ? '' : ' unread'}`}>
      <button type="button" className="flight-row two home-row" onClick={() => openInboxItem(feedTarget(item).id)}>
        <Avatar item={who} size={16} badge={false} />
        <span className="flight-tx">
          <span className="flight-t">{previewText(sentVia(item.latest ? item.latest.text : item.title).text)}</span>
          <span className="flight-w">{where ? `${who.author} · ${where}` : who.author}</span>
        </span>
        <span className="flight-prog">{relativeTime(item.createdAt, now)}</span>
      </button>
      {source ? (
        <button type="button" className="home-x" aria-label={t('inbox.archive')} title={t('inbox.archive')} onClick={() => archiveItem(source, item)}>
          {xMark}
        </button>
      ) : null}
    </div>
  );
}

function InboxTile({ data }: { data: HomeData }): ReactElement {
  const t = useT(), { inbox, inboxSource, now } = data;
  const newest = inbox.rows[0];
  return (
    <Tile cls="feed" title={t('inbox.title')} onOpen={openInbox} foot={inbox.total > TILE_ROWS ? <More label={t('home.wait.more', { count: inbox.total - TILE_ROWS })} onClick={openInbox} /> : null}>
      <Big n={inbox.unread} unit={t('home.inbox.unit', { count: inbox.unread })} sub={newest ? t('home.inbox.sub', { count: inbox.total, age: relativeTime(newest.createdAt, now) }) : t('home.inbox.none')} />
      {inbox.rows.length ? <div className="home-rows">{inbox.rows.map((x) => <FeedRow key={x._id} item={x} now={now} source={inboxSource} />)}</div> : null}
    </Tile>
  );
}

/** Bars for this week's days over last week's, in grey; the days still ahead stay flat. With `items`, each day up to
 * today is a trigger for a card of what was finished that day. */
function WeekBars({ week, last, today, days, tall = false, items, zone }: { week: number[]; last: number[]; today: number; days: string[]; tall?: boolean; items?: DoneItem[][]; zone?: string }): ReactElement {
  const t = useT(), max = Math.max(1, ...week, ...last), h = tall ? 96 : 44, cards = useHomeCards();
  return (
    <div className={`home-bars${tall ? ' tall' : ''}`} role={items ? 'group' : 'img'} aria-label={t('home.ship.chart')}>
      {days.map((d, i) => {
        const bars = (
          <>
            <i className="g" style={{ height: Math.max(2, (last[i]! / max) * h) }} />
            <i className={`n${i > today ? ' z' : ''}`} style={{ height: i > today ? 2 : Math.max(2, (week[i]! / max) * h) }} />
            <span className={i === today ? 'on' : undefined}>{dayLetter(d)}</span>
          </>
        );
        if (!items || i > today) return <div className="home-bar" key={d}>{bars}</div>;
        const key = `ship:${d}`, label = weekdayMonthDay(fromKey(d));
        return (
          <Fragment key={d}>
            <button type="button" className="home-bar home-hit" aria-label={t('home.ship.barLabel', { day: label, count: week[i]! })} {...cards.trigger(key)} onClick={() => openList('shipped')}>{bars}</button>
            {cards.card(key, label, () => <ShipDayCard day={d} items={items[i] ?? []} last={last[i]!} zone={zone} cards={cards} />)}
          </Fragment>
        );
      })}
    </div>
  );
}

/** One thing done: a task opens in yoji, an agent's issue on the web. */
function DoneRow({ item, meta }: { item: DoneItem; meta?: string }): ReactElement {
  const m = useModel(), task = item.task ? m.tasks.find((x) => x._id === item.task) : undefined;
  return (
    <button type="button" className={`flight-row home-row${item.subtitle ? ' two' : ''}`} data-task={task?._id} onClick={() => (task ? revealTask(task) : item.href ? openExternal(item.href) : undefined)}>
      <StatusIcon s="done" />
      <span className="flight-tx">
        <span className="flight-t">{item.title}</span>
        {item.subtitle ? <span className="flight-w">{item.subtitle}</span> : null}
      </span>
      {meta ? <span className="flight-prog">{meta}</span> : null}
    </button>
  );
}

/** Done this week: tasks finished and agents' issues closed as done, by day over last week. */
function ShippedTile({ data }: { data: HomeData }): ReactElement {
  const t = useT(), { shipped: s, clock, week, shippedDays, now } = data;
  const day = formatDate(fromKey(clock.today), { weekday: 'short' });
  return (
    <Tile cls="ship" title={t('home.ship.title')} onOpen={() => openList('shipped')} foot={s.count > TILE_ROWS ? <More label={t('home.wait.more', { count: s.count - TILE_ROWS })} onClick={() => openList('shipped')} /> : null}>
      <div className="home-top sb">
        <Big n={s.count} unit={t('home.ship.unit', { count: s.count })} sub={s.count || s.diff ? t('home.ship.sub', { diff: (s.diff > 0 ? '+' : '') + s.diff, day }) : t('home.ship.none')} />
        <WeekBars week={s.week} last={s.lastWeek} today={weekdayOf(clock.today)} days={week} items={shippedDays} zone={clock.zone} />
      </div>
      {s.recent.length ? <div className="home-rows">{s.recent.slice(0, TILE_ROWS).map((x) => <DoneRow key={x.key} item={x} meta={flightElapsed(x.at, now)} />)}</div> : null}
    </Tile>
  );
}

/** The cycle's small ring: completed as a share of scope, in green. */
function CycleRing({ pct }: { pct: number }): ReactElement {
  const r = 7, c = 2 * Math.PI * r;
  return (
    <svg className="home-cy-ring" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r={r} fill="none" stroke="var(--muted)" strokeWidth="3" />
      {pct ? <circle cx="10" cy="10" r={r} fill="none" stroke="var(--green)" strokeWidth="3" strokeDasharray={`${((c * pct) / 100).toFixed(2)} ${c.toFixed(2)}`} transform="rotate(-90 10 10)" /> : null}
    </svg>
  );
}

/** Scope, Started and Completed: each a trigger for a card of its tasks, and on the tile a way into the full list. */
function CycleStats({ c, m, cards, onOpen }: { c: Cycle; m: Model; cards: HomeCards; onOpen?: () => void }): ReactElement {
  const t = useT();
  const stat = (cls: string, label: string, tasks: Task[], pct?: number) => (
    <Fragment key={cls}>
      <button type="button" className="home-cy-s home-hit" {...cards.trigger(`cy:${cls}`)} onClick={onOpen}>
        <span className="home-cy-k"><i className={cls} />{label}</span>
        <span className="home-cy-v">{tasks.length}{pct !== undefined ? <em>{pct}%</em> : null}</span>
      </button>
      {cards.card(`cy:${cls}`, label, () => <TasksCard title={label} tasks={tasks} m={m} cards={cards} />)}
    </Fragment>
  );
  return (
    <div className="home-cy-stats">
      {stat('sc', t('home.cycle.scope'), c.scope)}
      {stat('st', t('home.cycle.started'), c.started, c.startedPct)}
      {stat('comp', t('home.cycle.completed'), [...c.completed].reverse(), c.pct)}
    </div>
  );
}

/** The burn-up: scope (dotted ahead of today), started and completed areas, an ideal line and a marker on today. Each
 * day up to today is a trigger for a card of that day's numbers and tasks; the day it shows gets a marker and dots. */
function Burnup({ c, h, m, cards }: { c: Cycle; h: number; m: Model; cards: HomeCards }): ReactElement {
  const t = useT(), W = 280, p = burnupPaths(c, W, h);
  const pos = (pt: [number, number]) => ({ left: `${((pt[0] / W) * 100).toFixed(2)}%`, top: `${((pt[1] / h) * 100).toFixed(2)}%` });
  const shown = cards.open?.startsWith('day:') ? Number(cards.open.slice(4)) : null, at = shown === null ? null : p.at[shown];
  const span = 100 / (c.days.length - 1);
  return (
    <div className="home-cy-chart">
      <div className="home-cy-plot">
        <svg viewBox={`0 0 ${W} ${h}`} preserveAspectRatio="none" style={{ height: h }} role="img" aria-label={t('home.cycle.chart')}>
          {p.grid.map((y) => <line key={y} x1="0" x2={W} y1={y} y2={y} className="home-cy-grid" />)}
          <line x1={p.ideal[0]} y1={p.ideal[1]} x2={p.ideal[2]} y2={p.ideal[3]} className="home-cy-ideal" />
          <path d={p.startedArea} className="home-cy-st" />
          <path d={p.started} className="home-cy-st-l" />
          <path d={p.completedArea} className="home-cy-comp" />
          <path d={p.completed} className="home-cy-comp-l" />
          <path d={p.scope} className="home-cy-sc" />
          <path d={p.scopeAhead} className="home-cy-sc ahead" />
          <line x1={p.now} x2={p.now} y1="0" y2={h} className="home-cy-now" />
          {at && shown !== c.todayAt ? <line x1={at.x} x2={at.x} y1="0" y2={h} className="home-cy-now" /> : null}
        </svg>
        {p.dots ? (['scope', 'started', 'completed'] as const).map((k) => <i key={k} className={`home-cy-dot ${k}`} style={pos(p.dots![k])} />) : null}
        {at && shown !== c.todayAt ? (['scope', 'started', 'completed'] as const).map((k) => <i key={`h${k}`} className={`home-cy-dot ${k}`} style={pos([at.x, at[k]])} />) : null}
        <div className="home-cy-hits">
          {p.at.map((pt, i) => {
            if (!pt) return null;
            const x = (pt.x / W) * 100, l = Math.max(0, x - span / 2), r = Math.min(100, x + span / 2), s = c.series[i]!, day = weekdayMonthDay(fromKey(c.days[i]!));
            return (
              <Fragment key={c.days[i]}>
                <button type="button" className="home-cy-day" style={{ left: `${l.toFixed(2)}%`, width: `${(r - l).toFixed(2)}%` }} aria-label={t('home.cycle.dayLabel', { day, scope: s.scope, started: s.started - s.completed, completed: s.completed })} {...cards.trigger(`day:${i}`)} />
                {cards.card(`day:${i}`, day, () => <DayCard c={c} i={i} m={m} cards={cards} />)}
              </Fragment>
            );
          })}
        </div>
      </div>
      <div className="home-cy-days">{c.days.map((d, i) => <span key={d} className={i === c.todayAt ? 'on' : undefined}>{dayLetter(d)}</span>)}</div>
    </div>
  );
}

function CycleTile({ data }: { data: HomeData }): ReactElement {
  const t = useT(), c = data.cycle, cards = useHomeCards();
  return (
    <Tile cls="cycle" title={t('home.cycle.title')} meta={weekRange(c.days)} onOpen={() => openList('cycle')}>
      <div className="home-cy-top">
        <CycleRing pct={c.pct} />
        <span className="home-num">{c.pct}%</span>
        <span className="home-unit">{t('home.cycle.done')}</span>
        <span className="home-sp" />
        <span className="flight-w">{t('home.cycle.left', { count: c.left })}</span>
      </div>
      <CycleStats c={c} m={data.m} cards={cards} onOpen={() => openList('cycle')} />
      <Burnup c={c} h={96} m={data.m} cards={cards} />
    </Tile>
  );
}

/* ---------- the full lists ---------- */

function Group({ icon, name, children, count }: { icon: ReactNode; name: string; count: number; children: ReactNode }): ReactElement | null {
  if (!count) return null;
  return (
    <section className="flight-group" aria-label={name}>
      <div className="flight-gh">
        {icon}
        <span className="flight-gname">{name}</span>
        <span className="flight-gn">{count}</span>
      </div>
      {children}
    </section>
  );
}

/** A task's day for a list row: Overdue, or its weekday. */
const dayMeta = (m: Model, x: Task, clock: HomeClock): string => {
  const d = taskDate(m, x);
  if (!d) return '';
  return d < clock.today ? tr('home.due.overdue') : formatDate(fromKey(d), { weekday: 'short' });
};

const doneDay = (x: Task, clock: HomeClock): string => (x.completedAt ? formatDate(x.completedAt, { weekday: 'short', timeZone: clock.zone }) : '');

function HomeList({ open, data }: { open: HomeOpen; data: HomeData }): ReactElement {
  const t = useT(), { m, clock, due, groups, cycle, waiting, shipped, now, week, shippedDays } = data, cards = useHomeCards();
  const title = open === 'today' || open === 'tomorrow' ? t('home.due.title') : open === 'waiting' ? t('home.wait.title') : open === 'shipped' ? t('home.ship.title') : t('home.cycle.title');
  const meta = open === 'cycle' ? `${weekRange(cycle.days)} · ${t('home.cycle.left', { count: cycle.left })}` : open === 'today' || open === 'tomorrow' ? weekdayMonthDay(fromKey(clock.today)) : '';
  const doneToday = useMemo(() => {
    const from = dayStart(clock.today, clock.zone), to = dayStart(addKey(clock.today, 1), clock.zone);
    return homeTasks(m).filter((x) => !x.autoClosed && x.status === 'done' && (x.completedAt ?? 0) >= from && (x.completedAt ?? 0) < to);
  }, [m, clock]);
  return (
    <div className="flight home-open">
      <div className="flight-head home-open-head">
        <button type="button" className="home-back" onClick={() => setUI({ homeOpen: null })} aria-label={t('home.back')}>
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M6.5 2 3.5 5l3 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
          {t('home.title')}
        </button>
        <span className="flight-title">{title}</span>
        <span className="home-sp" />
        {meta ? <span className="flight-n">{meta}</span> : null}
      </div>
      <div className="flight-list home-list">
        {open === 'today' ? (
          <>
            <Group icon={<StatusIcon s="todo" />} name={t('home.due.today')} count={due.left.length}>{due.left.map((x) => <TaskRow key={x._id} task={x} meta={dueMeta(m, x)} />)}</Group>
            {groups.map((g) => <Group key={g.key} icon={<StatusIcon s="todo" />} name={g.name} count={g.rows.length}>{g.rows.map((r) => <GroupRow key={r.task._id} group={g} row={r} />)}</Group>)}
            <Group icon={<StatusIcon s="done" />} name={t('home.cycle.completed')} count={doneToday.length}>{doneToday.map((x) => <TaskRow key={x._id} task={x} done />)}</Group>
            <Group icon={<StatusIcon s="todo" />} name={t('home.due.tomorrowTitle')} count={due.tomorrow.length}>{due.tomorrow.map((x) => <TaskRow key={x._id} task={x} meta={dueMeta(m, x)} />)}</Group>
            {!due.left.length && !groups.length && !doneToday.length && !due.tomorrow.length ? <div className="flight-empty">{t('home.due.none')}</div> : null}
          </>
        ) : open === 'tomorrow' ? (
          due.tomorrow.length ? <Group icon={<StatusIcon s="todo" />} name={t('home.due.tomorrowTitle')} count={due.tomorrow.length}>{due.tomorrow.map((x) => <TaskRow key={x._id} task={x} meta={dueMeta(m, x)} />)}</Group> : <div className="flight-empty">{t('home.due.nothingTomorrow')}</div>
        ) : open === 'waiting' ? (
          waiting.length ? <div className="home-rows wide">{waiting.map((x) => <WaitRow key={x.key} item={x} now={now} cards={cards} />)}</div> : <div className="flight-empty">{t('home.wait.none')}</div>
        ) : open === 'shipped' ? (
          <>
            <div className="home-big-wrap">
              <Big n={shipped.count} unit={t('home.ship.unit', { count: shipped.count })} sub={t('home.ship.source')} />
              <WeekBars week={shipped.week} last={shipped.lastWeek} today={weekdayOf(clock.today)} days={week} items={shippedDays} zone={clock.zone} tall />
            </div>
            {shipped.recent.length ? (
              <div className="home-rows wide">{shipped.recent.map((x) => <DoneRow key={x.key} item={x} meta={formatDate(x.at, { weekday: 'short', timeZone: clock.zone })} />)}</div>
            ) : <div className="flight-empty">{t('home.ship.none')}</div>}
          </>
        ) : (
          <>
            <div className="home-big-wrap cycle">
              <div className="home-cy-top">
                <CycleRing pct={cycle.pct} />
                <span className="home-num">{cycle.pct}%</span>
                <span className="home-unit">{t('home.cycle.done')}</span>
              </div>
              <CycleStats c={cycle} m={m} cards={cards} />
              <Burnup c={cycle} h={150} m={m} cards={cards} />
            </div>
            <Group icon={<StatusIcon s="progress" />} name={t('home.cycle.started')} count={cycle.started.length}>{cycle.started.map((x) => <TaskRow key={x._id} task={x} meta={dayMeta(m, x, clock)} />)}</Group>
            <Group icon={<StatusIcon s="todo" />} name={t('home.cycle.notStarted')} count={cycle.notStarted.length}>{cycle.notStarted.map((x) => <TaskRow key={x._id} task={x} meta={dayMeta(m, x, clock)} />)}</Group>
            <Group icon={<StatusIcon s="done" />} name={t('home.cycle.completed')} count={cycle.completed.length}>{cycle.completed.map((x) => <TaskRow key={x._id} task={x} meta={doneDay(x, clock)} done />)}</Group>
            {!cycle.scope.length ? <div className="flight-empty">{t('home.cycle.empty')}</div> : null}
          </>
        )}
      </div>
    </div>
  );
}

/* ---------- the hover cards ---------- */

/** A card's head: what it lists, and how many when that helps. */
function CardHead({ title, n }: { title: string; n?: string | number }): ReactElement {
  return (
    <div className="home-card-h">
      <span className="flight-tip-t">{title}</span>
      {n !== undefined ? <span className="flight-n">{n}</span> : null}
    </div>
  );
}

/** "+N more": the full list the card is a peek into. */
function CardMore({ n, cards, onOpen }: { n: number; cards: HomeCards; onOpen: () => void }): ReactElement | null {
  const t = useT();
  if (!n) return null;
  return (
    <button
      type="button"
      className="home-more home-card-more"
      onClick={() => {
        cards.close();
        onOpen();
      }}
    >
      {t('home.card.more', { count: n })}
    </button>
  );
}

/** A task in a card: its status, its title, and under it its project and status; a click opens it. */
function CardTask({ task, m, cards }: { task: Task; m: Model; cards: HomeCards }): ReactElement {
  const project = m.project(task.project)?.name, status = tr(STATUS_KEY[task.status]);
  return (
    <button
      type="button"
      className="flight-row two home-row"
      data-task={task._id}
      onClick={() => {
        cards.close();
        revealTask(task);
      }}
    >
      <StatusIcon s={task.status} />
      <span className="flight-tx">
        <span className="flight-t">{task.title}</span>
        <span className="flight-w">{project ? tr('home.card.taskSub', { project, status }) : status}</span>
      </span>
    </button>
  );
}

/** Each held id's task as it is now. */
const liveTasks = (m: Model, ids: string[]): Task[] => ids.map((id) => m.task(id)).filter((x): x is Task => !!x);

/** Scope, Started or Completed: its tasks, at most CARD_ROWS of them. */
function TasksCard({ title, tasks, m, cards }: { title: string; tasks: Task[]; m: Model; cards: HomeCards }): ReactElement {
  const t = useT(), held = liveTasks(m, useHeld(tasks.map((x) => x._id))), { shown, more } = capRows(held);
  return (
    <>
      <CardHead title={title} n={tasks.length} />
      {shown.length ? <div className="home-rows home-card-rows">{shown.map((x) => <CardTask key={x._id} task={x} m={m} cards={cards} />)}</div> : <p className="flight-tip-w">{t('home.card.none')}</p>}
      <CardMore n={more} cards={cards} onOpen={() => openList('cycle')} />
    </>
  );
}

/** A day on the burn-up: its numbers at that day's end, then the tasks started and finished on it. */
function DayCard({ c, i, m, cards }: { c: Cycle; i: number; m: Model; cards: HomeCards }): ReactElement {
  const t = useT(), s = c.series[i]!;
  const keys = useHeld([...(c.startedOn[i] ?? []).map((x) => `st:${x._id}`), ...(c.completedOn[i] ?? []).map((x) => `comp:${x._id}`)]);
  const rows = keys.flatMap((key) => {
    const x = m.task(key.slice(key.indexOf(':') + 1));
    return x ? [{ x, k: key.slice(0, key.indexOf(':')) }] : [];
  });
  const { shown, more } = capRows(rows);
  const group = (k: string, label: string) => {
    const g = shown.filter((r) => r.k === k);
    if (!g.length) return null;
    return (
      <>
        <div className="home-cy-k home-card-g"><i className={k} />{label}</div>
        <div className="home-rows home-card-rows">{g.map((r) => <CardTask key={r.x._id} task={r.x} m={m} cards={cards} />)}</div>
      </>
    );
  };
  const stat = (cls: string, label: string, n: number) => (
    <span className="home-cy-k">
      <i className={cls} />
      {label}
      <b>{n}</b>
    </span>
  );
  return (
    <>
      <CardHead title={weekdayMonthDay(fromKey(c.days[i]!))} />
      <div className="home-card-stats">
        {stat('sc', t('home.cycle.scope'), s.scope)}
        {stat('st', t('home.cycle.started'), s.started - s.completed)}
        {stat('comp', t('home.cycle.completed'), s.completed)}
      </div>
      {rows.length ? (
        <>
          {group('st', t('home.cycle.started'))}
          {group('comp', t('home.cycle.completed'))}
        </>
      ) : (
        <p className="flight-tip-w">{t('home.cycle.dayNone')}</p>
      )}
      <CardMore n={more} cards={cards} onOpen={() => openList('cycle')} />
    </>
  );
}

/** A day's bar on Done this week: what was done that day, each row opening its task or page. */
function ShipDayCard({ day, items, last, zone, cards }: { day: string; items: DoneItem[]; last: number; zone?: string; cards: HomeCards }): ReactElement {
  const t = useT(), m = useModel(), keys = useHeld(items.map((x) => x.key));
  const seen = useRef(new Map<string, DoneItem>());
  for (const x of items) seen.current.set(x.key, x);
  const { shown, more } = capRows(keys.flatMap((k) => seen.current.get(k) ?? []));
  return (
    <>
      <CardHead title={weekdayMonthDay(fromKey(day))} n={items.length ? t('home.ship.day', { count: items.length }) : undefined} />
      {shown.length ? (
        <div className="home-rows home-card-rows">
          {shown.map((x) => (
            <button
              type="button"
              key={x.key}
              className={`flight-row home-row${x.subtitle ? ' two' : ''}`}
              data-task={x.task && m.task(x.task) ? x.task : undefined}
              onClick={() => {
                cards.close();
                const task = x.task ? getModel().tasks.find((y) => y._id === x.task) : undefined;
                if (task) revealTask(task);
                else if (x.href && /^https?:/.test(x.href)) openExternal(x.href);
              }}
            >
              <StatusIcon s={(x.task && m.task(x.task)?.status) || 'done'} />
              <span className="flight-tx">
                <span className="flight-t">{x.title}</span>
                {x.subtitle ? <span className="flight-w">{x.subtitle}</span> : null}
              </span>
              {x.at ? <span className="flight-prog">{formatDate(x.at, { hour: 'numeric', minute: '2-digit', timeZone: zone, ...hourOpt() })}</span> : null}
            </button>
          ))}
        </div>
      ) : (
        <p className="flight-tip-w">{t('home.ship.dayNone')}</p>
      )}
      <CardMore n={more} cards={cards} onOpen={() => openList('shipped')} />
      <p className="flight-tip-w">{t('home.ship.lastWeekDay', { count: last })}</p>
    </>
  );
}

/** An ask on Waiting on you: the whole ask, who asked and on which thread, how long it has waited, and Open. */
function WaitCard({ item, now, cards }: { item: WaitingItem; now: number; cards: HomeCards }): ReactElement {
  const t = useT(), c = waitingCard(item);
  return (
    <>
      <div className="flight-tip-t home-card-ask">{c.title}</div>
      {item.context ? <p className="flight-tip-w">{item.context}</p> : null}
      <div className="flight-tip-f">
        <WaitFace item={item} />
        <span className="flight-who" title={c.subtitle}>{c.subtitle}</span>
        <i aria-hidden="true">·</i>
        <span className="flight-el">{flightElapsed(item.at, now)}</span>
        <button
          type="button"
          className="flight-card-keys"
          onClick={() => {
            cards.close();
            openWaiting(item);
          }}
        >
          {t('home.wait.open')}
        </button>
      </div>
    </>
  );
}
