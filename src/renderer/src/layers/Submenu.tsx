// The hover card a context menu's value item opens (Tag, Move, Status…), shared by every context menu: checkable rows
// beside the menu, under a search field for a long list or a typed value (a date, a link), or with no field at all for a
// short fixed list (`bare`), where a number or an item's first letter picks. Multi-value pickers toggle and stay open;
// single-value pickers apply and close.
import { useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactElement, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useModel } from '../data';
import { focusSpot, returnFocus, type FocusSpot } from '../focusReturn';
import { I } from '../icons';
import { keyCap } from '../platform';
import type { MenuItem, Picker } from '../store';
import { placeBelow, placeSubmenu, placeUnder, SubmenuIntent, type Box, type Side } from './submenuIntent';
import { useT } from '../../../shared/i18n/react';
import { useMonthGrid } from '../MonthGrid';

export const inSubmenu = (target: EventTarget | null): boolean => !!(target as Element | null)?.closest?.('[data-submenu]');

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
};

interface Options {
  /** The menu's own element, holding items marked by `item()`. */
  box: RefObject<HTMLElement | null>;
  /** The picker an item opens, if it is a value item. */
  picker: (index: number) => (() => Picker | undefined) | undefined;
  /** Highlight an item in the menu. */
  setAt: (index: number) => void;
  /** A single-value pick was made: close the whole menu. */
  done: () => void;
}

export interface Submenu {
  /** The item whose card shows. */
  shown: number | null;
  has: (index: number) => boolean;
  /** Open an item's card with the keyboard in it (its letter, →, Enter or a click). */
  open: (index: number) => void;
  close: () => void;
  /** Spread on each item. */
  item: (index: number) => { 'data-mi': number; 'aria-haspopup'?: 'menu'; 'aria-expanded'?: boolean; onMouseMove: (e: ReactMouseEvent) => void };
  /** Spread on the menu. */
  menu: { onMouseLeave: () => void };
  /** Render beside the menu. */
  card: ReactElement | null;
}

/** Hover intent, the safe triangle and keyboard entry for one menu's value items, and the card they open. */
export function useSubmenu(opts: Options): Submenu {
  const live = useRef(opts);
  live.current = opts;
  const [shown, setShown] = useState<{ index: number; focus: boolean } | null>(null);
  const placed = useRef<{ box: Box; side: Side } | null>(null);
  const focusNext = useRef(false);
  const [intent] = useState(
    () =>
      new SubmenuIntent(
        {
          open: (index) => {
            placed.current = null;
            setShown(index === null ? null : { index, focus: focusNext.current });
            focusNext.current = false;
          },
          highlight: (index) => live.current.setAt(index),
          card: () => placed.current,
        },
        (index) => !!live.current.picker(index),
      ),
  );
  useEffect(() => () => intent.dispose(), [intent]);
  const has = (index: number) => !!opts.picker(index);
  const open = (index: number) => {
    if (!has(index)) return;
    opts.setAt(index);
    if (intent.shown === index) return setShown({ index, focus: true });
    focusNext.current = true;
    intent.openNow(index);
  };
  const picker = shown ? opts.picker(shown.index) : undefined;
  const back = () => {
    const index = shown?.index;
    intent.close();
    if (index != null) opts.setAt(index);
  };
  return {
    shown: shown?.index ?? null,
    has,
    open,
    close: () => intent.close(),
    item: (index) => ({
      'data-mi': index,
      ...(has(index) ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': shown?.index === index } : {}),
      onMouseMove: (e) => {
        if (intent.move(index, { x: e.clientX, y: e.clientY })) opts.setAt(index);
      },
    }),
    menu: { onMouseLeave: () => intent.leave() },
    card:
      shown && picker ? (
        <SubmenuCard
          key={shown.index}
          picker={picker}
          focus={shown.focus}
          anchor={() => {
            const menu = opts.box.current, trigger = menu?.querySelector(`[data-mi="${shown.index}"]`);
            return menu && trigger ? { menu: boxOf(menu), trigger: boxOf(trigger) } : null;
          }}
          onPlace={(box, side) => (placed.current = { box, side })}
          onEnter={() => intent.enterCard()}
          onBack={back}
          onDone={() => {
            intent.close();
            live.current.done();
          }}
        />
      ) : null,
  };
}

interface CardProps {
  picker: () => Picker | undefined;
  focus: boolean;
  anchor: () => { menu: Box; trigger: Box } | null;
  onPlace: (box: Box, side: Side) => void;
  onEnter: () => void;
  onBack: () => void;
  onDone: () => void;
  /** Open under the trigger (a pill or button) instead of beside a menu. */
  below?: boolean;
  /** A property's own card (a task page property): a wider card whose field always shows, even on a short list, with the
   * key that opens it boxed at the field's end, and the current value's row filled. A letter picks on a short list until
   * you type one that picks nothing; from then on it filters. */
  head?: { keys?: string[] };
}

export function SubmenuCard({ picker, focus, anchor, onPlace, onEnter, onBack, onDone, below, head }: CardProps): ReactElement | null {
  useModel(); // a toggle redraws its tick
  const t = useT();
  const [spec, setSpec] = useState(picker);
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(() => (focus ? startAt(spec) : -1));
  const [pos, setPos] = useState<{ left: number; top: number; side: Side } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** Where the keyboard was before the card took it: it goes back there when the card closes. */
  const before = useRef<FocusSpot | null>(null);
  const takeFocus = () => {
    if (!box.current?.contains(document.activeElement)) before.current = focusSpot();
    (input.current ?? box.current)?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!spec || 'items' in spec || !spec.ready) return;
    let on = true;
    spec.ready.then(
      () => on && setSpec(picker()),
      () => on && setSpec({ note: t('shell.submenu.loadFailed') }),
    );
    return () => {
      on = false;
    };
  }, [spec]);
  useLayoutEffect(() => {
    const el = box.current, at = anchor();
    if (!el || !at) return;
    const size = { width: el.offsetWidth, height: el.offsetHeight }, view = { width: window.innerWidth, height: window.innerHeight };
    const next = below ? (head ? placeUnder : placeBelow)(at.trigger, size, view) : placeSubmenu(at.trigger, at.menu, size, view);
    if (!pos || pos.left !== next.left || pos.top !== next.top) setPos(next);
    onPlace({ left: next.left, top: next.top, right: next.left + el.offsetWidth, bottom: next.top + el.offsetHeight }, next.side);
  });
  useEffect(() => {
    if (!focus) return;
    takeFocus();
    setIdx((i) => (i < 0 ? startAt(spec) : i));
  }, [focus]);
  useEffect(() => {
    return () => {
      const now = document.activeElement;
      if (before.current && (!now || now === document.body || box.current?.contains(now))) returnFocus(before.current);
    };
  }, []);
  useLayoutEffect(() => {
    list.current?.querySelector('.opt.on')?.scrollIntoView?.({ block: 'nearest' });
  }, [idx, q]);

  const items: MenuItem[] = spec ? numbered('items' in spec ? spec.items(q.trim()) : [], 'items' in spec && !!spec.numbers && !q) : [];
  const grid = useMonthGrid(spec && 'items' in spec ? spec.calendar : undefined, q.trim(), { back: () => undefined, done: onDone });
  if (!spec) return null;
  const at = Math.min(idx, items.length - 1);
  const multi = 'items' in spec && !!spec.multi;
  const bare = 'items' in spec && !!spec.bare;
  const field = !bare || !!head;
  const typed = q.trim();
  const none = !('items' in spec) || items.length ? null : spec.empty ? spec.empty(typed) : typed ? t('shell.submenu.noneMatch', { q: typed }) : null;
  const choose = (i: number) => {
    const o = items[i];
    if (!o) return;
    if (multi) return o.run();
    onDone();
    o.run();
  };
  const step = (d: number) => items.length && setIdx(at < 0 ? (d > 0 ? 0 : items.length - 1) : (at + d + items.length) % items.length);
  /** A letter in a bare list: the one item it starts picks; several take turns being lit, and Return picks. */
  const hitsOf = (k: string) => items.flatMap((o, i) => (initialOf(o) === k ? [i] : []));
  const jump = (k: string) => {
    const hits = hitsOf(k);
    if (hits.length === 1) choose(hits[0]!);
    else if (hits.length) setIdx(hits.find((i) => i > at) ?? hits[0]!);
  };
  const plain = (e: ReactKeyboardEvent) => e.key.length === 1 && /\p{L}/u.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey;

  const onKey = (e: ReactKeyboardEvent) => {
    const k = e.key, menu = 'items' in spec ? spec : null;
    const letter = (o: MenuItem) => letterOf(o) === k.toLowerCase();
    if (grid.key(e)) return stop(e);
    if (k === 'ArrowDown' && menu?.calendar && at >= items.length - 1) grid.enter();
    else if (k === 'ArrowDown') step(1);
    else if (k === 'ArrowUp') step(-1);
    else if (k === 'Enter') choose(Math.max(0, at));
    else if (k === 'Escape' || (k === 'ArrowLeft' && !q && !head)) onBack();
    else if (menu?.numbers && !q && /^[0-9]$/.test(k) && items.some((o) => o.num === +k)) choose(items.findIndex((o) => o.num === +k));
    else if (bare && !q && plain(e) && (!head || hitsOf(k.toLowerCase()).length)) jump(k.toLowerCase());
    else if (menu?.letters && !q && /^[a-z]$/i.test(k) && !e.metaKey && !e.ctrlKey && items.some(letter)) choose(items.findIndex(letter));
    else if (k !== 'Tab') return;
    stop(e);
  };
  const stop = (e: ReactKeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
  };

  const query = (
    <input
      ref={input}
      className="ctx-q"
      placeholder={'items' in spec ? spec.placeholder : undefined}
      aria-label={'items' in spec ? spec.placeholder : undefined}
      spellCheck={false}
      value={q}
      onChange={(e) => {
        setQ(e.target.value);
        setIdx(0);
      }}
    />
  );
  let last: string | undefined;
  const rows: ReactElement[] = [];
  items.forEach((o, i) => {
    if (o.sec && o.sec !== last) rows.push(<div className="sec" key={`s-${i}`}>{o.sec}</div>);
    last = o.sec;
    rows.push(
      <div key={i} role={multi ? 'menuitemcheckbox' : 'menuitemradio'} aria-checked={multi ? !!o.checked : !!o.current} className={`opt ${i === at && !grid.on ? 'on' : ''} ${head && !multi && o.current ? 'cur' : ''}`} style={o.indent ? { paddingLeft: 10 + o.indent * 14 } : undefined} onMouseMove={(e) => (grid.leave(e), i !== at && setIdx(i))} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(i)}>
        {o.icon ? <span className="ci">{o.icon}</span> : null}
        <span className="lab">{o.node ?? o.label}</span>
        {o.sub ? <span className="sub">{o.sub}</span> : null}
        <RowEnd
          check={multi ? !!o.checked : !!o.current}
          num={!q && o.num != null && 'items' in spec && !!spec.numbers}
          keys={q ? (i === at ? <kbd>{keyCap('↵')}</kbd> : null) : o.num != null && 'items' in spec && spec.numbers ? o.num : o.keys?.map((k, j) => <kbd key={j}>{keyCap(k)}</kbd>)}
        />
      </div>,
    );
  });

  return createPortal(
    <div
      ref={box}
      data-submenu=""
      className={`pop ctxm ctx-card ${pos?.side === 'left' ? 'flip' : ''} ${below ? 'below' : ''} ${head ? 'head' : ''}`}
      role="menu"
      tabIndex={field ? undefined : -1}
      style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0 }}
      onMouseEnter={() => {
        onEnter();
        takeFocus();
      }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={onKey}
    >
      {'items' in spec ? (
        <>
          {field ? (
            head ? (
              <div className="ctx-head">
                {query}
                {head.keys?.length ? (
                  <span className="ctx-hint" aria-hidden="true">
                    {head.keys.map((k, j) => <kbd key={j}>{keyCap(k)}</kbd>)}
                  </span>
                ) : null}
              </div>
            ) : (
              query
            )
          ) : null}
          {rows.length ? (
            <div className="opts" ref={list}>
              {rows}
            </div>
          ) : none ? (
            <div className="ctx-none">{none}</div>
          ) : null}
          {grid.view}
        </>
      ) : (
        <div className="ctx-none">{spec.note}</div>
      )}
    </div>,
    document.body,
  );
}

/** A property's card under the pill or chip it changes (a task page property, a subtask's chip), as a layer of its own:
 * it follows its pill as the page scrolls, and closes when the pill goes away. */
export function PropCard({ el, picker, keys, onClose }: { el: HTMLElement; picker: () => Picker | undefined; keys?: string[]; onClose: () => void }): ReactElement | null {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const gone = !el.isConnected;
  useEffect(() => {
    if (gone) onClose();
  }, [gone]);
  useEffect(() => {
    const move = (e: Event) => !inSubmenu(e.target) && redraw();
    addEventListener('scroll', move, true);
    addEventListener('resize', move);
    return () => {
      removeEventListener('scroll', move, true);
      removeEventListener('resize', move);
    };
  }, []);
  if (gone) return null;
  return (
    <SubmenuCard
      below
      focus
      head={{ keys }}
      picker={picker}
      anchor={() => {
        if (!el.isConnected) return null;
        const b = boxOf(el);
        return { menu: b, trigger: b };
      }}
      onPlace={() => undefined}
      onEnter={() => undefined}
      onBack={onClose}
      onDone={onClose}
    />
  );
}

/** A menu's items with 1 to 9 on the first nine when `on` and none has a number of its own, so a number key picks them. */
export function numbered(items: MenuItem[], on: boolean): MenuItem[] {
  if (!on || items.some((o) => o.num != null)) return items;
  return items.map((o, i) => (i < 9 ? { ...o, num: i + 1 } : o));
}

/** Where the keyboard starts in a card: on the value it has now, else the first row. */
function startAt(spec: Picker | undefined): number {
  return spec && 'items' in spec ? Math.max(0, spec.items('').findIndex((o) => o.current)) : 0;
}

/** The letter that picks an item in a bare list: its own `letter`, else the first letter of its label. */
export const initialOf = (o: MenuItem): string => (o.letter || o.label.trim()).charAt(0).toLowerCase();

/** The letter that picks an item before you type: its own `letter`, else a one-letter key hint. */
export const letterOf = (o: MenuItem): string | undefined => (o.letter ?? (o.keys?.length === 1 ? o.keys[0] : undefined))?.toLowerCase();

/** The chevron a value item shows after its keys. */
export const subArrow = <span className="ctx-more" aria-hidden="true">{I.right}</span>;

interface RowEndProps {
  /** The row is the current value, or one of the values picked in a multi-value list. */
  check?: boolean;
  /** Read out for the check, when the row's own label doesn't say it. */
  checkLabel?: string;
  /** More classes on the check slot. */
  slot?: string;
  /** The shortcut: key caps, or a digit with `num`. */
  keys?: ReactNode;
  num?: boolean;
  /** The row opens a submenu: its chevron. */
  more?: boolean;
  /** Some row of the menu opens a submenu: every row keeps the chevron's room. */
  moreRoom?: boolean;
}

/** The end of a row in every menu (the palette, context menus and their cards, the account, Inbox and Documents menus):
 * a check slot that is always there, the shortcut column at the row's end, and the chevron's room when the menu has
 * one. A check never pushes the shortcut, so the digits and keys stay in one column and no row reflows when it's picked. */
export function RowEnd({ check, checkLabel, slot, keys, num, more, moreRoom }: RowEndProps): ReactElement {
  return (
    <span className="row-end">
      <span className={`row-check ${check ? 'ctx-check' : ''} ${slot ?? ''}`} aria-hidden={check && checkLabel ? undefined : true} aria-label={check ? checkLabel : undefined}>
        {check ? I.check : null}
      </span>
      <span className={`keys ${num ? 'num' : ''}`}>{keys}</span>
      {more ? subArrow : moreRoom ? <span className="ctx-more" aria-hidden="true" /> : null}
    </span>
  );
}
