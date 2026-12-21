// The main window.
import { useEffect, useState, type CSSProperties, type ReactElement } from 'react';
import { afterRender, handleNav, loadAnchor, rollToday, savedAnchor } from './actions';
import { CalendarView } from './CalendarView';
import { useConfig } from './config';
import { useAgentConn, useConn } from './data';
import { useResumeAgentSends } from '../../shared/agentOutbox';
import { trackAgentChips } from './agentChips';
import { trackAgentTabs } from './agentTabs';
import { useDocuments } from './documentsData';
import { documentsModule, taskActivityModule, taskNotesModule } from './editorModules';
import { warmTask, watchTaskIntent } from './taskWarmup';
import { watchImageSizes } from './imageSizes';
import { Tabs, getTabsState, goBack, openTab, openTask, setTabView, type TabRoute } from './Tabs';
import { activeRoute, routeKey, type PageRoute, type TabView } from './tabsModel';
import { SplitView, TabMenu } from './Split';
import { liveQuery, setLiveTab } from './splitBridge';
import { heldReveal, heldScroll, holdReveal, holdScroll, leaveList, returnToList } from './listReturn';
import { Detail } from './Detail';
import { Inbox } from './Inbox';
import { Agents, useTabChats } from './Agents';
import { Conversation } from './Conversation';
import { useFavoritesSync } from './favorites';
import { useFavoriteTabChats } from './FavoritesNav';
import { dragging, installDrag } from './drag';
import { DragPill } from './DragPill';
import { installKeyboard } from './keyboard';
import { Layers } from './layers/Layers';
import { AccountLayer } from './accounts';
import { Settings } from './layers/Settings';
import { bridge, inElectron, revealLabel } from './platform';
import { Setup } from './Setup';
import { needsSetup, showsFirstRun } from '../../shared/setupGate';
import { FirstRun } from './FirstRun';
import { Sidebar } from './Sidebar';
import { SideRail } from './SideRail';
import { NO_FILTERS, getUI, openSettings, setUI, toast, toggleFlight, toggleSidebar, useUI, type UI } from './store';
import { TasksView } from './TasksView';
import { Home } from './Home';
import { SignInNotices } from './SignInNotices';
import { Toasts } from './Toasts';
import { Peek } from './Peek';
import { NoTooltips } from './Tooltips';
import { MediaMenu } from './MediaMenu';
import { AgentPanel, AgentPill } from './AgentPanel';
import { InFlight, useFlightRoom } from './InFlight';
import { listWidth } from './ListRail';
import { AgentColumn, agentWidth } from './AgentColumn';
import { useAgentConnections, useCapyWeb, useDraftSync, useForeground, useIntegrations, useResumeSends, useSharedPrefs } from './integrationsData';
import { selfAvatars } from '../../shared/integrations';
import { offersWorkItems } from '../../shared/agentAdapter';
import { ConnectionLine } from './Connection';
import { UpdateCard } from './UpdateCard';
import { t } from '../../shared/i18n';
import { rich } from '../../shared/i18n/rich';

/** Your Slack pictures, loaded at startup and held, so a reply you send shows your face on its first frame. */
const heldFaces = new Map<string, HTMLImageElement>();

export function App(): ReactElement {
  const ui = useUI(), conn = useConn(), cfg = useConfig();
  const docs = useDocuments(), chats = [...useFavoriteTabChats(), ...useTabChats()], panel = useFlightRoom();
  const [tabMenuAt, setTabMenuAt] = useState<{ tabKey: string; x: number; y: number } | null>(null);
  const Documents = documentsModule.use()?.Documents;
  useEffect(() => {
    const id = requestIdleCallback(() => void Promise.all([documentsModule.preload(), taskNotesModule.preload(), taskActivityModule.preload()]), { timeout: 2000 });
    return () => cancelIdleCallback(id);
  }, []);
  useEffect(() => {
    const intent = watchTaskIntent(), sizes = watchImageSizes();
    return () => {
      intent();
      sizes();
    };
  }, []);
  const picked = ui.sel?.kind === 'task' && ui.page !== 'task' ? ui.sel.id : null;
  useEffect(() => {
    if (picked) warmTask(picked);
  }, [picked]);
  useSharedPrefs();
  useFavoritesSync();
  useDraftSync();
  useForeground();
  useResumeSends();
  useResumeAgentSends(useAgentConn());
  const faces = selfAvatars(useIntegrations().connections).join(' ');
  useEffect(() => {
    for (const url of faces.split(' ').filter(Boolean)) if (!heldFaces.has(url)) heldFaces.set(url, Object.assign(new Image(), { src: url }));
  }, [faces]);
  useEffect(() => trackAgentTabs(), []);
  useEffect(() => trackAgentChips(), []);
  useCapyWeb();
  const flightOffered = offersWorkItems(useAgentConnections()), flight = ui.flight && ui.flightOffered;
  useEffect(() => {
    if (flightOffered !== getUI().flightOffered) setUI({ flightOffered });
  }, [flightOffered]);

  useEffect(() => {
    const offKeys = installKeyboard(), offDrag = installDrag(), offNav = bridge.onNav(handleNav), offScroll = trackScroll();
    // Convex reconnects at once on the window's `online` event and otherwise backs off for up to ~20 s. Waking the Mac
    // or coming back to the window fires it too, so a connection that died meanwhile is back before you look; it does
    // nothing while connected.
    const reconnect = () => window.dispatchEvent(new Event('online'));
    const offWake = bridge.onWake(reconnect);
    window.addEventListener('focus', reconnect);
    const offMedia = bridge.onMedia((e) => {
      if (e.kind === 'saved') toast(rich(t('shell.media.downloaded'), { name: <b>{e.name}</b> }), false, 'success', { label: revealLabel('Reveal'), run: () => bridge.revealFile(e.path) });
      else if (e.kind === 'held') toast(rich(t('shell.media.held'), { name: <b>{e.name}</b> }), false, 'info', { label: revealLabel('Reveal'), run: () => bridge.revealFile(e.path) });
      else if (e.kind === 'copied') toast(t(e.what === 'Video' ? 'shell.media.videoCopied' : 'shell.media.imageCopied'), false, 'success');
      else toast(e.text, false, 'error');
    });
    const iv = setInterval(() => {
      rollToday();
      if (!dragging()) setUI((s) => ({ tick: s.tick + 1 }));
    }, 20000);
    window.addEventListener('focus', rollToday);
    document.addEventListener('visibilitychange', rollToday);
    return () => {
      offKeys();
      offDrag();
      offNav();
      offMedia();
      offWake();
      window.removeEventListener('focus', reconnect);
      offScroll();
      clearInterval(iv);
      window.removeEventListener('focus', rollToday);
      document.removeEventListener('visibilitychange', rollToday);
    };
  }, []);
  useEffect(() => setTabView(currentView()));
  useEffect(() => {
    document.body.dataset.density = ui.density;
  }, [ui.density]);
  useEffect(() => {
    const id = getUI().detail, route = activeRoute(getTabsState());
    if (id && !(route.kind === 'task' && route.id === id)) openTask(id);
    else if (!id && route.kind === 'task') goBack();
  }, [ui.detail]);

  const page = (ui: UI): ReactElement => ui.page === 'home' ? <Home loading={!conn.ready} /> : ui.page === 'task' ? (conn.ready ? <Detail /> : <section className="view" />) : ui.page === 'inbox' ? <Inbox onOpenSettings={() => openSettings('integrations')} /> : ui.page === 'agents' ? <Agents /> : ui.page === 'chat' ? (ui.chat ? <Conversation key={ui.chat} id={ui.chat} /> : <section className="view" />) : ui.page === 'documents' ? (Documents ? <Documents selectedDocumentId={ui.document} onOpenDocument={openDocument} onDocumentDeleted={() => openTab({ kind: 'documents' })} /> : <section className="view" />) : ui.page === 'settings' ? <Settings /> : ui.page === 'tasks' ? <TasksView loading={!conn.ready} /> : <CalendarView loading={!conn.ready} />;

  if (inElectron && showsFirstRun(cfg)) return <FirstRun />;
  if (needsSetup(cfg, conn)) return <Setup error={conn.error} />;
  return (
    <div className={`win ${ui.sideHidden ? 'side-hidden' : ''} ${flight ? 'flight-open' : ''}`} style={{ ...(ui.sideW === null ? {} : { '--side-user': `${ui.sideW}px` }), '--list-user': `${listWidth(ui.agentListW)}px`, '--agent-user': `${agentWidth(ui.agentW)}px` } as CSSProperties}>
      <Sidebar />
      <SideRail hidden={ui.sideHidden} />
      <div className="frame">
        <Tabs documents={docs.documents} chats={chats} shortcutsEnabled={!ui.layers.length} sidebarHidden={ui.sideHidden} onToggleSidebar={toggleSidebar} flightOpen={flight} onToggleFlight={ui.flightOffered ? toggleFlight : undefined} onNavigate={navigate} onTabMenu={(key, x, y) => setTabMenuAt({ tabKey: key, x, y })} />
        <div className="cards">
          <main className="panel" ref={panel}>
            <div className="views"><SplitView page={page} paneUI={paneUI} /></div>
          </main>
          {flight ? <InFlight /> : null}
          <AgentColumn open={ui.agent && !ui.agentMin}>
            <AgentPanel />
          </AgentColumn>
        </div>
      </div>
      {ui.agent && ui.agentMin ? <AgentPill /> : null}
      {tabMenuAt ? <TabMenu {...tabMenuAt} onClose={() => setTabMenuAt(null)} /> : null}
      <Layers />
      <AccountLayer />
      {ui.sideHidden ? <ConnectionLine floating /> : null}
      <UpdateCard />
      <SignInNotices />
      <Toasts />
      <MediaMenu />
      <DragPill />
      <Peek />
      <NoTooltips />
    </div>
  );
}

function navigate(route: TabRoute, view?: TabView): void {
  const prev = getUI();
  setLiveTab(routeKey(route));
  if (route.kind === 'task') {
    if (prev.page !== 'task') leaveList(routeKey(route.from ?? { kind: 'tasks' }));
    if (!(prev.page === 'task' && prev.detail === route.id)) setUI({ page: 'task', detail: route.id, sel: { kind: 'task', id: route.id }, picked: [], editing: null, peek: null });
  } else if (!isShowing(prev, route)) {
    const back = prev.page === 'task' && prev.detail;
    setUI({ page: route.kind === 'project' ? 'tasks' : route.kind === 'document' ? 'documents' : route.kind, project: route.kind === 'project' ? route.id : null, document: route.kind === 'document' ? route.id : null, chat: route.kind === 'chat' ? route.id : null, tag: back ? prev.tag : null, sel: back ? { kind: 'task', id: back } : null, picked: [], detail: null });
    if (back) {
      returnToList(routeKey(route), back);
      afterRender(() => {
        if (heldReveal() !== back) return;
        holdReveal(null);
        liveQuery(`.row[data-task="${back}"]`)?.scrollIntoView({ block: 'nearest' });
      });
    }
  }
  if (view) applyView(view);
}

/** What each tab keeps of its own; display properties, density and the like stay app-wide. */
const VIEW_KEYS = ['layout', 'group', 'order', 'hidden', 'showEmpty', 'showSubtasks', 'filters', 'tag', 'collapsed', 'calView', 'agentChat', 'agentShown'] as const;
type TabScroll = { page: string; sel: string; top: number };
let scroll: TabScroll | null = null;

function currentView(): TabView {
  const ui = getUI();
  return { ...Object.fromEntries(VIEW_KEYS.map((k) => [k, ui[k]])), anchor: savedAnchor(ui.anchor), scroll };
}

/** What a tab's saved view sets in the UI. */
function viewPatch(ui: UI, view: TabView): Partial<UI> {
  const patch: Record<string, unknown> = { anchor: loadAnchor(view.anchor) };
  for (const k of VIEW_KEYS) {
    const value = view[k], current = ui[k];
    if (value === undefined || (value !== null && current !== null && typeof value !== typeof current) || Array.isArray(value) !== Array.isArray(current)) continue;
    patch[k] = k === 'filters' ? { ...NO_FILTERS, ...(value as object) } : value;
  }
  return patch as Partial<UI>;
}

/**
 * The UI a split view's unfocused pane draws its tab from (Split.tsx): the live UI with the page that tab shows (as
 * navigate sets it) and its saved view, and with nothing selected, picked, being edited or waiting to be opened, so it
 * never acts on the window.
 */
function paneUI(route: TabRoute, view: TabView | undefined): UI {
  const ui = getUI();
  const page: Partial<UI> = route.kind === 'task'
    ? { page: 'task', detail: route.id }
    : { page: route.kind === 'project' ? 'tasks' : route.kind === 'document' ? 'documents' : route.kind, project: route.kind === 'project' ? route.id : null, document: route.kind === 'document' ? route.id : null, chat: route.kind === 'chat' ? route.id : null, detail: null, tag: null };
  const idle: Partial<UI> = { sel: null, picked: [], pickAnchor: null, editing: null, peek: null, inboxFocus: null, inboxItem: null, agentFocus: null, agentSeek: null, ghost: null, dropBlock: null, dropDay: null, lift: null, moving: null, pill: null, flash: null };
  return { ...ui, ...page, ...idle, ...(view ? viewPatch(ui, view) : {}) };
}

function applyView(view: TabView): void {
  setUI(viewPatch(getUI(), view));
  const s = view.scroll as Partial<TabScroll> | null | undefined;
  scroll = s && typeof s.page === 'string' && typeof s.sel === 'string' && typeof s.top === 'number' ? { page: s.page, sel: s.sel, top: s.top } : null;
  const restore = scroll;
  holdScroll(restore);
  if (restore) afterRender(() => {
    if (heldScroll() !== restore) return;
    holdScroll(null);
    const el = getUI().page === restore.page ? liveQuery(`.views ${restore.sel}`) : null;
    if (el) el.scrollTop = restore.top;
  });
}

/** Remembers where the page in the active tab is scrolled, once scrolling settles. */
function trackScroll(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onScroll = (event: Event) => {
    const el = event.target;
    if (!(el instanceof HTMLElement) || !el.closest('.panel .views') || el.closest('.split-pane:not(.live)') || !el.classList[0]) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!el.isConnected) return;
      scroll = { page: getUI().page, sel: `.${CSS.escape(el.classList[0])}`, top: Math.round(el.scrollTop) };
      setTabView(currentView());
    }, 150);
  };
  document.addEventListener('scroll', onScroll, true);
  return () => {
    clearTimeout(timer);
    document.removeEventListener('scroll', onScroll, true);
  };
}

/** A duplicate tab, or another copy of the same page, keeps the view as it is: filters, selection and scroll. */
function isShowing(ui: UI, route: PageRoute): boolean {
  const page = route.kind === 'project' ? 'tasks' : route.kind === 'document' ? 'documents' : route.kind;
  return ui.page === page && ui.project === (route.kind === 'project' ? route.id : null) && ui.document === (route.kind === 'document' ? route.id : null) && ui.chat === (route.kind === 'chat' ? route.id : null);
}

function openDocument(id: string): void {
  openTab({ kind: 'document', id });
}
