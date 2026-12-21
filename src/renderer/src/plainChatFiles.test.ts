// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentModelState, AgentModelStatus } from '../../shared/agentModels';
import type { IntegrationsSource } from '../../shared/integrations';

// A plain chat's attachments on the Mac: a drop on (or near) the composer, a paste while nothing has focus, and the
// paperclip all reach the composer's own upload path (Convex storage, by POST), on an empty composer that isn't
// focused. Text files attach on every model; an image on a model that reads text only is refused, naming the model, and a
// send carries the uploaded ids.

const state = vi.hoisted(() => ({
  status: undefined as AgentModelStatus | undefined,
  agent: { pick: null, missing: false } as AgentModelState,
  toasts: [] as string[],
  mutations: [] as { name: string; args: Record<string, unknown> }[],
  posts: [] as { url: string; type: string; bytes: number }[],
}));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useSyncExternalStore: (subscribe: () => () => void, get: () => unknown) => react.useSyncExternalStore(subscribe, get, get) };
});
vi.mock('../../shared/agentClient', async (original) => ({
  ...(await original<typeof import('../../shared/agentClient')>()),
  useModelStatus: () => state.status,
  useAgentModel: () => state.agent,
  usePlainChats: () => [],
  useAgentMessages: () => [],
  agentModelOptions: async () => [],
}));
vi.mock('./store', async (original) => ({ ...(await original<typeof import('./store')>()), toast: (text: string) => void state.toasts.push(text) }));
const conn = vi.hoisted(() => ({
  client: {
    watchQuery: () => ({ localQueryResult: () => undefined, onUpdate: () => () => undefined }),
    mutation: async (ref: unknown, args: Record<string, unknown>) => {
      const name = String((ref as Record<symbol, unknown>)[Symbol.for('functionName')] ?? '');
      state.mutations.push({ name, args });
      return { chatId: 'chat1', messageId: 'm1' };
    },
  },
}));
vi.mock('./data', async (original) => ({ ...(await original<typeof import('./data')>()), useAgentConn: () => conn }));

/** Convex storage's upload endpoint: takes the POST and answers with the file's storageId. */
class FakeXhr {
  upload = { onprogress: null as ((e: { loaded: number; total: number }) => void) | null };
  status = 0;
  responseText = '';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  onloadend: (() => void) | null = null;
  private url = '';
  private type = '';
  open(_method: string, url: string) { this.url = url; }
  setRequestHeader(_k: string, v: string) { this.type = v; }
  abort() {}
  send(body: Blob) {
    state.posts.push({ url: this.url, type: this.type, bytes: body.size });
    queueMicrotask(() => {
      this.status = 200;
      this.responseText = JSON.stringify({ storageId: `kg${state.posts.length}` });
      this.onload?.();
      this.onloadend?.();
    });
  }
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  URL.createObjectURL = () => 'blob:preview';
  URL.revokeObjectURL = () => undefined;
});

const { PlainChatPane } = await import('./PlainChat');
const { guardFileDrops } = await import('./paneDrop');

const claude: AgentModelStatus = { active: { kind: 'anthropic', name: 'Anthropic', model: 'claude-sonnet-9' }, providers: [{ _id: 'a1', kind: 'anthropic', name: 'Anthropic', model: 'claude-sonnet-9', active: true }], house: null };
const house: AgentModelStatus = { active: { kind: 'house', name: 'House', model: 'house-model' }, providers: [], house: { id: 'house', name: 'House', model: 'house-model' } };
const source = { plainUpload: vi.fn(async () => 'https://convex.example/upload') } as unknown as IntegrationsSource;
const photo = () => new File(['png'], 'photo.png', { type: 'image/png' });

let root: Root | null = null, unguard: (() => void) | null = null;
beforeEach(() => {
  unguard = guardFileDrops();
  state.status = claude;
  state.toasts = [];
  state.mutations = [];
  state.posts = [];
  localStorage.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  unguard?.();
  document.body.innerHTML = '';
});

async function mount(id: string | null = null): Promise<HTMLElement> {
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root!.render(createElement(PlainChatPane, { id, source })));
  (document.activeElement as HTMLElement | null)?.blur();
  return host;
}

/** A file drop on the composer (jsdom lays nothing out, so the composer is given a place on screen and the drop lands in it). */
function drop(el: Element, files: File[]): Event {
  const box = { left: 0, top: 500, right: 600, bottom: 580 };
  (el as HTMLElement).getBoundingClientRect = () => ({ ...box, x: 0, y: 500, width: 600, height: 80, toJSON: () => box }) as DOMRect;
  const e = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'dataTransfer', { value: { types: ['Files'], files: Object.assign([...files], { item: (i: number) => files[i] ?? null }), dropEffect: 'none' } });
  Object.defineProperty(e, 'clientX', { value: 300 });
  Object.defineProperty(e, 'clientY', { value: 540 });
  return e;
}

function paste(el: Element, files: File[]): Event {
  const e = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { value: { files: Object.assign([...files], { item: (i: number) => files[i] ?? null }) } });
  return e;
}

const settle = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); });
const chips = (host: HTMLElement) => [...host.querySelectorAll('.up-att')];

describe('plain chat attachments', () => {
  it('attaches an image dropped on an empty composer that isn’t focused, uploads it to Convex storage, and sends its id', async () => {
    const host = await mount();
    const box = host.querySelector('textarea')!;
    expect(box.value).toBe('');
    expect(document.activeElement).not.toBe(box);
    const e = drop(host.querySelector('.ibx-reply')!, [photo()]);
    act(() => void host.querySelector('.ibx-reply')!.dispatchEvent(e));
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(box);
    await settle();
    expect(chips(host)).toHaveLength(1);
    expect(state.posts).toEqual([{ url: 'https://convex.example/upload', type: 'image/png', bytes: 3 }]);
    const send = host.querySelector<HTMLButtonElement>('.ibx-send')!;
    expect(send.disabled).toBe(false);
    await act(async () => send.click());
    await settle();
    expect(state.mutations.find((m) => m.name === 'plainChats:send')?.args).toMatchObject({ text: '', files: [{ storageId: 'kg1', name: 'photo.png' }] });
  });

  it('attaches an image pasted while nothing has focus', async () => {
    const host = await mount('chat1');
    expect(document.activeElement).toBe(document.body);
    const e = paste(document.body, [photo()]);
    act(() => void document.body.dispatchEvent(e));
    expect(e.defaultPrevented).toBe(true);
    await settle();
    expect(chips(host)).toHaveLength(1);
  });

  it('refuses images on a model that reads text only, for a drop and a paste, naming the model, and attaches nothing', async () => {
    state.status = house;
    const host = await mount();
    act(() => void host.querySelector('.ibx-reply')!.dispatchEvent(drop(host.querySelector('.ibx-reply')!, [photo()])));
    (document.activeElement as HTMLElement).blur();
    act(() => void document.body.dispatchEvent(paste(document.body, [photo()])));
    const clip = host.querySelector<HTMLButtonElement>('.ibx-clip')!;
    expect(clip.getAttribute('aria-disabled')).toBeNull();
    expect(clip.title).toContain('Text files such as .md');
    await settle();
    expect(state.toasts).toHaveLength(2);
    expect(state.toasts[0]).toBe('house-model reads only text files in this chat, such as .md, .txt or .json. To attach images or PDFs, start a chat on a model from your own Anthropic or OpenAI key.');
    expect(chips(host)).toHaveLength(0);
    expect(state.posts).toEqual([]);
  });

  it('attaches a .md on a model that reads text only, uploads it, and sends its id', async () => {
    state.status = house;
    const host = await mount();
    const md = new File(['# Plan'], 'orbit-launch-plan.md', { type: '' });
    act(() => void host.querySelector('.ibx-reply')!.dispatchEvent(drop(host.querySelector('.ibx-reply')!, [md])));
    await settle();
    expect(state.toasts).toEqual([]);
    expect(chips(host)).toHaveLength(1);
    expect(state.posts).toEqual([{ url: 'https://convex.example/upload', type: 'text/markdown', bytes: 6 }]);
    await act(async () => host.querySelector<HTMLButtonElement>('.ibx-send')!.click());
    await settle();
    expect(state.mutations.find((m) => m.name === 'plainChats:send')?.args).toMatchObject({ files: [{ storageId: 'kg1', name: 'orbit-launch-plan.md' }] });
  });

  it('refuses a PDF by name on a model that reads only images, and keeps the image', async () => {
    state.status = { active: { kind: 'openaiCompatible', name: 'OpenAI-compatible', model: 'llava' }, providers: [{ _id: 'o1', kind: 'openaiCompatible', name: 'OpenAI-compatible', model: 'llava', active: true }], house: null };
    const host = await mount();
    act(() => void host.querySelector('.ibx-reply')!.dispatchEvent(drop(host.querySelector('.ibx-reply')!, [photo(), new File(['%PDF'], 'brief.pdf', { type: 'application/pdf' })])));
    await settle();
    expect(state.toasts).toEqual(['brief.pdf can’t go to llava: it reads text files and PNG, JPEG, GIF and WebP images.']);
    expect(chips(host)).toHaveLength(1);
  });
});
