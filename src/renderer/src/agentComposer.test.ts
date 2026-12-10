// @vitest-environment jsdom
// The yoji Agent panel's composer is the Agents chats' composer (ibx-reply cap-reply-beta), with no model pill: the
// model is Settings → Models' yoji Agent model. The paperclip leads the row, as in a plain chat. The mic sits where Send
// goes until you type, as in Agents chats.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/agentClient', async (original) => ({
  ...(await original<typeof import('../../shared/agentClient')>()),
  agentModelOptions: () => Promise.resolve([]),
  useAgentChats: () => [],
  useAgentMessages: () => [],
  useModelStatus: () => ({ active: { kind: 'anthropic', name: 'Anthropic', model: 'm' }, providers: [{ _id: 'a1', kind: 'anthropic', name: 'Anthropic', model: 'm', active: true }], house: null }),
  useAgentModel: () => ({ pick: { provider: 'a1', kind: 'anthropic', name: 'Anthropic', model: 'm' }, missing: false }),
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollTo ??= (() => undefined) as unknown as Element['scrollTo'];
});

const { setAgentChat } = await import('../../shared/agentClient');
const { drafts } = await import('./drafts');
const { setUI } = await import('./store');
const { AgentPanel } = await import('./AgentPanel');

let root: Root | null = null;
const $ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const type = (box: HTMLTextAreaElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, value);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  for (const k of Object.keys(drafts.snapshot())) drafts.clear(k);
  drafts.flush();
});

describe('yoji Agent panel composer', () => {
  it('is the Agents chat composer, with no model picker', () => {
    act(() => setAgentChat(null));
    act(() => setUI({ agent: true, agentMin: false }));
    root = createRoot(document.body.appendChild(document.createElement('div')));
    act(() => root!.render(createElement(AgentPanel)));
    const comp = $('.ya-panel .ya-comp')[0]!;
    expect(comp.className).toBe('ibx-reply cap-reply cap-reply-beta ya-comp');
    expect(comp.querySelector(':scope > .ibx-reply-main > .ch-ta > textarea')).not.toBeNull();
    expect(comp.querySelector(':scope > .cap-reply-row')).not.toBeNull();
    expect($('.ya-panel .mpk-pill')).toHaveLength(0);
    expect($('.ya-panel [aria-label^="Model"]')).toHaveLength(0);

    const trailing = () => [...comp.querySelectorAll(':scope > .cap-reply-row > button')].map((b) => [b.getAttribute('aria-label'), (b as HTMLButtonElement).disabled]);
    expect(trailing()).toEqual([['Attach files', true], ['Voice input', false], ['Send', true]]);
    type(comp.querySelector('textarea')!, 'What’s due today?');
    expect(trailing()).toEqual([['Attach files', true], ['Voice input', false], ['Send', false]]);
  });

  it('keeps only its place in the panel from its own CSS, and no styles of its own for the box', () => {
    const css = readFileSync(resolve(import.meta.dirname, 'AgentPanel.css'), 'utf8');
    expect(css).toContain('.ya-panel>.ya-comp{max-width:none;margin:0 12px 12px;cursor:text}');
    expect(css).not.toMatch(/(^|\n)\.ya-(comp|in|bar|send)\b/);
  });
});
