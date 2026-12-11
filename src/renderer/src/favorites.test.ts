// @vitest-environment jsdom
// Favorites in the sidebar: the store (add, remove, reorder, persistence), the rows above Projects with each
// conversation's state badge, and the right-click items that add and remove them.
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentChat } from '../../shared/agentClient';
import type { Captain } from '../../shared/captains';

const data = vi.hoisted(() => ({ captains: [] as Captain[], chats: [] as AgentChat[], setPref: [] as [string, string][] }));
vi.mock('../../shared/integrations', async (original) => ({
  ...(await original<typeof import('../../shared/integrations')>()),
  getIntegrationsSource: () => ({ setPref: async (name: string, value: string) => (data.setPref.push([name, value]), null) }),
}));
vi.mock('../../shared/agentClient', async (original) => ({
  ...(await original<typeof import('../../shared/agentClient')>()),
  useAgentChats: () => data.chats,
  useAgentMessages: () => [],
}));
vi.mock('./integrationsData', async (original) => ({
  ...(await original<typeof import('./integrationsData')>()),
  useInboxUnread: () => 0,
  useCaptains: () => ({ captains: data.captains, error: null, refresh: () => undefined }),
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
  Object.defineProperty(document, 'fonts', { value: new EventTarget(), configurable: true });
});

const { getUI, setUI } = await import('./store');
const { getAgentChat, setAgentChat } = await import('../../shared/agentClient');
const { addFavorite, favoriteAction, favorites, moveFavorite, reloadFavorites, removeFavorite } = await import('./favorites');
const { Sidebar } = await import('./Sidebar');
const { AgentButton } = await import('./AgentButton');
const { History } = await import('./AgentPanel');
const { getTabsState } = await import('./Tabs');
const { activeRoute } = await import('./tabsModel');

let root: Root | null = null;
const render = (el: ReactElement) => {
  root ??= createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root!.render(el));
};
const captain = (id: string, name: string, more: Partial<Captain> = {}): Captain => ({ id, name, color: '#6B7BD6', avatar: { emoji: '🌙' }, status: 'idle', needsYou: false, crewNeedsYou: 0, crewCount: 0, unread: false, lastActivityAt: 0, ...more });
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('.nav.favs .ni')];
const titles = () => rows().map((b) => b.querySelector('.nm')!.textContent);
const sections = () => [...document.querySelectorAll('.side-sec')].map((s) => s.textContent!.trim());
const menuItems = () => [...document.querySelectorAll<HTMLButtonElement>('.ibx-menu button, .ibx-menu [role="menuitem"], .ibx-menu .opt')];
const rightClick = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 })));
const dragEvent = (type: string, store: Map<string, string>, clientY = 0) => {
  const e = new Event(type, { bubbles: true, cancelable: true }) as DragEvent;
  Object.defineProperty(e, 'clientY', { value: clientY });
  Object.defineProperty(e, 'dataTransfer', { value: { setData: (k: string, v: string) => void store.set(k, v), getData: (k: string) => store.get(k) ?? '', get types() { return [...store.keys()]; }, effectAllowed: 'move' } });
  return e;
};

beforeEach(() => {
  data.captains = [captain('c1', 'Halcyon'), captain('c2', 'Bramble')];
  data.chats = [];
  data.setPref = [];
  localStorage.clear();
  reloadFavorites();
  setAgentChat(null);
  setUI({ agent: false, agentMin: false, sideHidden: false, page: 'tasks', chat: null });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

describe('the favorites store', () => {
  it('adds, removes and reorders, saving each change here and to Convex', () => {
    addFavorite('capy:c1');
    addFavorite('capy:c2');
    addFavorite('capy:c1');
    expect(favorites()).toEqual(['capy:c1', 'capy:c2']);
    moveFavorite('capy:c2', 'capy:c1');
    expect(favorites()).toEqual(['capy:c2', 'capy:c1']);
    removeFavorite('capy:c2');
    expect(favorites()).toEqual(['capy:c1']);
    expect(data.setPref.map(([name]) => name)).toEqual(['favorites', 'favorites', 'favorites', 'favorites']);
    expect(data.setPref.at(-1)![1]).toBe('["capy:c1"]');
  });

  it('keeps them across a relaunch', () => {
    addFavorite('capy:c2');
    addFavorite('yoji:y1');
    reloadFavorites();
    expect(favorites()).toEqual(['capy:c2', 'yoji:y1']);
    localStorage.setItem('yoji.favorites', 'garbage');
    reloadFavorites();
    expect(favorites()).toEqual([]);
  });

  it('gives a conversation’s menu Add to Favorites, or Remove from Favorites once it is one', () => {
    const add = favoriteAction('capy:c1');
    expect(add.label).toBe('Add to Favorites');
    add.run();
    expect(favorites()).toEqual(['capy:c1']);
    const remove = favoriteAction('capy:c1');
    expect(remove.label).toBe('Remove from Favorites');
    remove.run();
    expect(favorites()).toEqual([]);
  });
});

describe('the Favorites section', () => {
  it('is hidden with no favorites, and sits directly above Projects with them', () => {
    render(createElement(Sidebar));
    expect(sections()).toEqual(['Projects']);
    act(() => addFavorite('capy:c2'));
    act(() => addFavorite('capy:c1'));
    expect(sections()).toEqual(['Favorites', 'Projects']);
    expect(titles()).toEqual(['Bramble', 'Halcyon']);
    expect(document.querySelector('.side-scroll')!.firstElementChild!.textContent).toBe('Favorites');
  });

  it('drops a conversation that was deleted or archived, and hides when none is left', () => {
    addFavorite('capy:c1');
    addFavorite('capy:c2');
    render(createElement(Sidebar));
    data.captains = [captain('c2', 'Bramble', { cleared: true })];
    render(createElement(Sidebar));
    expect(sections()).toEqual(['Projects']);
    data.captains = [captain('c2', 'Bramble')];
    render(createElement(Sidebar));
    expect(titles()).toEqual(['Bramble']);
  });

  it('shows each conversation’s state badge, as its Agents row does', () => {
    data.captains = [captain('c1', 'Halcyon', { status: 'working' }), captain('c2', 'Bramble', { needsYou: true })];
    addFavorite('capy:c1');
    addFavorite('capy:c2');
    render(createElement(Sidebar));
    expect(rows()[0]!.querySelector('.fav-st .ag-badge.grid')?.getAttribute('aria-label')).toBe('Working');
    expect(rows()[1]!.querySelector('.fav-st .ag-badge.need')).not.toBeNull();
  });

  it('opens a conversation on its own page, not in the Agents list', () => {
    addFavorite('capy:c1');
    render(createElement(Sidebar));
    act(() => rows()[0]!.click());
    expect(activeRoute(getTabsState())).toMatchObject({ kind: 'chat', id: 'capy:c1' });
  });

  it('opens a yoji Agent chat in its panel', () => {
    data.chats = [{ _id: 'y1', title: 'Plan the week', updatedAt: 1, working: false } as AgentChat];
    addFavorite('yoji:y1');
    render(createElement(Sidebar));
    expect(titles()).toEqual(['Plan the week']);
    act(() => rows()[0]!.click());
    expect(getAgentChat()).toBe('y1');
    expect(getUI()).toMatchObject({ agent: true, agentMin: false });
  });

  it('offers Open in new tab, Copy link, Remove from Favorites and Archive on a right-click, and no Open', () => {
    addFavorite('capy:c1');
    addFavorite('capy:c2');
    render(createElement(Sidebar));
    rightClick(rows()[1]!);
    expect(menuItems().map((b) => b.querySelector('.lab')!.textContent)).toEqual(['Open in new tab', 'Copy link', 'Remove from Favorites', 'Archive']);
    act(() => menuItems()[2]!.click());
    expect(favorites()).toEqual(['capy:c1']);
    expect(titles()).toEqual(['Halcyon']);
  });

  it('reorders by drag', () => {
    addFavorite('capy:c1');
    addFavorite('capy:c2');
    render(createElement(Sidebar));
    const store = new Map<string, string>();
    const [first, second] = rows();
    act(() => void second!.dispatchEvent(dragEvent('dragstart', store)));
    act(() => void first!.dispatchEvent(dragEvent('dragover', store, -100)));
    expect(first!.className).toContain('drop-above');
    act(() => void first!.dispatchEvent(dragEvent('drop', store, -100)));
    expect(favorites()).toEqual(['capy:c2', 'capy:c1']);
    expect(titles()).toEqual(['Bramble', 'Halcyon']);
  });
});

describe('adding from the ⌘J chats', () => {
  it('adds a chip’s chat from its right-click menu', () => {
    data.chats = [{ _id: 'y1', title: 'Plan the week', updatedAt: 2, working: false } as AgentChat];
    render(createElement(AgentButton));
    rightClick(document.querySelector('.ya-chat')!);
    const add = menuItems().find((b) => b.textContent === 'Add to Favorites')!;
    act(() => add.click());
    expect(favorites()).toEqual(['yoji:y1']);
    rightClick(document.querySelector('.ya-chat')!);
    expect(menuItems().map((b) => b.textContent)).toContain('Remove from Favorites');
  });

  it('adds a History chat from its right-click menu', () => {
    const chats = [{ _id: 'y1', title: 'Plan the week', updatedAt: Date.now(), working: false } as AgentChat];
    render(createElement(History, { conn: null, chats, open: null }));
    act(() => document.querySelector<HTMLButtonElement>('[aria-label="Chat history"]')!.click());
    rightClick(document.querySelector('.ya-hrow')!);
    expect(menuItems().map((b) => b.textContent)).toEqual(['Open', 'Add to Favorites']);
    act(() => menuItems()[1]!.click());
    expect(favorites()).toEqual(['yoji:y1']);
  });
});
