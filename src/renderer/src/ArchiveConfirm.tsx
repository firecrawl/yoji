// The Mac's ask before an archive in Agents: a small popover on the row, "Archive Halcyon?", with Archive (Return) and
// Cancel (Esc). It never takes the selection or moves the list; a cancel leaves everything where it was.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactElement, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { archiveTitle, createArchiveConfirm, type ArchiveQuestion } from '../../shared/archiveConfirm';
import { SLIDE_MS } from '../../shared/motion';
import { trunc } from '../../shared/time';
import { useT } from '../../shared/i18n/react';

export const archiveConfirm = createArchiveConfirm();
export type ArchiveConfirmStore = typeof archiveConfirm;

const GAP = 4;

/** Where the popover sits: under the trailing edge of what it asks about, or above it when there's no room below. */
function place(anchor: DOMRect, box: { width: number; height: number }): { left: number; top: number; up: boolean } {
  const left = Math.max(8, Math.min(anchor.right - box.width - 8, window.innerWidth - box.width - 8));
  const up = anchor.bottom + GAP + box.height > window.innerHeight - 8 && anchor.top - GAP - box.height >= 8;
  return { left, top: up ? anchor.top - GAP - box.height : anchor.bottom + GAP, up };
}

/** `store` is the question it shows: Agents and a conversation page share archiveConfirm, the always-there sidebar has its own. */
export function ArchiveConfirm({ list, store = archiveConfirm }: { list: RefObject<HTMLElement | null>; store?: ArchiveConfirmStore }): ReactElement | null {
  const t = useT();
  const q = useSyncExternalStore(store.subscribe, store.get);
  const [last, setLast] = useState<ArchiveQuestion | null>(q);
  if (q && q !== last) setLast(q);
  const shown = q ?? last;
  const leaving = !q && !!last;
  const box = useRef<HTMLDivElement>(null);
  const yes = useRef<HTMLButtonElement>(null);
  const no = useRef<HTMLButtonElement>(null);
  const back = useRef<Element | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean } | null>(null);
  const [, reflow] = useState(0);
  const anchorOf = (a: ArchiveQuestion): Element | null => (a.anchor ? (a.anchor.isConnected ? a.anchor : null) : ([...(list.current?.querySelectorAll<HTMLElement>('[data-flip]') ?? [])].find((n) => n.dataset.flip === a.key) ?? null));

  useLayoutEffect(() => {
    if (!q || !box.current) return;
    const el = anchorOf(q);
    if (!el) return store.cancel();
    const next = place(el.getBoundingClientRect(), box.current.getBoundingClientRect());
    if (!pos || next.left !== pos.left || next.top !== pos.top || next.up !== pos.up) setPos(next);
  });

  useEffect(() => {
    if (!q) return;
    back.current = document.activeElement;
    yes.current?.focus({ preventScroll: true });
    return () => {
      const to = back.current, at = document.activeElement;
      if (!(at instanceof HTMLElement) || !box.current?.contains(at)) return;
      if (to instanceof HTMLElement && to !== document.body && to.isConnected) to.focus({ preventScroll: true });
      else at.blur();
    };
  }, [q?.id]);

  useEffect(() => {
    if (!q) return;
    const key = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.metaKey || e.ctrlKey) return store.cancel();
      e.stopImmediatePropagation();
      e.preventDefault();
      if (store.key(e, document.activeElement === no.current) === 'swap') (document.activeElement === no.current ? yes : no).current?.focus({ preventScroll: true });
    };
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && store.cancel();
    const move = () => reflow((n) => n + 1);
    document.addEventListener('keydown', key, true);
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('scroll', move, true);
    window.addEventListener('resize', move);
    window.addEventListener('blur', store.cancel);
    return () => {
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('scroll', move, true);
      window.removeEventListener('resize', move);
      window.removeEventListener('blur', store.cancel);
    };
  }, [q?.id]);

  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => {
      setLast(null);
      setPos(null);
    }, SLIDE_MS);
    return () => clearTimeout(t);
  }, [leaving]);

  if (!shown) return null;
  return createPortal(
    <div
      ref={box}
      className={`arc ${leaving ? 'out' : ''} ${pos?.up ? 'up' : ''}`}
      role="alertdialog"
      aria-modal="false"
      aria-labelledby="arc-title"
      style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999 }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <h2 id="arc-title">{archiveTitle(trunc(shown.name, 40), shown.verb)}</h2>
      <div className="arc-f">
        <button ref={no} type="button" className="btn" onClick={store.cancel}>
          {t('agents.archive.cancel')}<kbd>esc</kbd>
        </button>
        <button ref={yes} type="button" className={shown.verb === 'delete' ? 'btn ibx-danger' : 'btn pri'} onClick={store.confirm}>
          {t(shown.verb === 'delete' ? 'agents.archive.delete' : 'agents.archive.confirm')}<kbd>⏎</kbd>
        </button>
      </div>
    </div>,
    document.body,
  );
}
