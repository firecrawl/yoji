// @vitest-environment jsdom
import { act, createElement, useRef, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEAVE_GRACE, NEAR } from './fileDrag';
import { guardFileDrops, useFileDropTarget } from './paneDrop';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null, undo: (() => void) | null = null;
beforeEach(() => {
  undo = guardFileDrops();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  undo?.();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const photo = new File(['png'], 'photo.png', { type: 'image/png' });

/** Where each pane's composer sits on screen (jsdom lays nothing out). */
const SPOT: Record<string, { left: number; top: number; right: number; bottom: number }> = {
  'Agent thread': { left: 100, top: 400, right: 500, bottom: 460 },
  Chat: { left: 600, top: 400, right: 1000, bottom: 460 },
};
const IN = { x: 300, y: 430 }, NEARBY = { x: 300, y: 400 - 24 }, AWAY = { x: 300, y: 400 - NEAR - 20 }, FAR = { x: 300, y: 100 };

/** A drag event as Chromium sends it for files from the Finder or Explorer (jsdom has no DragEvent or DataTransfer). */
function drag(type: string, { at = IN, files = [photo], related = null as Node | null, kinds = ['Files'] } = {}): Event & { dataTransfer: { dropEffect: string } } {
  const e = new Event(type, { bubbles: true, cancelable: true });
  const list = Object.assign([...files], { item: (i: number) => files[i] ?? null });
  Object.defineProperty(e, 'dataTransfer', { value: { types: kinds, files: list, dropEffect: 'none' } });
  Object.defineProperty(e, 'relatedTarget', { value: related });
  Object.defineProperty(e, 'clientX', { value: at.x });
  Object.defineProperty(e, 'clientY', { value: at.y });
  return e as Event & { dataTransfer: { dropEffect: string } };
}

/** Stands in for a composer: its attach takes the files and focuses its box, as CaptainComposer and Reply do. */
function Composer({ name, took, off = false }: { name: string; took: (name: string, files: FileList) => void; off?: boolean }): ReactElement {
  const el = useRef<HTMLDivElement>(null), box = useRef<HTMLTextAreaElement>(null);
  const over = useFileDropTarget(el, off ? null : (files) => (took(name, files), box.current?.focus()));
  return createElement('div', { ref: el, className: over ? 'composer file-drop' : 'composer', 'data-composer': name }, createElement('textarea', { ref: box }), createElement('span', { className: 'clip' }, 'Attach'));
}

function Pane({ name, took, composer = true, off = false }: { name: string; took: (name: string, files: FileList) => void; composer?: boolean; off?: boolean }): ReactElement {
  return createElement('article', { className: 'ibx-pane ag-pane', 'aria-label': name }, createElement('div', { className: 'ibx-doc', 'data-doc': name }, createElement('p', null, 'An earlier message')), composer ? createElement(Composer, { name, took, off }) : null);
}

function place(host: HTMLElement): void {
  for (const el of host.querySelectorAll<HTMLElement>('[data-composer]')) {
    const r = SPOT[el.dataset.composer!]!;
    el.getBoundingClientRect = () => ({ ...r, x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top, toJSON: () => r }) as DOMRect;
  }
}

function mount(...panes: ReactElement[]): HTMLElement {
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root!.render(createElement('div', null, ...panes)));
  place(host);
  return host;
}

const one = (took = vi.fn()) => mount(createElement(Pane, { key: 'a', name: 'Agent thread', took }));
const composer = (host: HTMLElement, name = 'Agent thread') => host.querySelector<HTMLElement>(`[data-composer="${name}"]`)!;
const doc = (host: HTMLElement, name = 'Agent thread') => host.querySelector<HTMLElement>(`[data-doc="${name}"] p`)!;
const lit = () => [...document.querySelectorAll('.file-drop, .pane-drop')].map((el) => (el as HTMLElement).dataset.composer ?? el.tagName);
const send = <E extends Event>(el: EventTarget, e: E) => (act(() => void el.dispatchEvent(e)), e);
const esc = () => send(window, new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

describe('dragging files over the window', () => {
  it('highlights nothing while the pointer is away from every composer, and refuses the drop there', () => {
    const host = one();
    const enter = send(doc(host), drag('dragenter', { at: FAR }));
    const over = send(doc(host), drag('dragover', { at: FAR }));
    expect(lit()).toEqual([]);
    expect(enter.defaultPrevented && over.defaultPrevented).toBe(true);
    expect(over.dataTransfer.dropEffect).toBe('none');
    send(doc(host), drag('dragover', { at: AWAY }));
    expect(lit()).toEqual([]);
  });

  it('highlights only the composer once the pointer is over it or near it', () => {
    const host = one();
    send(doc(host), drag('dragenter', { at: FAR }));
    const near = send(doc(host), drag('dragover', { at: NEARBY }));
    expect(lit()).toEqual(['Agent thread']);
    expect(near.defaultPrevented).toBe(true);
    expect(near.dataTransfer.dropEffect).toBe('copy');
    send(composer(host), drag('dragenter'));
    send(composer(host), drag('dragover'));
    expect(lit()).toEqual(['Agent thread']);
    send(doc(host), drag('dragover', { at: AWAY }));
    expect(lit()).toEqual([]);
  });

  it('keeps the highlight steady while the pointer crosses the composer\'s children', () => {
    const host = one();
    const box = composer(host), ta = box.querySelector('textarea')!, clip = box.querySelector('.clip')!;
    send(box, drag('dragenter'));
    send(box, drag('dragover'));
    for (const [into, from] of [[ta, box], [clip, ta], [box, clip]] as const) {
      send(into, drag('dragenter'));
      send(from, drag('dragleave', { related: into }));
      expect(lit()).toEqual(['Agent thread']);
      send(into, drag('dragover'));
      expect(lit()).toEqual(['Agent thread']);
    }
  });

  it('clears the highlight when the drag leaves the window', () => {
    vi.useFakeTimers();
    const host = one();
    send(doc(host), drag('dragenter', { at: FAR }));
    send(composer(host), drag('dragenter'));
    send(doc(host), drag('dragleave', { related: composer(host) }));
    send(composer(host), drag('dragover'));
    send(composer(host), drag('dragleave', { related: null }));
    act(() => void vi.advanceTimersByTime(LEAVE_GRACE));
    expect(lit()).toEqual([]);
  });

  it('keeps the highlight through a dragleave nothing entered before, once the drag carries on', () => {
    vi.useFakeTimers();
    const host = one();
    const box = composer(host), ta = box.querySelector('textarea')!;
    send(box, drag('dragenter'));
    send(doc(host), drag('dragleave', { related: box }));
    send(box, drag('dragover'));
    send(ta, drag('dragenter'));
    send(box, drag('dragleave', { related: ta }));
    expect(lit()).toEqual(['Agent thread']);
    act(() => void vi.advanceTimersByTime(LEAVE_GRACE - 20));
    send(ta, drag('dragover'));
    act(() => void vi.advanceTimersByTime(LEAVE_GRACE * 4));
    expect(lit()).toEqual(['Agent thread']);
  });

  it('clears the highlight on Esc and when the drag ends', () => {
    const host = one();
    send(composer(host), drag('dragenter'));
    send(composer(host), drag('dragover'));
    esc();
    expect(lit()).toEqual([]);
    send(composer(host), drag('dragover'));
    expect(lit()).toEqual(['Agent thread']);
    send(window, new Event('dragend'));
    expect(lit()).toEqual([]);
  });

  it('clears a highlight left behind when the window never hears the drag leave', () => {
    vi.useFakeTimers();
    const host = one();
    send(composer(host), drag('dragenter'));
    send(composer(host), drag('dragover'));
    act(() => void vi.advanceTimersByTime(900));
    expect(lit()).toEqual(['Agent thread']);
    act(() => void vi.advanceTimersByTime(200));
    expect(lit()).toEqual([]);
  });

  it('attaches a drop on the composer or near it to that composer, focuses its box and clears the highlight', () => {
    const took = vi.fn();
    const host = mount(createElement(Pane, { key: 'a', name: 'Agent thread', took }), createElement(Pane, { key: 'c', name: 'Chat', took }));
    send(composer(host), drag('dragover'));
    const onAgent = send(composer(host), drag('drop'));
    expect(onAgent.defaultPrevented).toBe(true);
    expect(took).toHaveBeenCalledTimes(1);
    expect(took.mock.calls[0]![0]).toBe('Agent thread');
    expect([...took.mock.calls[0]![1]]).toEqual([photo]);
    expect(document.activeElement).toBe(composer(host).querySelector('textarea'));
    expect(lit()).toEqual([]);
    send(doc(host, 'Chat'), drag('drop', { at: { x: 800, y: 400 - 20 } }));
    expect(took).toHaveBeenCalledTimes(2);
    expect(took.mock.calls[1]![0]).toBe('Chat');
    expect(document.activeElement).toBe(composer(host, 'Chat').querySelector('textarea'));
  });

  it('does nothing visible and attaches nothing on a drop anywhere else, without opening the file', () => {
    const took = vi.fn();
    const host = one(took);
    send(doc(host), drag('dragenter', { at: FAR }));
    send(doc(host), drag('dragover', { at: FAR }));
    for (const at of [FAR, AWAY]) {
      const drop = send(doc(host), drag('drop', { at }));
      expect(drop.defaultPrevented).toBe(true);
    }
    const bare = send(document.body.appendChild(document.createElement('div')), drag('drop', { at: FAR }));
    expect(bare.defaultPrevented).toBe(true);
    expect(took).not.toHaveBeenCalled();
    expect(lit()).toEqual([]);
  });

  it('never highlights or feeds a composer that cannot take files right now, or a pane with none', () => {
    const took = vi.fn();
    const host = mount(createElement(Pane, { key: 'e', name: 'Agent thread', took, off: true }), createElement(Pane, { key: 'n', name: 'Chat', took, composer: false }));
    send(composer(host), drag('dragover'));
    expect(lit()).toEqual([]);
    send(composer(host), drag('drop'));
    send(doc(host, 'Chat'), drag('drop', { at: { x: 800, y: 430 } }));
    expect(took).not.toHaveBeenCalled();
  });

  it('skips a composer covered by a layer above it at the point nearest the pointer', () => {
    const took = vi.fn();
    const host = one(took);
    const sheet = document.body.appendChild(document.createElement('div'));
    const was = document.elementFromPoint;
    document.elementFromPoint = () => sheet;
    try {
      send(sheet, drag('dragover'));
      expect(lit()).toEqual([]);
      send(sheet, drag('drop'));
      expect(took).not.toHaveBeenCalled();
      document.elementFromPoint = () => composer(host).querySelector('textarea');
      send(composer(host), drag('dragover'));
      expect(lit()).toEqual(['Agent thread']);
    } finally {
      document.elementFromPoint = was;
    }
  });

  it('leaves a drop something inside already took, editors away from a composer, and drags that carry no files', () => {
    const took = vi.fn();
    const host = one(took);
    const inner = composer(host).querySelector('textarea')!;
    inner.addEventListener('drop', (e) => e.preventDefault(), { once: true });
    send(inner, drag('drop'));
    expect(took).not.toHaveBeenCalled();
    const editor = document.body.appendChild(document.createElement('div'));
    Object.defineProperty(editor, 'isContentEditable', { value: true });
    expect(send(editor, drag('dragover', { at: FAR })).defaultPrevented).toBe(false);
    expect(send(editor, drag('drop', { at: FAR })).defaultPrevented).toBe(false);
    const text = send(composer(host), drag('dragover', { kinds: ['text/plain'], files: [] }));
    expect(text.defaultPrevented).toBe(false);
    expect(lit()).toEqual([]);
  });

  it('forgets a composer once it is gone, and clears its highlight', () => {
    const took = vi.fn();
    const host = one(took);
    send(composer(host), drag('dragover'));
    expect(lit()).toEqual(['Agent thread']);
    act(() => root!.render(createElement('div', null, createElement(Pane, { key: 'a', name: 'Agent thread', took, composer: false }))));
    expect(lit()).toEqual([]);
    send(doc(host), drag('drop'));
    expect(took).not.toHaveBeenCalled();
  });
});

describe('the real drop targets', () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
  it('are the composers themselves, never a whole pane or panel', () => {
    const files = ['./Captains.tsx', './Agents.tsx', './PlainChat.tsx', './Inbox.tsx', './AgentPanel.tsx', './TaskActivity.tsx', './layers/QuickAdd.tsx'];
    for (const f of files) expect(read(f), f).not.toMatch(/DropPane|useFileDrop\(|useDropInto|pane-drop/);
    expect(read('./Captains.tsx')).toContain('useFileDropTarget(reply, (files) => (ups.add(files), box.current?.focus()));');
    expect(read('./Inbox.tsx')).toContain('useFileDropTarget(reply, edit ? null : attach);');
    expect(read('./PlainChat.tsx')).toContain('useFileDropTarget(reply, conn ? attach : null);');
    expect(read('./AgentPanel.tsx')).toContain('useFileDropTarget(comp, canAttach ? attach : null);');
    expect(read('./TaskActivity.tsx')).toContain('useFileDropTarget(box, attach);');
    expect(read('./layers/QuickAdd.tsx')).toContain('useFileDropTarget(root, compact || leaving ? null : attach);');
    expect(read('./main.tsx')).toContain('guardFileDrops();');
  });

  it('highlight in the neutral border and fill, with no accent colour', () => {
    const css = ['./uploads.css', './Agents.css', './AgentPanel.css', './TaskActivity.css', './layers/QuickAdd.css'].map(read).join('\n');
    const rules = css.split('\n').filter((l) => /file-drop|pane-drop|\.over\b|qa-form\.drop/.test(l));
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) expect(r).not.toMatch(/--acc|#[0-9a-f]{3,8}\b|oklch|rgb/i);
  });
});
