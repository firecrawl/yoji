// Calendar pointer work, ported from the mockup: drag to create, move or resize a session,
// drag a task from the All day row onto the grid, a session, or a day, and in Month view drag
// a session or Google event to another day. Escape cancels a drag.
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { snap15, snapEdge, snapMove } from '../../shared/calendar';
import { t as tr } from '../../shared/i18n';
import { dayLabel, dayTime, daysBetween, plusDays, range, trunc, tshort } from '../../shared/time';
import { closeBlockPop, draftOpen, HOUR, newBlock, openBlock, touchDraft } from './actions';
import { act, getModel } from './data';
import { moveAllDay, moveEvent, moveEventDays } from './editEvents';
import { findEvent, type ExternalEvent } from './integrationsData';
import { getUI, setUI, toast } from './store';
import { t } from '../../shared/i18n';
import { tNode } from '../../shared/i18n/nodes';

type Base = { x0: number; y0: number; moved?: boolean; cancelled?: boolean };
type Orig = { day: string; start: number; end: number; left: string; width: string };
/** `ext` is set when the block being moved or resized is a Google event rather than a session. */
type Drag =
  | (Base & { type: 'create'; day: string; a: number; b: number })
  | (Base & { type: 'move'; id: string; orig: Orig; off: number; ext?: ExternalEvent })
  | (Base & { type: 'resize'; id: string; orig: Orig; edge: 'start' | 'end'; off: number; ext?: ExternalEvent })
  | (Base & { type: 'task'; id: string; key?: string })
  | (Base & { type: 'allDay'; ext: ExternalEvent; key?: string })
  /** A Month view item: `id` is the session, or the Google event when `ext` is set; `from` is the day it was grabbed on. */
  | (Base & { type: 'month'; id: string; from: string; ext?: ExternalEvent; dx: number; dy: number; key?: string | null });

let droppedAt = 0;
/** True right after a drag ended, so the click that follows it doesn't open anything. */
export const justDragged = (): boolean => performance.now() - droppedAt < 250;

let drag: Drag | null = null;
export const dragging = (): boolean => !!drag;

const minuteAt = (col: Element, y: number) => ((y - col.getBoundingClientRect().top) / HOUR) * 60;
const colFor = (day: string) => document.querySelector(`.grid .col[data-day="${day}"]`);
/** The starts and ends of the other sessions and Google events drawn in `col`, so a dragged block can line up with them. */
const edgesIn = (col: Element, id: string) =>
  [...col.querySelectorAll<HTMLElement>('[data-s][data-e]')].filter((el) => (el.dataset.block ?? el.dataset.xid) !== id).flatMap((el) => [Number(el.dataset.s), Number(el.dataset.e)]);

/** Where the drag pill (or a Month view item's ghost, `w` wide) sits; DragPill and MonthView render it. */
export const pillPos = { x: 0, y: 0, w: 0, el: null as HTMLDivElement | null };

export function onGridPointerDown(e: ReactPointerEvent): void {
  const target = e.target as Element;
  if (e.button !== 0 || target.closest('[data-cb],[data-open]')) return;
  const col = target.closest('.col') as HTMLElement | null;
  if (!col) return;
  const xev = target.closest<HTMLElement>('.xev[data-xev]');
  if (xev) {
    const ext = findEvent(xev.dataset.xev!), xrs = target.closest<HTMLElement>('[data-xrs]');
    if (!ext?.editable || target.closest('button')) return;
    const orig = { day: col.dataset.day!, start: Number(xev.dataset.s), end: Number(xev.dataset.e), left: xev.style.left, width: xev.style.width };
    const base = { x0: e.clientX, y0: e.clientY };
    drag = xrs
      ? { ...base, type: 'resize', id: ext._id, orig, edge: xrs.dataset.edge === 'start' ? 'start' : 'end', off: 0, ext }
      : { ...base, type: 'move', id: ext._id, orig, off: minuteAt(col, e.clientY) - orig.start, ext };
    e.preventDefault();
    return;
  }
  const rs = target.closest<HTMLElement>('[data-rs]'), blk = target.closest<HTMLElement>('.blk'), m = getModel();
  const base = { x0: e.clientX, y0: e.clientY };
  if (rs || blk) {
    const s = m.session((rs ?? blk)!.dataset[rs ? 'rs' : 'block']);
    if (!s) return;
    const orig = { day: s.day, start: s.start, end: s.end, left: blk?.style.left ?? '', width: blk?.style.width ?? '' };
    drag = rs ? { ...base, type: 'resize', id: s._id, orig, edge: rs.dataset.edge === 'start' ? 'start' : 'end', off: 0 } : { ...base, type: 'move', id: s._id, orig, off: minuteAt(col, e.clientY) - s.start };
  } else {
    const mm = Math.floor(minuteAt(col, e.clientY) / 15) * 15;
    drag = { ...base, type: 'create', day: col.dataset.day!, a: mm, b: mm + 15 };
  }
  e.preventDefault();
}

/** Pointer down on an editable all-day Google event: drag it to another day's All day cell. */
export function startAllDayDrag(e: ReactPointerEvent, ext: ExternalEvent): void {
  if (e.button !== 0 || !ext.editable) return;
  drag = { type: 'allDay', ext, x0: e.clientX, y0: e.clientY };
  e.preventDefault();
}

/** Pointer down on a Month view item grabbed on `from`: drag it to another day. Read-only events don't move. */
export function startMonthDrag(e: ReactPointerEvent<HTMLElement>, from: string, id: string, ext?: ExternalEvent): void {
  if (e.button !== 0 || (ext && !ext.editable)) return;
  const r = e.currentTarget.getBoundingClientRect();
  drag = { type: 'month', id, from, ext, x0: e.clientX, y0: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top };
  pillPos.w = r.width;
  e.preventDefault();
}

export function startTaskDrag(e: ReactPointerEvent, id: string): void {
  if (e.button !== 0 || (e.target as Element).closest('[data-cb],[data-act]')) return;
  drag = { type: 'task', id, x0: e.clientX, y0: e.clientY };
  e.preventDefault();
}

function onMove(e: PointerEvent) {
  const d = drag;
  if (!d || d.cancelled) return;
  const m = getModel();
  if (!d.moved) {
    if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 4) return;
    d.moved = true;
    if (!((d.type === 'move' || d.type === 'resize') && draftOpen(d.id))) closeBlockPop();
    if (d.type === 'move' || d.type === 'resize') setUI({ lift: d.id, moving: { id: d.id, ...d.orig } });
    if (d.type === 'task') setUI({ pill: d.id });
  }
  if (d.type === 'month') {
    pillPos.x = e.clientX - d.dx;
    pillPos.y = e.clientY - d.dy;
    if (pillPos.el) {
      pillPos.el.style.left = pillPos.x + 'px';
      pillPos.el.style.top = pillPos.y + 'px';
    }
    const dd = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.mv-day')?.dataset.day ?? null;
    if (dd !== d.key) {
      d.key = dd;
      setUI({ lift: d.id, dropDay: dd });
    }
    return;
  }
  if (d.type === 'allDay') {
    const dd = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.ad')?.dataset.day ?? null;
    if (dd !== d.key) {
      d.key = dd ?? undefined;
      setUI({ dropDay: dd });
    }
    return;
  }
  if (d.type === 'create') {
    const col = colFor(d.day);
    if (!col) return;
    d.b = snap15(minuteAt(col, e.clientY));
    const s = Math.min(d.a, d.b), en = Math.max(d.a + 15, d.b, s + 15);
    setUI({ ghost: { day: d.day, start: s, end: Math.min(1440, en), label: tr('tasks.session.new'), c: 'var(--acc)' } });
  } else if (d.type === 'move') {
    const col = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.grid .col');
    if (!col) return;
    const L = d.orig.end - d.orig.start, mv = getUI().moving;
    const s = snapMove(minuteAt(col, e.clientY) - d.off, L, edgesIn(col, d.id));
    if (mv && (mv.day !== col.dataset.day || mv.start !== s)) setUI({ moving: { ...mv, day: col.dataset.day!, start: s, end: s + L } });
  } else if (d.type === 'resize') {
    const mv = getUI().moving, col = mv && colFor(mv.day);
    if (!mv || !col) return;
    const minute = snapEdge(minuteAt(col, e.clientY), edgesIn(col, d.id));
    if (d.edge === 'start') {
      const start = Math.min(d.orig.end - 15, minute);
      if (start !== mv.start) setUI({ moving: { ...mv, start, end: d.orig.end } });
    } else {
      const end = Math.max(d.orig.start + 15, minute);
      if (end !== mv.end) setUI({ moving: { ...mv, start: d.orig.start, end } });
    }
  } else {
    pillPos.x = e.clientX + 14;
    pillPos.y = e.clientY + 10;
    if (pillPos.el) {
      pillPos.el.style.left = pillPos.x + 'px';
      pillPos.el.style.top = pillPos.y + 'px';
    }
    const t = m.task(d.id);
    if (!t) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const blk = el?.closest<HTMLElement>('.blk'), col = el?.closest<HTMLElement>('.grid .col'), ad = el?.closest<HTMLElement>('.ad');
    let g = null, db: string | null = null, dd: string | null = null;
    if (blk && blk.dataset.block && blk.dataset.block !== t.sessionId) db = blk.dataset.block;
    else if (col && !blk) {
      const s = Math.max(0, Math.min(1440 - 15, snap15(minuteAt(col, e.clientY) - 15)));
      g = { day: col.dataset.day!, start: s, end: Math.min(1440, s + (t.length || 60)), label: t.title, c: m.tcolor(t) };
    } else if (ad) dd = ad.dataset.day ?? null;
    const key = JSON.stringify([g, db, dd]);
    if (key !== d.key) {
      d.key = key;
      setUI({ ghost: g, dropBlock: db, dropDay: dd });
    }
  }
}

function onUp() {
  const d = drag;
  if (!d) return;
  drag = null;
  const m = getModel();
  if (d.moved) droppedAt = performance.now();
  if (d.cancelled) return;
  if (d.type === 'month') {
    const to = getUI().dropDay, n = d.moved && to ? daysBetween(d.from, to) : 0;
    setUI({ lift: null, dropDay: null });
    if (!n) return;
    if (d.ext) return moveEventDays(d.ext, n);
    const s = m.session(d.id);
    if (!s) return;
    const day = plusDays(s.day, n);
    void act({ kind: 'moveSession', id: s._id, day, start: s.start, end: s.end });
    setUI({ sel: { kind: 'block', id: s._id } });
    toast(
      <>
        {trunc(m.sessionName(s), 26)} → <b>{dayTime(dayLabel(day), range(s.start, s.end))}</b>
      </>,
      true,
    );
    return;
  }
  if (d.type === 'allDay') {
    const to = getUI().dropDay;
    setUI({ dropDay: null });
    if (d.moved && to && to !== d.ext.day) moveAllDay(d.ext, to);
    return;
  }
  if ((d.type === 'move' || d.type === 'resize') && d.ext) {
    const mv = getUI().moving;
    if (d.moved && mv && (mv.day !== d.orig.day || mv.start !== d.orig.start || mv.end !== d.orig.end)) moveEvent(d.ext, mv.day, mv.start, mv.end);
    setUI({ lift: null, moving: null });
    return;
  }
  if (d.type === 'create') {
    if (!d.moved) return setUI({ ghost: null, sel: null });
    const s = Math.min(d.a, d.b), en = Math.min(1440, Math.max(d.a + 15, d.b, s + 15));
    void newBlock(d.day, s, en);
  } else if (d.type === 'move' || d.type === 'resize') {
    const mv = getUI().moving;
    if (!d.moved || !mv) {
      setUI({ lift: null, moving: null });
      if (d.type === 'move') openBlock(d.id);
      return;
    }
    if (mv.day === d.orig.day && mv.start === d.orig.start && mv.end === d.orig.end) return setUI({ lift: null, moving: null });
    touchDraft(d.id);
    void act({ kind: 'moveSession', id: d.id, day: mv.day, start: mv.start, end: mv.end });
    setUI({ lift: null, moving: null, sel: { kind: 'block', id: d.id } });
    const s = getModel().session(d.id);
    if (s)
      toast(
        <>
          {trunc(getModel().sessionName(s), 26)} → <b>{dayTime(dayLabel(mv.day), range(mv.start, mv.end))}</b>
        </>,
        true,
      );
  } else {
    const task = m.task(d.id), { ghost: g, dropBlock: db, dropDay: dd } = getUI();
    setUI({ ghost: null, dropBlock: null, dropDay: null, pill: null });
    if (!d.moved) return setUI({ sel: { kind: 'task', id: d.id }, detail: d.id });
    if (!task) return;
    const title = trunc(task.title, 30);
    if (db) {
      const target = m.session(db);
      if (target)
        void act(
          { kind: 'attach', id: task._id, sessionId: db },
          tNode(t, 'calendar.toast.tagged', 'task', <b>{title}</b>, { session: trunc(m.sessionName(target), 24) }),
        );
    } else if (g)
      void act(
        { kind: 'schedule', id: task._id, day: g.day, time: g.start },
        <>
          <b>{title}</b> → {dayTime(dayLabel(g.day), tshort(g.start))}
        </>,
      );
    else if (dd)
      void act(
        { kind: 'setDay', id: task._id, day: dd },
        <>
          <b>{title}</b> → {`${dayLabel(dd)} · ${t('calendar.anytime')}`}
        </>,
      );
  }
}

/** Double-click on an empty part of the grid: a one-hour session. */
export function onGridDoubleClick(e: ReactMouseEvent): void {
  const target = e.target as Element;
  if (target.closest('.blk')) return;
  const col = target.closest<HTMLElement>('.col');
  if (!col) return;
  const s = Math.max(0, Math.min(1380, Math.floor(minuteAt(col, e.clientY) / 30) * 30));
  void newBlock(col.dataset.day!, s, s + 60);
}

/** Escape during a drag puts everything back; the pointer going up afterwards does nothing. */
function onKey(e: KeyboardEvent) {
  const d = drag;
  if (e.key !== 'Escape' || !d?.moved || d.cancelled) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  d.cancelled = true;
  setUI({ ghost: null, dropBlock: null, dropDay: null, pill: null, lift: null, moving: null });
}

export function installDrag(): () => void {
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
  document.addEventListener('keydown', onKey, true);
  return () => {
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('keydown', onKey, true);
  };
}
