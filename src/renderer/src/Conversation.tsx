// A conversation on its own, opened from Favorites: the same pane the Agents list shows beside it (a Captain, a Capy
// chat, an agent chat or a plain model chat), without the list, its sections or its views.
import { useEffect, useRef, type ReactElement } from 'react';
import { favoriteKind } from '../../shared/favorites';
import { useCapyChatsFrom } from '../../shared/integrations';
import { CaptainPane } from './Captains';
import { archiveChatAsking, ChatPane } from './Agents';
import { useAgents, useNow } from './agentsUi';
import { integrationError, useAgentConnections, useCaptains, useIntegrations } from './integrationsData';
import { ArchiveConfirm } from './ArchiveConfirm';
import { openAgents } from './actions';
import { removeFavorite } from './favorites';
import { PlainChatPane } from './PlainChat';
import { usePlainChats } from '../../shared/agentClient';
import { useAgentConn } from './data';
import { toast } from './store';
import './Inbox.css';
import './Agents.css';
import './cards/cards.css';
import { CANVAS } from '../../shared/canvasAgent';
import { useT } from '../../shared/i18n/react';

/** How often an open agent chat checks the agent for news, as it does in Agents. */
const LIVE_SYNC_MS = 8_000;

export function Conversation({ id }: { id: string }): ReactElement {
  const t = useT();
  const kind = favoriteKind(id);
  const { chats, archived, ready, source } = useAgents(useNow());
  const { captains, error: captainsError, refresh } = useCaptains(kind === 'captain');
  const capyChats = useCapyChatsFrom(kind === 'capychat' ? source : null, true).chats;
  const agentConn = useAgentConn(), plain = usePlainChats(kind === 'plain' ? agentConn : null);
  const conns = useAgentConnections();
  const connection = useIntegrations().connections.find((c) => c.provider === CANVAS);
  const box = useRef<HTMLElement>(null), seen = useRef<string | null>(null);
  const via = (k: 'capy' | 'mcp') => (conns && conns.length > 1 ? conns.find((c) => c.kind === k)?.label : undefined);
  const fail = (e: unknown) => toast(integrationError(e), false, 'error');
  const chat = kind === CANVAS ? [...chats, ...archived].find((c) => c.key === id) : undefined;
  const chatArchived = !!chat && archived.some((c) => c.key === id);
  useEffect(() => {
    if (!source || !connection || !chat) return;
    const sync = () => void source.syncNow(connection._id).catch(() => undefined);
    sync();
    const tick = setInterval(() => document.hasFocus() && sync(), LIVE_SYNC_MS);
    window.addEventListener('focus', sync);
    return () => {
      clearInterval(tick);
      window.removeEventListener('focus', sync);
    };
  }, [source, connection?._id, !!chat]);
  useEffect(() => {
    if (!chat || !source) return;
    const mark = `${chat.key}:${chat.latest._id}:${chat.latest[CANVAS]?.eventId}`;
    if (seen.current === mark) return;
    seen.current = mark;
    if (chat.turns.some((t) => !t.read)) void source.reviewChat(chat.ref).catch(fail);
  }, [chat, source]);

  let pane: ReactElement | null = null, gone = false;
  if (source && kind === 'captain') {
    const captainId = id.slice(5), c = captains?.find((x) => x.id === captainId);
    if (c || !(captains || captainsError)) pane = <CaptainPane key={captainId} id={captainId} fallback={c} source={source} onChanged={refresh} via={via('capy')} />;
    else gone = true;
  } else if (source && kind === 'capychat') {
    const chatId = id.slice(9);
    if (!capyChats || capyChats.some((c) => c.id === chatId)) pane = <CaptainPane key={chatId} id={chatId} source={source} onChanged={() => undefined} via="Capy" thread />;
    else gone = true;
  } else if (source && kind === CANVAS) {
    if (chat) pane = <ChatPane key={chat.key} chat={chat} source={source} via={via('mcp')} archived={chatArchived} onArchive={(el) => archiveChatAsking(chat, chatArchived, { source, leave: () => undefined, fail }, el)} onPin={() => void source.pinChat(chat.ref, !chat.pinnedAt).catch(fail)} />;
    else gone = ready;
  } else if (kind === 'plain') {
    const chatId = id.slice(6), c = plain?.find((x) => x._id === chatId);
    if (c && !c.archived) pane = <PlainChatPane key={chatId} id={chatId} source={source ?? null} />;
    else gone = !!plain;
  } else gone = !kind;
  return (
    <section ref={box} className="view ibx ag ag-solo">
      <div className="ibx-body">
        {pane ?? (
          <div className="ibx-pane ag-pick">
            {gone ? (
              <div className="empty-state">
                <b>{t('shell.fav.gone')}</b>
                <span>{t('shell.fav.goneBody')}</span>
                <button className="btn" onClick={() => (removeFavorite(id), openAgents())}>{t('shell.fav.remove')}</button>
              </div>
            ) : null}
          </div>
        )}
      </div>
      <ArchiveConfirm list={box} />
    </section>
  );
}
