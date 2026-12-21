// Split view: the shared state between the tab strip (Tabs.tsx), the split itself (Split.tsx) and the app, kept free of
// either side's imports.
import { useSyncExternalStore } from 'react';
import { retireSplitBeta, SPLIT_STORAGE_KEY, type SplitState } from './splitModel';

function store<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: T) => {
      if (Object.is(next, value)) return;
      value = next;
      for (const l of listeners) l();
    },
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => { listeners.delete(l); };
    },
  };
}

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

try {
  const s = storage();
  if (s) retireSplitBeta(s);
} catch {}

const split = store<SplitState | null>(null);
export const getSplit = split.get;
export const subscribeSplit = split.subscribe;
export const useSplit = (): SplitState | null => useSyncExternalStore(split.subscribe, split.get);
/** Sets the split and remembers it for this window across reloads. */
export function setSplit(next: SplitState | null): void {
  try {
    if (next) storage()?.setItem(SPLIT_STORAGE_KEY, JSON.stringify(next));
    else storage()?.removeItem(SPLIT_STORAGE_KEY);
  } catch {}
  split.set(next);
}

/** The tab whose page the live UI shows: the app sets it as it navigates, so the split draws each pane from the right UI. */
const live = store<string | null>(null);
export const setLiveTab = live.set;
export const useLiveTab = (): string | null => useSyncExternalStore(live.subscribe, live.get);

/** The tab beside the active one while a split shows, which the strip marks as shown too. */
const paired = store<string | null>(null);
export const setPairedTab = paired.set;
export const usePairedTab = (): string | null => useSyncExternalStore(paired.subscribe, paired.get);

/** What the split does with a tab dragged out of the strip; registered while the split view is on. */
export interface SplitDragHost {
  /** The pointer moved; true while it is over the view, where the tab would split it instead of moving in the strip. */
  move: (x: number, y: number, key: string, title: string) => boolean;
  /** The tab was let go over the view; true when that made (or changed) a split. */
  drop: (key: string) => boolean;
  cancel: () => void;
}

let host: SplitDragHost | null = null;
export const setSplitHost = (next: SplitDragHost | null): void => { host = next; };
/** Whether a tab dragged out of the strip can split the view: then pulling a tab straight down starts a drag too. */
export const splitDragOn = (): boolean => host !== null;
export const splitDragMove = (x: number, y: number, key: string, title: string): boolean => host?.move(x, y, key, title) ?? false;
export const splitDragDrop = (key: string): boolean => host?.drop(key) ?? false;
export const splitDragCancel = (): void => host?.cancel();

/** Takes a tab out of the split, both tabs staying open (Split.tsx registers it while the split view is on); without a key, the pane beside the focused one. */
let leave: ((key?: string) => boolean) | null = null;
export const setSplitLeave = (next: ((key?: string) => boolean) | null): void => { leave = next; };
export const leaveSplitTab = (key?: string): boolean => leave?.(key) ?? false;

/** The first match in the focused pane, or outside a split; else the first match. Without a split it's querySelector. */
export function liveQuery<E extends Element = HTMLElement>(selector: string): E | null {
  const all = document.querySelectorAll<E>(selector);
  for (const el of all) if (!el.closest('.split-pane') || el.closest('.split-pane.live')) return el;
  return all[0] ?? null;
}
