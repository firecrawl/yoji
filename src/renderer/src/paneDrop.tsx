// Files dragged over the window highlight only the composer they would land in, once the pointer is over it or within
// NEAR px of it (fileDrag.ts), and a drop there goes to that composer's own attach, so type, size and count checks stay
// the composer's. The rest of the window shows nothing, and a drop anywhere else does nothing. Files pasted onto a pane
// outside a text field attach the same way (usePastedFiles).
import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import { IDLE, LEAVE_GRACE, leaving, nearest, stepDrag, type DragState, type DragStep, type Spot } from './fileDrag';
import { dragsFiles } from './uploads';

type Attach = (files: FileList) => void;
type Target = { el: RefObject<HTMLElement | null>; take: () => Attach | null };

/** With no dragover for this long the drag is over, even if the window missed its dragleave (a target removed mid-drag). */
const STALE = 1000;

const targets = new Set<Target>();
const seen = new Set<() => void>();
const subscribe = (f: () => void) => (seen.add(f), () => void seen.delete(f));
let state: DragState<Target> = IDLE;
let stale: ReturnType<typeof setTimeout> | undefined;

function put(step: DragStep<Target>): void {
  const was = state.on;
  state = stepDrag(state, step);
  clearTimeout(stale);
  if (state.depth || leaving(state)) stale = setTimeout(() => put({ kind: 'cancel' }), state.depth ? STALE : LEAVE_GRACE);
  if (state.on !== was) for (const f of seen) f();
}

/** The targets that can take files now, where they are on screen; one under a dialog or other layer at the point nearest the pointer is skipped. */
function spots(x: number, y: number): Spot<Target>[] {
  const out: Spot<Target>[] = [];
  for (const t of targets) {
    const el = t.el.current;
    if (!el?.isConnected || !t.take()) continue;
    const box = el.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) continue;
    const hit = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(Math.min(Math.max(x, box.left + 1), box.right - 1), Math.min(Math.max(y, box.top + 1), box.bottom - 1)) : null;
    if (hit && !el.contains(hit)) continue;
    out.push({ key: t, box });
  }
  return out;
}

const under = (e: DragEvent): Target | null => nearest(e.clientX, e.clientY, spots(e.clientX, e.clientY));
const editable = (e: Event): boolean => !!(e.target as HTMLElement | null)?.isContentEditable;
const carriesFiles = (e: DragEvent): e is DragEvent & { dataTransfer: DataTransfer } => !!e.dataTransfer && dragsFiles({ dataTransfer: e.dataTransfer });

/**
 * Makes the element \`el\` holds a file drop target: true while files are held over it or near it, for its highlight, and a
 * drop there goes to \`attach\`, null while it can't take files.
 */
export function useFileDropTarget(el: RefObject<HTMLElement | null>, attach: Attach | null): boolean {
  const latest = useRef(attach);
  latest.current = attach;
  const target = useRef<Target>(null);
  target.current ??= { el, take: () => latest.current };
  const me = target.current;
  useEffect(() => {
    targets.add(me);
    return () => {
      targets.delete(me);
      if (state.on === me) put({ kind: 'over', on: null });
    };
  }, [me]);
  return useSyncExternalStore(subscribe, () => state.on === me);
}

/**
 * Files pasted while focus is in the element `root` gives but not in a text field (which takes its own paste), or with `idle` while nothing
 * in the window has focus, go to `attach`. Text pastes are left alone.
 */
export function usePastedFiles(root: () => HTMLElement | null | undefined, attach: Attach, idle: boolean): void {
  const latest = useRef({ attach, root });
  latest.current = { attach, root };
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const el = document.activeElement, pane = latest.current.root();
      if (e.defaultPrevented || !e.clipboardData?.files.length || !pane) return;
      if (!el || el === document.body ? !idle : !pane.contains(el)) return;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable)) return;
      e.preventDefault();
      latest.current.attach(e.clipboardData.files);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [idle]);
}

/**
 * Watches every file drag over the window: the target under or near the pointer highlights, Esc, a drop or leaving the
 * window clears it, and files dropped where nothing takes them do nothing instead of the window opening the file.
 * Rich-text editors keep the browser's own handling, since they take their drops from it. Returns its undo.
 */
export function guardFileDrops(): () => void {
  const enter = (e: DragEvent) => {
    if (!carriesFiles(e)) return;
    put({ kind: 'enter' });
    over(e);
  };
  const over = (e: DragEvent) => {
    if (!carriesFiles(e)) return;
    const on = under(e);
    put({ kind: 'over', on });
    if (e.defaultPrevented || (!on && editable(e))) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = on ? 'copy' : 'none';
  };
  const leave = (e: DragEvent) => carriesFiles(e) && put({ kind: 'leave' });
  const drop = (e: DragEvent) => {
    if (!carriesFiles(e)) return;
    const attach = under(e)?.take();
    put({ kind: 'drop' });
    if (e.defaultPrevented || (!attach && editable(e))) return;
    e.preventDefault();
    if (attach && e.dataTransfer.files.length) attach(e.dataTransfer.files);
  };
  const end = () => put({ kind: 'cancel' });
  const esc = (e: KeyboardEvent) => e.key === 'Escape' && (state.depth > 0 || state.on !== null) && put({ kind: 'cancel' });
  window.addEventListener('dragenter', enter);
  window.addEventListener('dragover', over);
  window.addEventListener('dragleave', leave);
  window.addEventListener('drop', drop);
  window.addEventListener('dragend', end);
  window.addEventListener('keydown', esc);
  return () => {
    window.removeEventListener('dragenter', enter);
    window.removeEventListener('dragover', over);
    window.removeEventListener('dragleave', leave);
    window.removeEventListener('drop', drop);
    window.removeEventListener('dragend', end);
    window.removeEventListener('keydown', esc);
    put({ kind: 'cancel' });
  };
}
