// Split view: two tabs side by side or stacked in the main panel, by dragging a tab into the view.
// The pure part: where a drop lands, what a drop or an undo does to the split, the room a split needs, and how a
// split follows the tab strip. Split.tsx draws it; Tabs.tsx hands it a tab dragged out of the strip.

export type SplitAxis = 'row' | 'column';
export type SplitZone = 'left' | 'right' | 'top' | 'bottom';

/** Two open tabs shown together: `a` on the left (row) or at the top (column), `b` beside or under it; `ratio` is a's share of the room. */
export interface SplitState {
  a: string;
  b: string;
  axis: SplitAxis;
  ratio: number;
}

export const SPLIT_STORAGE_KEY = 'yoji.split';
/** Where Settings kept the split view's beta switch, before the split view was always on. */
export const SPLIT_BETA_KEY = 'yoji.split.beta';

/**
 * Forgets the split view's old beta switch. A window that had it off keeps no split from before, so the first launch
 * without the switch opens on one tab as it did; a window that had it on keeps its split. Runs before the split is read.
 */
export function retireSplitBeta(storage: Pick<Storage, 'getItem' | 'removeItem'>): void {
  const was = storage.getItem(SPLIT_BETA_KEY);
  if (was === null) return;
  if (was !== '1') storage.removeItem(SPLIT_STORAGE_KEY);
  storage.removeItem(SPLIT_BETA_KEY);
}

/** The narrowest a pane gets side by side. */
export const PANE_MIN_W = 360;
/** The shortest a pane gets stacked: its header and a few rows. */
export const PANE_MIN_H = 220;
/** The line between the panes. */
export const DIVIDER = 1;

/**
 * The smallest a page stays readable at in a pane, by tab. Calendar needs its seven day columns and its header controls
 * side by side, and enough height for a row of each week; Home needs one whole row of tiles; Inbox and Agents need their
 * list and the open item beside it at their floors (LIST_MIN 320, the item's 300 and their borders: 622, as
 * AgentPanel.css keeps for them). Other pages use the defaults.
 */
const PAGE_MIN: Record<string, { w: number; h: number }> = {
  cal: { w: 560, h: 360 },
  home: { w: PANE_MIN_W, h: 320 },
  inbox: { w: 622, h: PANE_MIN_H },
  agents: { w: 622, h: PANE_MIN_H },
};

/** The minimum width (row) or height (column) of the pane showing tab `key`. */
export function paneMin(key: string, axis: SplitAxis): number {
  const page = PAGE_MIN[key.split('~')[0]];
  return axis === 'row' ? page?.w ?? PANE_MIN_W : page?.h ?? PANE_MIN_H;
}

/** The tabs in the two panes, first then second; without them both panes use the default minimum. */
export type PanePair = readonly [string, string];

const minsOf = (axis: SplitAxis, pair?: PanePair): [number, number] => [paneMin(pair?.[0] ?? '', axis), paneMin(pair?.[1] ?? '', axis)];

/** How wide (row) or tall (column) the view must be to show a split along `axis`. */
export const splitMin = (axis: SplitAxis, pair?: PanePair): number => minsOf(axis, pair)[0] + minsOf(axis, pair)[1] + DIVIDER;

/** Whether a split along each axis fits a view of `w` × `h`. */
export const splitRoom = (w: number, h: number, pair?: PanePair): Record<SplitAxis, boolean> => ({ row: w >= splitMin('row', pair), column: h >= splitMin('column', pair) });

export const zoneAxis = (zone: SplitZone): SplitAxis => (zone === 'left' || zone === 'right' ? 'row' : 'column');

/** Keeps both panes at least their minimum along `size`; a view too small for both gets an even split. */
export function clampRatio(ratio: number, size: number, axis: SplitAxis, pair?: PanePair): number {
  const room = size - DIVIDER, [first, second] = minsOf(axis, pair);
  if (!Number.isFinite(ratio) || room < first + second) return 0.5;
  return Math.min(room - second, Math.max(first, ratio * room)) / room;
}

/** The share for a divider dragged to `at` px from the view's start. */
export const ratioAt = (at: number, size: number, axis: SplitAxis, pair?: PanePair): number => clampRatio(at / Math.max(1, size - DIVIDER), size, axis, pair);

/** How close to the top or bottom edge (as a share of the height) a drop stacks the panes instead of placing them side by side. */
export const STACK_BAND = 0.22;

/**
 * Where a tab dropped at (x, y) in a view of w × h would go: the side it is nearest, with top and bottom only near those
 * edges, and only the sides a split fits; null when no split fits.
 */
export function zoneAt(w: number, h: number, x: number, y: number, room: Record<SplitAxis, boolean>): SplitZone | null {
  if (w <= 0 || h <= 0) return null;
  const nx = Math.min(1, Math.max(0, x / w)), ny = Math.min(1, Math.max(0, y / h));
  const toSide = Math.min(nx, 1 - nx), toEdge = Math.min(ny, 1 - ny);
  if (room.column && (!room.row || (toEdge < STACK_BAND && toEdge < toSide))) return ny < 0.5 ? 'top' : 'bottom';
  if (room.row) return nx < 0.5 ? 'left' : 'right';
  return null;
}

/** The part of a w × h view a drop at `zone` fills, for the drop preview. */
export function zoneRect(zone: SplitZone, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const half = zoneAxis(zone) === 'row' ? (w - DIVIDER) / 2 : (h - DIVIDER) / 2;
  if (zone === 'left') return { x: 0, y: 0, w: half, h };
  if (zone === 'right') return { x: w - half, y: 0, w: half, h };
  if (zone === 'top') return { x: 0, y: 0, w, h: half };
  return { x: 0, y: h - half, w, h: half };
}

/** Whether the split is on screen: the active tab is one of its two, both are open, and it fits. */
export function splitShown(split: SplitState | null, active: string, tabs: readonly string[], room: Record<SplitAxis, boolean>): split is SplitState {
  return !!split && (active === split.a || active === split.b) && tabs.includes(split.a) && tabs.includes(split.b) && room[split.axis];
}

export const partnerOf = (split: SplitState, key: string): string => (key === split.a ? split.b : split.a);

/**
 * Dropping tab `dragged` at `zone` of the view showing `active` (and its partner when `shown`): the dragged tab goes on
 * that side and becomes the active tab. Beside it stays the pane that's already there: its partner when it's already one
 * of the two, else the active tab, else (dragging the active tab out of a single view) the tab next to it in the strip.
 * `replaced` is the pane on screen that the drop takes away (a third tab dropped on a split), so the preview can say so.
 */
export function dropTab(split: SplitState | null, shown: boolean, tabs: readonly string[], active: string, dragged: string, zone: SplitZone): { split: SplitState; active: string; replaced?: string } | null {
  if (!tabs.includes(dragged)) return null;
  const at = tabs.indexOf(dragged);
  const other = shown && split && (dragged === split.a || dragged === split.b) ? partnerOf(split, dragged) : dragged !== active ? active : (tabs[at - 1] ?? tabs[at + 1]);
  if (!other || other === dragged || !tabs.includes(other)) return null;
  const axis = zoneAxis(zone), first = zone === 'left' || zone === 'top';
  const same = shown && split && split.axis === axis && new Set([split.a, split.b, dragged, other]).size === 2;
  const next = { a: first ? dragged : other, b: first ? other : dragged, axis, ratio: same ? split.ratio : 0.5 };
  const replaced = shown && split ? [split.a, split.b].find((key) => key !== next.a && key !== next.b) : undefined;
  return replaced ? { split: next, active: dragged, replaced } : { split: next, active: dragged };
}

/** Undoing the split (a pane dragged back to the tab bar, or its close button): the other pane fills the view. */
export function unsplit(split: SplitState, leaving: string): { split: null; active: string } {
  return { split: null, active: partnerOf(split, leaving) };
}

/**
 * Taking tab `leaving` out of the split (a tab's Move out of split), or the pane beside the focused one when none is named
 * (View > Exit Split View): the split ends and both tabs stay open. When the focused pane leaves a split on screen, the
 * other pane fills the view; otherwise the view stays on the tab it shows. Null when there's nothing to take out.
 */
export function leaveSplit(split: SplitState | null, shown: boolean, active: string, leaving?: string): { split: null; active: string } | null {
  if (!split) return null;
  const key = leaving ?? (shown ? partnerOf(split, active) : undefined);
  if (key !== split.a && key !== split.b) return null;
  return { split: null, active: shown && key === active ? partnerOf(split, key) : active };
}

/** ⌥⌘\ (Ctrl+Alt+\ on Windows and Linux) ends the split. Matched by the key's place, so a backslash typed with AltGr isn't it. */
export const isLeaveSplitKey = (e: Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'repeat'>): boolean =>
  e.code === 'Backslash' && e.altKey && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.repeat;

/**
 * Keeps the split on its tabs as the strip changes. A tab that turns into another page in place (opening a task, going
 * to Agents) keeps its spot in the split; a tab that closes ends it.
 */
export function followTabs(split: SplitState | null, prev: readonly string[], next: readonly string[]): SplitState | null {
  if (!split) return null;
  const follow = (key: string): string | null => {
    if (next.includes(key)) return key;
    const at = prev.indexOf(key);
    if (at < 0 || prev.length !== next.length || prev.includes(next[at])) return null;
    return next[at];
  };
  const a = follow(split.a), b = follow(split.b);
  if (!a || !b || a === b) return null;
  return a === split.a && b === split.b ? split : { ...split, a, b };
}

export function restoreSplit(raw: string | null, tabs: readonly string[]): SplitState | null {
  try {
    const v: unknown = JSON.parse(raw ?? 'null');
    if (!v || typeof v !== 'object') return null;
    const { a, b, axis, ratio } = v as Partial<SplitState>;
    if (typeof a !== 'string' || typeof b !== 'string' || a === b || !tabs.includes(a) || !tabs.includes(b)) return null;
    if (axis !== 'row' && axis !== 'column') return null;
    return { a, b, axis, ratio: typeof ratio === 'number' && ratio > 0 && ratio < 1 ? ratio : 0.5 };
  } catch {
    return null;
  }
}

/** The pane ⌘⌥ and an arrow moves to: the other one, when it lies that way. */
export function paneToward(split: SplitState, active: string, key: string): string | null {
  const before = split.axis === 'row' ? 'ArrowLeft' : 'ArrowUp', after = split.axis === 'row' ? 'ArrowRight' : 'ArrowDown';
  if (key === before && active === split.b) return split.a;
  if (key === after && active === split.a) return split.b;
  return null;
}
