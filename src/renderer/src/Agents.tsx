// Agents: every agent chat, Inbox-style. One list by recency with what needs you pinned on top (the avatar's
// badge carries the state), and the chat beside it showing the last exchange with the rest folded. The
// question card, outputs, lightbox and reply box are the Inbox's own.
import { liveQuery } from './splitBridge';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { chatEntries, chatKeyOf, chatTail, elapsed, finishedChats, foldFor, inTail, workedFor, lastExchange, lastSent, sentTexts, staleLine, youFilePages, chatSends, type Chat, type ChatEntry, type YouFiles } from '../../shared/agents';
import { previewReady, useCanvasMedia, useCanvasOutboxFrom, useConnectedFrom, type CanvasSend } from '../../shared/integrations';
import { canvasWaiting } from '../../shared/waiting';
import { canvasChatUrl, chatRefOf } from '../../shared/canvasLink';
import { chatLink } from '../../shared/chatLink';
import { timeBreaks } from '../../shared/chatTime';
import { idOf } from '../../shared/types';
import { openMenu, openQuick, openTaskPanel } from './actions';
import { getModel, pushUndoStep, useModel } from './data';
import { useFlip } from './motion';
import { agentFor, AgentAvatar, AgentPaneHead, ChatBadge, ThinkingIcon, useAgents, useKnownChats, useNow } from './agentsUi';
import { I, StatusIcon } from './icons';
import { canvasMedia, CanvasOutputs, CanvasQuestion, fileIcon, Lightbox, ListSkeleton, Menu, Reply, taskIcon, unreadIcon, type Action, type Shown } from './Inbox';
import { AgentButton } from './AgentButton';
import { Offline, useLoadState } from './Connection';
import { AgentRow, ChatRow, DraftChatPane, SectionHead, MakeAgentDialog, StarterPane, StarterRow, type AgentDraft } from './AgentsBeta';
import { PlainChatPane, plainOf } from './PlainChat';
import { plainArchive, plainDelete, plainRead, plainRename, usePlainChats, type AgentConn } from '../../shared/agentClient';
import { useAgentConn } from './data';
import { chatFace, useChatMakers } from './chatFace';
import { archivedChats, capyChatKey, panelChats, panelSections, panelTitle, plainChatState, plainChatUrl, plainKey, plainWaiting, STARTER_AGENT, type CapyChat, type PanelChat, type PlainPanelChat } from '../../shared/agentsPanel';
import { ListRail } from './ListRail';
import { useCapyChatsFrom } from '../../shared/integrations';
import { clearCaptainFrom, syncError, integrationError, openExternal, prefetchCaptain, relativeTime, useAgentConnections, useCaptains, useIntegrations, type IntegrationsSource } from './integrationsData';
import { invalidateToastUndo, layerOpen, setUI, toast, usePaneLive, useUI } from './store';
import { Folded } from './Folded';
import { Markdown } from './Markdown';
import { useStickToBottom } from './autoGrow';
import { placeFor, useChatPlace } from './chatPlace';
import { JumpToLatest } from './JumpToLatest';
import { archiveIcon as clearIcon, CaptainPane, CaptainRow, flashMessage, MessageActions, TimeBreak } from './Captains';
import { followArrived, followRejoin, followScrolled, nearBottom, startFollow } from '../../shared/chatScroll';
import type { TabChat } from './Tabs';
import { captainUrl, type Captain } from '../../shared/captains';
import { SendLine } from './SendLine';
import { openFile, SentFileChip } from './attachFiles';
import { Downloadable } from './download';
import { canvasOriginal } from '../../shared/downloads';
import { agentRows, shownRow } from '../../shared/shownRow';
import { mediaFor, waitingLine, withoutFilesLine, type LocalMedia, type SendStatus } from '../../shared/outbox';
import { archiveCaptainUndoable, archiveCapyChatUndoable, archiveChatUndoable, archivePlainUndoable, createArchiveGuard, neighbourOf, type ArchiveUndoUi } from '../../shared/archiveUndo';
import { ArchiveConfirm, archiveConfirm, type ArchiveConfirmStore } from './ArchiveConfirm';
import { ViewTabs, type ViewTab } from './ViewTabs';
import { favoriteAction, removeFavorite } from './favorites';
import { trunc } from '../../shared/time';
import './Inbox.css';
import './Agents.css';
import './cards/cards.css';
import './uploads.css';
import { CANVAS, CANVAS_NAME } from '../../shared/canvasAgent';
import { t as tr } from '../../shared/i18n';
import { useT } from '../../shared/i18n/react';

/** Photos and videos on a message of yours, opening in the lightbox; any other file as a chip that opens in its Mac app. */
function YouMedia({ media, onShow }: { media?: readonly LocalMedia[]; onShow: (s: Shown) => void }): ReactElement | null {
  const t = useT();
  if (!media?.length) return null;
  const pics = media.filter((m) => !m.file), list = pics.map((m) => (m.video ? { url: '', video: m.url } : { url: m.url, width: m.width, height: m.height }));
  return (
    <div className="ag-files">
      {media.map((m, i) => (m.file ? (
        <SentFileChip key={i} name={m.name} type={m.file.type} bytes={m.file.bytes} page={m.file.page} original={() => Promise.resolve(m.url)} onOpen={() => void openFile(m.name, m.url).then((failed) => failed && toast(t('agents.list.openFailed', { name: m.name, error: failed }), false, 'error'))} />
      ) : (
        <Downloadable key={i} name={m.name} original={() => Promise.resolve(m.url)} onOpen={() => onShow({ images: list, start: pics.indexOf(m) })}>
          <button type="button" className="ag-file ag-file-pic" title={m.name} aria-label={t(m.video ? 'agents.list.play' : 'agents.list.viewFile', { name: m.name })} onClick={() => onShow({ images: list, start: pics.indexOf(m) })}>
            {m.video ? <video src={m.url} muted preload="metadata" /> : <img src={m.url} alt={m.name} />}
            {m.video ? <span className="ag-file-play" aria-hidden="true">▶</span> : null}
          </button>
        </Downloadable>
      )))}
    </div>
  );
}

/**
 * The files you sent as the agent keeps them (its `user` event), for a message whose local copies this device no longer has:
 * thumbnails from short-lived signed links (a video's poster, an animated GIF as is) that open in the lightbox. Audio opens
 * in the browser; a file the agent is still copying waits, and one it couldn't serve offers a retry.
 */
function YouCanvasFiles({ files, source, onShow }: { files: YouFiles; source: IntegrationsSource; onShow: (s: Shown) => void }): ReactElement {
  const t = useT();
  const { item, list } = files;
  const { media, retry } = useCanvasMedia(item, list.map((f) => f.fileId), (id, fileId) => canvasMedia(source, id, fileId));
  const { pages, at } = youFilePages(list, media);
  return (
    <div className="ag-files">
      {list.map((f, i) => {
        const p = media[i], m = previewReady(p);
        const label = p === 'unavailable' ? t('agents.list.retryPreview', { name: f.name }) : p === 'preparing' ? t('agents.list.preparing', { name: f.name }) : t(f.kind === 'video' ? 'agents.list.play' : f.kind === 'audio' ? 'agents.list.openFile' : 'agents.list.viewFile', { name: f.name });
        const open = () => (p === 'unavailable' ? retry(f.fileId) : m && f.kind === 'audio' ? openExternal(m.url) : at[i]! >= 0 ? onShow({ images: pages, start: at[i]! }) : undefined);
        const original = canvasOriginal(() => canvasMedia(source, item._id, f.fileId));
        if (f.kind === 'audio') return <Downloadable key={f.fileId} name={f.name} original={original} onOpen={open}><button type="button" className="ag-file" title={label} aria-label={label} disabled={!m && p !== 'unavailable'} onClick={open}>{fileIcon}<span>{f.name}</span></button></Downloadable>;
        return (
          <Downloadable key={f.fileId} name={f.name} original={original} onOpen={open}>
          <button type="button" className="ag-file ag-file-pic" title={p === 'unavailable' ? t('agents.list.previewUnavailable') : f.name} aria-label={label} disabled={!m && p !== 'unavailable'} onClick={open}>
            {!m ? <span className="ag-file-wait">{p === 'unavailable' ? '↻' : null}</span> : f.kind === 'video' ? (m.posterUrl ? <img src={m.posterUrl} alt={f.name} /> : <video src={m.url} muted preload="metadata" />) : <img src={m.url} alt={f.name} />}
            {f.kind === 'video' && m ? <span className="ag-file-play" aria-hidden="true">▶</span> : null}
          </button>
          </Downloadable>
        );
      })}
    </div>
  );
}

const externalIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5.2 3H3v8h8V8.8M7.8 3H11v3.2M10.7 3.3 6.3 7.7" />
  </svg>
);
const archiveIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
    <rect x="1.8" y="2.5" width="10.4" height="3" rx=".8" />
    <path d="M2.8 5.5v5.2a.8.8 0 0 0 .8.8h6.8a.8.8 0 0 0 .8-.8V5.5M5.6 8h2.8" />
  </svg>
);


/** Whether the row a right-click menu was opened on is still where it was; offsetTop ignores scrolling, so only a move counts. */
export function rowHolds(list: Pick<ParentNode, 'querySelectorAll'> | null, menu: { key: string; top: number }): boolean {
  return [...(list?.querySelectorAll<HTMLElement>('[data-flip]') ?? [])].some((n) => n.dataset.flip === menu.key && Math.abs(n.offsetTop - menu.top) < 1);
}

const canvasFace = agentFor(CANVAS);

/** How often an Agents view with an agent chat open checks the agent for news. */
const LIVE_SYNC_MS = 8_000;
/** How often an Agents view showing agent chats only in its list does. */
const LIST_SYNC_MS = 30_000;

/** Copies a chat as its name linked to its URL; plain-text fields get "name url". */
export function copyChatLink(title: string, url: string): void {
  const { html, text } = chatLink(title, url);
  const item = new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) });
  void navigator.clipboard.write([item]).then(() => toast(tr('agents.list.linkCopied'), false, 'success'), () => toast(tr('agents.list.copyFailed'), false, 'error'));
}

/** Links the chat to a task: open the linked one, pick another, make one, or unlink. */
function pickTask(source: IntegrationsSource, chat: Chat): void {
  const fail = (e: unknown) => toast(integrationError(e), false, 'error');
  const link = (taskId: string | null) => void source.linkChat(chat.ref, taskId).catch(fail);
  const linked = chat.taskId ? getModel().task(chat.taskId) : undefined;
  openMenu({
    placeholder: tr('agents.list.linkTaskFind'),
    width: 460,
    items: (q) => {
      const m = getModel();
      const hits = m.tasks
        .filter((t) => t.status !== 'canceled' && t._id !== chat.taskId && `${idOf(t)} ${t.title}`.toLowerCase().includes(q.toLowerCase()))
        .sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || b.createdAt - a.createdAt)
        .slice(0, 8)
        .map((t) => ({ label: t.title, icon: <StatusIcon s={t.status} />, sub: <span className="id">{idOf(t)}</span>, sec: tr('agents.list.menuTasks'), run: () => link(t._id) }));
      const head = linked && !q ? [
        { label: tr('agents.list.openId', { id: idOf(linked) }), icon: I.right, sec: tr('agents.list.menuLinked'), run: () => openTaskPanel(linked) },
        { label: tr('agents.list.unlink'), icon: I.x, sec: tr('agents.list.menuLinked'), run: () => link(null) },
      ] : [];
      const make = { label: q ? tr('agents.list.newTaskNamed', { title: q }) : tr('agents.list.newTaskFromChat'), icon: I.plus, sec: tr('agents.list.menuNew'), run: () => newTask(source, chat, q) };
      return [...head, ...hits, make];
    },
  });
}

/** N: opens the linked task, or makes one from the chat and links it. */
function newTask(source: IntegrationsSource, chat: Chat, title = ''): void {
  openQuick('todo', { title: title || chat.title, notes: chat.latest.body, link: chat.url, onCreated: (taskId) => void source.linkChat(chat.ref, taskId).catch(() => undefined) });
}

function taskOrNew(source: IntegrationsSource, chat: Chat): void {
  const t = chat.taskId ? getModel().task(chat.taskId) : undefined;
  if (t) openTaskPanel(t);
  else newTask(source, chat);
}

/** What an Agents tab can be open on, Captains and agent chats (Archived ones too), with the face the tab wears. */
export function useTabChats(): TabChat[] {
  const chats = useKnownChats();
  const { captains } = useCaptains(false);
  return [
    ...(captains ?? []).map((c): TabChat => ({
      key: `capy:${c.id}`,
      title: c.name,
      icon: <span className="ag-av cap-face" style={{ width: 16, height: 16, background: c.color, fontSize: 9 }}>{'image' in c.avatar ? <img src={c.avatar.image} alt="" draggable={false} /> : c.avatar.emoji}</span>,
    })),
    ...chats.map((c): TabChat => ({ key: c.key, title: c.title, icon: <span className="ag-av"><img src={canvasFace.avatar} width={16} height={16} alt="" draggable={false} /></span> })),
  ];
}

/**
 * A Captain row's right-click menu: everything its chat header used to hold (Pin, Archive, Open in Capy) plus Copy link,
 * with the keys that do the same on the shown Captain, and, while it needs you, Mark answered (or Mark as needing you),
 * which counts its ask answered in yoji only.
 */
export function captainMenu(c: Captain, act: { pin: (c: Captain) => void; clear: (c: Captain) => void; answer: (c: Captain) => void }): Action[][] {
  return [
    [
      ...(c.cleared ? [] : [{ label: tr(c.pinnedAt ? 'agents.list.unpin' : 'agents.list.pin'), icon: I.pin, keys: ['P'], run: () => act.pin(c) }]),
      ...(c.needsYou ? [{ label: tr(c.answered ? 'agents.list.markNeedsYou' : 'agents.list.markAnswered'), icon: c.answered ? unreadIcon : I.check, keys: ['A'], run: () => act.answer(c) }] : []),
      { label: tr(c.cleared ? 'agents.list.unarchive' : 'agents.list.archive'), icon: clearIcon, keys: ['E'], run: () => act.clear(c) },
    ],
    [
      { label: tr('agents.list.openInCapy'), icon: externalIcon, keys: ['O'], run: () => openExternal(captainUrl(c.id)) },
      { label: tr('agents.list.copyLink'), icon: I.link, keys: ['L'], run: () => copyChatLink(c.name, captainUrl(c.id)) },
    ],
  ];
}

/** Whether a plain chat's row shows a dot or a failed badge, which is what its Mark as read clears. */
const plainWaitingRow = (c: PlainPanelChat): boolean => {
  const s = plainChatState(c);
  return s.unread || s.state === 'needs';
};

/**
 * A plain chat row's right-click menu, which its ··· button and a two-finger click open too: Rename, Mark as read or
 * unread (once it has a reply), Archive, Copy link, then Add to Favorites as every conversation's menu ends, and last
 * Delete, the one thing there that can't be undone. The keys are the ones that do the same on the shown chat.
 */
export function plainChatMenu(c: PlainPanelChat, act: { rename: (c: PlainPanelChat) => void; read: (c: PlainPanelChat) => void; archive: (c: PlainPanelChat) => void; remove: (c: PlainPanelChat) => void }): Action[][] {
  return [
    [
      { label: tr('agents.list.rename'), icon: I.pencil, keys: ['R'], run: () => act.rename(c) },
      ...(c.repliedAt ? [{ label: tr(plainWaitingRow(c) ? 'agents.list.markRead' : 'agents.list.markUnread'), icon: unreadIcon, keys: ['U'], run: () => act.read(c) }] : []),
      { label: tr(c.archived ? 'agents.list.unarchive' : 'agents.list.archive'), icon: archiveIcon, keys: ['E'], run: () => act.archive(c) },
    ],
    [{ label: tr('agents.list.copyLink'), icon: I.link, keys: ['L'], run: () => copyChatLink(c.title, plainChatUrl(c._id)) }],
    [favoriteAction(plainKey(c._id))],
    [{ label: tr('agents.list.delete'), icon: I.trash, keys: [], danger: true, run: () => act.remove(c) }],
  ];
}

/** The keys that act on the shown Captain, as its right-click menu lists them. */
export function captainKeys(c: Captain, act: { pin: (c: Captain) => void; clear: (c: Captain) => void; answer: (c: Captain) => void; open: () => void; copy: () => void }): Record<string, () => void> {
  return {
    e: () => act.clear(c),
    ...(c.cleared ? {} : { p: () => act.pin(c) }),
    ...(c.needsYou ? { a: () => act.answer(c) } : {}),
    o: act.open,
    l: act.copy,
  };
}

/** Archiving from Agents: a toast with Undo, which ⌘Z also runs (the same toast In flight's moves use). */
const archiveUi: ArchiveUndoUi = {
  pushUndoStep: (revert) => pushUndoStep(revert),
  invalidateToastUndo: () => invalidateToastUndo(),
  archived: (name) => {
    const [before, after] = tr('agents.list.archivedName').split('{name}');
    toast(<>{before}<b>{trunc(name, 40)}</b>{after}</>, true);
  },
  failed: (text) => toast(text, false, 'error'),
};

/**
 * What archiving needs: the backend, the selection move off the archived row and the error toast, plus where it asks
 * when that isn't Agents' list (the sidebar's Favorites asks on its own row, through its own confirm).
 */
export interface ArchiveDeps {
  source: IntegrationsSource;
  leave: (key: string) => void;
  fail: (e: unknown) => void;
  confirm?: ArchiveConfirmStore;
  anchor?: Element | null;
}

/**
 * Archive from E, the row menu or the chat header's button: asks "Archive …?" first (ArchiveConfirm), and only on a yes
 * moves the selection to the neighbour and archives undoably. Bringing a chat back from Archived doesn't ask.
 */
export function archiveChatAsking(chat: Chat, archived: boolean, d: ArchiveDeps, anchor?: Element | null): void {
  if (archived) return void d.source.archiveChat(chat.ref, false).catch(d.fail);
  (d.confirm ?? archiveConfirm).ask({ key: chat.key, name: chat.title, anchor: anchor ?? d.anchor, run: () => {
    d.leave(chat.key);
    void archiveChatUndoable(d.source, chat, archiveUi);
  } });
}

/** The same for a Captain: E or its menu asks first; moving one out of Archived doesn't. */
export function archiveCaptainAsking(c: Captain, d: ArchiveDeps): void {
  if (c.cleared) return void clearCaptainFrom(d.source, c, false).catch(d.fail);
  const key = `capy:${c.id}`;
  (d.confirm ?? archiveConfirm).ask({ key, name: c.name, anchor: d.anchor, run: () => {
    d.leave(key);
    void archiveCaptainUndoable(d.source, c, archiveUi);
  } });
}

/** Archives a Capy chat in yoji only (Capy keeps the thread), asking first like any archive; bringing it back doesn't ask. */
export function archiveCapyChatAsking(c: CapyChat, d: ArchiveDeps): void {
  const source = d.source;
  if (!source.archiveCapyChat) return;
  if (c.archived) return void source.archiveCapyChat(c.id, false).catch(d.fail);
  const k = capyChatKey(c);
  (d.confirm ?? archiveConfirm).ask({ key: k, name: c.title, anchor: d.anchor, run: () => {
    d.leave(k);
    void archiveCapyChatUndoable(source, c, archiveUi);
  } });
}

/** What a plain chat's archive and delete need: its backend instead of the integrations one. */
export type PlainDeps = Omit<ArchiveDeps, 'source'> & { conn: AgentConn };

/** Archives a plain chat, asking first and undoably like any archive; bringing it back from Archived doesn't ask. */
export function archivePlainAsking(c: PlainPanelChat, d: PlainDeps): void {
  if (c.archived) return void plainArchive(d.conn, c._id, false).catch(d.fail);
  const k = plainKey(c._id);
  (d.confirm ?? archiveConfirm).ask({ key: k, name: c.title, anchor: d.anchor, run: () => {
    d.leave(k);
    void archivePlainUndoable(c, (on) => plainArchive(d.conn, c._id, on), archiveUi);
  } });
}

/** Deletes a plain chat for good once you've said yes in the same ask, and takes it out of Favorites. */
export function deletePlainAsking(c: PlainPanelChat, d: PlainDeps): void {
  const k = plainKey(c._id);
  (d.confirm ?? archiveConfirm).ask({ key: k, name: c.title, verb: 'delete', anchor: d.anchor, run: () => {
    d.leave(k);
    removeFavorite(k);
    void plainDelete(d.conn, c._id).then(() => toast(tr('agents.list.deleted', { name: trunc(c.title, 40) }), false, 'success'), d.fail);
  } });
}

/** Agents' views, drawn like the Inbox's: Active is the list, Archived holds every archived agent and chat. */
export type AgentsView = 'active' | 'archived';
export const AGENT_VIEWS: ViewTab<AgentsView>[] = [
  { id: 'active', get label() { return tr('agents.list.active'); } },
  { id: 'archived', get label() { return tr('agents.list.archived'); } },
];
/** The view Agents was left on, so coming back to it keeps it, as the Inbox keeps its tab. */
const last = { view: 'active' as AgentsView };

export function Agents(): ReactElement {
  const t = useT();
  const now = useNow();
  const { chats, archived, ready, error, source } = useAgents(now);
  const shown = useLoadState(ready);
  const { connections } = useIntegrations();
  const [view, setViewState] = useState<AgentsView>(last.view);
  const [menu, setMenu] = useState<{ x: number; y: number; key: string; top: number } | null>(null);
  /** The plain chat whose row title is a field, from its menu's Rename or R. */
  const [renaming, setRenaming] = useState<string | null>(null);
  const guard = useRef(createArchiveGuard());
  useEffect(() => archiveConfirm.cancel, []);
  const { agentFocus: focus, agentChat: selected, agentShown, agentLast } = useUI(), paneLive = usePaneLive();
  const setSelected = (key: string | null) => setUI({ agentChat: key, agentShown: key });
  /** Switching views shows the new view's first row, as switching the Inbox's tabs does. */
  const setView = (v: AgentsView) => {
    setViewState((last.view = v));
    setSelected(null);
  };
  const listRef = useRef<HTMLDivElement>(null);
  useFlip(listRef);
  const seen = useRef<string | null>(null);
  const connection = connections.find((c) => c.provider === CANVAS);
  const agentConns = useAgentConnections();
  /** Which connection a pane's chat is on, named only when there's more than one to tell apart. */
  const via = (kind: 'capy' | 'mcp') => (agentConns && agentConns.length > 1 ? agentConns.find((c) => c.kind === kind)?.label : undefined);
  useEffect(() => {
    if (!focus) return;
    if (focus.startsWith('capy:') || focus.startsWith('plain:')) {
      const plain = plainChats?.find((c) => plainKey(c._id) === focus);
      if (plain) setViewState((last.view = plain.archived ? 'archived' : 'active'));
      setSelected(focus);
      return void setUI({ agentFocus: null });
    }
    const behind = archived.some((c) => c.key === focus);
    if (!behind && !chats.some((c) => c.key === focus)) {
      if (!ready) return;
      setUI({ agentFocus: null });
      const ref = chatRefOf(focus);
      if (ref) toast(t('agents.list.notYet', { name: CANVAS_NAME }), false, 'info', { label: t('agents.list.openIn', { name: CANVAS_NAME }), run: () => openExternal(canvasChatUrl(ref)) });
      return;
    }
    setViewState((last.view = behind ? 'archived' : 'active'));
    setSelected(focus);
    setUI({ agentFocus: null });
  }, [focus, chats, archived, ready]);
  const gone = new Set(archived.map((c) => c.key));
  const { captains, error: captainsError, refresh: refreshCaptains } = useCaptains(true);
  const capsOn = !agentConns || agentConns.some((c) => c.kind === 'capy'), showCanvas = !agentConns || agentConns.some((c) => c.kind === 'mcp');
  const liveCaps = capsOn ? (captains ?? []).filter((c) => !c.cleared) : [];
  const clearedCaps = capsOn ? (captains ?? []).filter((c) => c.cleared) : [];
  const shownChats = showCanvas ? chats : [], shownArchived = showCanvas ? archived : [];
  /**
   * A new chat before its first message (a pane with no row): a plain model chat (Chats' +), or a chat with the agent it
   * was opened for (Captains' + for Capy); and the chat its first send started, kept on screen until its row arrives.
   */
  const [draft, setDraft] = useState<{ agent: string | null } | null>(null);
  const [started, setStarted] = useState<string | null>(null);
  /**
   * The agents panel: Pinned, Captains and Chats (panelSections), every chat newest first whatever backend it's on,
   * and an empty workspace's starter agent. Rows carry no status line; In flight keeps those.
   */
  const { chats: capyChats } = useCapyChatsFrom(source, true);
  const [agentDraft, setAgentDraft] = useState<AgentDraft | null>(null);
  const agentConn = useAgentConn(), plainChats = usePlainChats(agentConn), makers = useChatMakers();
  const capyConn = capsOn ? agentConns?.find((c) => c.kind === 'capy') : undefined;
  const sections = panelSections(liveCaps, panelChats(shownChats, capyChats ?? [], plainChats ?? []), !!capyConn);
  /**
   * The Archived view: archived agents, then every archived chat newest first, from the same reads as the live list
   * (agents:list, capyChats:list; archivedChats).
   */
  const gonePanel = archivedChats(shownArchived, capyChats ?? [], plainChats ?? []);
  const { order, rows: listed } = agentRows(sections, clearedCaps, gonePanel, view === 'archived');
  const rows = [...listed, ...(draft ? ['new:chat'] : []), ...(started && !listed.includes(started) ? [started] : [])];
  const key = shownRow(selected, ready && (captains || captainsError) && capyChats ? rows : null, agentShown, order);
  useEffect(() => {
    if (!paneLive) return;
    if (key !== agentShown) setUI({ agentShown: key });
    if (key && key !== agentLast) setUI({ agentLast: key });
  }, [key, agentShown, agentLast, paneLive]);
  const captainId = key?.startsWith('capy:') ? key.slice(5) : null;
  const capyChatId = key?.startsWith('capychat:') ? key.slice(9) : null;
  const capyChat = capyChatId ? (capyChats ?? []).find((c) => c.id === capyChatId) : undefined;
  const plainId = plainOf(key);
  const draftAgent = draft?.agent ? agentConns?.find((c) => c.id === draft.agent) : undefined;
  /** New chat (Chats' + for a plain chat, Captains' + for Capy): a draft in the pane, with no row until its first send. */
  const newChat = (agent: string | null = null) => {
    setDraft({ agent });
    setSelected('new:chat');
  };
  useEffect(() => {
    if (draft && key !== 'new:chat') setDraft(null);
    if (started && listed.includes(started)) setStarted(null);
  });
  const current = captainId || !key ? null : ([...chats, ...archived].find((c) => c.key === key) ?? null);
  const pinCapyChat = (c: CapyChat) => source?.pinCapyChat && void source.pinCapyChat(c.id, !c.pinnedAt).catch(fail);
  /**
   * The agent doesn't push, so while Agents is on screen yoji asks it for news, and on focus: every few seconds with an
   * Agent chat open, every LIST_SYNC_MS while its chats are only in the list (the server rereads a running turn every
   * 30 s anyway), and not at all while the list shows Captains only.
   */
  const canvasEvery = current ? LIVE_SYNC_MS : showCanvas ? LIST_SYNC_MS : null;
  useEffect(() => {
    if (!source || !connection || canvasEvery === null) return;
    const sync = () => void source.syncNow(connection._id).catch(() => undefined);
    sync();
    const tick = setInterval(() => document.hasFocus() && sync(), canvasEvery);
    window.addEventListener('focus', sync);
    return () => {
      clearInterval(tick);
      window.removeEventListener('focus', sync);
    };
  }, [source, connection?._id, canvasEvery]);
  /** Archiving the shown row moves the selection to its neighbour, where E then waits a moment (createArchiveGuard). */
  const leave = (k: string) => {
    if (view === 'archived' || key !== k) return;
    const next = neighbourOf(order, k);
    setSelected(next);
    guard.current.hold(next);
  };
  const fail = (e: unknown) => toast(integrationError(e), false, 'error');
  const clearCaptain = (c: Captain) => source && archiveCaptainAsking(c, { source, leave, fail });
  const archiveCapy = (c: CapyChat) => source && archiveCapyChatAsking(c, { source, leave, fail });
  /** Pins or unpins a Captain; like a chat's pin, it moves the row and never what's on screen. */
  const pinCaptain = (c: Captain) => source && void source.pinCaptain(c.id, !c.pinnedAt).catch(fail);
  /** Counts a Captain's needs-you answered in yoji (Capy still holds it), or back as needing you; only the row's line changes, never what's on screen. */
  const answerCaptain = (c: Captain) => source && void source.markAnswered(c.id, !c.answered).catch(fail);
  /** Only a chat you picked gets marked read; the first chat shown on arriving keeps its dot, so a notification you came for still shows. */
  const chosen = !!current && current.key === selected;
  useEffect(() => {
    if (!current || !source || !chosen) return;
    const mark = `${current.key}:${current.latest._id}:${current.latest[CANVAS]?.eventId}`;
    if (seen.current === mark) return;
    seen.current = mark;
    if (current.turns.some((t) => !t.read)) void source.reviewChat(current.ref).catch(fail);
  }, [current, source, chosen]);
  /**
   * A plain chat you picked is marked read while you're looking at it (this window focused, Agents on screen): opening it
   * clears its dot or failed badge, and a reply that finishes while you watch never shows as unread or notifies. Each
   * reply is marked once per pick, so Mark as unread on the chat you're in keeps it unread until you pick it again.
   */
  const plainShown = plainId && key === selected && paneLive ? (plainChats ?? []).find((c) => c._id === plainId) : undefined;
  const plainSeen = useRef<string | null>(null);
  useEffect(() => void (plainSeen.current = null), [selected]);
  useEffect(() => {
    if (!plainShown || !agentConn) return;
    const mark = () => {
      const reply = `${plainShown._id}:${plainShown.repliedAt}`;
      if (!document.hasFocus() || !plainWaiting(plainShown) || plainSeen.current === reply) return;
      plainSeen.current = reply;
      void plainRead(agentConn, plainShown._id).catch(fail);
    };
    mark();
    window.addEventListener('focus', mark);
    return () => window.removeEventListener('focus', mark);
  }, [plainShown, agentConn]);
  useLayoutEffect(() => {
    listRef.current?.querySelector<HTMLElement>('.ag-row.on')?.scrollIntoView({ block: 'nearest' });
  }, [current?.key]);
  /** The list is one Tab stop, on the shown row (or the first): J, K and the arrows move it, and focus follows while it's in the list. */
  const tabKey = key ?? order[0] ?? null;
  useLayoutEffect(() => {
    const list = listRef.current, at = document.activeElement;
    if (list && at?.matches('.ag-row') && list.contains(at)) list.querySelector<HTMLElement>('.ag-row.on')?.focus();
  }, [key]);

  /** Archives a chat in yoji only (the agent keeps it), undoably once you've said yes, or brings back one from Archived. */
  const archive = (chat: Chat, anchor?: Element | null) => source && archiveChatAsking(chat, gone.has(chat.key), { source, leave, fail }, anchor);
  const pin = (chat: Chat) => source && void source.pinChat(chat.ref, !chat.pinnedAt).catch(fail);
  const unseen = (chat: Chat) => chat.turns.some((t) => !t.read);
  const toggleRead = (chat: Chat) => source && void source.reviewChat(chat.ref, unseen(chat)).catch(fail);
  /** Archives every finished, unpinned chat at once after asking on the first of them; Undo (toast or ⌘Z) brings them back. */
  const archiveFinished = () => {
    const done = finishedChats(chats);
    if (!source || !done.length) return;
    const first = listRef.current?.querySelector(`[data-flip="${CSS.escape(done[0]!.key)}"]`);
    archiveConfirm.ask({ key: done[0]!.key, name: t('agents.list.finishedChats', { count: done.length }), anchor: first ? undefined : liveQuery('.ag .vh'), run: () => {
      const drop = pushUndoStep(() => Promise.all(done.map((c) => source.archiveChat(c.ref, false))).then(() => true, (e: unknown) => (fail(e), false)));
      toast(t('agents.list.archivedChats', { count: done.length }), true);
      Promise.all(done.map((c) => source.archiveChat(c.ref))).catch((e: unknown) => {
        drop();
        fail(e);
      });
    } });
  };
  const readAll = () => source && chats.filter(unseen).forEach((c) => void source.reviewChat(c.ref).catch(fail));
  const togglePlainRead = (c: PlainPanelChat) => agentConn && void plainRead(agentConn, c._id, plainWaitingRow(c)).catch(fail);
  const archivePlain = (c: PlainPanelChat) => agentConn && archivePlainAsking(c, { conn: agentConn, leave, fail });
  const deletePlain = (c: PlainPanelChat) => agentConn && deletePlainAsking(c, { conn: agentConn, leave, fail });
  const renamePlain = (c: PlainPanelChat) => (title: string | null) => {
    setRenaming(null);
    const name = title?.replace(/\s+/g, ' ').trim();
    if (agentConn && name && name !== c.title) void plainRename(agentConn, c._id, name).catch(fail);
  };

  const chatActions = (chat: Chat): Action[] => [
    { label: t(chat.pinnedAt ? 'agents.list.unpin' : 'agents.list.pin'), icon: I.pin, keys: ['P'], run: () => pin(chat) },
    { label: t(unseen(chat) ? 'agents.list.markRead' : 'agents.list.markUnread'), icon: unreadIcon, keys: ['U'], run: () => toggleRead(chat) },
    archiveItem(gone.has(chat.key), () => archive(chat)),
    { label: t(chat.taskId ? 'agents.list.openTask' : 'agents.list.newTask'), icon: taskIcon, keys: ['N'], run: () => source && taskOrNew(source, chat) },
    { label: t('agents.list.openIn', { name: CANVAS_NAME }), icon: externalIcon, keys: ['O'], run: () => openExternal(chat.url) },
    { label: t('agents.list.copyLink'), icon: I.link, keys: ['L'], run: () => copyChatLink(chat.title, chat.url) },
  ];
  /** A chat row in the panel: the agent and Capy chats with their source mark and newest message. */
  const chatRow = (c: PanelChat, dim = false): ReactElement | null => {
    const rowMenu = (x: number, y: number, top: number) => setMenu({ x, y, key: c.key, top });
    const base = { on: key === c.key, tab: tabKey === c.key, menu: menu?.key === c.key, now, onPick: () => setSelected(c.key), onMenu: rowMenu };
    if (c.canvas) return <ChatRow key={c.key} {...base} id={c.key} title={panelTitle(c)} sub={c.canvas.chatNo ? t('agents.list.chatNo', { number: c.canvas.chatNo }) : undefined} at={c.canvas.at} pinnedAt={c.canvas.pinnedAt} unread={c.canvas.unread} needs={c.canvas.state === 'needs'} {...chatFace(c, makers)} badge={<ChatBadge chat={c.canvas} />} line={c.canvas.line} dim={dim} onPin={() => pin(c.canvas!)} />;
    if (c.plain) {
      const state = plainChatState(c.plain);
      return <ChatRow key={c.key} {...base} id={c.key} title={panelTitle(c)} at={c.plain.updatedAt} unread={state.unread} needs={state.state === 'needs'} {...chatFace(c, makers)} badge={<ChatBadge chat={state} />} line={state.state === 'working' ? t('agents.list.working') : c.plain.line} dim={dim} rename={renaming === c.key ? renamePlain(c.plain) : undefined} />;
    }
    if (c.capy) return <ChatRow key={c.key} {...base} id={c.key} title={panelTitle(c)} at={c.capy.lastActivityAt} pinnedAt={c.capy.pinnedAt} unread={c.capy.unread} needs={c.capy.needsYou} {...chatFace(c, makers)} line={c.capy.line} dim={dim} onPin={dim ? undefined : () => pinCapyChat(c.capy!)} read={() => prefetchCaptain(source, c.capy!.id)} />;
    return null;
  };
  const captainRow = (c: Captain) => <CaptainRow key={c.id} c={c} on={captainId === c.id} tab={tabKey === `capy:${c.id}`} now={now} onPick={() => setSelected(`capy:${c.id}`)} menu={menu?.key === `capy:${c.id}`} onMenu={(x, y, top) => setMenu({ x, y, key: `capy:${c.id}`, top })} onPin={c.cleared ? undefined : () => pinCaptain(c)} />;
  const menuChat = menu ? [...chats, ...archived].find((c) => c.key === menu.key) : undefined;
  const menuCaptain = menu?.key.startsWith('capy:') ? captains?.find((c) => `capy:${c.id}` === menu.key) : undefined;
  const menuCapyChat = menu?.key.startsWith('capychat:') ? capyChats?.find((c) => capyChatKey(c) === menu.key) : undefined;
  const menuPlain = menu?.key.startsWith('plain:') ? plainChats?.find((c) => plainKey(c._id) === menu.key) : undefined;
  const archiveItem = (archived: boolean | undefined, run: () => void): Action => ({ label: t(archived ? 'agents.list.unarchive' : 'agents.list.archive'), icon: archiveIcon, keys: ['E'], run });
  const capyChatMenu = (c: CapyChat): Action[][] => [
    [...(c.archived ? [] : [{ label: t(c.pinnedAt ? 'agents.list.unpin' : 'agents.list.pin'), icon: I.pin, keys: ['P'], run: () => pinCapyChat(c) }]), archiveItem(c.archived, () => archiveCapy(c))],
    [{ label: t('agents.list.openInCapy'), icon: externalIcon, keys: ['O'], run: () => openExternal(captainUrl(c.id)) }, { label: t('agents.list.copyLink'), icon: I.link, keys: ['L'], run: () => copyChatLink(c.title, captainUrl(c.id)) }],
  ];
  /** A right-click menu belongs to its row: it closes once the row moves (a reorder, an archive elsewhere) instead of hanging off another chat. */
  useLayoutEffect(() => {
    if (menu && !rowHolds(listRef.current, menu)) setMenu(null);
  });
  const rowSections = !menu ? null : menuCaptain ? captainMenu(menuCaptain, { pin: pinCaptain, clear: clearCaptain, answer: answerCaptain }) : menuChat ? [chatActions(menuChat).slice(0, 4), chatActions(menuChat).slice(4)] : menuCapyChat ? capyChatMenu(menuCapyChat) : null;
  /** Every conversation's menu ends with Add to Favorites (or Remove from Favorites), in a section of its own, apart from its pin. */
  const menuSections = menuPlain ? plainChatMenu(menuPlain, { rename: (c) => setRenaming(plainKey(c._id)), read: togglePlainRead, archive: archivePlain, remove: deletePlain }) : menu && rowSections ? [...rowSections, [favoriteAction(menu.key)]] : rowSections;

  useEffect(() => {
    if (!paneLive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || menu || agentDraft || layerOpen() || archiveConfirm.get()) return;
      if ((e.target as Element | null)?.closest?.('input,textarea,select,button,[role="button"],[contenteditable],[role="dialog"]')) return;
      const i = key ? order.indexOf(key) : -1;
      const step = (d: number) => {
        const next = order[Math.max(0, Math.min(order.length - 1, (i < 0 ? -d : i) + d))];
        if (next) setSelected(next);
      };
      const cap = captainId ? captains?.find((c) => c.id === captainId) : undefined;
      const byKey: Record<string, () => void> = { j: () => step(1), ArrowDown: () => step(1), k: () => step(-1), ArrowUp: () => step(-1), ...(view === 'active' ? { E: archiveFinished, U: readAll } : {}) };
      if (cap) Object.assign(byKey, { Enter: () => liveQuery<HTMLTextAreaElement>('.ag-pane .ibx-reply textarea')?.focus(), ...captainKeys(cap, { pin: pinCaptain, clear: clearCaptain, answer: answerCaptain, open: () => openExternal(captainUrl(cap.id)), copy: () => copyChatLink(cap.name, captainUrl(cap.id)) }) });
      if (capyChat) {
        Object.assign(byKey, {
          Enter: () => liveQuery<HTMLTextAreaElement>('.ag-pane .ibx-reply textarea')?.focus(),
          e: () => archiveCapy(capyChat),
          ...(capyChat.archived ? {} : { p: () => pinCapyChat(capyChat) }),
          o: () => openExternal(captainUrl(capyChat.id)),
          l: () => copyChatLink(capyChat.title, captainUrl(capyChat.id)),
        });
      }
      const plainRow = plainId ? plainChats?.find((c) => c._id === plainId) : undefined;
      if (plainRow) {
        Object.assign(byKey, {
          e: () => archivePlain(plainRow),
          ...(plainRow.repliedAt ? { u: () => togglePlainRead(plainRow) } : {}),
          r: () => setRenaming(plainKey(plainRow._id)),
          l: () => copyChatLink(plainRow.title, plainChatUrl(plainRow._id)),
        });
      }
      if (current && source) {
        Object.assign(byKey, {
          Enter: () => liveQuery<HTMLTextAreaElement>('.ag-pane .ibx-reply textarea')?.focus(),
          e: () => archive(current),
          p: () => pin(current),
          u: () => toggleRead(current),
          n: () => taskOrNew(source, current),
          o: () => openExternal(current.url),
          l: () => copyChatLink(current.title, current.url),
        });
      }
      const f = byKey[e.key];
      if (!f) return;
      e.preventDefault();
      if (e.key === 'e' && guard.current.blocks(key)) return;
      if (!e.repeat || /^(j|k|Arrow)/.test(e.key)) f();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  });

  const signedOut = connection?.status === 'error' && !!connection.signedOut;
  const failed = connection?.status === 'error' && !connection.signedOut;
  return (
    <section className="view ibx ag">
      <div className="vh">
        <span className="vt">{t('agents.list.title')}</span>
        <ViewTabs label={t('agents.list.views')} tabs={AGENT_VIEWS} value={view} onChange={setView} />
      </div>
      {error ? <div className="ibx-alert" role="alert">{error}</div> : null}
      {signedOut ? (
        <div className="ag-banner" role="alert">
          <span>{t('agents.list.signedOut', { name: CANVAS_NAME })}</span>
          <button className="btn" onClick={() => source && void source.startConnect(CANVAS).catch(fail)}>{t('agents.list.reconnect')}</button>
        </div>
      ) : failed ? (
        <div className="ag-banner" role="alert" title={connection.error}>
          <span>{connection.errorAt ? t('agents.list.syncFailedAt', { name: CANVAS_NAME, when: relativeTime(connection.errorAt, Date.now()), error: syncError(connection.error) }) : t('agents.list.syncFailed', { name: CANVAS_NAME, error: syncError(connection.error) })}</span>
          <button className="btn" onClick={() => source && void source.syncNow(connection._id).catch(fail)}>{t('agents.list.tryAgain')}</button>
        </div>
      ) : null}
      {shown === 'loading' ? (
        <ListSkeleton label={t('agents.list.loading')} widths={[62, 48, 70, 40, 56]} />
      ) : shown === 'offline' ? (
        <Offline what="chats" />
      ) : !capyChats || (capsOn && !captains && !captainsError) ? (
        <ListSkeleton label={t('agents.list.loading')} widths={[62, 48, 70, 40, 56]} />
      ) : (
        <div className={`ibx-body ${signedOut ? 'ag-dim' : ''}`}>
          <div className="ibx-list ag-list" ref={listRef} role="listbox" aria-label={t('agents.list.chats')}>
            {view === 'archived' ? (
              clearedCaps.length || gonePanel.length ? (
                <>
                  {clearedCaps.map(captainRow)}
                  {gonePanel.map((c) => chatRow(c, true))}
                </>
              ) : (
                <div className="ag-none" data-flip="none:archived">{t('agents.list.nothingArchived')}</div>
              )
            ) : (
              <>
                {sections.map((sec) => (
                  <Fragment key={sec.id}>
                    <SectionHead id={sec.id} title={sec.title} add={sec.id === 'chats' ? { label: t('chats.new'), run: () => newChat() } : sec.id === 'agents' && capyConn && !sec.starter ? { label: t('agents.list.newCapyChat'), run: () => newChat(capyConn.id) } : undefined} />
                    {sec.starter ? <StarterRow on={key === 'starter'} tab={tabKey === 'starter'} onPick={() => setSelected('starter')} /> : null}
                    {sec.agents.map((c) => <AgentRow key={c.id} c={c} on={captainId === c.id} tab={tabKey === `capy:${c.id}`} menu={menu?.key === `capy:${c.id}`} now={now} onPick={() => setSelected(`capy:${c.id}`)} onMenu={(x, y, top) => setMenu({ x, y, key: `capy:${c.id}`, top })} onPin={c.cleared ? undefined : () => pinCaptain(c)} read={() => prefetchCaptain(source, c.id)} />)}
                    {sec.chats.map((c) => chatRow(c))}
                    {sec.id === 'chats' && !sec.chats.length ? <div className="agb-none" data-flip="none:chats">{t('agents.list.noActive')}</div> : null}
                  </Fragment>
                ))}
              </>
            )}
          </div>
          <ListRail list={listRef} />
          {key === 'starter' ? (
            <StarterPane capy={capsOn} onSetUp={() => setAgentDraft({ title: t('agents.list.setUp', { name: STARTER_AGENT.name }), ...STARTER_AGENT })} />
          ) : key === 'new:chat' && source ? (
            draftAgent ? (
              <DraftChatPane key={draftAgent.id} agent={draftAgent} source={source} onSent={(k) => {
                setStarted(k);
                setSelected(k);
              }} />
            ) : (
              <PlainChatPane key="new" id={null} source={source ?? null} onStarted={(k) => {
                setStarted(k);
                setSelected(k);
              }} />
            )
          ) : plainId ? (
            <PlainChatPane key={plainId} id={plainId} source={source ?? null} />
          ) : capyChatId && source ? (
            <CaptainPane key={capyChatId} id={capyChatId} source={source} onChanged={() => undefined} via="Capy" thread />
          ) : captainId && source ? <CaptainPane key={captainId} id={captainId} fallback={captains?.find((c) => c.id === captainId)} source={source} onChanged={refreshCaptains} via={via('capy')} /> : current && source ? <ChatPane key={current.key} chat={current} source={source} via={via('mcp')} archived={gone.has(current.key)} onArchive={(el) => archive(current, el)} onPin={() => pin(current)} /> : (
            <div className="ibx-pane ag-pick">
              <div className="empty-state">
                <b>{t('agents.list.pickTitle')}</b>
                <span>{t(order.length ? 'agents.list.pickKeys' : 'agents.list.pickEmpty')}</span>
              </div>
            </div>
          )}
        </div>
      )}
      {menu && menuSections?.length ? <Menu x={menu.x} y={menu.y} sections={menuSections} onClose={() => setMenu(null)} /> : null}
      {agentDraft && source ? (
        <MakeAgentDialog
          draft={agentDraft}
          source={source}
          onClose={() => setAgentDraft(null)}
          onMade={(id, joined, name) => {
            const kept = !!agentDraft.chatId && !joined;
            setAgentDraft(null);
            refreshCaptains();
            setSelected(`capy:${id}`);
            toast(t(kept ? 'agents.list.isCaptainKept' : 'agents.list.isCaptain', { name }), false, 'success');
          }}
        />
      ) : null}
      <ArchiveConfirm list={listRef} />
    </section>
  );
}

/** One agent turn: the reply and outputs, the question card (one line once answered), progress, or the failure. */
function Turn({ entry, chat, source, now, onShow }: { entry: Extract<ChatEntry, { kind: 'agent' }>; chat: Chat; source: IntegrationsSource; now: number; onShow: (s: Shown) => void }): ReactElement {
  const t = useT();
  const turn = entry.turn;
  const newest = turn._id === chat.latest._id;
  const retry = () => {
    const text = lastSent(chat) ?? 'Try again';
    source.reply(turn._id, text).catch((e: unknown) => toast(integrationError(e), false, 'error'));
  };
  let body: ReactElement;
  if (turn.kind === 'working') {
    body = newest && chat.state === 'stale' ? (
      <>
        <div className="ag-progress stale"><ThinkingIcon size={14} />{staleLine(chat)}</div>
        <button className="btn ag-act" onClick={() => openExternal(chat.url)}>{externalIcon}{t('agents.list.openIn', { name: CANVAS_NAME })}</button>
      </>
    ) : newest && chat.state === 'working' ? (
      <div className="ag-progress"><ThinkingIcon size={14} live />{t('agents.list.workingFor', { time: elapsed(turn.createdAt, now) })}</div>
    ) : (
      <div className="ag-text dim" dir="auto">{turn.title}</div>
    );
  } else if (turn.kind === 'question' && turn[CANVAS]?.question) {
    const a = turn[CANVAS];
    body = a.answeredAt ? (
      <div className="ag-answered">
        {I.check}
        {a.question!.questions.map((q) => `${q.header ?? q.question}: ${q.isSecret ? '••••••' : (a.answers?.[q.id] ?? []).join(', ') || '—'}`).join(' · ')}
      </div>
    ) : (
      <CanvasQuestion item={turn} source={source} />
    );
  } else if (turn.kind === 'failed') {
    body = (
      <>
        <div className="ag-fail"><span className="ag-bang">!</span>{turn.body || turn.title}</div>
        {newest ? (
          <div className="ag-acts">
            <button className="btn ag-act" onClick={retry}>{t('agents.list.tryAgain')}</button>
            <button className="btn ghost ag-act" onClick={() => openExternal(chat.url)}>{externalIcon}{t('agents.list.openIn', { name: CANVAS_NAME })}</button>
          </div>
        ) : null}
      </>
    );
  } else {
    body = (
      <>
        {turn.body ? <Markdown className="ag-text" text={turn.body} asset={chat.url} refs /> : null}
        {turn[CANVAS]?.outputs.length ? <CanvasOutputs item={turn} source={source} onShow={onShow} /> : null}
      </>
    );
  }
  const said = turn.kind === 'working' ? '' : turn.body || (turn.kind === 'failed' ? turn.title : '');
  return (
    <div className="ag-msg" data-place={entry.key}>
      {said ? <MessageActions source={source} text={said} author={CANVAS_NAME} chat={chat} at={turn.createdAt} /> : null}
      <div className="ag-msg-b">
        {workedFor(turn) ? <div className="ag-worked">{workedFor(turn)}</div> : null}
        {body}
      </div>
    </div>
  );
}

/**
 * A message you sent in an agent chat: its text, and the photos and videos you attached, from this device while it still
 * has them, else from the agent's copies. A message the agent queued behind a running turn says so under it.
 */
function YouEntry({ text, media, files, queued, send, source, onShow, actions, place }: { text: string; media?: LocalMedia[]; files?: YouFiles; queued?: boolean; send?: SendStatus; source: IntegrationsSource; onShow: (s: Shown) => void; actions: ReactElement | null; place?: string }): ReactElement {
  const said = media || files ? withoutFilesLine(text) : text;
  return (
    <div className="ag-you" data-place={place}>
      {said ? <div className="ag-bubble" dir="auto"><Folded text={said} /></div> : null}
      {media ? <YouMedia media={media} onShow={onShow} /> : files ? <YouCanvasFiles files={files} source={source} onShow={onShow} /> : null}
      {actions}
      {send ? <SendLine send={send} /> : queued ? <SendLine send={{ state: 'queued' }} /> : null}
    </div>
  );
}

export function ChatPane({ chat, source, via, archived, onArchive, onPin, extra }: { chat: Chat; source: IntegrationsSource; via?: string; archived: boolean; onArchive: (anchor: Element) => void; onPin: () => void; extra?: ReactNode }): ReactElement {
  const t = useT();
  const live = chat.state === 'working' || chat.state === 'sending';
  const now = useNow(live ? 1000 : 30_000);
  const m = useModel();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const sends = chatSends(useCanvasOutboxFrom(source), chat);
  const connected = useConnectedFrom(source);
  const [editing, setEditing] = useState<CanvasSend | null>(null);
  const doc = useRef<HTMLDivElement>(null);
  const chatKey = chat.key;
  useStickToBottom(doc);
  const entries = chatEntries(chat, sends.length > 0, now);
  /**
   * Where the fold sits while you're scrolled up reading, so a new exchange doesn't fold away what you're on. A chat you
   * left on a message that's since folded away opens unfolded down to it.
   */
  const [fold, setFold] = useState<string | null>(() => foldFor(placeFor(chatKey), entries));
  const { earlier, shown: last } = lastExchange(entries, fold);
  const list = (open ? entries : last).filter((e) => !inTail(chat, e));
  const breaks = timeBreaks(list.map((e) => (e.kind === 'you' ? e.at : e.turn.createdAt)), now);
  const task = chat.taskId ? m.task(chat.taskId) : undefined;
  const tail = chatTail(chat, now);
  const waiting = !sends.length && canvasWaiting(tail, false);
  const sendsKey = sends.map((s) => `${s.key}:${s.send.state}`).join();
  /**
   * Follows the newest turn only while you're at the bottom, like the Captain chat: scrolled up, a new turn, a reply
   * landing or the Working line leaves you where you are and counts what arrived on the Jump to latest pill.
   */
  const follow = useRef(startFollow());
  const [held, setHeld] = useState<number | null>(null);
  const place = useChatPlace(doc);
  const foldAt = useRef<string | undefined>(undefined);
  const sentKeys = useRef(new Set(sends.map((s) => s.key)));
  const toEnd = () => doc.current?.scrollTo({ top: doc.current.scrollHeight });
  useEffect(() => {
    foldAt.current = last[0]?.key;
  });
  useEffect(() => {
    const el = doc.current;
    if (!el) return;
    const reread = () => {
      const was = follow.current.pinned;
      follow.current = followScrolled(follow.current, nearBottom(el.scrollHeight, el.scrollTop, el.clientHeight));
      setHeld(follow.current.pinned ? null : follow.current.unseen);
      if (was !== follow.current.pinned) setFold(follow.current.pinned ? null : (foldAt.current ?? null));
      place.save(follow.current.pinned);
    };
    el.addEventListener('scroll', reread, { passive: true });
    return () => el.removeEventListener('scroll', reread);
  }, []);
  useLayoutEffect(() => {
    const ids = [...entries.map((e) => e.key), ...sends.map((s) => s.key)];
    if (!place.chat()) {
      const pinned = place.open(chatKey);
      follow.current = { ...startFollow(ids), pinned };
      setHeld(pinned ? null : 0);
      if (!pinned) setFold((f) => f ?? last[0]?.key ?? null);
      return;
    }
    if (sends.some((s) => !sentKeys.current.has(s.key))) (follow.current = followRejoin(follow.current), place.release());
    sentKeys.current = new Set(sends.map((s) => s.key));
    const r = followArrived(follow.current, ids);
    if (r.follow.known !== follow.current.known) place.release();
    follow.current = r.follow;
    if (r.toEnd) toEnd();
    setHeld(r.follow.pinned ? null : r.follow.unseen);
    if (r.follow.pinned) setFold(null);
  }, [entries.length, chat.latest[CANVAS]?.eventId, sendsKey, waiting]);
  const jump = () => {
    follow.current = followRejoin(follow.current);
    place.release();
    setHeld(null);
    setFold(null);
    toEnd();
  };
  /** An In flight row opened this chat: its newest message, the one under the rest, flashes once (flashMessage). */
  const seek = useUI().agentSeek;
  useEffect(() => {
    if (seek?.chat !== chatKey) return;
    const newest = [...(doc.current?.querySelectorAll<HTMLElement>(':scope > .ag-msg, :scope > .ag-you') ?? [])].at(-1);
    setUI({ agentSeek: null });
    if (newest) flashMessage(newest);
  }, [seek?.n, chatKey]);
  return (
    <article className="ibx-pane ag-pane" aria-label={chat.title}>
      <AgentPaneHead face={<AgentAvatar agent={canvasFace} size={20} />} title={chat.title} via={via}>
        <button
          className="btn ghost ag-task"
          title={t(task ? 'agents.list.openTaskChange' : 'agents.list.linkTask')}
          onClick={() => (task ? openTaskPanel(task) : pickTask(source, chat))}
          onContextMenu={(e) => (e.preventDefault(), pickTask(source, chat))}
        >
          {task ? <><StatusIcon s={task.status} /><span className="id">{idOf(task)}</span><span className="ag-task-t">{task.title}</span></> : <>{I.link}{t('agents.list.linkTask')}</>}
        </button>
        {extra}
        <span className="sp" />
        <button className="btn icon ghost" title={`${t('agents.list.openIn', { name: CANVAS_NAME })}  O`} aria-label={t('agents.list.openIn', { name: CANVAS_NAME })} onClick={() => openExternal(chat.url)}>{externalIcon}</button>
        <button className={`btn icon ghost ${chat.pinnedAt ? 'ibx-pinned' : ''}`} title={`${t(chat.pinnedAt ? 'agents.list.unpin' : 'agents.list.pin')}  P`} aria-label={t(chat.pinnedAt ? 'agents.list.unpin' : 'agents.list.pin')} aria-pressed={!!chat.pinnedAt} onClick={onPin}>{I.pin}</button>
        <button className="btn icon ghost" title={`${t(archived ? 'agents.list.unarchive' : 'agents.list.archive')}  E`} aria-label={t(archived ? 'agents.list.unarchive' : 'agents.list.archive')} onClick={(e) => onArchive(e.currentTarget)}>{archiveIcon}</button>
      </AgentPaneHead>
      <div className="ibx-doc ag-doc" ref={doc}>
        {earlier ? (
          <button className={`ag-earlier ${open ? 'open' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? t('agents.list.hideEarlier') : t('agents.list.earlier', { count: earlier })}
            {I.chev}
          </button>
        ) : null}
        {list.map((e, i) => (
          <Fragment key={e.key}>
            {breaks[i] ? <TimeBreak label={breaks[i]} /> : null}
            {e.kind === 'you' ? (
              <YouEntry place={e.key} text={e.text} media={mediaFor(chatKey, e.text)} files={e.files} queued={e.queued} source={source} onShow={setShown} actions={e.text ? <MessageActions source={source} text={e.text} author="You" chat={chat} at={e.at} /> : null} />
            ) : (
              <Turn entry={e} chat={chat} source={source} now={now} onShow={setShown} />
            )}
          </Fragment>
        ))}
        {sends.map((s) => (
          <YouEntry
            key={s.key}
            text={s.text}
            media={mediaFor(chatKey, s.text)}
            source={source}
            onShow={setShown}
            actions={null}
            send={s.send.state === 'failed' ? { ...s.send, retry: () => void source.retryCanvas(s.key).catch((e: unknown) => toast(integrationError(e), false, 'error')), edit: () => setEditing(s.row) } : { state: connected ? 'sending' : 'waiting' }}
          />
        ))}
        {sends.length ? null : tail?.kind === 'stale' || tail?.kind === 'unpicked' ? (
          <div className="ag-msg">
            <div className="ag-msg-b">
              <div className="ag-progress stale"><ThinkingIcon size={14} />{tail.kind === 'stale' ? staleLine(chat) : t('agents.list.notPicked', { name: CANVAS_NAME })}</div>
              <button className="btn ag-act" onClick={() => openExternal(chat.url)}>{externalIcon}{t('agents.list.openIn', { name: CANVAS_NAME })}</button>
            </div>
          </div>
        ) : tail?.kind === 'working' && chat.latest.kind === 'working' && chat.latest.body ? (
          <div className="ag-msg">
            <div className="ag-msg-b"><Markdown className="ag-text" text={chat.latest.body} asset={chat.url} refs /></div>
          </div>
        ) : null}
        {waiting ? <div className="ag-wait" role="status"><ThinkingIcon size={14} live /><span className="ag-shimmer">{connected ? t('agents.list.working') : waitingLine()}</span>{tail?.kind === 'working' ? <span className="ag-elapsed">{elapsed(tail.since, now)}</span> : null}</div> : null}
        <JumpToLatest held={held} onJump={jump} />
      </div>
      <Reply key={chatKeyOf(chat.latest)} item={chat.latest} mine={sentTexts(chat)} source={source} sends={sends} restore={editing} onRestored={() => setEditing(null)} />
      <AgentButton />
      {shown ? <Lightbox images={shown.images} start={shown.start} onClose={() => setShown(null)} /> : null}
    </article>
  );
}
