// @vitest-environment edge-runtime
/// <reference types="vite/client" />
// A build without extensions: no agent, docs tools or guard from them. A fresh deployment lists no servers, and even an
// agent connection doesn't bring the built-in docs tools.
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import { canvasAgent } from './canvasAgent.fixture';
import schema from './schema';
import { agentSources } from './toolSources';
import { parseMcpConfig } from '../src/shared/mcpConfig';
import { CANVAS, CANVAS_NAME } from '../src/shared/canvasAgent';

vi.mock('@extensions/convex', () => ({ default: {} }));
const replies: string[] = [];
vi.mock('./ai', async (orig) => ({
  ...(await orig<typeof import('./ai')>()),
  generate: vi.fn(async () => ({ text: replies.shift() ?? '{"reply": "Done."}', claude: true, finish: 'stop', cost: 0 })),
}));

const modules = import.meta.glob('./**/*.ts');
const ENC = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const WEB = 'https://tools.example.com/mcp';
const WEB_TOOLS = [
  { name: 'fetch_page', description: 'Reads a web page.', inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] }, annotations: { readOnlyHint: true } },
  { name: 'search', description: 'Searches the handbook.', inputSchema: { type: 'object', properties: { query: { type: 'string' } } }, annotations: { readOnlyHint: true } },
  { name: 'status', description: 'Service status.', inputSchema: { type: 'object', properties: { region: { enum: ['us', 'eu'] } } }, annotations: { readOnlyHint: true } },
];

let calls: { name: string; args: unknown; auth: string | null }[] = [];

beforeEach(() => {
  calls = [];
  vi.stubEnv('YOJI_ENCRYPTION_KEY', ENC);
  vi.stubGlobal('fetch', vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
    const m = JSON.parse(String(init?.body)), auth = new Headers(init?.headers).get('authorization');
    if (auth !== 'Bearer tools-token') return new Response('no', { status: 401 });
    if (m.method === 'tools/call') calls.push({ name: m.params.name, args: m.params.arguments, auth });
    if (m.id === undefined) return new Response(null, { status: 202, headers: { 'mcp-session-id': 's1' } });
    const result = m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} } } : m.method === 'tools/list' ? { tools: WEB_TOOLS } : { content: [{ type: 'text', text: `ran ${m.params.name}` }] };
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }), { headers: { 'content-type': 'application/json', 'mcp-session-id': 's1' } });
  }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  replies.length = 0;
});

async function setup() {
  vi.useFakeTimers();
  const t = convexTest(schema, modules);
  await t.mutation(api.data.init, {});
  return t;
}

async function ask(t: ReturnType<typeof convexTest>, text: string, chatId?: string) {
  const sent = await t.mutation(api.agent.send, { text, today: '2026-11-24', timezone: 'UTC', ...(chatId ? { chatId } : {}) });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const reply = (await t.query(api.agent.messages, { chatId: sent.chatId })).find((m) => m._id === sent.messageId)!;
  return { ...sent, reply };
}

const lastPrompt = async () => {
  const { generate } = await import('./ai');
  return vi.mocked(generate).mock.calls.at(-1)![1][0].content;
};

const connectCanvas = (t: ReturnType<typeof convexTest>) => t.run((ctx) => ctx.db.insert('connections', { provider: CANVAS, agent: canvasAgent(), accountId: 'u1', label: CANVAS_NAME, status: 'active', accessToken: 'a', createdAt: 1 }));

describe('a build without extensions', () => {
  it(`ships with no default servers and no built-in docs tools, even with an ${CANVAS_NAME} connection`, async () => {
    const t = await setup();
    expect(await t.query(api.toolSources.status, {})).toEqual({ sources: [], docs: null });
    await connectCanvas(t);
    expect(await t.query(api.toolSources.status, {})).toEqual({ sources: [], docs: null });
    expect(await t.run((ctx) => agentSources(ctx))).toEqual({ sources: [], docs: false });
    replies.push('{"reply": "Hi."}');
    await ask(t, 'hi');
    expect(await lastPrompt()).not.toMatch(/searchDocs|readDoc/);
  });

  it('adds a pasted remote server and calls it like any other', async () => {
    const t = await setup();
    const [srv] = parseMcpConfig(JSON.stringify({ servers: { tools: { type: 'http', url: WEB, headers: { Authorization: 'Bearer tools-token' } } } })).servers;
    const id = await t.action(api.toolSources.connect, { name: srv!.name, url: srv!.url, token: srv!.token });
    expect(await t.action(api.toolSources.tools, { id })).toHaveLength(3);
    replies.push('{"calls": [{"tool": "tools.status", "args": {"region": "eu"}}]}', '{"reply": "Up."}');
    await ask(t, 'is eu up?');
    expect(calls).toEqual([{ name: 'status', args: { region: 'eu' }, auth: 'Bearer tools-token' }]);
  });
});
