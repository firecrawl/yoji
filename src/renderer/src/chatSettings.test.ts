import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AgentModelState, AgentModelStatus } from '../../shared/agentModels';
import type { WebSearchStatus } from '../../shared/agentClient';

// Settings › Chats replaced Settings › Models, in plain words: the default chat model, the providers you added, and a
// way to add one. Nothing else: no background model, no server addresses. An old link to Models opens Chats.
// Settings › yoji Agent keeps the instructions and skills and links to Chats for the model.

vi.hoisted(() => {
  const saved = new Map<string, string>();
  globalThis.localStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) } as Storage;
  Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) });
});
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useSyncExternalStore: (subscribe: () => () => void, get: () => unknown) => react.useSyncExternalStore(subscribe, get, get) };
});

const state = vi.hoisted(() => ({
  status: undefined as AgentModelStatus | undefined,
  agent: undefined as AgentModelState | undefined,
  web: { firecrawl: null, env: false, enabled: true, on: false } as WebSearchStatus | undefined,
}));
vi.mock('../../shared/agentClient', async (original) => ({
  ...(await original<typeof import('../../shared/agentClient')>()),
  useModelStatus: () => state.status,
  useAgentModel: () => state.agent,
  agentModelOptions: async () => [],
  useAgentGuidance: () => undefined,
  useWebSearch: () => state.web,
}));
vi.mock('./data', async (original) => ({ ...(await original<typeof import('./data')>()), useAgentConn: () => ({ client: {} }) }));

const { Settings } = await import('./layers/Settings');
const { setUI } = await import('./store');

const status: AgentModelStatus = {
  active: { kind: 'anthropic', name: 'Anthropic', model: 'claude-sonnet-9' },
  providers: [
    { _id: 'a1', kind: 'anthropic', name: 'Anthropic', model: 'claude-sonnet-9', active: true },
    { _id: 'o1', kind: 'openai', name: 'OpenAI', model: 'gpt-4.1', active: false },
  ],
  house: null,
};
const page = (settingsSection: 'general' | 'agent' | 'models' | 'chats'): string => {
  setUI({ settingsSection });
  return renderToStaticMarkup(createElement(Settings));
};

describe('Settings › Chats', () => {
  it('has a Web search card: where to add a Firecrawl key without one, and the switch once a key can serve it', () => {
    state.status = status;
    state.agent = { pick: null, missing: false };
    state.web = { firecrawl: null, env: false, enabled: true, on: false };
    let card = page('chats').split('aria-label="Web search"')[1]!;
    expect(card).toContain('Chats search the web and read pages with Firecrawl when a question needs something recent');
    expect(card).toContain('No Firecrawl key yet. Add one to let Chats search the web.');
    expect(card).toContain('>Add Firecrawl key</button>');
    expect(card).not.toContain('role="switch"');
    state.web = { firecrawl: { connectedAt: Date.now() - 60_000 }, env: false, enabled: true, on: true };
    card = page('chats').split('aria-label="Web search"')[1]!;
    expect(card).toMatch(/role="switch"[^>]*aria-checked="true"|aria-checked="true"[^>]*role="switch"/);
    expect(card).toContain('Your Firecrawl key, added');
    expect(card).toContain('>Replace key</button>');
    expect(card).not.toMatch(/[\u2013\u2014]/);
    state.web = { firecrawl: null, env: true, enabled: false, on: false };
    card = page('chats').split('aria-label="Web search"')[1]!;
    expect(card).toContain('This deployment’s own Firecrawl key');
    expect(card).toMatch(/aria-checked="false"/);
    state.web = { firecrawl: null, env: false, enabled: true, on: false };
  });

  it('has only the default chat model, the providers you added, and a way to add one', () => {
    state.status = { ...status, providers: [...status.providers, { _id: 'l1', kind: 'openaiCompatible', name: 'OpenAI-compatible', model: 'llama3.3', active: false, baseUrl: 'http://ollama.local:11434/v1' }] };
    state.agent = { pick: null, missing: false };
    const html = page('chats');
    expect(html.split('aria-current="page">')[1]).toMatch(/^<svg[\s\S]*?<\/svg><span class="st-nl">Chats<\/span><\/button>/);
    expect(html).not.toContain('>Models</button>');
    const main = html.slice(html.indexOf('<h1>Chats</h1>'));
    expect([...main.matchAll(/<b>([^<]*)<\/b>|<h2 class="st-h2">([^<]*)<\/h2>/g)].map((m) => m[1] ?? `## ${m[2]}`)).toEqual(['Default chat model', '## Providers', 'Anthropic', 'OpenAI', 'OpenAI-compatible', '## Add a provider', 'Provider', 'API key', 'Web search', 'Firecrawl']);
    expect(html).toContain('aria-label="Model, Default chat model: claude-sonnet-9"');
    expect(html).toContain('New chats and yoji Agent use this model.');
    expect(html).toMatch(/role="radio"[^>]*>Other</);
    expect(html).toContain('>Add</button>');
    expect(main).not.toMatch(/Advanced|Background|ollama\.local|11434|In use|Change model|Check key|through your|stored encrypted|[\u2013\u2014]/);
    expect(main.match(/OpenAI-compatible/g)).toHaveLength(1);
    expect(page('models')).toBe(html);
  });

  it('says when the pick’s key was removed', () => {
    state.status = status;
    state.agent = { pick: { provider: 'o1', kind: 'openai', name: 'OpenAI', model: 'gpt-4.1' }, missing: false };
    expect(page('chats')).toContain('aria-label="Model, Default chat model: gpt-4.1"');
    state.agent = { pick: { provider: 'o9', kind: 'openai', name: 'OpenAI', model: 'gpt-5.2' }, missing: true };
    expect(page('chats')).toContain('gpt-5.2’s OpenAI key was removed, so yoji Agent uses claude-sonnet-9 for now.');
  });

  it('reads Connect a model with nothing connected, and lists no providers', () => {
    state.status = { active: null, providers: [], house: null };
    state.agent = { pick: null, missing: false };
    const html = page('chats');
    expect(html).toMatch(/aria-label="Model, Default chat model: no model connected"[^>]*>(<span[^>]*>)?Connect a model/);
    expect(html).toContain('Add a provider below to pick one.');
    expect(html).not.toContain('>Providers</h2>');
  });

  it('shows the house model only in the picker, with no Providers section until a key is added', () => {
    state.status = { active: { kind: 'house', name: 'Brain', model: 'sonnet' }, providers: [], house: { id: 'brain', name: 'Brain', model: 'sonnet' } };
    state.agent = { pick: null, missing: false };
    const main = page('chats').slice(page('chats').indexOf('<h1>Chats</h1>'));
    expect(main).toContain('aria-label="Model, Default chat model: sonnet"');
    expect(main).not.toContain('>Providers</h2>');
    expect(main).not.toMatch(/<b>Brain<\/b>|Sign in/);
  });

  it('leaves yoji Agent’s page to the instructions and skills, with a link to Chats for the model', () => {
    state.status = status;
    state.agent = { pick: null, missing: false };
    const html = page('agent');
    expect(html).toContain('>Change in Chats</button>');
    expect(html).not.toContain('mpk-pill');
    expect(html).not.toContain('>Providers</h2>');
    expect(html.indexOf('Change in Chats')).toBeLessThan(html.indexOf('Standing instructions'));
    expect(page('general')).not.toContain('Default chat model');
  });
});
