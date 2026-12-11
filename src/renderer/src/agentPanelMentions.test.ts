// @vitest-environment jsdom
// The yoji Agent panel's context and @ chips: an open document shows as the context chip and a new one replaces it,
// dismissing it takes it out of the message, and typing @ opens a picker of tasks and documents that the keys drive
// and that adds each one once. What goes out carries the chips with their ids and the document chip as context.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Model } from '../../shared/model';
import type { Task } from '../../shared/types';

const sends = vi.hoisted(() => [] as { text: string; context: unknown }[]);
const chat = vi.hoisted(() => ({ messages: [] as unknown[], revealed: [] as string[] }));
vi.mock('../../shared/agentClient', async (original) => ({
  ...(await original<typeof import('../../shared/agentClient')>()),
  agentModelOptions: () => Promise.resolve([]),
  useAgentChats: () => [],
  useAgentMessages: () => chat.messages,
  useModelStatus: () => ({ active: { kind: 'anthropic', name: 'Model', model: 'm' }, providers: [{ _id: 'a1', kind: 'anthropic', name: 'Model', model: 'm', active: true }], house: null }),
  useAgentModel: () => ({ pick: { provider: 'a1', kind: 'anthropic', name: 'Model', model: 'm' }, missing: false }),
}));
vi.mock('../../shared/agentOutbox', async (original) => ({
  ...(await original<typeof import('../../shared/agentOutbox')>()),
  queueAgentSend: (_conn: unknown, s: { text: string; context: unknown }) => void sends.push(s),
}));
const task = (num: number, title: string, updatedAt: number): Task => ({ _id: 't' + num, num, title, status: 'todo', priority: 0, tags: [], length: 60, notes: '', link: '', checklist: [], createdAt: 1, updatedAt } as unknown as Task);
const model = new Model({ tasks: [task(1, 'Paint the rowboat', 10), task(2, 'Order rope', 30)], sessions: [], tags: [], nextNum: 3 });
vi.mock('./data', async (original) => ({
  ...(await original<typeof import('./data')>()),
  useModel: () => model,
  getModel: () => model,
  useAgentConn: () => ({ key: 'k', client: { connectionState: () => ({ isWebSocketConnected: true }), subscribeToConnectionState: () => () => undefined, watchQuery: () => ({ localQueryResult: () => undefined, onUpdate: () => () => undefined }), mutation: async () => ({ chatId: 'c1', messageId: 'r1' }), action: async () => null, query: async () => null } }),
}));
vi.mock('./actions', async (original) => ({
  ...(await original<typeof import('./actions')>()),
  revealTask: (t: { _id: string }) => void chat.revealed.push(t._id),
}));
vi.mock('./documentsData', async (original) => ({
  ...(await original<typeof import('./documentsData')>()),
  useDocuments: () => ({ documents: [{ _id: 'd1', title: 'Harbor plan', revision: 0, createdAt: 1, updatedAt: 5 }, { _id: 'd2', title: 'Field notes', revision: 0, createdAt: 1, updatedAt: 9 }], folders: [], ready: true, error: null, source: null }),
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollTo ??= (() => undefined) as unknown as Element['scrollTo'];
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView ??= (() => undefined) as unknown as Element['scrollIntoView'];
});

const { drafts } = await import('./drafts');
const { setUI } = await import('./store');
const { setAgentChat } = await import('../../shared/agentClient');
const { AgentPanel } = await import('./AgentPanel');
const P = '\u2007', Q = '\u2004';

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  for (const k of Object.keys(drafts.snapshot())) drafts.clear(k);
  drafts.flush();
  sends.length = 0;
  chat.messages = [];
  chat.revealed = [];
});

const frame = async (ms = 30) => {
  await new Promise((r) => setTimeout(r, ms));
  act(() => undefined);
};
function mount(id: string | null = null) {
  setAgentChat(id);
  const host = document.createElement('div');
  document.body.append(host);
  act(() => (root = createRoot(host)).render(createElement(AgentPanel)));
  return host;
}
const box = (host: HTMLElement) => host.querySelector('textarea')!;
function type(el: HTMLTextAreaElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.setSelectionRange(value.length, value.length);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const key = (el: HTMLElement, k: string) => act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
const rows = (host: HTMLElement) => [...host.querySelectorAll('.ym-pick [role=option]')].map((r) => (r.getAttribute('aria-selected') === 'true' ? '> ' : '') + r.textContent);

describe('the context chip for an open document', () => {
  it('names the open document, follows a switch to another, and a dismissed chip leaves the message', async () => {
    act(() => setUI({ agent: true, agentMin: false, page: 'documents', document: 'd1', layers: [] }));
    const host = mount();
    expect(host.querySelector('.ya-ctx .l')?.textContent).toBe('Harbor plan');
    act(() => setUI({ document: 'd2' }));
    expect(host.querySelector('.ya-ctx .l')?.textContent).toBe('Field notes');
    act(() => (host.querySelector('.ya-ctx .x') as HTMLButtonElement).click());
    expect(host.querySelector('.ya-ctx')?.classList.contains('out')).toBe(true);
    await frame(250);
    expect(host.querySelector('.ya-ctx')).toBeNull();
    type(box(host), 'what is this');
    key(box(host), 'Enter');
    expect(sends.at(-1)).toMatchObject({ text: 'what is this', context: null });
    act(() => setUI({ document: 'd1' }));
    expect(host.querySelector('.ya-ctx .l')?.textContent).toBe('Harbor plan');
  });
});

describe('the @ picker', () => {
  it('lists recent tasks and documents, moves with the arrows, picks with Enter and Tab, and sends the chips with their ids', async () => {
    act(() => setUI({ agent: true, agentMin: false, page: 'documents', document: 'd1', layers: [] }));
    const host = mount();
    const el = box(host);
    type(el, 'Compare @');
    expect([...host.querySelectorAll('.ym-head')].map((h) => h.textContent)).toEqual(['Recent tasks', 'Recent documents']);
    expect(rows(host)).toEqual(['> Order ropeYJ-2', 'Paint the rowboatYJ-1', 'Field notes', 'Harbor planAdded']);
    key(el, 'ArrowDown');
    expect(rows(host)[1]).toBe('> Paint the rowboatYJ-1');
    key(el, 'ArrowUp');
    key(el, 'ArrowUp');
    expect(rows(host)[3]).toBe('> Harbor planAdded');
    key(el, 'ArrowDown');
    key(el, 'Enter');
    await frame();
    expect(el.value).toBe(`Compare ${P}@Order rope${Q} `);
    expect(host.querySelector('.ym-pick')).toBeNull();
    expect(host.querySelector('.ym-chip.task')?.textContent).toBe(`${P}@Order rope${Q}`);
    type(el, 'Compare @Order rope with @fiel');
    expect(rows(host)).toEqual(['> Field notes']);
    key(el, 'Tab');
    await frame();
    expect(el.value).toBe(`Compare ${P}@Order rope${Q} with ${P}@Field notes${Q} `);
    type(el, 'Compare @Order rope with @Field notes and @harb');
    expect(rows(host)).toEqual(['> Harbor planAdded']);
    key(el, 'Enter');
    await frame();
    expect(el.value).toBe(`Compare ${P}@Order rope${Q} with ${P}@Field notes${Q} and`);
    type(el, 'Compare @Order rope with @Field notes and @order');
    expect(rows(host)).toEqual(['> Order ropeAdded']);
    key(el, 'Escape');
    expect(host.querySelector('.ym-pick')).toBeNull();
    type(el, 'Compare @Order rope with @Field notes');
    key(el, 'Enter');
    expect(sends.at(-1)).toEqual(expect.objectContaining({ text: 'Compare <@task:t2|Order rope> with <@doc:d2|Field notes>', context: { kind: 'doc', label: 'Harbor plan', ids: ['d1'] } }));
  });

  it('closes when the @ is deleted, and Backspace takes a chip whole', async () => {
    act(() => setUI({ agent: true, agentMin: false, page: 'tasks', document: null, layers: [] }));
    const host = mount();
    const el = box(host);
    type(el, 'ask @pai');
    expect(rows(host)).toEqual(['> Paint the rowboatYJ-1']);
    type(el, 'ask ');
    expect(host.querySelector('.ym-pick')).toBeNull();
    type(el, 'ask @pai');
    key(el, 'Enter');
    await frame();
    expect(el.value).toBe(`ask ${P}@Paint the rowboat${Q} `);
    act(() => el.setSelectionRange(24, 24));
    key(el, 'Backspace');
    expect(el.value).toBe('ask  ');
  });
});

describe("a chip's pads in the box", () => {
  const clip = (el: HTMLTextAreaElement, type: 'copy' | 'cut') => {
    const data: Record<string, string> = {};
    const ev = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'clipboardData', { value: { setData: (k: string, v: string) => void (data[k] = v) } });
    act(() => void el.dispatchEvent(ev));
    return { data: data['text/plain'], prevented: ev.defaultPrevented };
  };
  const press = (el: HTMLElement, k: string, o: KeyboardEventInit = {}) => act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o })));
  const pick = async (host: HTMLElement) => {
    const el = box(host);
    type(el, 'ask @pai');
    key(el, 'Enter');
    await frame();
    return el;
  };

  it('stay in the box: the draft, its saved copy and what goes out have none, and the message is what it was', async () => {
    act(() => setUI({ agent: true, agentMin: false, page: 'tasks', document: null, layers: [] }));
    const host = mount();
    const el = await pick(host);
    expect(el.value).toBe(`ask ${P}@Paint the rowboat${Q} `);
    expect(Object.values(drafts.snapshot()).map((d) => d.text)).toContain('ask @Paint the rowboat ');
    drafts.flush();
    const saved = localStorage.getItem('yoji.drafts') ?? '';
    expect(saved).toContain('ask @Paint the rowboat ');
    expect(saved).not.toMatch(/[\u2007\u2004]/);
    type(el, `ask ${P}@Paint the rowboat${Q} first`);
    key(el, 'Enter');
    expect(sends.at(-1)?.text).toBe('ask <@task:t1|Paint the rowboat> first');
  });

  it('never reach the clipboard: copy and cut take the text without them', async () => {
    act(() => setUI({ agent: true, agentMin: false, page: 'tasks', document: null, layers: [] }));
    const host = mount();
    const el = await pick(host);
    act(() => el.setSelectionRange(0, el.value.length));
    expect(clip(el, 'copy')).toEqual({ data: 'ask @Paint the rowboat ', prevented: true });
    act(() => el.setSelectionRange(0, 3));
    expect(clip(el, 'copy')).toEqual({ data: undefined, prevented: false });
    act(() => el.setSelectionRange(4, 24));
    expect(clip(el, 'cut')).toEqual({ data: '@Paint the rowboat', prevented: true });
    await frame();
    expect(el.value).toBe('ask  ');
  });

  it('make a chip one piece: the arrows step over it, Shift takes it whole, a caret inside goes to its nearer edge, and Delete before it takes it', async () => {
    act(() => setUI({ agent: true, agentMin: false, page: 'tasks', document: null, layers: [] }));
    const host = mount();
    const el = await pick(host);
    act(() => el.setSelectionRange(4, 4));
    press(el, 'ArrowRight');
    expect([el.selectionStart, el.selectionEnd]).toEqual([24, 24]);
    press(el, 'ArrowLeft');
    expect([el.selectionStart, el.selectionEnd]).toEqual([4, 4]);
    act(() => el.setSelectionRange(24, 24));
    press(el, 'ArrowLeft', { shiftKey: true });
    expect([el.selectionStart, el.selectionEnd, el.selectionDirection]).toEqual([4, 24, 'backward']);
    act(() => (el.setSelectionRange(10, 10), document.dispatchEvent(new Event('selectionchange'))));
    expect([el.selectionStart, el.selectionEnd]).toEqual([4, 4]);
    act(() => (el.setSelectionRange(20, 20), document.dispatchEvent(new Event('selectionchange'))));
    expect([el.selectionStart, el.selectionEnd]).toEqual([24, 24]);
    act(() => el.setSelectionRange(4, 4));
    press(el, 'Delete');
    await frame();
    expect(el.value).toBe('ask  ');
  });
});

describe('a sent question', () => {
  it('draws exactly what was typed, each @ chip where it was and as the composer drew it, and no line for the context it went with', async () => {
    chat.messages = [{ _id: 'm1', chatId: 'c1', role: 'user', text: 'Line up <@task:t2|Order rope> before <@doc:d2|Field notes>', context: { kind: 'doc', label: 'Harbor plan', ids: ['d1'] }, status: 'done', steps: [], cards: [], createdAt: 1 }];
    act(() => setUI({ agent: true, agentMin: false, page: 'documents', document: 'd1', layers: [] }));
    const host = mount('c1');
    const bubble = host.querySelector('.ya-you')!;
    expect(bubble.textContent).toBe('Line up @Order rope before @Field notes');
    expect(bubble.textContent).not.toContain('Harbor plan');
    const sent = [...bubble.querySelectorAll('.ym-chip')];
    expect(sent.map((c) => [c.className, c.textContent])).toEqual([['ym-chip task sent', '@Order rope'], ['ym-chip doc sent', '@Field notes']]);
    const el = box(host);
    type(el, '@ord');
    key(el, 'Enter');
    await frame();
    const typed = host.querySelector('.ya-comp .ym-chip')!;
    expect([typed.className, typed.textContent, typed.innerHTML]).toEqual(['ym-chip task', `${P}@Order rope${Q}`, `<span class="ym-pad">${P}</span>${sent[0]!.innerHTML}<span class="ym-pad">${Q}</span>`]);
    act(() => (sent[0] as HTMLElement).click());
    expect(chat.revealed).toEqual(['t2']);
  });
});
