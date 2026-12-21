import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { I, ProjectIcon, StatusIcon } from './icons';
import { GridIcon } from './agentsUi';
import { activeRoute, dragSlot, pageKey, routeKey, stripKeyTarget, tabAt, tabDragStep, tabShortcut, type TabRoute, type TabView } from './tabsModel';
import { tabsStore } from './tabsStore';
import { useModel } from './data';
import { fileName, filePathOf, isFileDocument } from './MarkdownView';
import { splitDragCancel, splitDragDrop, splitDragMove, splitDragOn, usePairedTab } from './splitBridge';
import './Tabs.css';
import { keyCap, keyText } from './platform';
import { useT } from '../../shared/i18n/react';

export type { TabRoute } from './tabsModel';

export const openTab = (route: TabRoute): void => tabsStore.open(route);
/** Opens a copy of the active tab right after it. */
export const duplicateTab = (): void => tabsStore.duplicate();
export const selectTab = (key: string): void => tabsStore.select(key);
/** Opens a route in a tab of its own, right after the active tab. */
export const openNewTab = (route: TabRoute): void => tabsStore.newTab(route);
/** Opens a task page in the current tab. */
export const openTask = (id: string): void => tabsStore.openTask(id);
/** Leaves a task page for the page it was opened from. */
export const goBack = (): void => tabsStore.back();
/** A page's own step back (Documents: up one folder), tried before the tab history. */
let localBack: (() => void) | null = null;
const localBackListeners = new Set<() => void>();
export function setLocalBack(fn: (() => void) | null): void {
  localBack = fn;
  localBackListeners.forEach((l) => l());
}
const useLocalBack = () => useSyncExternalStore((l) => (localBackListeners.add(l), () => localBackListeners.delete(l)), () => !!localBack);
export const goPrevious = (): void => (localBack ? localBack() : tabsStore.previous());
export const goNext = (): void => tabsStore.next();
export const getTabsState = tabsStore.getState;
export const getTabView = tabsStore.getView;
export const setTabView = tabsStore.setView;
export const subscribeTabs = tabsStore.subscribe;
export const useTabs = () => useSyncExternalStore(tabsStore.subscribe, tabsStore.getState);
export const useTabsHistory = () => useSyncExternalStore(tabsStore.subscribe, tabsStore.getHistory);
const useTabViews = () => useSyncExternalStore(tabsStore.subscribe, tabsStore.getViews);

export interface TabDocument {
  _id: string;
  title: string;
}

/** An agent chat or Captain an Agents tab can be open on, by its Agents key. */
export interface TabChat {
  key: string;
  title: string;
  icon: ReactNode;
}

export interface TabsProps {
  /** `view` is set when switching to another open tab (and at launch): that tab's own view to show. */
  onNavigate: (route: TabRoute, view?: TabView) => void;
  documents?: readonly TabDocument[];
  chats?: readonly TabChat[];
  shortcutsEnabled?: boolean;
  /** With onToggleSidebar, the tab bar leads with the sidebar toggle and makes room for the window buttons while the sidebar is hidden. */
  sidebarHidden?: boolean;
  onToggleSidebar?: () => void;
  /** With onToggleFlight, the tab bar ends with the In flight panel's toggle. */
  flightOpen?: boolean;
  onToggleFlight?: () => void;
  /** A right-click on a tab, for its menu (Move out of split, Close tab); without it a tab has no menu. */
  onTabMenu?: (key: string, x: number, y: number) => void;
}

const documentIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M8.3 1.8H4a1.4 1.4 0 0 0-1.4 1.4v7.6A1.4 1.4 0 0 0 4 12.2h6a1.4 1.4 0 0 0 1.4-1.4V4.9L8.3 1.8Z M8 2v3h3 M5 7.5h4 M5 9.5h3" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
export const inboxIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M1.8 8 3.4 3.3a.9.9 0 0 1 .8-.6h5.6a.9.9 0 0 1 .8.6L12.2 8v2.5a.9.9 0 0 1-.9.9H2.7a.9.9 0 0 1-.9-.9Z M1.8 8h2.9l.8 1.3h3l.8-1.3h2.9" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
  </svg>
);
const closeIcon = (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <path d="m3.5 3.5 5 5m0-5-5 5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
);

interface Destination {
  route: TabRoute;
  title: string;
  icon: ReactNode;
  /** Keeps the tab's hover label, so a name cut short can still be read in full. */
  tooltip?: boolean;
}

/** A tab being dragged: where it started, how far it has moved, and the slot it would drop into. */
interface TabDrag {
  key: string;
  pointer: number;
  startX: number;
  startY: number;
  dx: number;
  from: number;
  to: number;
  lefts: number[];
  widths: number[];
  gap: number;
  started: boolean;
  settling: boolean;
  /** Over the view, where letting go splits it instead of moving the tab. */
  out?: boolean;
}

/** The offset that puts the dragged tab exactly in slot `to`. */
const slotOffset = (d: TabDrag): number => d.to > d.from ? d.lefts[d.to] + d.widths[d.to] - d.lefts[d.from] - d.widths[d.from] : d.lefts[d.to] - d.lefts[d.from];

export function Tabs({ onNavigate, documents = [], chats = [], shortcutsEnabled = true, sidebarHidden = false, onToggleSidebar, flightOpen = false, onToggleFlight, onTabMenu }: TabsProps): ReactElement {
  const state = useTabs(), t = useT(), m = useModel();
  const views = useTabViews();
  const history = useTabsHistory();
  const hasLocalBack = useLocalBack();
  const paired = usePairedTab();
  const [drag, setDrag] = useState<TabDrag | null>(null);
  const root = useRef<HTMLDivElement>(null), strip = useRef<HTMLDivElement>(null), dragRef = useRef<TabDrag | null>(null), justDragged = useRef(false);
  const unfollow = useRef<(() => void) | null>(null);
  const navigate = useRef(onNavigate);
  navigate.current = onNavigate;
  const destinations: Destination[] = [
    { route: { kind: 'home' }, title: t('home.title'), icon: I.home },
    { route: { kind: 'inbox' }, title: t('tasks.place.inbox'), icon: inboxIcon },
    { route: { kind: 'tasks' }, title: t('tasks.title'), icon: I.list },
    { route: { kind: 'agents' }, title: t('tasks.place.agents'), icon: <GridIcon size={14} /> },
    { route: { kind: 'cal' }, title: t('tasks.place.calendar'), icon: I.cal },
    { route: { kind: 'documents' }, title: t('tasks.place.documents'), icon: documentIcon },
    { route: { kind: 'settings' }, title: t('settings.title'), icon: I.gear },
    ...m.projects.map((p): Destination => ({ route: { kind: 'project', id: p._id }, title: p.name, icon: <ProjectIcon c={p.color} icon={p.icon} /> })),
    ...documents.map((d): Destination => ({ route: { kind: 'document', id: d._id }, title: d.title || t('shell.tabs.untitledDoc'), icon: documentIcon })),
  ];
  const describe = (route: TabRoute): Destination => {
    if (route.kind === 'task') {
      const task = m.task(route.id);
      return { route, title: task?.title || t('tasks.task'), icon: <StatusIcon s={task?.status ?? 'todo'} /> };
    }
    if (route.kind === 'agents') {
      const chat = chats.find((c) => c.key === views[routeKey(route)]?.agentChat);
      if (chat) return { route, title: chat.title, icon: chat.icon, tooltip: true };
    }
    if (route.kind === 'chat') {
      const chat = chats.find((c) => c.key === route.id);
      return chat ? { route, title: chat.title, icon: chat.icon, tooltip: true } : { route, title: t('shell.tabs.chat'), icon: <GridIcon size={14} /> };
    }
    if (route.kind === 'document' && isFileDocument(route.id)) return { route, title: fileName(filePathOf(route.id)), icon: documentIcon, tooltip: true };
    return destinations.find((item) => pageKey(item.route) === pageKey(route)) ?? {
      route, title: route.kind === 'project' ? t('tasks.project') : t('tasks.place.document'), icon: route.kind === 'project' ? <ProjectIcon /> : documentIcon,
    };
  };
  const setDragState = (next: TabDrag | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  useEffect(() => {
    navigate.current(activeRoute(tabsStore.getState()), tabsStore.takeView());
    root.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [state.active]);

  useEffect(() => {
    if (!shortcutsEnabled) return;
    const onKey = (event: KeyboardEvent) => {
      const shortcut = tabShortcut(event);
      if (!shortcut) return;
      event.preventDefault();
      event.stopPropagation();
      if (shortcut.kind === 'duplicate') tabsStore.duplicate();
      else if (shortcut.kind === 'back') goPrevious();
      else if (shortcut.kind === 'forward') tabsStore.next();
      else if (shortcut.kind === 'close') tabsStore.close();
      else if (shortcut.kind === 'select') {
        const route = tabAt(tabsStore.getState(), shortcut.index);
        if (route) tabsStore.select(routeKey(route));
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [shortcutsEnabled]);

  useEffect(() => {
    if (!drag?.started || drag.settling) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onDragEnd('cancel');
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [drag]);
  useEffect(() => () => unfollow.current?.(), []);

  // A pressed tab follows the pointer through the whole window, not just over the tab: the first move of a quick pull
  // down can already be past the tab, and the release can land anywhere, so every press ends on its release, a cancel,
  // Escape or the window losing focus.
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>, key: string, index: number) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || dragRef.current || state.tabs.length < 2) return;
    const tabs = Array.from(strip.current?.querySelectorAll<HTMLElement>('.tabs-tab') ?? []);
    if (tabs.length !== state.tabs.length) return;
    const tab = event.currentTarget;
    setDragState({
      key, pointer: event.pointerId, startX: event.clientX, startY: event.clientY, dx: 0, from: index, to: index,
      lefts: tabs.map((el) => el.offsetLeft), widths: tabs.map((el) => el.offsetWidth),
      gap: parseFloat(getComputedStyle(strip.current!).columnGap) || 0, started: false, settling: false,
    });
    const follow = (e: PointerEvent) => {
      const d = dragRef.current, step = d && !d.settling ? tabDragStep(d.pointer, e) : null;
      if (step === 'move') follower.current.move(e, tab);
      else if (step) follower.current.end(step, e.type === 'pointerup');
    };
    const lost = () => follower.current.end('cancel');
    const types = ['pointermove', 'pointerup', 'pointercancel', 'pointerdown'] as const;
    for (const type of types) window.addEventListener(type, follow, true);
    window.addEventListener('blur', lost);
    unfollow.current = () => {
      for (const type of types) window.removeEventListener(type, follow, true);
      window.removeEventListener('blur', lost);
      document.documentElement.classList.remove('tab-dragging');
      unfollow.current = null;
    };
  };
  const onDragMove = (event: PointerEvent, tab: HTMLElement) => {
    const d = dragRef.current;
    if (!d) return;
    const raw = event.clientX - d.startX;
    if (!d.started && Math.abs(raw) < 4 && !(splitDragOn() && Math.abs(event.clientY - d.startY) >= 4)) return;
    if (!d.started) {
      if (tab.isConnected) tab.setPointerCapture(event.pointerId);
      document.documentElement.classList.add('tab-dragging');
    }
    const { dx, to } = dragSlot(d.lefts, d.widths, d.from, raw);
    const out = splitDragMove(event.clientX, event.clientY, d.key, describe(state.tabs[d.from]).title);
    setDragState({ ...d, dx: out ? 0 : dx, to: out ? d.from : to, started: true, out });
  };
  const onDragEnd = (how: 'drop' | 'cancel', released = false) => {
    const d = dragRef.current;
    if (!d || d.settling) return;
    unfollow.current?.();
    if (!d.started) return setDragState(null);
    if (released) {
      justDragged.current = true;
      window.setTimeout(() => { justDragged.current = false; }, 0);
    }
    const cancel = how === 'cancel';
    if (d.out && !cancel) splitDragDrop(d.key);
    else splitDragCancel();
    const to = cancel || d.out ? d.from : d.to;
    const settled = { ...d, to, settling: true };
    setDragState({ ...settled, dx: slotOffset(settled) });
    window.setTimeout(() => {
      flushSync(() => setDragState(null));
      if (to !== d.from) tabsStore.move(d.key, to);
    }, 160);
  };
  const follower = useRef({ move: onDragMove, end: onDragEnd });
  follower.current = { move: onDragMove, end: onDragEnd };
  const shiftOf = (index: number): number => {
    if (!drag?.started || index === drag.from) return 0;
    const width = drag.widths[drag.from] + drag.gap;
    if (drag.from < drag.to && index > drag.from && index <= drag.to) return -width;
    if (drag.to < drag.from && index >= drag.to && index < drag.from) return width;
    return 0;
  };

  return (
    <div className="tabs-strip" ref={root}>
      {onToggleSidebar ? (
        <div className="tabs-lights" aria-hidden="true">
          <div className="lights">
            <i />
            <i />
            <i />
          </div>
        </div>
      ) : null}
      <div className="tabs-nav" aria-label={t('shell.tabs.nav')}>
        {onToggleSidebar ? <button type="button" className="tabs-side" aria-label={sidebarHidden ? t('shell.tabs.showSidebar') : t('shell.tabs.hideSidebar')} aria-expanded={!sidebarHidden} title={keyText(`${sidebarHidden ? t('shell.tabs.showSidebar') : t('shell.tabs.hideSidebar')}  ⌘\\`)} onClick={onToggleSidebar}>{I.sidebar}</button> : null}
        <button type="button" aria-label={t('shell.back')} title={keyText(`${t('shell.back')}  ⌘[`)} disabled={!history.canBack && !hasLocalBack} onClick={goPrevious}>{I.left}</button>
        <button type="button" aria-label={t('shell.forward')} title={keyText(`${t('shell.forward')}  ⌘]`)} disabled={!history.canForward} onClick={goNext}>{I.right}</button>
      </div>
      <div className={`tabs-scroll ${drag?.started ? 'dragging' : ''}`} ref={strip} role="tablist" aria-label={t('shell.tabs.list')} onClickCapture={(event) => {
        if (!justDragged.current) return;
        event.preventDefault();
        event.stopPropagation();
      }} onKeyDown={(event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        const next = stripKeyTarget(state, event.key);
        if (next === null) return;
        event.preventDefault();
        event.stopPropagation();
        tabsStore.select(routeKey(state.tabs[next]));
        root.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
      }}>
        {state.tabs.map((route, index) => {
          const key = routeKey(route), item = describe(route), isActive = key === state.active, lifted = drag?.started && drag.key === key;
          const style: CSSProperties | undefined = lifted ? { transform: `translateX(${drag.dx}px)` } : shiftOf(index) ? { transform: `translateX(${shiftOf(index)}px)` } : undefined;
          return (
            <div className={`tabs-tab ${isActive ? 'on' : ''} ${lifted ? 'lifted' : ''} ${lifted && drag.settling ? 'settling' : ''} ${lifted && drag.out ? 'out' : ''} ${key === paired ? 'paired' : ''}`} key={key} data-tab={key} role="presentation" style={style}
              onPointerDown={(event) => onPointerDown(event, key, index)}
              onContextMenu={onTabMenu ? (event) => {
                event.preventDefault();
                onTabMenu(key, event.clientX, event.clientY);
              } : undefined}
              onAuxClick={(event) => {
                if (event.button === 1) {
                  event.preventDefault();
                  tabsStore.close(key);
                }
              }}>
              <button className="tabs-select" role="tab" aria-selected={isActive} tabIndex={isActive ? 0 : -1} data-keep-title={item.tooltip || undefined} title={`${item.title}${index < 8 ? `  ${keyCap(`⌘${index + 1}`)}` : index === state.tabs.length - 1 ? `  ${keyCap('⌘9')}` : ''}`} onClick={() => tabsStore.select(key)}>
                <span className="tabs-glyph" aria-hidden="true">{item.icon}</span>
                <span className="tabs-label">{item.title}</span>
              </button>
              <button className="tabs-close" aria-label={t('shell.tabs.closeNamed', { name: item.title })} title={`${t('shell.tabs.close')}${isActive ? `  ${keyCap('⌘W')}` : ''}`} onClick={() => tabsStore.close(key)}>{closeIcon}</button>
            </div>
          );
        })}
      </div>
      <button className="tabs-add" aria-label={t('shell.tabs.duplicate')} title={keyText(`${t('shell.tabs.duplicate')}  ⌘T`)} onClick={duplicateTab}>{I.plus}</button>
      <div className="tabs-drag" />
      {onToggleFlight ? <button type="button" className={`tabs-flight ${flightOpen ? 'on' : ''}`} aria-label={flightOpen ? t('shell.tabs.hideFlight') : t('shell.tabs.showFlight')} aria-expanded={flightOpen} title={`${flightOpen ? t('shell.tabs.hideFlight') : t('shell.tabs.showFlight')}  F`} onClick={onToggleFlight}>{I.flight}</button> : null}
    </div>
  );
}
