// Home's hover cards: In flight's card (InFlight.css), opened from a number, a legend, a chart's day or a row on a Home
// tile, listing what that number is made of. A card opens on In flight's delay (TIP_DELAY), moves at once from one
// trigger to the next while one shows, and stays while the pointer is on its trigger or on the card, so its rows can be
// clicked; it closes CARD_GRACE after the pointer leaves both, on a click anywhere else, on a scroll and on Escape. A
// trigger the keyboard focuses opens its card at once; the card sits right after its trigger, so Tab moves into its rows,
// and Escape there puts the focus back on the trigger. The card opens under its trigger, above it when there's no room
// below, and is kept inside the window (placeCard). A menu a key opens over a card (S on a hovered row) holds it open:
// the card stays while the menu shows and after it closes while the pointer is still on it, and its rows stay in place
// (useHeld), each showing its task as it is now.
import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type MouseEvent as ReactMouse, type ReactElement, type ReactNode, type RefObject } from 'react';
import { CARD_GRACE, TIP_DELAY } from './InFlight';
import { placeCard, type Box } from './cardPlace';
import { layerOpen, useUIValue } from './store';

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
};

/** The keyboard, not the pointer, moved the focus last. */
const byKeyboard = (): boolean => document.documentElement.dataset.input !== 'pointer';

/** In the overlay stack: a menu, picker or sheet drawn over the card. */
const inLayer = (n: EventTarget | null): boolean => n instanceof Element && !!n.closest('#layer');

/** The keys a card opened with, in their order, for as long as it shows: a row whose task changes stays where it was. */
export function useHeld(keys: string[]): string[] {
  const first = useRef<string[] | null>(null);
  first.current ??= keys;
  return first.current;
}

export interface HomeCards {
  /** The trigger whose card shows, if any. */
  open: string | null;
  /** The props a trigger takes for the card `key`. */
  trigger: (key: string) => {
    'aria-haspopup': 'dialog';
    'aria-expanded': boolean;
    'aria-controls'?: string;
    onMouseEnter: (e: ReactMouse<HTMLElement>) => void;
    onMouseLeave: () => void;
    onFocus: (e: FocusEvent<HTMLElement>) => void;
    onBlur: (e: FocusEvent<HTMLElement>) => void;
  };
  /** The card for `key`, drawn right after its trigger while it shows; null otherwise. */
  card: (key: string, label: string, body: () => ReactNode) => ReactElement | null;
  /** Closes the card, as a click on one of its rows does before it opens what the row names. */
  close: () => void;
}

/** One tile's hover cards: at most one shows at a time. */
export function useHomeCards(): HomeCards {
  const id = useId();
  const [open, setOpen] = useState<{ key: string; anchor: Box; el: HTMLElement } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const now = useRef(open);
  now.current = open;
  const box = useRef<HTMLDivElement>(null);
  const pointer = useRef(false);
  /** The focus is going back to a trigger after Escape, which doesn't open its card again. */
  const returning = useRef(false);

  const layered = useUIValue((s) => s.layers.length > 0);
  const inside = (n: Node | null) => !!n && (!!now.current?.el.contains(n) || !!box.current?.contains(n));
  const hovered = () => !!box.current?.matches(':hover') || !!now.current?.el.matches(':hover');
  const close = () => {
    clearTimeout(timer.current);
    pointer.current = false;
    setOpen(null);
  };
  const show = (key: string, el: HTMLElement, at: boolean) => {
    clearTimeout(timer.current);
    const next = { key, anchor: boxOf(el), el };
    if (at || now.current) setOpen(next);
    else timer.current = setTimeout(() => setOpen(next), TIP_DELAY);
  };
  const later = () => {
    pointer.current = false;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (pointer.current || layerOpen() || (byKeyboard() && inside(document.activeElement))) return;
      if (hovered()) pointer.current = true;
      else setOpen(null);
    }, CARD_GRACE);
  };
  const blur = (e: FocusEvent) => {
    if (inside(e.relatedTarget as Node | null) || inLayer(e.relatedTarget) || layerOpen()) return;
    if (!pointer.current) close();
  };

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!layered && now.current) later();
  }, [layered]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || layerOpen()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const back = box.current?.contains(document.activeElement) ? now.current?.el : null;
      close();
      returning.current = true;
      back?.focus();
      returning.current = false;
    };
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node) && !inLayer(e.target)) close();
    };
    const onScroll = (e: Event) => {
      if (!box.current?.contains(e.target as Node) && !inLayer(e.target)) close();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [!!open]);

  return {
    open: open?.key ?? null,
    close,
    trigger: (key) => ({
      'aria-haspopup': 'dialog',
      'aria-expanded': open?.key === key,
      ...(open?.key === key ? { 'aria-controls': id } : {}),
      onMouseEnter: (e) => {
        pointer.current = true;
        show(key, e.currentTarget, false);
      },
      onMouseLeave: later,
      onFocus: (e) => {
        if (byKeyboard() && !returning.current) show(key, e.currentTarget, true);
      },
      onBlur: blur,
    }),
    card: (key, label, body) =>
      open?.key === key ? (
        <HomeCard
          boxRef={box}
          id={id}
          label={label}
          anchor={open.anchor}
          onEnter={() => {
            pointer.current = true;
            clearTimeout(timer.current);
          }}
          onLeave={later}
          onBlur={blur}
        >
          {body()}
        </HomeCard>
      ) : null,
  };
}

/** The card itself: In flight's, placed by placeCard and measured again whenever what it shows changes size. */
function HomeCard({ boxRef, id, label, anchor, onEnter, onLeave, onBlur, children }: { boxRef: RefObject<HTMLDivElement | null>; id: string; label: string; anchor: Box; onEnter: () => void; onLeave: () => void; onBlur: (e: FocusEvent) => void; children: ReactNode }): ReactElement {
  const [at, setAt] = useState<{ left: number; top: number; above: boolean } | null>(null);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const next = placeCard(anchor, { w: el.offsetWidth, h: el.offsetHeight }, { w: window.innerWidth, h: window.innerHeight });
    if (!at || next.left !== at.left || next.top !== at.top || next.above !== at.above) setAt(next);
  });
  return (
    <div
      ref={boxRef}
      id={id}
      className={`flight-tip flight-card home-card${at?.above ? ' up' : ''}`}
      role="dialog"
      aria-label={label}
      style={{ left: at?.left ?? 0, top: at?.top ?? 0, visibility: at ? undefined : 'hidden' }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onBlur={onBlur}
    >
      {children}
    </div>
  );
}
