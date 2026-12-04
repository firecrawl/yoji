// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { NO_FILTERS, type Filters } from '../../shared/tasksModel';
import type { Status } from '../../shared/types';
import { serializeTabs, serializeViews, TAB_VIEWS_STORAGE_KEY, TABS_STORAGE_KEY, type TabsState, type TabView } from './tabsModel';
import { savedTasksScope, tasksScope } from './tasksScope';

const brand: Filters = { ...NO_FILTERS, tags: ['brand'] };
const live = { pjTab: 'fc', filters: NO_FILTERS, hidden: ['canceled', 'done'] as Status[] };
const views = (v: Record<string, TabView>) => (key: string) => v[key];

describe('tasksScope: the Tasks list the sidebar’s Tasks row opens', () => {
  it('is the one on screen while you’re in a Tasks tab', () => {
    const tabs: TabsState = { tabs: [{ kind: 'tasks' }, { kind: 'inbox' }], active: 'tasks' };
    expect(tasksScope(live, tabs, views({ tasks: { filters: brand, hidden: [] } }))).toEqual(live);
  });

  it('is another Tasks tab’s own filters and hidden statuses, which come back when the row switches to it', () => {
    const tabs: TabsState = { tabs: [{ kind: 'tasks' }, { kind: 'inbox' }], active: 'inbox' };
    expect(tasksScope(live, tabs, views({ tasks: { filters: { tags: ['brand'] }, hidden: ['done'] } }))).toEqual({ pjTab: 'fc', filters: brand, hidden: ['done'] });
  });

  it('is what’s on screen when the row turns the tab you’re in into Tasks', () => {
    const tabs: TabsState = { tabs: [{ kind: 'inbox' }], active: 'inbox' };
    expect(tasksScope(live, tabs, views({}))).toEqual(live);
  });

  it('keeps the project tab app-wide', () => {
    const tabs: TabsState = { tabs: [{ kind: 'tasks' }, { kind: 'cal' }], active: 'cal' };
    expect(tasksScope({ ...live, pjTab: null }, tabs, views({ tasks: { filters: brand, hidden: [] } })).pjTab).toBeNull();
  });
});

describe('savedTasksScope: the menu bar window’s copy', () => {
  it('reads the prefs and tabs the main window saved, and writes nothing back', () => {
    const saved = new Map<string, string>([
      ['yoji.display', JSON.stringify({ pjTab: 'fc', hidden: ['done'], filters: { tags: ['brand'] } })],
      [TABS_STORAGE_KEY, serializeTabs({ tabs: [{ kind: 'tasks' }], active: 'tasks' })],
      [TAB_VIEWS_STORAGE_KEY, serializeViews({ tasks: { filters: NO_FILTERS, hidden: [] } })],
    ]);
    const before = [...saved.entries()];
    expect(savedTasksScope({ getItem: (k) => saved.get(k) ?? null })).toEqual({ pjTab: 'fc', filters: brand, hidden: ['done'] });
    expect([...saved.entries()]).toEqual(before);
  });

  it('falls back to every task before anything is saved', () => {
    expect(savedTasksScope({ getItem: () => null })).toMatchObject({ pjTab: null, filters: NO_FILTERS });
  });
});
