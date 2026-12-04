// The sidebar's Tasks row and its "N overdue". Hovering just those words (or the orange dot the narrowest sidebar
// shows in their place), or focusing them, opens In flight's card (FlightCard) right of the sidebar with every overdue
// task, oldest first: its status, its title, and under it when it was scheduled, in orange, with its length and
// project. Past the card's max height the list scrolls, as an issue's description does in In flight. It opens and
// closes on In flight's timing (TIP_DELAY, CARD_GRACE) and stays while the pointer is on it. Focus opens it at once,
// Tab moves through its tasks, Enter or Space opens one, and Escape closes it and puts the focus back on the words. A click on a task opens it,
// as a click on a task in a calendar block does; a click anywhere else on the row opens Tasks, as before.
import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent as KeyEvent, type ReactElement } from 'react';
import type { Model } from '../../shared/model';
import { overdueInView, type TasksScope } from '../../shared/tasksModel';
import { dur } from '../../shared/time';
import type { Status } from '../../shared/types';
import { CARD_GRACE, FlightCard, TIP_DELAY } from './InFlight';
import { I, StatusIcon } from './icons';
import { layerOpen } from './store';
import { TitleText } from './TitleText';
import { formatNumber } from '../../shared/i18n';
import { useT } from '../../shared/i18n/react';

export interface OverdueItem {
  id: string;
  title: string;
  status: Status;
  /** When it was scheduled: "Yesterday", "Tue", "Nov 12". */
  when: string;
  /** Its length, and its project when it has one. */
  meta: string;
}

/** The overdue tasks the Tasks list shows in `scope` (every task without one), the longest overdue first. The sidebar reads it on every snapshot, so each sort key is worked out once. */
export function overdueItems(m: Model, scope: TasksScope = { hidden: [] }): OverdueItem[] {
  return overdueInView(m, scope)
    .map((t) => ({ t, at: m.whenSort(t) }))
    .sort((a, b) => a.at - b.at || (a.t.priority || 9) - (b.t.priority || 9) || a.t.num - b.t.num)
    .map(({ t }) => ({ id: t._id, title: t.title, status: t.status, when: m.whenLabel(t), meta: [dur(t.length), m.project(t.project)?.name].filter(Boolean).join(' · ') }));
}

export function TasksNav({ on, overdue, onOpen, onPick }: { on: boolean; overdue: OverdueItem[]; onOpen: () => void; onPick: (id: string) => void }): ReactElement {
  const oc = overdue.length, id = useId(), t = useT();
  const [before, after] = t('tasks.nav.overdue', { count: oc }).split(formatNumber(oc));
  const [card, setCard] = useState<{ top: number; left: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hit = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null);
  /** The pointer is on the words or the card. */
  const pointer = useRef(false);
  /** Closed by Escape or a click while the words had the pointer or the focus: stays closed until both have left. */
  const shut = useRef(false);

  const close = () => {
    clearTimeout(timer.current);
    setCard(null);
  };
  const dismiss = () => {
    const over = !!hit.current?.matches(':hover');
    shut.current = over || (!!hit.current && document.activeElement === hit.current);
    pointer.current = over;
    close();
  };
  const show = (now: boolean) => {
    clearTimeout(timer.current);
    if (shut.current || !hit.current) return;
    const r = hit.current.getBoundingClientRect(), side = hit.current.closest('.side')?.getBoundingClientRect();
    const at = { top: r.top + r.height / 2, left: (side?.right ?? r.right) + 8 };
    if (now || card) setCard(at);
    else timer.current = setTimeout(() => setCard(at), TIP_DELAY);
  };
  const enter = () => {
    pointer.current = true;
    show(false);
  };
  const enterCard = () => {
    pointer.current = true;
    clearTimeout(timer.current);
  };
  const leave = () => {
    pointer.current = false;
    if (document.activeElement !== hit.current) shut.current = false;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (!box.current?.contains(document.activeElement)) setCard(null);
    }, CARD_GRACE);
  };
  const blur = (e: FocusEvent) => {
    const to = e.relatedTarget as Node | null;
    if (to && (hit.current?.contains(to) || box.current?.contains(to))) return;
    shut.current = false;
    if (!pointer.current) close();
  };
  /** Enter and Space press the focused words or task here, before yoji's own Enter (open the selection) and Space (peek) take them. */
  const press = (e: KeyEvent<HTMLElement>) => {
    if ((e.key !== 'Enter' && e.key !== ' ') || !(e.target instanceof HTMLButtonElement) || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.target.click();
  };
  const pick = (task: string) => {
    shut.current = false;
    pointer.current = false;
    close();
    onPick(task);
  };

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!card) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || layerOpen()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      shut.current = true;
      if (box.current?.contains(document.activeElement)) hit.current?.focus();
      dismiss();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [card]);

  return (
    <>
      <div
        className={`ni-row ${on ? 'on' : ''}`}
        data-steps={oc ? 3 : undefined}
        onClick={() => {
          dismiss();
          onOpen();
        }}
      >
        <button type="button" className={`ni ${on ? 'on' : ''}`} aria-label={oc ? t('tasks.nav.tasksOverdue', { count: oc }) : undefined}>
          <span className="ni-ic">{I.list}</span>
          <span className="ni-t">{t('tasks.title')}</span>
        </button>
        {oc ? (
          <span className="n">
            <button
              ref={hit}
              type="button"
              className="od-hit"
              aria-label={t('tasks.nav.overdue', { count: oc })}
              aria-haspopup="dialog"
              aria-expanded={!!card}
              aria-controls={card ? id : undefined}
              onMouseEnter={enter}
              onMouseLeave={leave}
              onFocus={() => show(true)}
              onBlur={blur}
              onKeyDown={press}
            >
              <span className="over no2">
                {before ? <span className="no1">{before}</span> : null}
                {oc}
                {after ? <span className="no1">{after}</span> : null}
              </span>
              <span className="od-dot no0 no1" />
            </button>
          </span>
        ) : null}
      </div>
      {card && oc ? (
        <div className="od-wrap" ref={box} onBlur={blur} onKeyDown={press}>
          <OverdueCard id={id} items={overdue} top={card.top} left={card.left} onEnter={enterCard} onLeave={leave} onPick={pick} />
        </div>
      ) : null}
    </>
  );
}

/** The overdue tasks in In flight's card: a row per task, like In flight's, that opens it. */
export function OverdueCard({ id, items, top, left, onEnter, onLeave, onPick }: { id?: string; items: OverdueItem[]; top: number; left: number; onEnter?: () => void; onLeave?: () => void; onPick: (id: string) => void }): ReactElement {
  const t = useT();
  return (
    <FlightCard id={id} role="dialog" label={t('tasks.nav.overdue', { count: items.length })} className="od-card" top={top} left={left} measure={items.map((x) => x.id).join()} onEnter={onEnter} onLeave={onLeave}>
      <div className="flight-tip-t">{t('tasks.nav.overdue', { count: items.length })}</div>
      <div className="flight-card-body od-list">
        {items.map((x) => (
          <button type="button" key={x.id} className="flight-row two od-row" onClick={() => onPick(x.id)}>
            <StatusIcon s={x.status} />
            <span className="flight-tx">
              <span className="flight-t"><TitleText title={x.title} /></span>
              <span className="flight-w">
                <span className="over">{x.when}</span>
                {x.meta ? ` · ${x.meta}` : ''}
              </span>
            </span>
          </button>
        ))}
      </div>
    </FlightCard>
  );
}
