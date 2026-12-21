// The calendar, ported from renderCal(), blocksHtml() and blockHtml().
import { liveQuery } from './splitBridge';
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { anytimeSubtasks, anytimeTasks, blockTasks, FULL_RANGE_MIN, rangeTitle, viewTitles, weekSpan } from '../../shared/calendar';
import { locale } from '../../shared/i18n';
import type { DayEvent, ExternalEvent } from '../../shared/integrations';
import { byStartThenLongest, layoutTogether, type Placed } from '../../shared/layout';
import { capitalize, dkey, dow, hm, hourLabel, isoWeek, longWeekdayMonthDay, monthYear, nowMin, blockTime, todayKey, weekdayName } from '../../shared/time';
import type { Session } from '../../shared/types';
import { goToday, HOUR, openQuick, setCalView, setWeekDays, shiftView, visDays } from './actions';
import { TryAgain, useLoadState } from './Connection';
import { useModel } from './data';
import { onGridDoubleClick, onGridPointerDown, startTaskDrag } from './drag';
import { CalendarCard } from './CalendarCard';
import { ExternalAllDay, ExternalEvents } from './ExternalEvents';
import { I } from './icons';
import { eventsForDay, useCalendarEvents, useIntegrations } from './integrationsData';
import { openSubtask } from './TaskSubtasks';
import { MonthView } from './MonthView';
import { TitleText } from './TitleText';
import { openSettings, setUI, useUI, type Ghost } from './store';
import { useT } from '../../shared/i18n/react';
import type { Key } from '../../shared/i18n';

/** A session on the grid. `held` draws the faded copy left at its old place while the session itself is dragged or resized. */
function Block({ b, p, held = false }: { b: Session; p: Placed<Session>; held?: boolean }) {
  const ui = useUI(), m = useModel();
  const tr = useT();
  const c = m.sessionColor(b), ts = m.tasksIn(b), isSolo = m.solo(b);
  const top = (b.start / 60) * HOUR + 1, h = Math.max(16, ((b.end - b.start) / 60) * HOUR - 2), short = h < 34;
  const sel = !held && ui.sel?.kind === 'block' && ui.sel.id === b._id, lift = !held && ui.lift === b._id;
  const allDone = ts.length > 0 && ts.every((t) => t.status === 'done');
  const soloOver = isSolo && m.overdue(ts[0]);
  const name = m.sessionName(b);
  const listed = short || isSolo ? [] : blockTasks(name, ts);
  const cls = ['blk', allDone ? 'done' : '', soloOver ? 'over' : '', sel ? 'sel' : '', lift ? 'lift' : '', held ? 'held' : '', ui.dropBlock === b._id ? 'drop' : '', p.casc ? 'casc' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div
      className={cls}
      {...(held ? { 'aria-hidden': true } : { 'data-block': b._id, 'data-s': b.start, 'data-e': b.end, tabIndex: 0 })}
      onFocus={(e) => {
        if (!held && e.target === e.currentTarget && document.documentElement.dataset.input === 'key' && !sel) setUI({ sel: { kind: 'block', id: b._id } });
      }}
      style={{ '--c': c, top, height: h, left: p.left, width: p.width, zIndex: sel || lift ? 8 : 2 + p.depth } as CSSProperties}
    >
      <div className="bt">
        <span>{name}</span>
        <span className="bi">
          {soloOver ? (
            <i className="od" title={tr('calendar.overdue')}>
              {I.clock}
            </i>
          ) : null}
          {blockTime(b.start)}
        </span>
      </div>
      {listed.length ? (
        <div className="bq">
          {listed.map((t) => (
            <span key={t._id} className={`${t.status === 'done' ? 'done' : ''} ${m.overdue(t) ? 'over' : ''}`}><TitleText title={t.title} /></span>
          ))}
        </div>
      ) : null}
      {b.end - b.start >= FULL_RANGE_MIN ? (
        <div className="bm end">
          {blockTime(b.start)} – {blockTime(b.end)}
        </div>
      ) : null}
      {held ? null : (
        <>
          <div className="rs top" data-rs={b._id} data-edge="start" />
          <div className="rs" data-rs={b._id} data-edge="end" />
        </>
      )}
    </div>
  );
}

function GhostBlock({ g }: { g: Ghost }) {
  const top = (g.start / 60) * HOUR + 1, h = Math.max(16, ((g.end - g.start) / 60) * HOUR - 2), short = h < 34;
  return (
    <div className="blk new" style={{ '--c': g.c, top, height: h, left: 2, width: 'calc(100% - 6px)', zIndex: 9, pointerEvents: 'none' } as CSSProperties}>
      <div className="bt">
        <span>{g.label}</span>
        {short ? <span className="bm">{blockTime(g.start)}</span> : null}
      </div>
      {short ? null : (
        <div className="bm">
          {blockTime(g.start)} – {blockTime(g.end)}
        </div>
      )}
    </div>
  );
}

type Item = { start: number; end: number } & ({ s: Session } | { x: DayEvent });

/**
 * One day's sessions and Google events, laid out together so overlapping ones sit side by side. The layout comes from where
 * things are saved, so it holds still while you drag or resize: the block you hold is drawn on top at its new time, keeping the
 * place it had in its column, a faded copy marks where it was, and the columns change once, when it's dropped.
 */
function DayItems({ day, external }: { day: string; external: readonly ExternalEvent[] }) {
  const ui = useUI(), m = useModel();
  const mv = ui.moving;
  const placed = useMemo(() => {
    const items: Item[] = [
      ...m.calendarSessions.filter((s) => s.day === day).map((s) => ({ start: s.start, end: s.end, s })),
      ...eventsForDay(external, day).map((x) => ({ start: x.start, end: x.end, x })),
    ].sort(byStartThenLongest);
    return layoutTogether(items, (it) => 'x' in it);
  }, [m, external, day]);
  const events = useMemo(() => placed.flatMap(({ b, ...p }) => ('x' in b ? [{ ...p, b: b.x }] : [])), [placed]);
  const lifted = mv && mv.day === day ? m.session(mv.id) : undefined;
  return (
    <>
      <ExternalEvents day={day} hour={HOUR} events={external} placed={events} />
      {placed.map(({ b, ...p }) => ('s' in b ? <Block key={b.s._id} b={b.s} p={{ ...p, b: b.s }} held={mv?.id === b.s._id} /> : null))}
      {lifted && mv ? <Block key={`${lifted._id}:moving`} b={{ ...lifted, day, start: mv.start, end: mv.end }} p={{ b: lifted, depth: 0, casc: false, i: 0, n: 1, span: 1, left: mv.left, width: mv.width }} /> : null}
      {ui.ghost && ui.ghost.day === day ? <GhostBlock g={ui.ghost} /> : null}
    </>
  );
}

/** Where the grid is scrolled to, kept while you're on Tasks so coming back lands in the same place. */
let gridScroll: number | null = null;

/** The header's Connect Google Calendar chip, once dismissed, stays away on this Mac. */
const CHIP_KEY = 'yoji.calendarChip';

/** Where each day's placeholder blocks sit while the week loads, in hours: start and length. */
const SKELETON: [number, number][] = [[9.5, 1], [13, 0.75], [10.5, 1.5]];

const VIEW_LABEL: Record<'day' | 'week' | 'month', Key> = { day: 'calendar.view.day', week: 'calendar.view.week', month: 'calendar.view.month' };
const OFFLINE: Record<'day' | 'week' | 'month', Key> = { day: 'calendar.offline.day', week: 'calendar.offline.week', month: 'calendar.offline.month' };

export function CalendarView({ loading = false }: { loading?: boolean }): ReactElement {
  const ui = useUI(), m = useModel(), shown = useLoadState(!loading);
  const tr = useT();
  const integrations = useIntegrations();
  const [chipHidden, setChipHidden] = useState(() => localStorage.getItem(CHIP_KEY) === 'hidden');
  const chip = integrations.ready && !chipHidden && shown !== 'offline' && !integrations.connections.some((c) => c.provider === 'google');
  const days = visDays(ui), tk = todayKey(), first = days[0], last = days[days.length - 1];
  const title =
    ui.calView === 'month'
      ? capitalize(monthYear(new Date(ui.anchor)))
      : ui.calView === 'day'
      ? capitalize(longWeekdayMonthDay(first))
      : rangeTitle(first, last);
  const lang = locale(), titles = useMemo(() => viewTitles(ui.calView), [ui.calView, lang]);
  const we = (d: Date) => ui.calView === 'week' && dow(d) >= 5;
  const nm = nowMin(), showNow = days.some((d) => dkey(d) === tk), ny = (nm / 60) * HOUR;
  const external = useCalendarEvents(dkey(first), dkey(last)).events;

  const calRef = useRef<HTMLDivElement>(null), viewRef = useRef<HTMLElement>(null);
  const [, setSpan] = useState(7);
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const fit = () => {
      if (!view.clientWidth) return;
      const sc = view.querySelector<HTMLElement>('.scroll'), gutter = sc ? sc.offsetWidth - sc.clientWidth : 0;
      const n = weekSpan(view.clientWidth - (parseFloat(getComputedStyle(view).getPropertyValue('--gut')) || 58) - gutter);
      setWeekDays(n);
      setSpan(n);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(view);
    fit();
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const cal = calRef.current, sc = cal?.querySelector<HTMLElement>('.scroll');
    if (!cal || !sc) return;
    const fit = () => cal.style.setProperty('--sbw', `${sc.offsetWidth - sc.clientWidth}px`);
    const ro = new ResizeObserver(fit);
    ro.observe(sc);
    fit();
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    const el = liveQuery('.scroll');
    if (el) el.scrollTop = gridScroll ?? Math.max(0, Math.min(7.5, nowMin() / 60 - 2.6) * HOUR);
  }, []);

  return (
    <section className="view calv" ref={viewRef}>
      <CalendarCard root={viewRef} external={external} />
      <div className="vh">
        <span className="vt steady">
          <span>{title}</span>
          {titles.map((t) => <span key={t} className="ghost" aria-hidden="true">{t}</span>)}
        </span>
        {ui.calView === 'month' ? null : (
          <span className="wkn steady">
            <span>{tr('calendar.weekNumber', { n: isoWeek(first) })}</span>
            <span className="ghost" aria-hidden="true">{tr('calendar.weekNumber', { n: 53 })}</span>
          </span>
        )}
        <div className="navarrows">
          <button className="btn icon ghost" title={`${tr('calendar.previous')}  ←`} onClick={() => shiftView(-1)}>
            {I.left}
          </button>
          <button className="btn icon ghost" title={`${tr('calendar.next')}  →`} onClick={() => shiftView(1)}>
            {I.right}
          </button>
        </div>
        <span className="sp" />
        {chip ? (
          <span className="cal-chip">
            <button className="go" onClick={() => openSettings('integrations')}>
              {I.cal}{tr('calendar.connectGoogle')}
            </button>
            <button
              className="x"
              aria-label={tr('calendar.hide')}
              title={tr('calendar.hide')}
              onClick={() => {
                localStorage.setItem(CHIP_KEY, 'hidden');
                setChipHidden(true);
              }}
            >
              {I.x}
            </button>
          </span>
        ) : null}
        <button className="btn ghost" onClick={goToday}>
          {tr('time.today')}
        </button>
        <div className="seg">
          {(['day', 'week', 'month'] as const).map((v) => (
            <button key={v} className={ui.calView === v ? 'on' : ''} onClick={() => setCalView(v)}>
              {tr(VIEW_LABEL[v])}
            </button>
          ))}
        </div>
      </div>
      {shown === 'offline' ? (
        <div className="offbar" role="status">
          <i aria-hidden="true" />
          {tr(OFFLINE[ui.calView])}
          <TryAgain />
        </div>
      ) : null}
      {ui.calView === 'month' ? <MonthView days={days} month={new Date(ui.anchor).getMonth()} external={external} /> : <div className="calwrap" aria-busy={shown === 'loading' || undefined}>
        <div className="cal" ref={calRef} style={{ '--days': days.map((d) => (we(d) ? 'minmax(var(--we-min,104px),var(--we-fr,.55fr))' : 'minmax(0,1fr)')).join(' ') } as CSSProperties}>
          <div className="dhead">
            <div className="gut">
              <button className="newbtn" title={`${tr('calendar.newTask')}  N`} onClick={() => openQuick()}>
                {I.plus}{tr('calendar.new')}
              </button>
            </div>
            {days.map((d) => (
              <div key={dkey(d)} className={`dh ${dkey(d) === tk ? 'today' : ''} ${we(d) ? 'we' : ''}`}>
                <span>{weekdayName(d)}</span>
                <span className="num">{d.getDate()}</span>
              </div>
            ))}
          </div>
          <div className="adrow">
            <div className="gut">{tr('calendar.allDayGutter')}</div>
            {days.map((d) => {
              const k = dkey(d);
              const items = anytimeTasks(m, k);
              return (
                <div key={k} className={`ad ${we(d) ? 'we' : ''} ${ui.dropDay === k ? 'drop' : ''}`} data-day={k}>
                  <ExternalAllDay day={k} events={external} />
                  {items.map((t) => {
                    const over = m.overdue(t);
                    return (
                      <div
                        key={t._id}
                        className={`adc ${t.status === 'done' ? 'done' : ''} ${over ? 'over' : ''} ${ui.sel?.kind === 'task' && ui.sel.id === t._id ? 'sel' : ''}`}
                        data-task={t._id}
                        style={{ '--c': m.tcolor(t) } as CSSProperties}
                        onPointerDown={(e) => startTaskDrag(e, t._id)}
                        onDoubleClick={() => setUI({ detail: t._id })}
                      >
                        <span><TitleText title={t.title} /></span>
                        {over ? (
                          <i className="od" title={tr('calendar.overdue')}>
                            {I.clock}
                          </i>
                        ) : null}
                      </div>
                    );
                  })}
                  {anytimeSubtasks(m, k).map(({ task, item, index }) => (
                    <div
                      key={`${task._id}:${index}`}
                      className={`adc subtask ${item.done ? 'done' : ''}`}
                      style={{ '--c': m.tcolor(task) } as CSSProperties}
                      title={`${item.text} · ${task.title}`}
                      onClick={() => openSubtask(task._id, index)}
                    >
                      <span>{item.text}</span>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
          <div className="scroll" onScroll={(e) => (gridScroll = e.currentTarget.scrollTop)} onPointerDown={onGridPointerDown} onDoubleClick={onGridDoubleClick}>
            <div className="grid">
              <div className="hrs">
                {Array.from({ length: 23 }, (_, i) => i + 1).map((h) =>
                  Math.abs(h * 60 - nm) < 18 && showNow ? null : (
                    <span key={h} style={{ top: h * HOUR }}>
                      {hourLabel(h)}
                    </span>
                  ),
                )}
                {showNow ? (
                  <span className="nowt" style={{ top: ny }}>
                    {hm(nm, true)}
                  </span>
                ) : null}
              </div>
              {days.map((d, i) => {
                const k = dkey(d);
                return (
                  <div key={k} className={`col ${k === tk ? 'today' : ''} ${we(d) ? 'we weekend' : ''}`} data-day={k}>
                    {shown === 'loading'
                      ? SKELETON.filter((_, j) => (i + j) % 2 === 0)
                          .slice(0, i % 3 === 2 ? 1 : 2)
                          .map(([start, hours]) => <div key={start} className="cal-sk" style={{ top: start * HOUR, height: hours * HOUR - 4 }} />)
                      : null}
                    <DayItems day={k} external={external} />
                    {k === tk ? <div className="nowl" style={{ top: ny }} /> : null}
                  </div>
                );
              })}
              {showNow && ui.calView === 'week' ? <div className="nowall" style={{ top: ny, left: 'var(--gut)' }} /> : null}
            </div>
          </div>
        </div>
      </div>}
    </section>
  );
}
