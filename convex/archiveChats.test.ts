/// <reference types="vite/client" />
// Archive for every chat kind in the agents panel, end to end on the backend: Capy and the agent. Each archive and unarchive
// goes through the mutation the Mac calls, and the panel is read back the way Agents.tsx reads it: agents:list (through
// agentLists) and capyChats:list, into panelChats for the live list and archivedChats for Archived, whose length is the
// count. The workspace also holds the Claude Code, Cursor and custom agent rows an older yoji made, which no list shows.
import { convexTest } from 'convex-test';
import { defineSchema } from 'convex/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentLists } from '../src/shared/agents';
import { archivedChats, panelChats } from '../src/shared/agentsPanel';
import { draftAgents, sendDraft, type DraftWire } from '../src/shared/draftChat';
import { api } from './_generated/api';
import { canvasAgent } from './canvasAgent.fixture';
import { integrationTables } from './integrationsSchema';
import base from './schema';
import { sealedBefore } from './sealed.fixture';
import { CANVAS, CANVAS_NAME, CANVAS_ENV } from '../src/shared/canvasAgent';

const schema = defineSchema({ ...base.tables, ...integrationTables });
vi.mock('@extensions/convex', async () => ({ default: { agent: (await import('./canvasAgent.fixture')).testAgent } }));
const modules = import.meta.glob('./**/*.ts');

/** What Capy's API says about the chat when a refresh asks. */
let capyThread: { status: string; archived: boolean; lastActivityAt: string };
let fetches: { method: string; url: string }[];

beforeEach(() => {
  vi.stubEnv('YOJI_DEV_OPEN', '1');
  vi.stubEnv(`${CANVAS_ENV}_CLIENT_ID`, 'agent-public');
  capyThread = { status: 'idle', archived: false, lastActivityAt: new Date(0).toISOString() };
  fetches = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    fetches.push({ method: init.method ?? 'GET', url: url.href });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'sess' } });
    if (url.host === 'brain.example') {
      const m = JSON.parse(String(init.body));
      if (m.method === 'notifications/initialized') return new Response(null, { status: 202 });
      if (m.method !== 'tools/call') return json({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'agent' } } });
      const out = m.params.name === 'lumen_chat_start' ? { canvasId: 'cv-new', chatId: 'ch-new', sessionId: '11111111-1111-4111-8111-111111111111', url: 'https://brain.example/canvas/#canvas/cv-new' } : { events: [], nextCursor: null };
      return json({ jsonrpc: '2.0', id: m.id, result: { structuredContent: out, content: [{ type: 'text', text: JSON.stringify(out) }] } });
    }
    const path = url.pathname.replace('/api/v1', '');
    const thread = { id: 'jam_chat', title: 'Launch reel', needsYou: false, hasUnreads: false, createdAt: new Date(0).toISOString(), ...capyThread };
    if (path === '/projects') return json({ items: [{ id: 'prj_1', name: 'Studio' }] });
    if (path === '/threads' && init.method === 'POST') return json({ ...thread, status: 'working', lastActivityAt: new Date().toISOString() });
    if (path === '/threads/jam_chat') return json(thread);
    if (path === '/threads/jam_chat/messages') return json({ items: [] });
    return new Response('', { status: 404 });
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const ids = (n: number) => ({ requestId: `yoji-arch-${n}` });

/** Signs `t` in as the deployment's owner. */
async function ownerSignedIn(t: ReturnType<typeof convexTest>) {
  const subject = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'owner@example.com' });
    await ctx.db.insert('owner', { userId, at: Date.now() });
    return `${userId}|${await ctx.db.insert('authSessions', { userId, expirationTime: Date.now() + 3_600_000 })}`;
  });
  return t.withIdentity({ subject });
}

/** A workspace with a Capy chat and an agent chat, beside a Claude Code, a Cursor and a custom agent chat an older yoji made. */
async function workspace() {
  const t = await ownerSignedIn(convexTest(schema, modules));
  await t.run(async (ctx) => {
    await ctx.db.insert('agentConnections', { kind: 'capy', label: 'Capy', secret: await sealedBefore('capy-test'), status: 'active', createdAt: 0, updatedAt: 0 });
    await ctx.db.insert('connections', { provider: CANVAS, agent: canvasAgent(), accountId: 'u1', label: 'mara@example.com', status: 'active', accessToken: await sealedBefore('secret-access'), refreshToken: await sealedBefore('r'), createdAt: Date.now(), expiresAt: Date.now() + 3_600_000 });
    const legacy = [
      { kind: 'acp' as const, label: 'Claude Code', local: { agent: 'claude' as const, cwd: '/Users/sam/code' } },
      { kind: 'cursor' as const, label: 'Cursor', secret: await sealedBefore('cursor-key'), cursor: { repo: 'https://github.com/acme/app' } },
      { kind: 'http' as const, label: 'Echo', secret: await sealedBefore('tok-example-agent'), remote: { url: 'https://agent.example.com/yoji' } },
    ];
    for (const [i, row] of legacy.entries()) {
      const connectionId = await ctx.db.insert('agentConnections', { ...row, status: 'active', createdAt: 0, updatedAt: 0 });
      await ctx.db.insert('agentThreads', { connectionId, kind: row.kind, externalId: `th-${i}`, title: `Old ${row.label} chat`, status: 'idle', needsYou: true, unread: true, lastActivityAt: Date.now() });
      await ctx.db.insert('agentEvents', { connectionId, threadId: `th-${i}`, externalId: `ev-${i}`, role: 'agent', kind: 'question', text: 'Run npm test?', at: Date.now() });
      await ctx.db.insert('agentOutbox', { connectionId, threadId: `th-${i}`, clientKey: `ck-${i}`, text: 'hi', state: 'failed', attempts: 1, at: Date.now() });
    }
  });
  const wire: DraftWire = {
    startCapyChat: (text, requestId, model) => t.action(api.capyChats.start, { text, requestId, ...(model ? { model } : {}) }),
    startChat: (args) => t.action(api.canvasStart.start, { ...args }),
  };
  const agents = draftAgents(await t.query(api.agents.connections, {}));
  const pick = (kind: string) => agents.find((a) => a.kind === kind)!;
  const chats = {
    capy: await sendDraft(wire, pick('capy'), 'Cut a 6s loop', ids(1)),
    [CANVAS]: await sendDraft(wire, pick('mcp'), 'Plushie ad', ids(2)),
  };
  return { t, chats };
}

type T = Awaited<ReturnType<typeof workspace>>['t'];

/** The panel as Agents.tsx reads it: the live Chats rows, and Archived's rows and count, from the same queries. */
async function panel(t: T) {
  const lists = agentLists(await t.query(api.agents.list, {}));
  const capy = await t.query(api.capyChats.list, {});
  const live = panelChats(lists.chats, capy).map((c) => c.key);
  const archived = archivedChats(lists.archived, capy).map((c) => c.key);
  return { live, archived, count: archived.length };
}

/** Archives (or brings back) one chat with the mutation the Mac's menu and E call for its kind. */
async function archive(w: Awaited<ReturnType<typeof workspace>>, kind: keyof Awaited<ReturnType<typeof workspace>>['chats'], archived: boolean) {
  if (kind === 'capy') return w.t.mutation(api.capyChats.archive, { id: 'jam_chat', archived });
  return w.t.mutation(api.agents.archive, { canvasId: 'cv-new', chatId: 'ch-new', archived });
}

const KINDS = ['capy', CANVAS] as const;

describe('Archive on every chat kind', () => {
  it('lists one chat of each kind under Chats, and nothing under Archived, to begin with', async () => {
    const { t, chats } = await workspace();
    expect(await panel(t)).toEqual({ live: expect.arrayContaining(Object.values(chats)), archived: [], count: 0 });
    expect((await panel(t)).live).toHaveLength(2);
  });

  it('lists none of the Claude Code, Cursor or custom agent rows an older yoji made, and keeps every one of them', async () => {
    const { t } = await workspace();
    expect((await t.query(api.agents.connections, {})).map((c) => c.kind)).toEqual(['capy', 'mcp']);
    expect(JSON.stringify(await panel(t))).not.toContain('Old ');
    const kept = await t.run(async (ctx) => ({
      connections: (await ctx.db.query('agentConnections').collect()).map((r) => r.kind).sort(),
      threads: (await ctx.db.query('agentThreads').collect()).filter((r) => r.title.startsWith('Old ')).length,
      events: (await ctx.db.query('agentEvents').collect()).filter((r) => r.externalId.startsWith('ev-')).length,
      outbox: (await ctx.db.query('agentOutbox').collect()).length,
    }));
    expect(kept).toEqual({ connections: ['acp', 'capy', 'cursor', 'http'], threads: 3, events: 3, outbox: 3 });
  });

  for (const kind of KINDS) {
    it(`archives a ${kind} chat into Archived and brings it back, with the count read from the same rows`, async () => {
      const w = await workspace();
      await archive(w, kind, true);
      const after = await panel(w.t);
      expect(after.live).not.toContain(w.chats[kind]);
      expect(after.archived).toEqual([w.chats[kind]]);
      expect(after.count).toBe(1);
      await archive(w, kind, false);
      const back = await panel(w.t);
      expect(back.live).toContain(w.chats[kind]);
      expect(back).toMatchObject({ archived: [], count: 0 });
    });
  }

  it('archives both at once, counts two, and lists both', async () => {
    const w = await workspace();
    for (const kind of KINDS) await archive(w, kind, true);
    const p = await panel(w.t);
    expect(p.live).toEqual([]);
    expect(p.count).toBe(2);
    expect(new Set(p.archived)).toEqual(new Set(Object.values(w.chats)));
  });

  it('deletes nothing and asks no agent anything: every row stays, and no request goes out', async () => {
    const w = await workspace();
    const rows = () => w.t.run(async (ctx) => Object.fromEntries(await Promise.all((['capyChats', 'agentThreads', 'agentEvents', 'agentOutbox', 'inbox'] as const).map(async (tb) => [tb, (await ctx.db.query(tb).collect()).length]))));
    const before = await rows(), sent = fetches.length;
    for (const kind of KINDS) await archive(w, kind, true);
    expect(await rows()).toEqual(before);
    expect(fetches.length).toBe(sent);
    expect(await w.t.run(async (ctx) => (await ctx.db.query('capyChats').first())!.archived)).toBe(false);
  });

  it('unpins a Capy chat it archives, and keeps it archived through a refresh where nothing moved', async () => {
    const w = await workspace();
    await w.t.mutation(api.capyChats.pin, { id: 'jam_chat', pinned: true });
    await archive(w, 'capy', true);
    const [row] = await w.t.query(api.capyChats.list, {});
    expect(row).toMatchObject({ archived: true });
    expect(row).not.toHaveProperty('pinnedAt');
    capyThread = { status: 'idle', archived: false, lastActivityAt: new Date(row!.lastActivityAt).toISOString() };
    await w.t.action(api.capyChats.refresh, {});
    expect((await panel(w.t)).archived).toEqual([w.chats.capy]);
  });

  it(`brings a Capy chat back once it moves on, like an ${CANVAS_NAME} chat with a new turn`, async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-19T15:00:00Z'));
    const w = await workspace();
    await archive(w, 'capy', true);
    vi.setSystemTime(new Date('2026-11-19T15:05:00Z'));
    capyThread = { status: 'idle', archived: false, lastActivityAt: new Date().toISOString() };
    await w.t.action(api.capyChats.refresh, {});
    const p = await panel(w.t);
    expect(p.live).toEqual(expect.arrayContaining([w.chats.capy]));
    expect(p.count).toBe(0);
  });
});
