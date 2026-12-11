// The face a chat wears, resolved in one place for Agents' Chats rows and the sidebar's Favorites, so a favorite shows
// what its row shows: the agent's mark, Capy's, or for a plain chat the mark of the company that made its model
// (chatMaker), and changes when the row's does.
import { chatMaker, type AgentModelState, type AgentModelStatus } from '../../shared/agentModels';
import { useAgentModel, useModelStatus } from '../../shared/agentClient';
import type { PanelChat } from '../../shared/agentsPanel';
import type { CapyModelList } from '../../shared/capyModels';
import { CANVAS, type CanvasId } from '../../shared/canvasAgent';
import type { FavoriteRow } from '../../shared/favorites';
import { useAgentConn } from './data';
import { useCapyModels } from './integrationsData';

/** What a plain chat's maker is read from: the connected models, the default pick and Capy's model list. */
export interface ChatMakers {
  status: AgentModelStatus | undefined;
  pick: AgentModelState | null | undefined;
  catalog: CapyModelList | null | undefined;
}

export interface ChatFaceOf {
  source: 'capy' | CanvasId | 'model';
  company: string | null;
}

/** A chat row's face: its source, and for a plain chat the company whose mark it wears (null for the neutral spark). */
export function chatFace(c: Pick<PanelChat, 'canvas' | 'capy' | 'plain'>, m: ChatMakers): ChatFaceOf {
  if (c.plain) return { source: 'model', company: chatMaker(m.status, m.pick, c.plain.model, m.catalog) };
  return { source: c.capy ? 'capy' : CANVAS, company: null };
}

/** The favorites that are chats, rather than a Captain or a yoji Agent chat. */
export type FavoriteChatRow = Extract<FavoriteRow, { kind: CanvasId | 'capychat' | 'plain' }>;

/** A favorite as the Chats list holds the same conversation. */
export const favoriteChat = (r: FavoriteChatRow): Pick<PanelChat, 'canvas' | 'capy' | 'plain'> => (r.kind === 'plain' ? { plain: r.plain } : r.kind === 'capychat' ? { capy: r.capyChat } : { canvas: r.chat });

/** What chatFace needs, read only while `on` (the sidebar asks only when it shows a plain chat). */
export function useChatMakers(on = true): ChatMakers {
  const conn = useAgentConn(), live = on ? conn : null;
  return { status: useModelStatus(live), pick: useAgentModel(live), catalog: useCapyModels(on).list };
}
