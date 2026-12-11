// The sidebar's Tasks row and its "N overdue". Hovering just those words (or the orange dot the narrowest sidebar
// shows in their place), or focusing them, opens In flight's card (FlightCard) right of the sidebar with every overdue
// task, oldest first: its status, its title, and under it when it was scheduled, in orange, with its length and
// project. Past the card's max height the list scrolls, as an issue's description does in In flight. It opens on In
// flight's delay (TIP_DELAY) and stays while the pointer is on the words or the card, while the pointer heads from the
// words toward the card (inside the triangle from where it left the words to the card's near edge, AIM_HOLD after it
// last moved there), while a menu or card opened from it shows (and after it, until the pointer next moves), and while the keyboard has its focus. Otherwise it closes CARD_GRACE after the pointer
// left, at once on a click anywhere else, and on Escape, which puts the focus back on the words.
// Its rows are task rows: the same highlight as the Tasks list's rows (rowHover.ts), the task's right-click menu, the
// list's keys on the row under the pointer or with the focus (S, P, O, ⇧D, L, ⇧P, R, ⌘⌫, Space, Enter), and a click
// that opens the task and closes the card. The status icon opens the status card under it, as a task page property
// does. A task that stops being overdue leaves its row the way a finished In flight row does, while the card holds still.
// A click anywhere else on the Tasks row opens Tasks, as before.
import { useEffect, useId, useReducer, useRef, useState, type FocusEvent, type KeyboardEvent as KeyEvent, type MouseEvent as ReactMouse, type ReactElement } from 'react';
import type { Model } from '../../shared/model';
import { SLIDE_MS } from '../../shared/motion';
import { overdueInView, type TasksScope } from '../../shared/tasksModel';
import type { Status } from '../../shared/types';
import { pickAt } from './actions';
import { CARD_GRACE, FlightCard, TIP_DELAY } from './InFlight';
import { I, StatusIcon } from './icons';
import { useFlip } from './motion';
import { trackRowHover } from './rowHover';
import { getUI, layerOpen, setUI, topLayer, useUIValue } from './store';
import { TitleText } from './TitleText';
import { formatNumber } from '../../shared/i18n';
import { useT } from '../../shared/i18n/react';

export interface OverdueItem {
  id: string;
  title: string;
  status: Status;
  /** When it was scheduled: "Yesterday", "Tue", "Nov 12". */
  when: string;
  /** Its project, when it has one. */
  meta: string;
}

/** The overdue tasks the Tasks list shows in `scope` (every task without one), the longest overdue first. The sidebar reads it on every snapshot, so each sort key is worked out once. */
export function overdueItems(m: Model, scope: TasksScope = { hidden: [] }): OverdueItem[] {
  return overdueInView(m, scope)
    .map((t) => ({ t, at: m.whenSort(t) }))
    .sort((a, b) => a.at - b.at || (a.t.priority || 9) - (b.t.priority || 9) || a.t.num - b.t.num)
    .map(({ t }) => ({ id: t._id, title: t.title, status: t.status, when: m.whenLabel(t), meta: m.project(t.project)?.name ?? '' }));
}

/** How long the card waits for a pointer that stopped on its way from the words to the card: a pause on the way in. */
export const AIM_HOLD = 700;

/** How far outside the triangle toward the card (from where the pointer left the words) still counts as heading for it, in px. */
const AIM_SLACK = 8;

/** The pointer at (x, y) is heading from `from` (where it left the words) toward the card `r` right of it: inside the
 * triangle from `from` to the card's near edge, with AIM_SLACK to spare. */
export function headingTo(from: { x: number; y: number }, r: Pick<DOMRect, 'left' | 'top' | 'bottom'>, x: number, y: number): boolean {
  if (x < from.x - AIM_SLACK || x > r.left + AIM_SLACK || r.left <= from.x) return false;
  const k = Math.max(0, Math.min(1, (x - from.x) / (r.left - from.x)));
  return y >= from.y + (r.top - from.y) * k - AIM_SLACK && y <= from.y + (r.bottom - from.y) * k + AIM_SLACK;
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
  /** Where the pointer left the words, while it may still be heading for the card. */
  const aim = useRef<{ x: number; y: number } | null>(null);
  /** Where the pointer was last seen while the card shows, menus and cards over it included. */
  const seen = useRef<{ x: number; y: number } | null>(null);
  /** The newest layer when the card opened: a menu or card opened after it (from its rows) keeps it open. */
  const base = useRef(0);
  const held = useUIValue((s) => !!card && s.layers.some((l) => l.key > base.current));
  const opened = () => getUI().layers.some((l) => l.key > base.current);
  /** The keyboard put the focus on the words or in the card (a click focuses nothing that holds it open). */
  const keyFocus = () => {
    const at = document.activeElement;
    return !!at && (at === hit.current || !!box.current?.contains(at)) && document.documentElement.dataset.input !== 'pointer';
  };
  const stays = () => pointer.current || opened() || keyFocus();

  const close = () => {
    clearTimeout(timer.current);
    aim.current = null;
    setCard(null);
  };
  const dismiss = () => {
    const over = !!hit.current?.matches(':hover');
    shut.current = over || (!!hit.current && document.activeElement === hit.current);
    pointer.current = over;
    close();
  };
  /** Closes `ms` from now unless by then the pointer is back, a menu from it shows, or the keyboard has it. */
  const later = (ms = CARD_GRACE) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (!stays()) close();
    }, ms);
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
    aim.current = null;
    show(false);
  };
  const enterCard = () => {
    pointer.current = true;
    aim.current = null;
    clearTimeout(timer.current);
  };
  const leave = () => {
    pointer.current = false;
    if (document.activeElement !== hit.current) shut.current = false;
    if (card) later();
    else clearTimeout(timer.current);
  };
  const leaveWords = (e: ReactMouse) => {
    leave();
    if (!card) return;
    aim.current = { x: e.clientX, y: e.clientY };
    later(AIM_HOLD);
  };
  const blur = (e: FocusEvent) => {
    const to = e.relatedTarget as Node | null;
    if (to && (hit.current?.contains(to) || box.current?.contains(to))) return;
    shut.current = false;
    if (!pointer.current && !opened()) close();
  };
  /** Enter and Space press the focused words or task here, before yoji's own Enter (open the selection) and Space (peek)
   * take them; any other key on a focused task makes it the one the list's keys act on, as the pointer does. */
  const press = (e: KeyEvent<HTMLElement>) => {
    if (e.key !== 'Enter' && e.key !== ' ') return void ((e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete') && focusSel(e.target as HTMLElement));
    if (!(e.target instanceof HTMLButtonElement) || e.metaKey || e.ctrlKey || e.altKey) return;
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
    base.current = topLayer()?.key ?? 0;
    seen.current = null;
    settle.current = null;
    const root = document.documentElement;
    root.classList.add('od-open');
    return () => root.classList.remove('od-open');
  }, [!!card]);
  /** A menu or card from it closed: the pointer is on the card if it was last seen there (it gets no enter event when
   * the menu over it goes). If not, the card stays for whatever you do next, and closes CARD_GRACE after the pointer
   * next really moves anywhere else (not the move events the page sends on its own as things change under a still
   * pointer): a pick that takes a task off the list leaves the card open on the rest. */
  const wasHeld = useRef(false), settle = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (held) clearTimeout(timer.current);
    else if (wasHeld.current && card) {
      clearTimeout(timer.current);
      const at = seen.current, r = box.current?.firstElementChild?.getBoundingClientRect();
      if (at && r && at.x >= r.left && at.x <= r.right && at.y >= r.top && at.y <= r.bottom) pointer.current = true;
      settle.current = stays() ? null : (at ?? { x: -1, y: -1 });
    }
    wasHeld.current = held;
  }, [held]);
  useEffect(() => {
    if (!card) return;
    const onKey = (e: KeyboardEvent) => {
      if (layerOpen()) return;
      if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        const row = box.current?.querySelector<HTMLElement>('.od-row:hover:not(.out)');
        if (!row || box.current?.contains(document.activeElement)) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        return pick(row.dataset.task!);
      }
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      shut.current = true;
      if (box.current?.contains(document.activeElement)) hit.current?.focus();
      dismiss();
    };
    const onMove = (e: MouseEvent) => {
      seen.current = { x: e.clientX, y: e.clientY };
      const still = settle.current;
      if (still && !opened() && Math.hypot(e.clientX - still.x, e.clientY - still.y) > 3) {
        settle.current = null;
        if (!pointer.current) later();
      }
      const from = aim.current, r = box.current?.firstElementChild?.getBoundingClientRect();
      if (!from || pointer.current || !r) return;
      if (headingTo(from, r, e.clientX, e.clientY)) return later(AIM_HOLD);
      aim.current = null;
      later();
    };
    const onDown = (e: PointerEvent) => {
      const at = e.target as Node;
      if (hit.current?.contains(at) || box.current?.contains(at) || (at instanceof Element && at.closest('#layer, [data-submenu]'))) return;
      shut.current = false;
      pointer.current = false;
      close();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('pointerdown', onDown, true);
    };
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
              onMouseLeave={leaveWords}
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

/** A key on a focused task row makes that task the selection, the one the list's keys (keyboard.ts) act on. */
function focusSel(el: HTMLElement): void {
  const task = el.closest<HTMLElement>('.od-row[data-task]')?.dataset.task, ui = getUI();
  if (!task || ui.picked.length || (ui.sel?.kind === 'task' && ui.sel.id === task)) return;
  setUI({ sel: { kind: 'task', id: task } });
}

/** The status card for `task` under its row's status icon, as a task page property opens one. */
function statusCard(task: string, el: HTMLElement): void {
  setUI({ sel: { kind: 'task', id: task }, picked: [] });
  pickAt('status', el);
}

type Shown = { x: OverdueItem; out: boolean };

/** `items`, with each task that just left still in its place, marked out, until it has played out (SLIDE_MS). */
function useLeaving(items: OverdueItem[]): Shown[] {
  const kept = useRef<Shown[]>([]), [, redraw] = useReducer((n: number) => n + 1, 0);
  const now = new Set(items.map((x) => x.id));
  const shown: Shown[] = items.map((x) => ({ x, out: false }));
  let prev: string | null = null;
  for (const r of kept.current) {
    if (now.has(r.x.id)) {
      prev = r.x.id;
      continue;
    }
    const at = prev === null ? 0 : shown.findIndex((s) => s.x.id === prev) + 1;
    shown.splice(at, 0, { x: r.x, out: true });
    prev = r.x.id;
  }
  kept.current = shown;
  const leaving = shown.filter((r) => r.out).map((r) => r.x.id).join();
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => {
      kept.current = kept.current.filter((r) => !r.out);
      redraw();
    }, SLIDE_MS);
    return () => clearTimeout(t);
  }, [leaving]);
  return shown;
}

/** The overdue tasks in In flight's card: a task row per task, like the Tasks list's, that opens it. */
export function OverdueCard({ id, items, top, left, onEnter, onLeave, onPick }: { id?: string; items: OverdueItem[]; top: number; left: number; onEnter?: () => void; onLeave?: () => void; onPick: (id: string) => void }): ReactElement {
  const t = useT();
  const list = useRef<HTMLDivElement>(null);
  const rows = useLeaving(items);
  useFlip(list);
  useEffect(() => (list.current ? trackRowHover(list.current, window, '.od-row') : undefined), []);
  return (
    <FlightCard id={id} role="dialog" label={t('tasks.nav.overdue', { count: items.length })} className="od-card" top={top} left={left} measure={items.map((x) => x.id).join()} hold onEnter={onEnter} onLeave={onLeave}>
      <div className="flight-tip-t">{t('tasks.nav.overdue', { count: items.length })}</div>
      <div ref={list} className="flight-card-body od-list">
        {rows.map(({ x, out }) => (
          <button
            type="button"
            key={x.id}
            data-task={out ? undefined : x.id}
            className={`flight-row two od-row${out ? ' out' : ''}`}
            tabIndex={out ? -1 : undefined}
            aria-hidden={out || undefined}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(x.id)}
          >
            <span
              className="od-st"
              data-act="status"
              data-prop={out ? undefined : 'status'}
              data-prop-for={x.id}
              title={`${t('tasks.statusLabel')}  S`}
              onClick={(e) => {
                e.stopPropagation();
                statusCard(x.id, e.currentTarget);
              }}
            >
              <StatusIcon s={x.status} />
            </span>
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
