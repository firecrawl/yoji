import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentConnection } from '../../shared/agentAdapter';
import type { AgentModelState, AgentModelStatus } from '../../shared/agentModels';
import type { IntegrationsSource } from '../../shared/integrations';
import { CANVAS, CANVAS_NAME } from '../../shared/canvasAgent';

// Agents › Chats' + opens a plain model chat: the box with the model pill, which starts on Settings › Chats' default
// and lists models only, never an agent. A chat that started names its model and has no pill. Captains' + opens a
// chat with Capy.

vi.hoisted(() => {
  const saved = new Map<string, string>();
  globalThis.localStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) } as Storage;
});
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useSyncExternalStore: (subscribe: () => () => void, get: () => unknown) => react.useSyncExternalStore(subscribe, get, get) };
});
const status: AgentModelStatus = { active: { kind: 'anthropic', name: 'Anthropic', model: 'claude-sonnet-9' }, providers: [{ _id: 'a1', kind: 'anthropic', name: 'Anthropic', model: 'claude-sonnet-9', active: true }], house: null };
const state = vi.hoisted(() => ({
  status: undefined as AgentModelStatus | undefined,
  agent: { pick: null, missing: false } as AgentModelState,
  chats: [] as { _id: string; title: string; updatedAt: number; working: boolean; model?: { provider: string; model: string } }[],
  messages: [] as { _id: string; role: 'user' | 'assistant'; text: string; status: string }[],
}));
vi.mock('../../shared/agentClient', async (original) => ({
  ...(await original<typeof import('../../shared/agentClient')>()),
  useModelStatus: () => state.status,
  useAgentModel: () => state.agent,
  usePlainChats: () => state.chats,
  useAgentMessages: () => state.messages,
  agentModelOptions: async () => [],
}));
vi.mock('./brands', () => ({ brandLogo: (b: string) => `/brands/${b}.svg` }));
vi.mock('./extensions', async (original) => ({ ...(await original<typeof import('./extensions')>()), agentLogo: '/extensions/assets/agent.png' }));
vi.mock('./data', async (original) => ({ ...(await original<typeof import('./data')>()), useAgentConn: () => conn }));
const conn = vi.hoisted(() => ({ client: { watchQuery: () => ({ localQueryResult: () => undefined, onUpdate: () => () => undefined }) } }));

const { PlainChatPane } = await import('./PlainChat');
const { ChatFace, DraftChatPane } = await import('./AgentsBeta');
const { MODEL_MARKS } = await import('../../shared/modelMarks');

const plain = (id: string | null) => renderToStaticMarkup(createElement(PlainChatPane, { id }));

beforeEach(() => {
  state.status = status;
  state.agent = { pick: null, missing: false };
  state.chats = [];
  state.messages = [];
});

describe('Plain chat pane', () => {
  it('opens a new chat on the box with one model pill and no agents', () => {
    const html = plain(null);
    expect(html).toContain('<textarea');
    expect(html).toContain('placeholder="Ask anything"');
    expect(html.match(/class="mpk-pill /g)).toHaveLength(1);
    expect(html).toContain('aria-label="Model, New chat: claude-sonnet-9"');
    expect(html).toContain('It can’t see your tasks, calendar or Inbox');
    expect(html).not.toMatch(/Claude Code|Codex|Cursor|yoji Agent answering/);
  });

  it('reads Connect a model with nothing connected', () => {
    state.status = { active: null, providers: [], house: null };
    expect(plain(null)).toMatch(/Connect a model/);
  });

  it('shows a started chat with its title and messages, and no pill', () => {
    state.chats = [{ _id: 'p1', title: 'Packing list for Lisbon', updatedAt: 1, working: false, model: { provider: 'a1', model: 'claude-sonnet-9' } }];
    state.messages = [
      { _id: 'm1', role: 'user', text: 'What should I pack for Lisbon in March?', status: 'done' },
      { _id: 'm2', role: 'assistant', text: 'A light rain jacket and layers.', status: 'done' },
    ];
    const html = plain('p1');
    expect(html).toContain('aria-label="Packing list for Lisbon"');
    expect(html).toContain('What should I pack for Lisbon in March?');
    expect(html).toContain('A light rain jacket and layers.');
    expect(html).toContain('placeholder="Reply…"');
    expect(html).not.toContain('mpk-pill');
  });

  it("wears its model maker's mark in the header when a gateway runs it, and a neutral spark for an unknown model", () => {
    state.status = { ...status, house: { id: 'gw', name: 'Gateway', model: 'anthropic/claude-opus-5.5' } };
    const face = (html: string) => html.match(/<span class="ag-av agb-face model"[^>]*>(.*?)<\/span>/)![1]!;
    const chat = (model: string) => (state.chats = [{ _id: 'p1', title: 'Packing list for Lisbon', updatedAt: 1, working: false, model: { provider: 'gw', model } }]);
    for (const [model, brand] of [['openai/gpt-6.1-sol', 'openai-dark'], ['anthropic/claude-opus-5.5', 'claude-clay'], ['google/gemini-3.8-flash', 'gemini'], ['spacexai/grok-4.7', 'grok'], ['alibaba/qwen3.8-max', 'qwen-dark']]) {
      chat(model);
      expect(face(plain('p1')), model).toContain(`/brands/${brand}.svg`);
    }
    chat('mystery-model');
    expect(face(plain('p1'))).toContain('lucide-sparkle');
    expect(face(plain('p1'))).not.toMatch(/lucide-message-circle|pmark-letter/);
  });

  it("never draws the agent's logo on a plain chat, whatever its model", () => {
    const companies = [...Object.keys(MODEL_MARKS), 'house', 'local', 'mcp', CANVAS, 'acme', null];
    for (const company of companies) {
      const html = renderToStaticMarkup(createElement(ChatFace, { source: 'model', company }));
      expect(html, String(company)).not.toMatch(/agent\.png|agent-glyph/);
    }
    expect(renderToStaticMarkup(createElement(ChatFace, { source: CANVAS }))).toContain('/extensions/assets/agent.png');
  });
});

describe('Captains’ new chat', () => {
  it('starts a chat with Capy', () => {
    const capy: AgentConnection = { id: 'c1', kind: 'capy', label: 'Capy', status: 'active', capabilities: { start: true } as AgentConnection['capabilities'] };
    const html = renderToStaticMarkup(createElement(DraftChatPane, { agent: capy, source: {} as IntegrationsSource, onSent: () => undefined }));
    expect(html).toContain('aria-label="New chat with Capy"');
    expect(html).toContain('<textarea');
    const row = html.split('class="cap-reply-row"')[1]!;
    expect(row.indexOf('aria-label="Voice input"')).toBeGreaterThan(-1);
    expect(row.indexOf('aria-label="Voice input"')).toBeLessThan(row.indexOf('aria-label="Send"'));
    expect(row).toMatch(/<button type="button" class="ibx-send" aria-label="Send" disabled="">/);
  });
});
