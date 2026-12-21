// @vitest-environment jsdom
// Attaching in the yoji Agent panel: the paperclip, a paste into the box, a paste onto the panel and a drop anywhere on
// it each add a chip with a remove control, a file the model can't read is refused by name, and Send waits while a
// chip is still uploading.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const status = vi.hoisted(() => ({ kind: 'anthropic' }));
const toasts = vi.hoisted(() => [] as string[]);
/** The deployment's house model in use, with nothing picked in Settings › Chats: what yoji Agent runs on then. */
const HOUSE = vi.hoisted(() => ({ active: { kind: 'house', name: 'House', model: 'anthropic/claude-sonnet-5.5' }, providers: [], house: { id: 'hm', name: 'House', model: 'anthropic/claude-sonnet-5.5' }, labels: { 'anthropic/claude-sonnet-5.5': 'Claude Sonnet 5.5', 'anthropic/claude-opus-5.5': 'Claude Opus 5.5' } }));
vi.mock('../../shared/agentClient', async (original) => ({
  ...(await original<typeof import('../../shared/agentClient')>()),
  agentModelOptions: () => Promise.resolve([]),
  useAgentChats: () => [],
  useAgentMessages: () => [],
  useModelStatus: () => (status.kind === 'houseInUse' ? HOUSE : { active: { kind: status.kind, name: 'Model', model: 'm' }, providers: [{ _id: 'a1', kind: status.kind, name: 'Model', model: 'm', active: true }], house: null }),
  useAgentModel: () => (status.kind === 'houseInUse' ? { pick: null, missing: false } : { pick: { provider: 'a1', kind: status.kind, name: 'Model', model: 'm' }, missing: false }),
}));
vi.mock('./data', async (original) => ({
  ...(await original<typeof import('./data')>()),
  useAgentConn: () => ({ key: 'k', client: { connectionState: () => ({ isWebSocketConnected: true }), subscribeToConnectionState: () => () => undefined, watchQuery: () => ({ localQueryResult: () => undefined, onUpdate: () => () => undefined }), mutation: async () => ({ chatId: 'c1', messageId: 'r1' }), action: async () => null, query: async () => null } }),
}));
vi.mock('./store', async (original) => ({ ...(await original<typeof import('./store')>()), toast: (msg: string) => void toasts.push(msg) }));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollTo ??= (() => undefined) as unknown as Element['scrollTo'];
  URL.createObjectURL ??= () => 'blob:preview';
});

const { setAgentChat } = await import('../../shared/agentClient');
const { drafts } = await import('./drafts');
const { setUI } = await import('./store');
const { AgentPanel } = await import('./AgentPanel');
const { guardFileDrops } = await import('./paneDrop');

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  for (const k of Object.keys(drafts.snapshot())) drafts.clear(k);
  drafts.flush();
  toasts.length = 0;
  status.kind = 'anthropic';
});

/** Lets a file be readied (picked files become chips a moment later), then draws what changed. */
const settle = async () => {
  await new Promise((r) => setTimeout(r, 20));
  act(() => undefined);
};
const photo = (name = 'cat.png') => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], name, { type: 'image/png' });
const pdf = () => new File(['%PDF-1.7'], 'brief.pdf', { type: 'application/pdf' });
const fileList = (files: File[]) => Object.assign([...files], { item: (i: number) => files[i] ?? null }) as unknown as FileList;

async function open(): Promise<HTMLElement> {
  act(() => setAgentChat(null));
  act(() => setUI({ agent: true, agentMin: false }));
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root!.render(createElement(AgentPanel)));
  await settle();
  return document.querySelector<HTMLElement>('.ya-panel')!;
}
const chips = (panel: HTMLElement) => [...panel.querySelectorAll('.up-att')].map((c) => c.querySelector('[aria-label^="Remove"]')?.getAttribute('aria-label'));
const sendButton = (panel: HTMLElement) => panel.querySelector<HTMLButtonElement>('.ya-comp button[aria-label="Send"]')!;

function paste(target: EventTarget, files: File[]): Event {
  const e = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { value: { files: fileList(files), types: ['Files'] } });
  act(() => void target.dispatchEvent(e));
  return e;
}
function drag(target: EventTarget, type: string, files: File[], at = { x: 200, y: 520 }): Event {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'dataTransfer', { value: { types: ['Files'], files: fileList(files), dropEffect: 'none' } });
  Object.defineProperty(e, 'clientX', { value: at.x });
  Object.defineProperty(e, 'clientY', { value: at.y });
  act(() => void target.dispatchEvent(e));
  return e;
}

describe('yoji Agent panel attachments', () => {
  it('picks files with the paperclip, and each chip can be removed', async () => {
    const panel = await open();
    const clip = panel.querySelector<HTMLButtonElement>('.ya-comp button[aria-label="Attach files"]')!;
    expect(clip.disabled).toBe(false);
    const input = panel.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(input.accept).toContain('image/png');
    expect(input.accept).toContain('application/pdf');
    Object.defineProperty(input, 'files', { value: fileList([photo(), pdf()]), configurable: true });
    act(() => void input.dispatchEvent(new Event('change', { bubbles: true })));
    await settle();
    expect(chips(panel)).toEqual(['Remove cat.png', 'Remove brief.pdf']);
    act(() => panel.querySelector<HTMLButtonElement>('[aria-label="Remove cat.png"]')!.click());
    expect(chips(panel)).toEqual(['Remove brief.pdf']);
  });

  it('takes a pasted image in the box and on the panel, and leaves a text paste to the box', async () => {
    const panel = await open();
    const box = panel.querySelector('textarea')!;
    expect(paste(box, [photo('pasted.png')]).defaultPrevented).toBe(true);
    await settle();
    expect(chips(panel)).toEqual(['Remove pasted.png']);
    act(() => panel.focus());
    paste(panel, [photo('second.png')]);
    await settle();
    expect(chips(panel)).toEqual(['Remove pasted.png', 'Remove second.png']);
    expect(paste(box, []).defaultPrevented).toBe(false);
  });

  it('highlights only the composer while files are held over it and attaches them on drop, and ignores a drop elsewhere on the panel', async () => {
    const undo = guardFileDrops();
    try {
      const panel = await open();
      const comp = panel.querySelector<HTMLElement>('.ya-comp')!, body = panel.querySelector('.ya-body')!;
      const r = { left: 0, top: 500, right: 400, bottom: 560 };
      comp.getBoundingClientRect = () => ({ ...r, x: 0, y: 500, width: 400, height: 60, toJSON: () => r }) as DOMRect;
      expect(drag(body, 'dragover', [photo()], { x: 200, y: 100 }).defaultPrevented).toBe(true);
      expect(panel.querySelector('.file-drop')).toBeNull();
      drag(body, 'drop', [photo('missed.png')], { x: 200, y: 100 });
      await settle();
      expect(chips(panel)).toEqual([]);
      expect(drag(comp, 'dragover', [photo()]).defaultPrevented).toBe(true);
      expect(comp.classList.contains('file-drop')).toBe(true);
      expect(panel.classList.contains('file-drop')).toBe(false);
      drag(comp, 'drop', [photo('dropped.png')]);
      await settle();
      expect(comp.classList.contains('file-drop')).toBe(false);
      expect(chips(panel)).toEqual(['Remove dropped.png']);
    } finally {
      undo();
    }
  });

  it('refuses a PDF on a model that reads only images, naming the model', async () => {
    status.kind = 'openaiCompatible';
    const panel = await open();
    paste(panel.querySelector('textarea')!, [pdf(), photo()]);
    await settle();
    expect(toasts).toEqual(['brief.pdf can’t go to m: it reads text files and PNG, JPEG, GIF and WebP images.']);
    expect(chips(panel)).toEqual(['Remove cat.png']);
  });

  it('refuses an image on a model that reads only text files, and says text files attach', async () => {
    status.kind = 'house';
    const panel = await open();
    paste(panel.querySelector('textarea')!, [photo()]);
    await settle();
    expect(chips(panel)).toEqual([]);
    expect(toasts).toEqual(['m reads only text files in this chat, such as .md, .txt or .json. To attach images or PDFs, start a chat on a model from your own Anthropic or OpenAI key.']);
  });

  it('attaches a dropped .md on the house model with nothing picked, names that model beside the title, and names it in a refusal', async () => {
    status.kind = 'houseInUse';
    const undo = guardFileDrops();
    try {
      const panel = await open();
      expect(panel.querySelector('.ya-modelchip')?.textContent).toBe('Claude Sonnet 5.5');
      const comp = panel.querySelector<HTMLElement>('.ya-comp')!;
      const r = { left: 0, top: 500, right: 400, bottom: 560 };
      comp.getBoundingClientRect = () => ({ ...r, x: 0, y: 500, width: 400, height: 60, toJSON: () => r }) as DOMRect;
      drag(comp, 'dragover', [new File(['# Plan'], 'orbit-launch-plan.md', { type: '' })]);
      drag(comp, 'drop', [new File(['# Plan'], 'orbit-launch-plan.md', { type: '' })]);
      await settle();
      expect(toasts).toEqual([]);
      expect(chips(panel)).toEqual(['Remove orbit-launch-plan.md']);
      paste(panel.querySelector('textarea')!, [photo()]);
      await settle();
      expect(toasts).toEqual([expect.stringMatching(/^Claude Sonnet 5\.5 reads only text files in this chat/)]);
      expect(toasts[0]).not.toContain('anthropic/');
      expect(chips(panel)).toEqual(['Remove orbit-launch-plan.md']);
    } finally {
      undo();
    }
  });

  it('holds Send while a chip is still uploading, and says why', async () => {
    const panel = await open();
    paste(panel.querySelector('textarea')!, [photo()]);
    await settle();
    expect(sendButton(panel).disabled).toBe(true);
    expect(sendButton(panel).title).toBe('Wait for the attachments to finish uploading.');
  });
});
