// Month view: a six-week grid with each day's sessions and Google events; clicking a day opens it in Day view.
// Clicking an item opens its popover, and dragging it to another day moves it there at the same time of day.
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { dayFit } from '../../shared/calendar';
import { dkey, monthDay, tshort, todayKey, weekDays } from '../../shared/time';
import { useT } from '../../shared/i18n/react';
import { openBlock } from './actions';
import { useModel } from './data';
import { justDragged, pillPos, startMonthDrag } from './drag';
import { eventMenu, EventPop, useDeleteKey } from './ExternalEvents';
import { allDayForDay, eventsForDay, eventTitle, type ExternalEvent } from './integrationsData';
import { setUI, useUI } from './store';
import './MonthView.css';

/** A session, or a Google event when `ext` is set. */
type Item = { id: string; c: string; label: string; time: string; all: boolean; dim: boolean; ext?: ExternalEvent };

export function MonthView({ days, month, external }: { days: Date[]; month: number; external: readonly ExternalEvent[] }): ReactElement {
  const m = useModel(), tk = todayKey(), { lift, dropDay } = useUI();
  const t = useT();
  const grid = useRef<HTMLDivElement>(null);
  const [cellH, setCellH] = useState(122);
  const [open, setOpen] = useState<{ id: string; rect: DOMRect; focus?: boolean } | null>(null);
  useDeleteKey();
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    const fit = () => setCellH(el.clientHeight / (days.length / 7));
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    fit();
    return () => ro.disconnect();
  }, [days.length]);
  const cells = days.map((d) => {
    const k = dkey(d);
    const items: Item[] = [
      ...allDayForDay(external, k).map((e) => ({ id: e._id, c: e.color, label: eventTitle(e.title), time: '', all: true, dim: false, ext: e })),
      ...[
        ...m.calendarSessions.filter((s) => s.day === k).map((s) => ({ id: s._id, c: m.sessionColor(s), label: m.sessionName(s), start: s.start, dim: m.isPast(s), ext: undefined })),
        ...eventsForDay(external, k).map(({ b, start }) => ({ id: b._id, c: b.color, label: eventTitle(b.title), start, dim: false, ext: b })),
      ]
        .sort((a, b) => a.start - b.start)
        .map(({ start, ...x }) => ({ ...x, time: tshort(start), all: false })),
    ];
    return { d, k, items };
  });
  const ghost = lift ? cells.flatMap((c) => c.items).find((x) => x.id === lift) : undefined;
  const live = open ? external.find((e) => e._id === open.id) : undefined;
  return (
    <div className="mv">
      <div className="mv-head">
        {weekDays().map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div className="mv-grid" ref={grid} style={{ gridTemplateRows: `repeat(${days.length / 7}, minmax(0, 1fr))` }}>
        {cells.map(({ d, k, items }) => {
          const fit = dayFit(cellH, items.length), shown = items.slice(0, fit.shown);
          return (
            <button
              key={k}
              className={`mv-day ${d.getMonth() !== month ? 'out' : ''} ${k === tk ? 'today' : ''} ${ghost && dropDay === k ? 'drop' : ''}`}
              data-day={k}
              onClick={() => {
                if (!justDragged()) setUI({ calView: 'day', anchor: d.getTime() });
              }}
            >
              <span className="mv-num">{d.getDate() === 1 ? monthDay(d) : d.getDate()}</span>
              {fit.beside ? <span className="mv-plus" title={t('calendar.more', { count: fit.more })}>+{fit.more}</span> : null}
              {shown.map((x) => (
                <span
                  key={x.id}
                  className={`mv-ev ${x.all ? 'all' : ''} ${x.dim ? 'dim' : ''} ${lift === x.id ? 'lifted' : ''} ${open?.id === x.id ? 'on' : ''}`}
                  style={{ '--c': x.c } as CSSProperties}
                  {...(x.ext ? { 'data-xid': x.id } : { 'data-block': x.id })}
                  onPointerDown={(ev) => startMonthDrag(ev, k, x.id, x.ext)}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    if (justDragged()) return;
                    if (x.ext) setOpen({ id: x.id, rect: ev.currentTarget.getBoundingClientRect() });
                    else openBlock(x.id);
                  }}
                  onContextMenu={(ev) => {
                    if (!x.ext) return;
                    const rect = ev.currentTarget.getBoundingClientRect();
                    eventMenu(ev, x.ext, (focus) => setOpen({ id: x.id, rect, focus }));
                  }}
                >
                  <ItemBody x={x} />
                </span>
              ))}
              {fit.more && !fit.beside ? <span className="mv-more">{t('calendar.more', { count: fit.more })}</span> : null}
            </button>
          );
        })}
      </div>
      {ghost
        ? createPortal(
            <div
              className={`mv-ev mv-ghost ${ghost.all ? 'all' : ''}`}
              ref={(el) => {
                pillPos.el = el;
              }}
              style={{ '--c': ghost.c, left: pillPos.x, top: pillPos.y, width: pillPos.w } as CSSProperties}
            >
              <ItemBody x={ghost} />
            </div>,
            document.body,
          )
        : null}
      {open && live && !lift ? <EventPop e={live} anchor={open.rect} focus={open.focus} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

const ItemBody = ({ x }: { x: Item }): ReactElement => (
  <>
    <i />
    <span className="mv-t">{x.label}</span>
    {x.time ? <span className="mv-time">{x.time}</span> : null}
  </>
);
