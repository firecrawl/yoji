// In flight: a panel at the right (⌘⇧\) listing what your agents are working on now, grouped by Captain or agent,
// under your own tasks: the Capy issues assigned to you that are In progress, Needs you or Waiting, under your name and
// picture. Each row is the task's name with its status icon, and under it, for one resting on its own wake, what it waits on
// ("Waiting for the debug render to finish"); hovering it shows what the agent is doing, or an issue's whole description (a
// card you can move into, scroll and select from), and clicking it opens the latest message about it (flightSeek): an
// agent chat's newest, or the newest about a Captain's row in that Captain's chat, scrolled to and flashed once; with
// none there it opens the thread or issue in Capy. Every row, an issue's too, takes one action, Clear (C while hovered,
// or its card's Clear; its right-click menu offers only Copy title and Copy link), which only takes it off In
// flight until it moves on (hiddenRow), while the agent keeps working; In flight never changes an issue's status. Clear
// acts at once, says so in a toast with Undo (⌘Z or ⌃Z undoes it too, like any yoji action), and puts the row back if
// the write is refused. A row's
// card ends with how long it's been in flight ("12m"), counting up while it shows. A row that finishes or moves on
// turns done, then moves up and fades out while the rows below glide up to close the gap; an undo brings it back down.
// When a refresh fails with rows on screen, a quiet line under the header says so and how
// old they are, until one works.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { FlightRoom } from '../../shared/bridge';
import { faceInitial } from '../../shared/captains';
import { flightCopyText, flightLink, flightSeek, flightCount, flightElapsed, flightGroups, keptOpen, rowIcon, shownSubtasks, showsPie, subtaskProgress, subtasksOpen, type FlightGroup, type FlightRow, type FlightSubtask, type SubtaskStatus } from '../../shared/inFlight';
import { AgentAvatar, agentFor, useKnownChats, useNow } from './agentsUi';
import { CaptainFace } from './Captains';
import { I, ProgressPie, StatusIcon, SubtaskIcon } from './icons';
import { Menu, type Action } from './Inbox';
import { useOffline } from './Connection';
import { pushUndoStep } from './data';
import { openFlightTarget } from './actions';
import { flightTarget, prefetchCaptain } from '../../shared/integrations';
import { flightStaleLine, hideFlightUndoable, useCaptains, useFlight, useFlightHides, useFlightLeaving, useIntegrationsSource } from './integrationsData';
import { Markdown } from './Markdown';
import { bridge } from './platform';
import { useFlip } from './motion';
import { getUI, invalidateToastUndo, layerOpen, setUI, toast, useUI } from './store';
import { inTextField } from './textField';
import { paneMin, splitMin } from './splitModel';
import { LIST_DEFAULT, LIST_MIN } from './ListRail';
import { AGENT_MIN } from './AgentColumn';
import { TASK_MIN } from './taskLayout';
import './InFlight.css';
import { CANVAS } from '../../shared/canvasAgent';
import { t, type Key } from '../../shared/i18n';
import { useT } from '../../shared/i18n/react';

/** How long the pointer rests on a row before its tooltip shows; moving to another row while one shows is instant. */
export const TIP_DELAY = 350;

/** How long a row's card stays after the pointer leaves the row or the card: long enough to move onto it and its Clear. */
export const CARD_GRACE = 220;

/** A hovered subtask: which of its parent's (`n` of `total`), for its card. */
type SubTip = { item: FlightSubtask; n: number; total: number };

type Tip = { group: FlightGroup; row: FlightRow; top: number; right: number; sub?: SubTip };

const STATUS_KEY: Record<FlightRow['status'], Key> = { working: 'agents.inflight.status.working', waiting: 'agents.inflight.status.waiting', open: 'agents.inflight.status.open', done: 'agents.inflight.status.done' };

const SUB_STATUS_KEY: Record<SubtaskStatus, Key> = { queued: 'agents.inflight.status.queued', running: 'agents.inflight.status.working', done: 'agents.inflight.status.done', failed: 'agents.inflight.status.failed' };

/** The chevron after a row's subtask count: down while they show, right while they're folded. */
const chevron = (open: boolean) => (
  <svg width="11" height="11" viewBox="0 0 10 10" aria-hidden="true">
    <path d={open ? 'M2 3.5 5 6.5l3-3' : 'M3.5 2 6.5 5l-3 3'} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** The width the chat gets beside In flight when it opens: the window grows to give it this, as far as the screen allows. */
export const FLIGHT_CHAT_MIN = 420;

/** In flight's width (InFlight.css), and the narrowest it gets beside a list, once the chat is down to PANE_MIN. */
export const FLIGHT_W = 300;
export const FLIGHT_NARROW = 240;

/** The narrowest the chat beside a list gets (Inbox.css .ibx-pane); it gives way first, then In flight, then the list. */
export const PANE_MIN = 300;

/**
 * The window widths the docked cards need, from the window's width, the width a view's list and chat share (the whole
 * view when it has no list), whether it has a list, In flight's width now (null while it's closed) and the width yoji
 * Agent's docked column takes now with its margin (0 while it's closed): `min`, the narrowest the window may get, with
 * the chat, In flight, the list and yoji Agent at their floors (PANE_MIN, FLIGHT_NARROW, LIST_MIN, AGENT_MIN), and
 * `want`, the width that gives the chat FLIGHT_CHAT_MIN beside the list and In flight at their full widths. yoji Agent
 * alone asks only for `min`: the window grows for it no further than the view needs.
 */
export function flightRoom(win: number, view: number, list: boolean, floor: number = FLIGHT_CHAT_MIN, flight: number | null = FLIGHT_W, agent = 0): FlightRoom {
  const docked = win - view - (flight ?? 0) - agent + (agent ? AGENT_MIN + 8 : 0);
  if (flight === null) {
    const min = Math.ceil(docked + (list ? LIST_MIN + PANE_MIN : floor));
    return { min, want: min };
  }
  const others = docked + FLIGHT_W;
  if (!list) return { min: Math.ceil(others + floor), want: Math.ceil(others + Math.max(FLIGHT_CHAT_MIN, floor)) };
  return { min: Math.ceil(others - FLIGHT_W + FLIGHT_NARROW + LIST_MIN + PANE_MIN), want: Math.ceil(others + LIST_DEFAULT + FLIGHT_CHAT_MIN) };
}

/**
 * What In flight shares the window with: a split view as a whole, which side by side keeps both panes at their
 * minimum (`floor`); else a view's list and chat (Agents, Inbox); else the whole view, which on a task page keeps
 * TASK_MIN and in Calendar its pane minimum, so a week's seven days and a month's cells keep readable titles.
 */
export function flightView(panel: HTMLElement): { el: HTMLElement; list: boolean; floor?: number } {
  const split = panel.querySelector<HTMLElement>('.split.on');
  if (split) {
    const tab = (side: 'a' | 'b') => split.querySelector<HTMLElement>(`:scope > .split-pane.${side}`)?.dataset.tab ?? '';
    return { el: split, list: false, floor: split.classList.contains('split-row') ? splitMin('row', [tab('a'), tab('b')]) : undefined };
  }
  const body = panel.querySelector<HTMLElement>('.ibx-pane')?.parentElement;
  if (body?.querySelector(':scope > .ibx-list')) return { el: body, list: true };
  const task = panel.querySelector<HTMLElement>('.split-pane.live > .view.tp');
  if (task) return { el: task, list: false, floor: TASK_MIN };
  const cal = panel.querySelector<HTMLElement>('.split-pane.live > .view.calv');
  if (cal) return { el: cal, list: false, floor: paneMin('cal', 'row') };
  return { el: panel.querySelector<HTMLElement>('.split-pane.live > .view') ?? panel, list: false };
}

/**
 * Keeps the window wide enough for In flight docked beside the view: while it's open, the window may not get narrower
 * than flightRoom's `min` (and grows to it when the view or the sidebar needs more), and on opening it grows to `want`;
 * closing it gives back what opening took. Measured on the view itself, and followed to a new view. A ref for the panel.
 */
export function useFlightRoom(): (el: HTMLElement | null) => (() => void) | undefined {
  return useCallback((el: HTMLElement | null) => {
    if (!el) return;
    let view = flightView(el), sent: string | undefined, opened = false;
    const fit = () => {
      const ui = getUI(), open = ui.flight && ui.flightOffered;
      const docked = el.parentElement?.querySelector<HTMLElement>(':scope > .flight')?.getBoundingClientRect().width;
      const col = el.parentElement?.querySelector<HTMLElement>(':scope > .ya-col:not(.leave):not(.out)');
      const agent = col ? col.getBoundingClientRect().width + parseFloat(getComputedStyle(col).marginRight) : 0;
      const room = open || col ? flightRoom(window.innerWidth, view.el.getBoundingClientRect().width, view.list, view.floor, open ? docked || FLIGHT_W : null, agent) : null;
      const ask = room && !opened ? room : room && { min: room.min, want: room.min };
      opened = open;
      const key = JSON.stringify(ask);
      if (key === sent) return;
      sent = key;
      bridge.fitFlight(ask);
    };
    const ro = new ResizeObserver(fit);
    const mo = new MutationObserver(() => {
      const next = flightView(el);
      if (next.el === view.el && next.list === view.list && next.floor === view.floor) return;
      ro.unobserve(view.el);
      ro.observe((view = next).el);
    });
    const cards = new MutationObserver(fit);
    ro.observe(view.el);
    mo.observe(el, { childList: true, subtree: true });
    if (el.parentElement) cards.observe(el.parentElement, { childList: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
      cards.disconnect();
    };
  }, []);
}

export function copyFlightTitle(title: string): Promise<void> {
  return navigator.clipboard.writeText(title).then(() => toast(t('agents.inflight.copied', { title }), false, 'success'), () => toast(t('agents.inflight.copyTitleFailed'), false, 'error'));
}

/** Copies a row's link (flightLink): the Capy thread or issue, or the agent chat. */
export function copyFlightLink(row: FlightRow): Promise<void> {
  return navigator.clipboard.writeText(flightLink(row)).then(() => toast(t('agents.inflight.copiedLink', { title: row.title }), false, 'success'), () => toast(t('agents.inflight.copyLinkFailed'), false, 'error'));
}

/**
 * What a key does while the pointer is on an In flight row: C clears it from In flight, whatever the row is. D (once
 * Done) does nothing, but is kept, like C on a row already done, from reaching yoji's own D and C (Calendar) out of sight. Nothing in a text field, with a modifier, or while a menu or layer is open.
 */
export function flightKey(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'isComposing' | 'target'>, row: FlightRow | undefined, covered: boolean): 'clear' | 'swallow' | null {
  const k = e.key.toLowerCase();
  if (!row || covered || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || (k !== 'd' && k !== 'c') || inTextField(e.target)) return null;
  return row.status === 'done' || k !== 'c' ? 'swallow' : 'clear';
}

/**
 * Every row's right-click menu, an issue's too: Copy title (an issue's with its code, as Capy names it) and Copy link.
 * No Clear (the card's Clear and C already show it) and no status, ever.
 */
export function rowMenu(row: FlightRow): Action[][] {
  return [
    [
      { label: t('agents.inflight.copyTitle'), icon: I.copy, keys: [], run: () => void copyFlightTitle(flightCopyText(row)) },
      { label: t('agents.inflight.copyLink'), icon: I.link, keys: [], run: () => void copyFlightLink(row) },
    ],
  ];
}

const NO_HIDES: never[] = [];

export function InFlight(): ReactElement {
  const t = useT();
  const source = useIntegrationsSource();
  const { captains } = useCaptains(false);
  const { threads, crew, hides: stored, issues, meta, error, stale } = useFlight(true);
  const offline = useOffline();
  const chats = useKnownChats();
  const hides = useFlightHides(stored ?? NO_HIDES);
  const groups = useFlightLeaving(useMemo(() => flightGroups(captains ?? [], threads ?? [], chats, Date.now(), issues ?? [], meta?.name, crew ?? [], hides), [captains, threads, chats, issues, meta?.name, crew, hides]));
  const [tip, setTip] = useState<Tip | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; row: FlightRow } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hovered = useRef<FlightRow | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const count = flightCount(groups);
  const chosen = useUI().flightSubtasks;
  const [all, setAll] = useState<ReadonlySet<string>>(() => new Set());

  /** Opens or folds a row's subtasks by your hand; the choice holds against the fold at the end (subtasksOpen). */
  const toggle = (row: FlightRow, isOpen: boolean) => {
    setTip(null);
    setUI({ flightSubtasks: keptOpen({ ...getUI().flightSubtasks, [row.key]: !isOpen }, new Set(groups.flatMap((g) => g.rows.map((r) => r.key)))) });
  };

  const hide = (row: FlightRow) => {
    if (!source) return;
    setTip(null);
    void hideFlightUndoable(source, row, { pushUndoStep, invalidateToastUndo, moved: (text) => toast(text, true), failed: (text) => toast(text, false, 'error') });
  };
  /** Opens the latest message about a row; a second click while the first still reads the Captain is ignored. */
  const seeking = useRef(false);
  const open = (group: FlightGroup, row: FlightRow) => {
    if (seeking.current) return;
    seeking.current = true;
    clearTimeout(timer.current);
    setTip(null);
    void flightTarget(source, flightSeek(row, group, crew ?? [])).then(openFlightTarget).finally(() => (seeking.current = false));
  };

  useFlip(list);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (tip && !groups.some((g) => g.rows.some((r) => r.key === tip.row.key && !r.exit))) setTip(null);
  }, [groups, tip]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const row = groups.flatMap((g) => g.rows).find((r) => r.key === hovered.current?.key);
      const act = flightKey(e, row, !!menu || layerOpen());
      if (!act) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (act === 'clear' && !e.repeat) hide(row!);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const enter = (el: HTMLElement, group: FlightGroup, row: FlightRow, sub?: SubTip) => {
    clearTimeout(timer.current);
    hovered.current = row;
    if (group.captain) prefetchCaptain(source, group.captain.id);
    const box = el.getBoundingClientRect(), panel = el.closest('.flight')!.getBoundingClientRect();
    const next = { group, row, top: Math.min(Math.max(box.top + box.height / 2, 72), window.innerHeight - 72), right: window.innerWidth - panel.left + 8, ...(sub ? { sub } : {}) };
    if (tip) setTip(next);
    else timer.current = setTimeout(() => setTip(next), TIP_DELAY);
  };
  const leave = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      hovered.current = null;
      setTip(null);
    }, CARD_GRACE);
  };

  return (
    <aside className="flight" aria-label={t('agents.inflight.title')}>
      <div className="flight-head">
        <span className="flight-title">{t('agents.inflight.title')}</span>
        {count ? <span className="flight-n">{count}</span> : null}
      </div>
      {stale && threads !== null ? <div className="flight-stale" role="status" title={stale.error}><i aria-hidden="true" />{flightStaleLine(stale, Date.now())}</div> : null}
      <div className="flight-list" ref={list} onScroll={() => setTip(null)}>
        {groups.map((g) => (
          <section className={g.out ? 'flight-group out' : 'flight-group'} key={g.key} aria-label={g.name}>
            <div className="flight-gh" data-flip={`g:${g.key}`}>
              <GroupFace group={g} size={16} />
              <span className="flight-gname">{g.name}</span>
              <span className="flight-gn">{g.rows.filter((r) => r.status !== 'done').length || ''}</span>
            </div>
            {g.rows.map((r) => {
              const prog = r.subtasks && r.status !== 'done' ? subtaskProgress(r.subtasks) : null;
              const isOpen = !!prog && !r.exit && subtasksOpen(r.key, prog.complete, chosen);
              const subs = isOpen ? shownSubtasks(r.subtasks!, all.has(r.key)) : null;
              return [
                <button
                  type="button"
                  key={r.key}
                  className={`flight-row ${r.status}${r.wait && !prog ? ' two' : ''}${r.exit ? ' out' : r.enter ? ' enter' : ''}${menu?.row.key === r.key ? ' menu' : ''}`}
                  data-flip={r.key}
                  aria-hidden={r.exit ? true : undefined}
                  aria-expanded={prog ? isOpen : undefined}
                  tabIndex={r.exit ? -1 : undefined}
                  onMouseEnter={(e) => enter(e.currentTarget, g, r)}
                  onMouseLeave={leave}
                  onClick={(e) => (prog && (e.target as Element).closest('.flight-prog') ? toggle(r, isOpen) : open(g, r))}
                  onKeyDown={prog ? (e) => {
                    if ((e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') || (e.key === 'ArrowRight') === isOpen) return;
                    e.preventDefault();
                    toggle(r, isOpen);
                  } : undefined}
                  onContextMenu={r.status !== 'done' ? (e) => {
                    e.preventDefault();
                    clearTimeout(timer.current);
                    setTip(null);
                    setMenu({ x: e.clientX, y: e.clientY, row: r });
                  } : undefined}
                >
                  {prog && showsPie(prog) ? <ProgressPie done={prog.done} total={prog.total} /> : <StatusIcon s={rowIcon(r)} />}
                  {r.wait && !prog ? (
                    <span className="flight-tx">
                      <span className="flight-t">{r.title}</span>
                      <span className="flight-w">{r.wait}</span>
                    </span>
                  ) : (
                    <span className="flight-t">{r.title}</span>
                  )}
                  {prog ? (
                    <span className="flight-prog" title={t(isOpen ? 'agents.inflight.hideSubtasks' : 'agents.inflight.showSubtasks')} aria-label={t('agents.inflight.subtasksDone', { done: prog.done, count: prog.total })}>
                      <span className="flight-pn">{prog.done}/{prog.total}</span>
                      {chevron(isOpen)}
                    </span>
                  ) : null}
                </button>,
                ...(subs ? [
                  ...subs.shown.map((s) => (
                    <button
                      type="button"
                      key={`${r.key}/${s.id}`}
                      className={`flight-row flight-sub ${s.status}`}
                      data-flip={`${r.key}/${s.id}`}
                      onMouseEnter={(e) => enter(e.currentTarget, g, r, { item: s, n: r.subtasks!.indexOf(s) + 1, total: r.subtasks!.length })}
                      onMouseLeave={leave}
                      onClick={() => open(g, r)}
                    >
                      <SubtaskIcon s={s.status} />
                      <span className="flight-t">{s.title}</span>
                    </button>
                  )),
                  ...(subs.more ? [
                    <button type="button" key={`${r.key}/all`} className="flight-row flight-sub flight-more" data-flip={`${r.key}/all`} onClick={() => setAll((a) => new Set(a).add(r.key))}>
                      <span className="flight-t">{t('agents.inflight.showAllSubtasks', { count: r.subtasks!.length })}</span>
                    </button>,
                  ] : []),
                ] : []),
              ];
            })}
          </section>
        ))}
        {threads !== null && !groups.length ? (
          <div className="flight-empty">
            {t('agents.inflight.empty')}
            <span>{t('agents.inflight.emptySub')}</span>
          </div>
        ) : null}
        {threads !== null ? null : offline ? (
          <div className="flight-empty">{t('agents.inflight.offline')}</div>
        ) : error ? (
          <div className="flight-empty">{error}</div>
        ) : (
          <div className="skel" aria-busy="true" aria-label={t('agents.inflight.loading')}>
            {[60, 75, 50, 68].map((w) => (
              <div key={w} className="flight-sk">
                <i style={{ width: `${w}%` }} />
              </div>
            ))}
          </div>
        )}
      </div>
      {tip && !menu ? tip.row.issue && !tip.sub ? <IssueCard tip={tip} onEnter={() => clearTimeout(timer.current)} onLeave={leave} onClear={() => hide(tip.row)} /> : <FlightTip tip={tip} onEnter={() => clearTimeout(timer.current)} onLeave={leave} onClear={() => hide(tip.row)} /> : null}
      {menu ? <Menu x={menu.x} y={menu.y} sections={rowMenu(menu.row)} onClose={() => setMenu(null)} /> : null}
    </aside>
  );
}

/** Your face for your tasks: your profile photo in the Captains' rounded square, or your initial without one. */
function MeFace({ name, size }: { name: string; size: number }): ReactElement {
  const { photo } = useUI().profile;
  const [failed, setFailed] = useState('');
  return (
    <span className="ag-av cap-face flight-me" style={{ width: size, height: size, fontSize: size * 0.56 }} aria-hidden="true">
      {!photo || failed === photo ? faceInitial(name) : <img src={photo} alt="" draggable={false} onError={() => setFailed(photo)} />}
    </span>
  );
}

function GroupFace({ group, size }: { group: FlightGroup; size: number }): ReactElement {
  if (group.issues) return <MeFace name={group.name} size={size} />;
  return group.captain ? <CaptainFace c={{ ...group.captain, needsYou: false, crewNeedsYou: 0, status: 'idle' }} size={size} /> : <AgentAvatar agent={agentFor(CANVAS)} size={size} />;
}

/** How long a row has been in flight, at the end of its card's footer after a dot, counting up while the card shows. */
function FlightElapsed({ since, done }: { since?: number; done: boolean }): ReactElement | null {
  const now = useNow(1000);
  if (!since || done) return null;
  return (
    <>
      <i aria-hidden="true">·</i>
      <span className="flight-el">{flightElapsed(since, now)}</span>
    </>
  );
}

/**
 * A crew thread's or agent chat's card: what it's working on and for how long, with Clear; it stays while the pointer is
 * on it. A subtask's (`sub`) is the same card about the subtask, with which of its parent's it is; its Clear clears the
 * parent, the row it shows under.
 */
export function FlightTip({ tip: { group, row, top, right, sub }, onEnter, onLeave, onClear }: { tip: Tip; onEnter?: () => void; onLeave?: () => void; onClear?: () => void }): ReactElement {
  const t = useT();
  const status = sub ? sub.item.status : row.status, done = status === 'done';
  return (
    <div className="flight-tip live" role="tooltip" style={{ top, right }} onMouseEnter={onEnter} onMouseLeave={onLeave}>
      <div className="flight-tip-t">{sub ? sub.item.title : row.title}</div>
      {sub ? sub.item.summary ? <p className="flight-tip-s">{sub.item.summary}</p> : null : row.summary ? <p className="flight-tip-s">{row.summary}</p> : null}
      {!sub && row.wait && row.status === 'waiting' ? <p className="flight-tip-w">{row.wait}</p> : null}
      {sub ? <p className="flight-tip-w">{t('agents.inflight.subtaskOf', { n: sub.n, total: sub.total, parent: row.title })}</p> : null}
      <div className="flight-tip-f">
        <GroupFace group={group} size={14} />
        <span className="flight-who" title={group.name}>{group.name}</span>
        <i aria-hidden="true">·</i>
        <span className={status === 'working' || status === 'running' ? 'ag-shimmer' : done ? 'flight-done' : status === 'failed' ? 'flight-failed' : ''}>{t(sub ? SUB_STATUS_KEY[sub.item.status] : STATUS_KEY[row.status])}</span>
        <FlightElapsed since={sub ? sub.item.at : row.since} done={done || status === 'failed'} />
        {row.status === 'done' ? null : <button type="button" className="flight-card-keys" onClick={onClear}><kbd>C</kbd> {t('agents.inflight.clear')}</button>}
      </div>
    </div>
  );
}

/**
 * A Capy issue's card: its title, its whole description drawn as written (numbered steps, nested items, line breaks),
 * scrolling past a max height, and its code and state (and Working while a thread on it works), with Clear; it never changes the state. It stays while the pointer is on it, so
 * you can scroll it, select a command or open a link; it sits beside its row, moved up or down to stay on screen.
 */
export function IssueCard({ tip: { row, top, right }, onEnter, onLeave, onClear }: { tip: Tip; onEnter: () => void; onLeave: () => void; onClear?: () => void }): ReactElement {
  const t = useT();
  const issue = row.issue!;
  return (
    <FlightCard top={top} right={right} measure={row.key + issue.description} onEnter={onEnter} onLeave={onLeave}>
      <div className="flight-tip-t">{row.title}</div>
      {issue.description?.trim() ? <div className="flight-card-body"><Markdown text={issue.description} steps refs /></div> : null}
      <div className="flight-tip-f">
        <StatusIcon s={rowIcon(row)} />
        <span>{issue.code}</span>
        <i aria-hidden="true">·</i>
        <span className={row.status === 'done' ? 'flight-state flight-done' : 'flight-state'}>{row.status === 'done' ? t(STATUS_KEY.done) : issue.state}</span>
        {row.status === 'working' || row.status === 'waiting' ? (
          <>
            <i aria-hidden="true">·</i>
            <span className={row.status === 'working' ? 'ag-shimmer' : ''}>{t(STATUS_KEY[row.status])}</span>
          </>
        ) : null}
        <FlightElapsed since={row.since} done={row.status === 'done'} />
        {row.status === 'done' ? null : <button type="button" className="flight-card-keys" onClick={onClear}><kbd>C</kbd> {t('agents.inflight.clear')}</button>}
      </div>
    </FlightCard>
  );
}

/**
 * The card a row's hover opens (an issue's here, the sidebar's overdue tasks in Overdue.tsx): beside its row, either
 * left of `right` or right of `left`, centred on `top` and moved up or down to stay on screen, measured again when
 * `measure` changes. With `hold`, a card already open keeps its top when `measure` changes and only moves up as far as
 * it needs to stay on screen, so a row leaving it never moves the rest. Past its max height its body scrolls; it takes
 * the pointer, so you can move onto it.
 */
export function FlightCard({ top, right, left, measure, hold, id, role = 'tooltip', label, className, onEnter, onLeave, children }: { top: number; right?: number; left?: number; measure: string; hold?: boolean; id?: string; role?: 'tooltip' | 'dialog'; label?: string; className?: string; onEnter?: () => void; onLeave?: () => void; children: ReactNode }): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const [y, setY] = useState<number | null>(null);
  const placed = useRef(top);
  useLayoutEffect(() => {
    const h = ref.current!.offsetHeight, again = hold && placed.current === top;
    placed.current = top;
    setY((was) => Math.max(12, Math.min(again && was !== null ? was : top - h / 2, window.innerHeight - 12 - h)));
  }, [top, measure]);
  return (
    <div ref={ref} id={id} className={className ? `flight-tip flight-card ${className}` : 'flight-tip flight-card'} role={role} aria-label={label} style={{ top: y ?? top, right, left, visibility: y === null ? 'hidden' : undefined }} onMouseEnter={onEnter} onMouseLeave={onLeave}>
      {children}
    </div>
  );
}
