// Dropping files anywhere on an agent or chat pane (or the yoji Agent panel) attaches them to that pane's composer,
// focused or not and empty or not. The composer hands the pane its own attach (useDropInto), so type, size and count
// checks stay the composer's. A drop something inside the pane already took (the composer's own handler, an editor) is
// left to it. Files pasted onto the pane outside a text field attach the same way (usePastedFiles).
import { createContext, useContext, useEffect, useRef, useState, type DragEvent, type HTMLAttributes, type ReactElement, type ReactNode } from 'react';
import { dragsFiles } from './uploads';

type Attach = (files: FileList) => void;

const Slot = createContext<{ current: Attach | null } | null>(null);

/** Lets a file dropped anywhere on the surrounding DropPane reach this composer; null while it can't take one. */
export function useDropInto(attach: Attach | null): void {
  const slot = useContext(Slot);
  useEffect(() => {
    if (!slot) return;
    slot.current = attach;
    return () => {
      if (slot.current === attach) slot.current = null;
    };
  });
}

/**
 * The drag and drop handlers for an element that takes file drops: `take` names who gets them, or null while nothing can,
 * and `over` is true while files are held over it, for its highlight. A drop something inside already took is left alone.
 */
export function useFileDrop(take: () => Attach | null): { over: boolean; handlers: Pick<HTMLAttributes<HTMLElement>, 'onDragEnter' | 'onDragOver' | 'onDragLeave' | 'onDrop'> } {
  const [over, setOver] = useState(false);
  const hover = (e: DragEvent) => {
    if (!take() || !dragsFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setOver(true);
  };
  return {
    over,
    handlers: {
      onDragEnter: hover,
      onDragOver: hover,
      onDragLeave: (e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false),
      onDrop: (e) => {
        setOver(false);
        const attach = take();
        if (e.defaultPrevented || !attach || !e.dataTransfer.files.length) return;
        e.preventDefault();
        attach(e.dataTransfer.files);
      },
    },
  };
}

/** An agent or chat pane (an <article>) that takes file drops for its composer and highlights while one is over it. */
export function DropPane({ className, label, children }: { className: string; label: string; children: ReactNode }): ReactElement {
  const slot = useRef<Attach | null>(null);
  const drop = useFileDrop(() => slot.current);
  return (
    <article className={drop.over ? `${className} pane-drop` : className} aria-label={label} {...drop.handlers}>
      <Slot.Provider value={slot}>{children}</Slot.Provider>
    </article>
  );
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
 * Files dropped where nothing takes them do nothing, instead of the window opening the file. Rich-text editors keep
 * the browser's own handling, since they take their drops from it.
 */
export function guardFileDrops(): void {
  const refuse = (e: globalThis.DragEvent) => {
    if (e.defaultPrevented || !e.dataTransfer || !dragsFiles({ dataTransfer: e.dataTransfer })) return;
    if ((e.target as HTMLElement | null)?.isContentEditable) return;
    e.preventDefault();
    if (e.type === 'dragover') e.dataTransfer.dropEffect = 'none';
  };
  window.addEventListener('dragover', refuse);
  window.addEventListener('drop', refuse);
}
