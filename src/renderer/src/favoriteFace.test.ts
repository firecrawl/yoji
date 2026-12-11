// @vitest-environment jsdom
// A favorite wears the face its row in Agents' Chats wears: a plain chat the mark of the company that made its model,
// a Capy chat Capy's and an agent chat the agent's, changing with the row. Its right-click menu holds what can be done
// to that conversation from the sidebar, grouped, with Delete last and in red.
import { act, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chat } from '../../shared/agents';
import type { CapyChat, PlainPanelChat } from '../../shared/agentsPanel';
import type { Captain } from '../../shared/captains';
import type { CapyModelList } from '../../shared/capyModels';
import { CANVAS } from '../../shared/canvasAgent';
import type { FavoriteRow } from '../../shared/favorites';
import { slow } from '../../../scripts/testTimeout';

const catalog: CapyModelList = {
  items: [{ id: 'openai/gpt-6.1-sol', name: 'GPT-6.1 Sol', billing: 'Codex plan', route: 'member_seat', reasoningModes: [], fast: false, pro: false, ultrafast: false }],
  default: { modelId: 'openai/gpt-6.1-sol', source: 'settings' },
};
const data = vi.hoisted(() => ({ plain: [] as PlainPanelChat[], capy: [] as CapyChat[], setPref: [] as [string, string][] }));
const source = {};
vi.hoisted(() => {
  Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) });
});
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useSyncExternalStore: (subscribe: () => () => void, get: () => unknown) => react.useSyncExternalStore(subscribe, get, get) };
});
vi.mock('../../shared/integrations', async (original) => ({
  ...(await original<typeof import('../../shared/integrations')>()),
  getIntegrationsSource: () => ({ setPref: async (name: string, value: string) => (data.setPref.push([name, value]), null) }),
  useCapyChatsFrom: () => ({ chats: data.capy, error: null }),
}));
vi.mock('../../shared/agentClient', async (original) => ({
  ...(await original<typeof import('../../shared/agentClient')>()),
  usePlainChats: () => data.plain,
  useAgentChats: () => [],
  useModelStatus: () => undefined,
  useAgentModel: () => undefined,
}));
vi.mock('./integrationsData', async (original) => ({
  ...(await original<typeof import('./integrationsData')>()),
  useIntegrations: () => ({ providers: [], connections: [], calendars: [], ready: true, error: null, source }),
  useIntegrationsSource: () => source,
  useAgentConnections: () => [],
  useCaptains: () => ({ captains: [], error: null, refresh: () => undefined }),
  useCapyModels: () => ({ list: catalog, error: null, retry: () => undefined }),
}));
vi.mock('./agentsUi', async (original) => ({
  ...(await original<typeof import('./agentsUi')>()),
  useAgents: () => ({ chats: [], archived: [], ready: true, error: null, source, needsYou: 0 }),
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
});

const { addFavorite, reloadFavorites, favorites } = await import('./favorites');
const { FavoritesNav, favoriteMenu, favoriteLink } = await import('./FavoritesNav');
const { Agents } = await import('./Agents');
const { chatFace, favoriteChat } = await import('./chatFace');
const { favoriteRows } = await import('../../shared/favorites');
const { panelChats } = await import('../../shared/agentsPanel');
const { ChatFace } = await import('./AgentsBeta');

const plain = (id: string, title: string, model?: string): PlainPanelChat => ({ _id: id, title, updatedAt: 10, working: false, repliedAt: 5, readAt: 6, ...(model ? { model: { provider: 'k1', model } } : {}) });
const capyChat: CapyChat = { id: 'jam_1', title: 'Launch tweet copy', status: 'idle', needsYou: false, unread: false, lastActivityAt: 9, createdAt: 1 };
const canvasChat = { key: `${CANVAS}:cv:ch1`, title: 'Roadmap review', url: 'https://example.com/chat/ch1' } as Chat;
const captain: Captain = { id: 'cap1', name: 'Halcyon', color: '#AE69B1', avatar: { emoji: '🎬' }, status: 'idle', needsYou: false, crewNeedsYou: 0, crewCount: 2, unread: false, lastActivityAt: 0 };

let root: Root | null = null;
const box = () => document.body.appendChild(document.createElement('div'));
/** The logo files a face draws, or the spark it falls back to. */
const faceOf = (face: Element | null | undefined): string[] => {
  if (!face) return ['missing'];
  const imgs = [...face.querySelectorAll('img')].map((i) => i.getAttribute('src') ?? '');
  return imgs.length ? imgs : [face.querySelector('svg') ? 'spark' : 'empty'];
};
/** The face Agents' Chats row draws for the chat titled `title`. */
const rowFace = (title: string): string[] => {
  const html = box();
  html.innerHTML = renderToStaticMarkup(createElement(Agents));
  const row = [...html.querySelectorAll('.ag-row')].find((r) => r.textContent?.includes(title));
  return faceOf(row?.querySelector('.agb-face'));
};
/** The logo a company's mark draws. */
const markOf = (company: string): string[] => {
  const html = box();
  html.innerHTML = renderToStaticMarkup(createElement(ChatFace, { source: 'model', company }));
  return faceOf(html.querySelector('.agb-face'));
};
const favFace = (key: string): string[] => faceOf(document.querySelector(`.nav.favs [data-favorite="${key}"] .agb-face`));
const renderFavorites = () => {
  root ??= createRoot(box());
  act(() => root!.render(createElement(FavoritesNav, { canvas: [], captains: [] })));
};

beforeEach(() => {
  localStorage.clear();
  reloadFavorites();
  data.plain = [plain('p1', 'Snow shovel prices', 'anthropic/claude-opus-5-5'), plain('p2', 'Trip budget', 'gpt-6.1-sol'), plain('p3', 'Local model notes', 'llama3.3')];
  data.capy = [capyChat];
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

describe('a favorite’s face', () => {
  it('is the one its Chats row draws, for a plain chat on a named model, one named through the catalog, and one with no maker', () => {
    for (const c of data.plain) addFavorite(`plain:${c._id}`);
    addFavorite('capychat:jam_1');
    renderFavorites();
    const anthropic = favFace('plain:p1'), openai = favFace('plain:p2');
    expect(anthropic).toEqual(markOf('anthropic'));
    expect(openai).toEqual(markOf('openai'));
    expect(anthropic).not.toEqual(openai);
    expect(favFace('plain:p3')).toEqual(['spark']);
    expect(anthropic).toEqual(rowFace('Snow shovel prices'));
    expect(openai).toEqual(rowFace('Trip budget'));
    expect(favFace('plain:p3')).toEqual(rowFace('Local model notes'));
    expect(favFace('capychat:jam_1')).toEqual(rowFace('Launch tweet copy'));
  }, slow(20_000));

  it('changes with its chat’s model, as the row does', () => {
    addFavorite('plain:p1');
    renderFavorites();
    expect(favFace('plain:p1')).toEqual(markOf('anthropic'));
    data.plain = [plain('p1', 'Snow shovel prices', 'openai/gpt-6.1-sol')];
    renderFavorites();
    expect(favFace('plain:p1')).toEqual(markOf('openai'));
    expect(favFace('plain:p1')).toEqual(rowFace('Snow shovel prices'));
  }, slow(20_000));

  it('resolves through the same chatFace as the Chats list for every chat kind a favorite can be', () => {
    const makers = { status: undefined, pick: undefined, catalog };
    const list = ['plain:p1', 'plain:p2', 'plain:p3', 'capychat:jam_1', canvasChat.key];
    const rows = favoriteRows(list, { captains: [], canvas: [canvasChat], capyChats: data.capy, yoji: [], plain: data.plain });
    const panel = panelChats([canvasChat], data.capy, data.plain);
    expect(rows.map((r) => r.key)).toEqual(list);
    for (const r of rows) {
      if (r.kind === 'captain' || r.kind === 'yoji') continue;
      expect(chatFace(favoriteChat(r), makers), r.key).toEqual(chatFace(panel.find((c) => c.key === r.key)!, makers));
    }
    expect(rows.map((r) => r.kind === 'captain' || r.kind === 'yoji' ? null : chatFace(favoriteChat(r), makers))).toEqual([
      { source: 'model', company: 'anthropic' },
      { source: 'model', company: 'openai' },
      { source: 'model', company: null },
      { source: 'capy', company: null },
      { source: CANVAS, company: null },
    ]);
  });
});

describe('a favorite’s right-click menu', () => {
  const acts = () => ({ rename: vi.fn(), newTab: vi.fn(), copyLink: vi.fn(), remove: vi.fn(), archive: vi.fn(), delete: vi.fn() });
  const rowOf = (key: string): FavoriteRow => {
    const [r] = favoriteRows([key], { captains: [captain], canvas: [canvasChat], capyChats: data.capy, yoji: [{ _id: 'y1', title: 'Weekly plan', updatedAt: 0 }], plain: data.plain });
    return r!;
  };
  const labels = (key: string) => favoriteMenu(rowOf(key), acts()).map((s) => s.map((a) => a.label + (a.keys.length ? ` [${a.keys.join('')}]` : '')));

  it('has no Open, and groups what opens or names it, Remove from Favorites, then what takes it away', () => {
    expect(labels('plain:p1')).toEqual([['Rename [R]', 'Open in new tab', 'Copy link [L]'], ['Remove from Favorites'], ['Archive [E]', 'Delete']]);
    for (const key of ['capy:cap1', 'capychat:jam_1', canvasChat.key]) expect(labels(key), key).toEqual([['Open in new tab', 'Copy link [L]'], ['Remove from Favorites'], ['Archive [E]']]);
    expect(labels('yoji:y1')).toEqual([['Remove from Favorites'], ['Delete']]);
    for (const key of ['plain:p1', 'capy:cap1', 'capychat:jam_1', canvasChat.key, 'yoji:y1']) expect(labels(key).flat().join()).not.toMatch(/^Open,|,Open,|,Open$|^Open$/);
  });

  it('draws only Delete in red, last', () => {
    for (const key of ['plain:p1', 'yoji:y1', 'capy:cap1']) {
      const items = favoriteMenu(rowOf(key), acts()).flat();
      expect(items.filter((a) => a.danger).map((a) => a.label)).toEqual(key === 'capy:cap1' ? [] : ['Delete']);
      if (key !== 'capy:cap1') expect(items.at(-1)!.label).toBe('Delete');
    }
  });

  it('runs each item on its conversation, copying the link its Agents row copies', () => {
    const a = acts(), r = rowOf('plain:p1'), items = favoriteMenu(r, a).flat(), item = (label: string) => items.find((x) => x.label === label)!;
    item('Rename').run();
    expect(a.rename).toHaveBeenCalledWith(r);
    item('Open in new tab').run();
    expect(a.newTab).toHaveBeenCalledWith('plain:p1');
    item('Copy link').run();
    expect(a.copyLink).toHaveBeenCalledWith('Snow shovel prices', 'yoji://agents/plain/p1');
    item('Remove from Favorites').run();
    expect(a.remove).toHaveBeenCalledWith('plain:p1');
    item('Archive').run();
    expect(a.archive).toHaveBeenCalledWith(r);
    item('Delete').run();
    expect(a.delete).toHaveBeenCalledWith(r);
    expect(favoriteLink(rowOf(canvasChat.key))).toBe(canvasChat.url);
    expect(favoriteLink(rowOf('yoji:y1'))).toBeNull();
  });

  it('opens on a right-click in the sidebar, and Remove from Favorites takes the row out', () => {
    addFavorite('plain:p1');
    addFavorite('plain:p2');
    renderFavorites();
    const row = document.querySelector('.nav.favs [data-favorite="plain:p2"]')!;
    act(() => void row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 })));
    const items = () => [...document.querySelectorAll<HTMLButtonElement>('.ctxm .opt')];
    expect(items().map((b) => b.querySelector('.lab')!.textContent)).toEqual(['Rename', 'Open in new tab', 'Copy link', 'Remove from Favorites', 'Archive', 'Delete']);
    expect(document.querySelectorAll('.ctxm .ctx-sec')).toHaveLength(3);
    act(() => items()[3]!.click());
    expect(favorites()).toEqual(['plain:p1']);
  });

  it('renames a plain chat in place from Rename', () => {
    addFavorite('plain:p1');
    renderFavorites();
    act(() => void document.querySelector('.nav.favs [data-favorite="plain:p1"]')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 })));
    act(() => [...document.querySelectorAll<HTMLButtonElement>('.ctxm .opt')].find((b) => b.textContent?.startsWith('Rename'))!.click());
    const field = document.querySelector<HTMLInputElement>('.nav.favs [data-favorite="plain:p1"] input.ag-rename');
    expect(field?.value).toBe('Snow shovel prices');
  });
});
