// The sidebar's Favorites, above Projects: your favorite agent conversations, each with the face, the title and the
// state badge its row in Agents gives it (chatFace resolves the face for both). A click opens the conversation on its
// own (openFavorite); a drag reorders the list; a right-click holds what you can do to it from here (favoriteMenu).
// Hidden while no favorite has a conversation to show.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import { favoriteNeeds, favoriteRows, type FavoriteRow } from '../../shared/favorites';
import { useCapyChatsFrom } from '../../shared/integrations';
import { captainNeed, captainUrl, type Captain } from '../../shared/captains';
import type { Chat } from '../../shared/agents';
import { plainChatState, plainChatUrl, type CapyChat } from '../../shared/agentsPanel';
import { plainRename, useAgentChat, useAgentChats, usePlainChats } from '../../shared/agentClient';
import { t as tr } from '../../shared/i18n';
import { AgentMark, Mark } from './AgentMark';
import { deleteAgentChat } from './AgentPanel';
import { archiveCapyChatAsking, archiveCaptainAsking, archiveChatAsking, archivePlainAsking, copyChatLink, deletePlainAsking } from './Agents';
import { ChatFace, RowRename } from './AgentsBeta';
import { ChatBadge } from './agentsUi';
import { chatMark, useAgentTabs } from './agentTabs';
import { ArchiveConfirm } from './ArchiveConfirm';
import { archiveIcon, CaptainFace } from './Captains';
import { chatFace, favoriteChat, useChatMakers } from './chatFace';
import { useT } from '../../shared/i18n/react';
import { useAgentConn } from './data';
import { favoriteIcon, moveFavorite, openFavorite, removeFavorite, useFavorites } from './favorites';
import { I } from './icons';
import { Menu, type Action } from './Inbox';
import { integrationError, useIntegrationsSource } from './integrationsData';
import { toast, useUI } from './store';
import { openNewTab, type TabChat } from './Tabs';
import { CANVAS } from '../../shared/canvasAgent';
import { createArchiveConfirm } from '../../shared/archiveConfirm';

type Badge = Pick<Chat, 'state' | 'need' | 'unread'>;

/** A Captain's state as the badge Agents rows wear: needs you, working, or a reply you haven't read. */
const captainBadge = (c: Captain): Badge | null => (captainNeed(c) ? { state: 'needs', need: 'question', unread: false } : c.status === 'working' ? { state: 'working', unread: false } : c.unread ? { state: 'ready', unread: true } : null);
const capyChatBadge = (c: CapyChat): Badge | null => (c.needsYou ? { state: 'needs', need: 'question', unread: c.unread } : c.status === 'working' ? { state: 'working', unread: false } : c.unread ? { state: 'ready', unread: true } : null);

/** A plain chat's badge as its Agents row wears it, or none once it's read and done. */
const plainBadge = (c: Parameters<typeof plainChatState>[0]): Badge | null => {
  const s = plainChatState(c);
  return s.state === 'ready' && !s.unread ? null : s;
};

/** What the sidebar shows, kept for the tab strip, which names a favorite's page after its conversation. */
let shownTabs: TabChat[] = [];
const tabListeners = new Set<() => void>();
const subscribeTabs = (l: () => void) => (tabListeners.add(l), () => void tabListeners.delete(l));
const getTabs = () => shownTabs;
export const useFavoriteTabChats = (): TabChat[] => useSyncExternalStore(subscribeTabs, getTabs, getTabs);

/** The sidebar's own archive and delete question, so it asks on its row whatever page is open beside it. */
const favoriteConfirm = createArchiveConfirm();

const newTabIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="1.8" y="2.5" width="10.4" height="9" rx="1.6" />
    <path d="M1.8 5.2h10.4M7 7v3M5.5 8.5h3" />
  </svg>
);

/** What a favorite's menu does, one handler per item. */
export interface FavoriteActs {
  rename: (r: FavoriteRow) => void;
  newTab: (key: string) => void;
  copyLink: (title: string, url: string) => void;
  remove: (key: string) => void;
  archive: (r: FavoriteRow) => void;
  delete: (r: FavoriteRow) => void;
}

/** The link a favorite's Copy link copies, the one its Agents row copies; a yoji Agent chat has none. */
export function favoriteLink(r: FavoriteRow): string | null {
  if (r.kind === 'captain') return captainUrl(r.captain.id);
  if (r.kind === 'capychat') return captainUrl(r.capyChat.id);
  if (r.kind === 'plain') return plainChatUrl(r.plain._id);
  if (r.kind === CANVAS) return r.chat.url;
  return null;
}

/**
 * A favorite's right-click menu, in three groups: what opens or names it (Rename for a plain chat, the only kind yoji
 * renames; Open in new tab for every kind that opens as a page, which a yoji Agent chat in its panel doesn't; Copy
 * link), then Remove from Favorites, then what takes the conversation away, as its Agents row offers it: Archive, and
 * Delete in red for the plain and yoji Agent chats that can be deleted. A first group of one or none takes Remove in.
 * Letters are the ones its Agents row's menu uses, and pick the item while the menu is open.
 */
export function favoriteMenu(r: FavoriteRow, act: FavoriteActs): Action[][] {
  const link = favoriteLink(r);
  const open: Action[] = [
    ...(r.kind === 'plain' ? [{ label: tr('agents.list.rename'), icon: I.pencil, keys: ['R'], run: () => act.rename(r) }] : []),
    ...(r.kind === 'yoji' ? [] : [{ label: tr('shell.fav.newTab'), icon: newTabIcon, keys: [], run: () => act.newTab(r.key) }]),
    ...(link ? [{ label: tr('agents.list.copyLink'), icon: I.link, keys: ['L'], run: () => act.copyLink(r.title, link) }] : []),
  ];
  const remove: Action = { label: tr('shell.fav.remove'), icon: favoriteIcon, keys: [], run: () => act.remove(r.key) };
  const archive: Action = { label: tr('agents.list.archive'), icon: archiveIcon, keys: ['E'], run: () => act.archive(r) };
  const del: Action = { label: tr('agents.list.delete'), icon: I.trash, keys: [], danger: true, run: () => act.delete(r) };
  const away = r.kind === 'yoji' ? [del] : r.kind === 'plain' ? [archive, del] : [archive];
  return open.length > 1 ? [open, [remove], away] : [[...open, remove], away];
}

export function FavoritesNav({ canvas, captains }: { canvas: readonly Chat[] | null; captains: readonly Captain[] | null }): ReactElement | null {
  const list = useFavorites(), need = favoriteNeeds(list), ui = useUI();
  const t = useT();
  const source = useIntegrationsSource(), conn = useAgentConn();
  const capyChats = useCapyChatsFrom(need.capychat ? source : null, false).chats;
  const yoji = useAgentChats(need.yoji ? conn : null) ?? null, yojiOpen = useAgentChat(), agentTabs = useAgentTabs();
  const plain = usePlainChats(need.plain ? conn : null) ?? null;
  const rows = favoriteRows(list, { captains, canvas, capyChats, yoji, plain });
  const [drop, setDrop] = useState<{ key: string; below: boolean } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; key: string } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const nav = useRef<HTMLElement>(null);
  const makers = useChatMakers(need.plain);
  const fail = (e: unknown) => toast(integrationError(e), false, 'error');
  const rowEl = (key: string) => [...(nav.current?.querySelectorAll<HTMLElement>('[data-favorite]') ?? [])].find((n) => n.dataset.favorite === key) ?? null;
  const acts: FavoriteActs = {
    rename: (r) => setRenaming(r.key),
    newTab: (key) => openNewTab({ kind: 'chat', id: key }),
    copyLink: copyChatLink,
    remove: removeFavorite,
    archive: (r) => {
      const d = { leave: () => undefined, fail, confirm: favoriteConfirm, anchor: rowEl(r.key) };
      if (r.kind === 'plain') return void (conn && archivePlainAsking(r.plain, { ...d, conn }));
      if (!source) return;
      if (r.kind === 'captain') archiveCaptainAsking(r.captain, { ...d, source });
      else if (r.kind === 'capychat') archiveCapyChatAsking(r.capyChat, { ...d, source });
      else if (r.kind === CANVAS) archiveChatAsking(r.chat, false, { ...d, source });
    },
    delete: (r) => {
      if (!conn) return;
      if (r.kind === 'plain') deletePlainAsking(r.plain, { leave: () => undefined, fail, confirm: favoriteConfirm, anchor: rowEl(r.key), conn });
      else if (r.kind === 'yoji') favoriteConfirm.ask({ key: r.key, name: r.title, verb: 'delete', anchor: rowEl(r.key), run: () => deleteAgentChat(conn, r.yoji._id) });
    },
  };
  const rename = (r: Extract<FavoriteRow, { kind: 'plain' }>) => (title: string | null) => {
    setRenaming(null);
    const name = title?.replace(/\s+/g, ' ').trim();
    if (conn && name && name !== r.plain.title) void plainRename(conn, r.plain._id, name).catch(fail);
  };
  const shownOn = (r: FavoriteRow) => (r.kind === 'yoji' ? ui.agent && !ui.agentMin && yojiOpen === r.yoji._id : ui.page === 'chat' && ui.chat === r.key);
  const face = (r: FavoriteRow, size: number): ReactElement => {
    if (r.kind === 'captain') return <CaptainFace c={r.captain} size={size} plain />;
    if (r.kind === 'yoji') return <AgentMark size={size - 2} />;
    return <ChatFace {...chatFace(favoriteChat(r), makers)} size={size} />;
  };
  const faceKey = (r: FavoriteRow) => (r.kind === 'captain' || r.kind === 'yoji' ? r.kind : chatFace(favoriteChat(r), makers).company);
  const status = (r: FavoriteRow): ReactElement | null => {
    if (r.kind === 'yoji') return <Mark mark={chatMark(r.yoji._id, r.yoji, agentTabs, shownOn(r))} />;
    const b = r.kind === 'captain' ? captainBadge(r.captain) : r.kind === CANVAS ? r.chat : r.kind === 'plain' ? plainBadge(r.plain) : capyChatBadge(r.capyChat);
    return b ? <ChatBadge chat={b} /> : null;
  };
  const tabsKey = rows.map((r) => `${r.key}\n${r.title}\n${faceKey(r)}`).join('\n');
  useEffect(() => {
    shownTabs = rows.filter((r) => r.kind !== 'yoji').map((r) => ({ key: r.key, title: r.title, icon: face(r, 16) }));
    tabListeners.forEach((l) => l());
  }, [tabsKey]);
  const menuRow = menu ? rows.find((r) => r.key === menu.key) : undefined;
  if (!rows.length) return null;
  return (
    <>
      <div className="side-sec">{t('shell.nav.favorites')}</div>
      <nav ref={nav} className="nav favs" aria-label={t('shell.nav.favorites')}>
        {rows.map((r, i) => renaming === r.key && r.kind === 'plain' ? (
          <div key={r.key} data-favorite={r.key} className="ni on">
            <span className="ni-ic">{face(r, 16)}</span>
            <RowRename title={r.title} onDone={rename(r)} />
          </div>
        ) : (
          <button
            key={r.key}
            draggable
            data-favorite={r.key}
            title={r.title}
            className={`ni ${shownOn(r) ? 'on' : ''} ${menu?.key === r.key ? 'ctx' : ''} ${drop?.key === r.key ? (drop.below ? 'drop-below' : 'drop-above') : ''}`}
            onClick={() => openFavorite(r.key)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setMenu({ x: e.clientX, y: e.clientY, key: r.key });
            }}
            onDragStart={(e) => {
              e.dataTransfer.setData('text/yoji-favorite', r.key);
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes('text/yoji-favorite')) return;
              e.preventDefault();
              const rect = e.currentTarget.getBoundingClientRect(), below = e.clientY > rect.top + rect.height / 2;
              if (drop?.key !== r.key || drop.below !== below) setDrop({ key: r.key, below });
            }}
            onDragLeave={() => setDrop(null)}
            onDrop={(e) => {
              e.preventDefault();
              const below = drop?.key === r.key && drop.below;
              setDrop(null);
              const key = e.dataTransfer.getData('text/yoji-favorite');
              if (key && key !== r.key) moveFavorite(key, below ? (rows[i + 1]?.key ?? null) : r.key);
            }}
          >
            <span className="ni-ic">{face(r, 16)}</span>
            <span className="nm">{r.title}</span>
            <span className="fav-st">{status(r)}</span>
          </button>
        ))}
      </nav>
      {menu && menuRow ? (
        <Menu
          x={menu.x}
          y={menu.y}
          sections={menuRow ? favoriteMenu(menuRow, acts) : []}
          onClose={() => setMenu(null)}
        />
      ) : null}
      <ArchiveConfirm list={nav} store={favoriteConfirm} />
    </>
  );
}
