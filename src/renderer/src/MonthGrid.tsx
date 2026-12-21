// The month calendar under a date picker's rows, shared by every date picker (the palette, a property's card, a
// right-click Date card, the new task modal, a session's date): a month label with previous and next, a weekday header
// and always six weeks of days, so the picker's height never changes as the month does.
import { useEffect, useState, type ReactElement } from 'react';
import { addDays, capitalize, dkey, fromKey, longDate, monthYearParts, todayKey, weekCol, weekDays } from '../../shared/time';
import { I } from './icons';
import { useT } from '../../shared/i18n/react';
import type { MenuSpec } from './store';

export type DateCalendar = NonNullable<MenuSpec['calendar']>;

/** The first of the month holding day `k`. */
export const firstOf = (k: string): string => `${k.slice(0, 8)}01`;

/** The same day `n` months on, or that month's last day when it is shorter (Jan 31 then Feb 28). */
export function monthShift(k: string, n: number): string {
  const d = fromKey(k), last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
  return dkey(new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last)));
}

/** The 42 days the grid shows for the month holding `month`: from the start of the week of its first day. */
export function gridDays(month: string): string[] {
  const first = fromKey(firstOf(month)), start = addDays(first, -weekCol(first));
  return Array.from({ length: 42 }, (_, i) => dkey(addDays(start, i)));
}

/** Where a key moves the lit day `at`: the next day to light, 'back' to hand the keyboard to the options (the arrow up
 * from the first week of its month, or with `sideways`, the arrow left from the first column), or null when the key
 * isn't the grid's. */
export function gridStep(key: string, at: string, sideways = false): string | 'back' | null {
  const d = fromKey(at);
  switch (key) {
    case 'ArrowLeft':
      return sideways && weekCol(d) === 0 ? 'back' : dkey(addDays(d, -1));
    case 'ArrowRight':
      return dkey(addDays(d, 1));
    case 'ArrowUp':
      return gridDays(at).indexOf(at) < 7 ? 'back' : dkey(addDays(d, -7));
    case 'ArrowDown':
      return dkey(addDays(d, 7));
    case 'Home':
      return dkey(addDays(d, -weekCol(d)));
    case 'End':
      return dkey(addDays(d, 6 - weekCol(d)));
    case 'PageUp':
    case '[':
      return monthShift(at, -1);
    case 'PageDown':
    case ']':
      return monthShift(at, 1);
  }
  return null;
}

/** The day the keyboard lands on coming into the grid: the picked (or typed) day, else today, when the shown month
 * holds it, else the month's first. */
export const entryDay = (month: string, sel: string | null, today: string): string => (sel && firstOf(sel) === month ? sel : firstOf(today) === month ? today : month);

interface GridProps {
  /** The month shown, as its first day. */
  month: string;
  /** Larger cells, for the wide palette. */
  big?: boolean;
  /** The day the keyboard is on, if the keyboard is in the grid. */
  at: string | null;
  /** The picked day, or the typed day it previews. */
  sel: string | null;
  onMonth: (month: string) => void;
  onPick: (day: string) => void;
  /** The pointer really moved inside the calendar: over a day, over the month header (null), or elsewhere (undefined). */
  onHover?: (day: string | null | undefined) => void;
}

/** A pointer event that really moved the pointer, not one the browser sends when the page changes under a still pointer. */
export const moved = (e: { movementX?: number; movementY?: number }): boolean => !!(e.movementX || e.movementY);

/** What the pointer is over in a calendar: a day, the month header (null), or neither (undefined). */
export function hoverTarget(target: EventTarget | null): string | null | undefined {
  const el = target as HTMLElement | null;
  if (typeof el?.closest !== 'function') return undefined;
  const day = el.closest<HTMLElement>('[data-day]');
  if (day) return day.dataset.day;
  return el.closest('.mcal-head') ? null : undefined;
}

export function MonthGrid({ month, big, at, sel, onMonth, onPick, onHover }: GridProps): ReactElement {
  const t = useT();
  const today = todayKey(), m = fromKey(month).getMonth();
  return (
    <div className={`mcal ${big ? 'big' : ''}`} onMouseDown={(e) => e.preventDefault()} onMouseMove={onHover && ((e) => moved(e) && onHover(hoverTarget(e.target)))}>
      <div className="mcal-head">
        <b>{monthYearParts(fromKey(month)).map((p, i) => (p.type === 'year' ? <span key={i}>{p.value}</span> : i ? p.value : capitalize(p.value)))}</b>
        <button type="button" tabIndex={-1} className="ib" aria-label={t('tasks.date.prevMonth')} onClick={() => onMonth(monthShift(month, -1))}>
          {I.left}
        </button>
        <button type="button" tabIndex={-1} className="ib" aria-label={t('tasks.date.nextMonth')} onClick={() => onMonth(monthShift(month, 1))}>
          {I.right}
        </button>
      </div>
      <div className="mcal-grid" role="grid" aria-label={t('tasks.date.choose')}>
        {weekDays().map((d) => (
          <span key={d} className="mcal-dow" aria-hidden="true">
            {d.slice(0, 2)}
          </span>
        ))}
        {gridDays(month).map((k) => (
          <button
            key={k}
            type="button"
            tabIndex={-1}
            role="gridcell"
            aria-label={longDate(k)}
            aria-selected={k === sel}
            data-day={k}
            className={`mcal-day ${fromKey(k).getMonth() !== m ? 'out' : ''} ${k === today ? 'today' : ''} ${k === sel ? 'sel' : ''} ${k === at ? 'on' : ''}`}
            onClick={() => onPick(k)}
          >
            {fromKey(k).getDate()}
          </button>
        ))}
      </div>
    </div>
  );
}

export interface MonthGridState {
  /** The calendar has the highlight (the pointer or the keyboard is in it), so the rows show none. */
  on: boolean;
  /** Bring the keyboard into the grid (the arrow down from the last row). */
  enter: () => void;
  /** Hand the highlight back to the rows: the pointer really moved over one. */
  leave: (e: { movementX?: number; movementY?: number }) => void;
  /** A key from the picker's field: true when the grid took it, so the picker does nothing more with it. */
  key: (e: { key: string; shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }) => boolean;
  view: ReactElement | null;
}

const NAV = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

/** A date picker's calendar for its field text `q` (trimmed): it shows the month of the typed day while that reads as a
 * date, else of the day set now. `back` hands the keyboard back to the options; `done` closes the picker before a day
 * is set. With `split` (the wide palette) the month sits beside the options: larger, and the arrow left from its first
 * column goes back to them.
 *
 * Only one pane is lit at a time. The calendar takes the highlight when the keyboard goes in, or when the pointer moves
 * into it (lighting the day under it, or nothing over the month header); the rows get it back when the keyboard leaves
 * or the pointer moves over a row. While the calendar has it with no day lit, Enter does nothing, an arrow lights the
 * day the keyboard would enter on, and 1, 2 and 3 still pick their options. */
export function useMonthGrid(cal: DateCalendar | undefined, q: string, hooks: { back: () => void; done: () => void }, split = false): MonthGridState {
  const typed = cal && q ? cal.typed(q) : null;
  const value = cal?.value() ?? null;
  const sel = typed ?? value;
  const [month, setMonth] = useState(() => firstOf(sel ?? todayKey()));
  const [at, setAt] = useState<string | null>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    setAt(null);
    setOn(false);
    if (typed) setMonth(firstOf(typed));
    else if (!q) setMonth(firstOf(value ?? todayKey()));
  }, [q, typed]);
  if (!cal) return { on: false, enter: () => undefined, leave: () => undefined, key: () => false, view: null };
  const light = (k: string) => {
    setOn(true);
    setAt(k);
    setMonth(firstOf(k));
  };
  const pick = (k: string) => {
    hooks.done();
    cal.pick(k);
  };
  const enter = () => light(entryDay(month, sel, todayKey()));
  const leave = () => {
    setOn(false);
    setAt(null);
  };
  const back = () => {
    leave();
    hooks.back();
  };
  const turn = (n: number) => setMonth(monthShift(month, n));
  return {
    on,
    enter,
    leave: (e) => moved(e) && leave(),
    key: (e) => {
      const k = e.key;
      if (e.metaKey || e.ctrlKey || e.altKey) return false;
      if (k === 'Tab') {
        if (on) back();
        else enter();
        return true;
      }
      if (on && !at) {
        if (k === 'Enter') return true;
        if (NAV.has(k)) enter();
        else if (k === 'PageUp' || k === 'PageDown' || (!q && (k === '[' || k === ']'))) turn(k === 'PageUp' || k === '[' ? -1 : 1);
        else return false;
        return true;
      }
      if (at) {
        if (k === 'Enter') pick(at);
        else {
          const next = gridStep(k, at, split);
          if (!next) return false;
          if (next === 'back') back();
          else light(next);
        }
        return true;
      }
      if (k === 'PageUp' || k === 'PageDown' || (!q && (k === '[' || k === ']'))) turn(k === 'PageUp' || k === '[' ? -1 : 1);
      else return false;
      return true;
    },
    view: (
      <MonthGrid
        month={month}
        big={split}
        at={at}
        sel={sel}
        onMonth={(next) => (setAt(null), setMonth(next))}
        onPick={pick}
        onHover={(day) => {
          setOn(true);
          if (day !== undefined) setAt(day);
        }}
      />
    ),
  };
}
