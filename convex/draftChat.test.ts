/// <reference types="vite/client" />
// New chat's draft, end to end on the backend: nothing exists until the first send, the first send starts the chat on
// the agent picked, and its row and title then come from the same reads the Mac's agents panel makes (agents:list and
// capyChats:list, mapped by panelChats into panelSections). The agents themselves are fakes behind fetch: Capy's API and
// the agent server's agent tools.
import { convexTest } from 'convex-test';
import { defineSchema } from 'convex/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentLists } from '../src/shared/agents';
import { panelChats, panelSections, panelTitle } from '../src/shared/agentsPanel';
import { draftAgent, draftAgents, DraftRefused, sendDraft, type DraftWire } from '../src/shared/draftChat';
import { api } from './_generated/api';
import { canvasAgent } from './canvasAgent.fixture';
import { integrationTables } from './integrationsSchema';
import base from './schema';
import { sealedBefore } from './sealed.fixture';
import { CANVAS, CANVAS_NAME, CANVAS_ENV } from '../src/shared/canvasAgent';

const schema = defineSchema({ ...base.tables, ...integrationTables });
vi.mock('@extensions/convex', async () => ({ default: { agent: (await import('./canvasAgent.fixture')).testAgent } }));
const modules = import.meta.glob('./**/*.ts');

let canvasRefusal: string | null = null;

beforeEach(() => {
  vi.stubEnv('YOJI_DEV_OPEN', '1');
  vi.stubEnv(`${CANVAS_ENV}_CLIENT_ID`, 'agent-public');
  canvasRefusal = null;
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'sess' } });
    if (url.host === 'brain.example') {
      const m = JSON.parse(String(init.body));
      if (m.method === 'notifications/initialized') return new Response(null, { status: 202 });
      if (m.method !== 'tools/call') return json({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'agent' } } });
      const out = m.params.name === 'lumen_chat_start' ? (canvasRefusal ?? { canvasId: 'cv-new', chatId: 'ch-new', sessionId: '11111111-1111-4111-8111-111111111111', url: 'https://brain.example/canvas/#canvas/cv-new' }) : { events: [], nextCursor: null };
      return json({ jsonrpc: '2.0', id: m.id, result: typeof out === 'string' ? { isError: true, content: [{ type: 'text', text: out }] } : { structuredContent: out, content: [{ type: 'text', text: JSON.stringify(out) }] } });
    }
    const path = url.pathname.replace('/api/v1', '');
    if (path === '/projects') return json({ items: [{ id: 'prj_1', name: 'Studio' }] });
    if (path === '/threads' && init.method === 'POST') return json({ id: 'jam_chat', title: null, status: 'working', archived: false, needsYou: false, hasUnreads: false, lastActivityAt: new Date().toISOString(), createdAt: new Date().toISOString() });
    return new Response('', { status: 404 });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

type Client = Pick<ReturnType<typeof convexTest>, 'query' | 'mutation' | 'action'>;

/** Signs `t` in as the deployment's owner. */
async function ownerSignedIn(t: ReturnType<typeof convexTest>) {
  const subject = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'owner@example.com' });
    await ctx.db.insert('owner', { userId, at: Date.now() });
    return `${userId}|${await ctx.db.insert('authSessions', { userId, expirationTime: Date.now() + 3_600_000 })}`;
  });
  return t.withIdentity({ subject });
}

/** A workspace with every kind of agent connected: Capy and the agent, beside a Claude Code connection an older yoji made. */
async function workspace() {
  const t = await ownerSignedIn(convexTest(schema, modules));
  await t.run(async (ctx) => {
    await ctx.db.insert('agentConnections', { kind: 'capy', label: 'Capy', secret: await sealedBefore('capy-test'), status: 'active', createdAt: 0, updatedAt: 0 });
    await ctx.db.insert('connections', { provider: CANVAS, agent: canvasAgent(), accountId: 'u1', label: 'mara@example.com', status: 'active', accessToken: await sealedBefore('secret-access'), refreshToken: await sealedBefore('r'), createdAt: Date.now(), expiresAt: Date.now() + 3_600_000 });
    await ctx.db.insert('agentConnections', { kind: 'acp', label: 'Claude Code', local: { agent: 'claude', cwd: '/Users/sam/code' }, status: 'active', createdAt: 0, updatedAt: 0 });
  });
  return t;
}

/** The backend as the Mac's IntegrationsSource reaches it for a first send. */
const wireOf = (t: Client): DraftWire => ({
  startCapyChat: (text, requestId, model) => t.action(api.capyChats.start, { text, requestId, ...(model ? { model } : {}) }),
  startChat: (args) => t.action(api.canvasStart.start, { ...args }),
});

/** The new panel's Chats rows as the Mac draws them: its reads, through panelChats and panelSections, as key and title. */
async function chatsRows(t: Client) {
  const chats = panelChats(agentLists(await t.query(api.agents.list, {})).chats, await t.query(api.capyChats.list, {}));
  return panelSections([], chats).flatMap((s) => s.chats.map((c) => ({ key: c.key, title: panelTitle(c), under: s.title })));
}

const ids = (n: number) => ({ requestId: `yoji-draft-${n}` });

describe('New chat: a draft until its first send', () => {
  it(`writes nothing for a draft: Capy and ${CANVAS_NAME} are there to pick, and Chats stays empty`, async () => {
    const t = await workspace();
    const agents = draftAgents(await t.query(api.agents.connections, {}));
    expect(agents.map((a) => a.kind)).toEqual(['capy', 'mcp']);
    expect(await chatsRows(t)).toEqual([]);
    expect(await t.run(async (ctx) => [...(await ctx.db.query('capyChats').collect()), ...(await ctx.db.query('agentThreads').collect()), ...(await ctx.db.query('agentOutbox').collect()), ...(await ctx.db.query('inbox').collect())])).toEqual([]);
  });

  it('starts a Capy chat on the first send, and its row under Captains is titled from that message', async () => {
    const t = await workspace();
    const capy = draftAgent(draftAgents(await t.query(api.agents.connections, {})), null, null)!;
    expect(capy.kind).toBe('capy');
    const key1 = await sendDraft(wireOf(t), capy, '  Cut a 6s loop from the launch film ', ids(1));
    expect(key1).toBe('capychat:jam_chat');
    expect(await chatsRows(t)).toEqual([{ key: key1, title: 'Cut a 6s loop from the launch film', under: 'Captains' }]);
  });

  it(`starts an ${CANVAS_NAME} chat on a new canvas named from the message, listed under Chats at once`, async () => {
    const t = await workspace();
    const canvasAgent = draftAgents(await t.query(api.agents.connections, {})).find((a) => a.kind === 'mcp')!;
    const k = await sendDraft(wireOf(t), canvasAgent, 'Plushie ad, three 6s cuts\nsquare and vertical', ids(2));
    expect(k).toBe(`${CANVAS}:cv-new:ch-new`);
    expect(await chatsRows(t)).toEqual([{ key: k, title: 'Plushie ad, three 6s cuts', under: 'Chats' }]);
  });

  it('sends the same start once when the first send is tapped twice', async () => {
    const t = await workspace();
    const capy = draftAgents(await t.query(api.agents.connections, {}))[0]!;
    const [a, b] = await Promise.all([sendDraft(wireOf(t), capy, 'hi', ids(5)), sendDraft(wireOf(t), capy, 'hi', ids(5))]);
    expect(a).toBe(b);
    expect(await chatsRows(t)).toHaveLength(1);
  });

  it('leaves no row when the agent refuses the first send, and asks for a new request id when the start was taken', async () => {
    const t = await workspace();
    const canvasAgent = draftAgents(await t.query(api.agents.connections, {})).find((a) => a.kind === 'mcp')!;
    canvasRefusal = JSON.stringify({ ok: false, error: 'lumen_request_id_conflict', message: 'requestId already started a different chat' });
    const refused = await sendDraft(wireOf(t), canvasAgent, 'Plushie ad', ids(6)).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(DraftRefused);
    expect(refused).toMatchObject({ retry: true });
    expect(await chatsRows(t)).toEqual([]);
    await expect(sendDraft(wireOf(t), canvasAgent, '   ', ids(7))).rejects.toThrow('Write something first');
  });

  it('has no agent to start a chat with when none is connected, so the draft shows the connect line', async () => {
    const t = convexTest(schema, modules);
    expect(draftAgents(await t.query(api.agents.connections, {}))).toEqual([]);
    expect(draftAgent([], null, null)).toBeNull();
  });

  it('starts on the agent last used, unless you picked one in the draft', async () => {
    const agents = draftAgents((await (await workspace()).query(api.agents.connections, {})));
    const [capy, canvasAgent] = agents;
    expect(draftAgent(agents, null, canvasAgent!.id)).toBe(canvasAgent);
    expect(draftAgent(agents, capy!.id, canvasAgent!.id)).toBe(capy);
    expect(draftAgent(agents, null, 'gone')).toBe(capy);
  });
});
