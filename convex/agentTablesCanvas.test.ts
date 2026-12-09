// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';
import { chatEntries, groupChats } from '../src/shared/agents';
import { sealedBefore } from './sealed.fixture';
import { canvasAgent } from './canvasAgent.fixture';
import { CANVAS, CANVAS_NAME, CANVAS_ENV } from '../src/shared/canvasAgent';

vi.mock('@extensions/convex', async () => ({ default: { agent: (await import('./canvasAgent.fixture')).testAgent } }));
const modules = import.meta.glob('./**/*.ts');
const NOW = Date.parse('2026-11-12T03:18:40Z');

let events: object[] = [];
let answer: 'ok' | 'starting' = 'ok';

const rpc = (id: unknown, result: unknown) => new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), { headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'sess' } });
const text = (out: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  events = [];
  answer = 'ok';
  vi.stubEnv(`${CANVAS_ENV}_CLIENT_ID`, 'agent-public');
  vi.stubGlobal('fetch', vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
    const m = JSON.parse(String(init?.body));
    if (m.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (m.method !== 'tools/call') return rpc(m.id, { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'agent' } });
    const { name, arguments: a } = m.params;
    if (name === 'lumen_chat_events_list') return rpc(m.id, text({ events: events.filter((e: any) => !a.since || Number(e.cursor) > Number(a.since)), nextCursor: null }));
    if (name === 'lumen_session_list') return rpc(m.id, text({ sessions: [] }));
    if (name !== 'lumen_chat_send') return new Response('unmocked', { status: 404 });
    if (answer === 'starting') return new Response(`${CANVAS_NAME} is starting`, { status: 503 });
    return rpc(m.id, text({ accepted: true, sessionId: 's1' }));
  }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const ev = (n: number, chatId: string, turnId: string, kind: string, extra: object = {}) => ({
  eventId: `e${n}`, cursor: String(n), sessionId: 's1', canvasId: 'cv1', canvasTitle: 'Launch video', chatId, turnId, kind,
  createdAt: new Date(NOW - 600_000 + n * 1000).toISOString(), ...extra,
});

async function setup() {
  const t = convexTest(schema, modules);
  const id = await t.run(async (ctx) => ctx.db.insert('connections', { provider: CANVAS, agent: canvasAgent(), accountId: 'agent-acct', label: 'me@example.com', status: 'active', accessToken: await sealedBefore('secret-access'), refreshToken: await sealedBefore('secret-refresh'), expiresAt: NOW + 86_400_000, createdAt: NOW } as never)) as Id<'connections'>;
  const sync = () => t.action(internal.integrations.syncConnection, { id });
  const threads = () => t.run(async (ctx) => (await ctx.db.query('agentThreads').collect()).map(({ _id, _creationTime, ...r }) => r).sort((a, b) => a.externalId.localeCompare(b.externalId)));
  const evs = (threadId: string) => t.run(async (ctx) => (await ctx.db.query('agentEvents').withIndex('by_thread', (q) => q.eq('connectionId', String(id)).eq('threadId', threadId)).collect()).sort((a, b) => a.at - b.at).map((e) => [e.role, e.text]));
  /** What the apps draw today, from the old tables. */
  const drawn = async () => groupChats((await t.query(api.agents.list, {})) as never, Date.now());
  return { t, id, sync, threads, evs, drawn };
}

describe(`${CANVAS_NAME} chats mirror into agentThreads, agentEvents and agentOutbox`, () => {
  it('mirrors a sync: one thread per chat, titled as the apps title it, with its turns in order', async () => {
    const { sync, threads, evs, drawn } = await setup();
    events = [ev(1, 'ch1', 'tA', 'started'), ev(2, 'ch1', 'tA', 'ready', { replyText: 'Here is the cut.' }), ev(3, 'ch2', 'tB', 'started')];
    await sync();
    const chats = await drawn();
    expect((await threads()).map((r) => [r.externalId, r.kind, r.title, r.status, r.unread])).toEqual(chats.map((c) => [c.key, 'mcp', c.title, c.state === 'working' ? 'working' : 'idle', c.unread]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
    const one = chats.find((c) => c.ref.chatId === 'ch1')!;
    expect(await evs(one.key)).toEqual(chatEntries(one, false, Date.now()).map((e) => (e.kind === 'you' ? ['user', e.text] : ['agent', e.turn.body])));
  });

  it('follows read, pin and archive on a chat, and a reply through the outbox until it lands', async () => {
    const { t, id, sync, threads, evs, drawn } = await setup();
    events = [ev(1, 'ch1', 'tA', 'started'), ev(2, 'ch1', 'tA', 'ready', { replyText: 'Here is the cut.' })];
    await sync();
    const [chat] = await drawn();
    const ref = { canvasId: 'cv1', chatId: 'ch1' };
    await t.mutation(api.agents.review, { ...ref, read: true });
    expect((await threads())[0]!.unread).toBe(false);
    await t.mutation(api.agents.pin, { ...ref, pinned: true });
    expect((await threads())[0]!.pinnedAt).toBeTypeOf('number');
    await t.mutation(api.agents.archive, { ...ref, archived: true });
    expect((await threads())[0]).toMatchObject({ cleared: true });
    expect((await threads())[0]!.pinnedAt).toBeUndefined();

    answer = 'starting';
    await t.mutation(api.inbox.sendCanvas, { id: chat!.latest._id, text: 'Tighten the intro', requestId: 'req-1' });
    const outbox = () => t.run(async (ctx) => (await ctx.db.query('agentOutbox').collect()).map((o) => [o.connectionId, o.threadId, o.clientKey, o.text, o.state]));
    expect(await outbox()).toEqual([[String(id), chat!.key, 'req-1', 'Tighten the intro', 'sending']]);
    answer = 'ok';
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await outbox()).toEqual([]);
    expect((await evs(chat!.key)).at(-1)).toEqual(['user', 'Tighten the intro']);
  });

  it('backfills every canvas once and drops a disconnected connection\'s rows', async () => {
    const { t, id, sync, threads } = await setup();
    events = [ev(1, 'ch1', 'tA', 'started'), ev(2, 'ch1', 'tA', 'ready', { replyText: 'Here is the cut.' })];
    await sync();
    await t.run(async (ctx) => {
      for (const table of ['agentThreads', 'agentEvents'] as const) for (const r of await ctx.db.query(table).collect()) await ctx.db.delete(r._id);
    });
    const first = await t.action(internal.agents.backfillCanvasTables, {});
    expect(first.canvases).toBe(1);
    expect(first.wrote).toBeGreaterThan(1);
    expect(await t.action(internal.agents.backfillCanvasTables, {})).toEqual({ canvases: 1, wrote: 0 });
    await t.mutation(api.integrations.disconnect, { id });
    expect(await threads()).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('agentEvents').collect())).toEqual([]);
  });
});
