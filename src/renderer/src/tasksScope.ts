// Which tasks "N overdue" counts: the ones the Tasks list opened from the sidebar shows, so every task it counts is one you can find there.
import { NO_FILTERS, type Filters, type TasksScope } from '../../shared/tasksModel';
import type { Status } from '../../shared/types';
import { loadPrefs, type UI } from './store';
import { activeRoute, createTabsStore, openRoute, routeKey, type TabsState, type TabView } from './tabsModel';
import { tabsStore } from './tabsStore';

/**
 * What the Tasks list the Tasks row opens shows: the project tab is app-wide, and the filters and hidden statuses are
 * those of the tab it lands on, the one you're in or another Tasks tab whose own view comes back with it.
 */
export function tasksScope(ui: Pick<UI, 'pjTab' | 'filters' | 'hidden'>, tabs: TabsState = tabsStore.getState(), viewOf: (key: string) => TabView | undefined = tabsStore.getView): TasksScope {
  const key = routeKey(activeRoute(openRoute(tabs, { kind: 'tasks' })));
  const view = key === tabs.active ? undefined : viewOf(key);
  const filters = view?.filters && typeof view.filters === 'object' ? { ...NO_FILTERS, ...(view.filters as Partial<Filters>) } : ui.filters;
  return { pjTab: ui.pjTab, filters, hidden: Array.isArray(view?.hidden) ? (view.hidden as Status[]) : ui.hidden };
}

/** tasksScope as the main window last saved it, for the menu bar's window, whose own UI and tabs are only what it read at launch. */
export function savedTasksScope(storage?: Pick<Storage, 'getItem'>): TasksScope {
  const read = storage ?? globalThis.localStorage;
  const tabs = createTabsStore({ getItem: (k) => read?.getItem(k) ?? null, setItem: () => {} });
  return tasksScope(loadPrefs(storage), tabs.getState(), tabs.getView);
}
