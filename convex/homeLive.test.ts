/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from './_generated/api';
import schema from './schema';
import { sealedBefore } from './sealed.fixture';
import { doneRows, READ_EVERY } from './done';

const modules = import.meta.glob('./**/*.ts');

async function capyTest() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => ctx.db.insert('agentConnections', { kind: 'capy', label: 'Capy', secret: await sealedBefore('capy-test'), status: 'active', createdAt: 0, updatedAt: 0 }));
  return t;
}

const cap = (x: Record<string, unknown> = {}) => ({ id: 'cap1', name: 'Bramble', authorId: 'u', status: 'idle', archived: false, member: true, needsYou: false, ask: null, crewNeedsYou: 0, crewCount: 2, hasUnreads: false, lastActivityAt: '2026-11-21T13:00:00Z', ...x });
const keyAsk = { key: 'environment:toolu_k', kind: 'environment', text: 'Add MAPS_API_KEY', causeKey: null };
const crewThread = (x: Record<string, unknown> = {}) => ({ id: 'jam_crew', title: 'Backfill the seeds', status: 'idle', archived: false, needsYou: true, mentionCount: 1, ask: keyAsk, lastActivityAt: '2026-11-21T13:32:00Z', ...x });

/** The closed issues one list call asks for: by who made them (`creator`) or who's on them (`assignee`). */
const listed = (issues: { creator?: string; assignees: { id: string }[] }[], q: URLSearchParams) => {
  const makers = q.getAll('creator'), on = q.getAll('assignee');
  return issues.filter((i) => (i.creator && makers.includes(i.creator)) || i.assignees.some((a) => on.includes(a.id))).map(({ creator: _, ...i }) => i);
};

/** Capy with one Captain (cap1) and its crew; answers every path, and returns the paths and queries asked for. */
function capy(world: { cap?: Record<string, unknown>; crew?: object[]; crewPages?: object[][]; issues?: { creator?: string; assignees: { id: string }[] }[]; threads?: Record<string, string | null> }) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const p = url.pathname.replace('/api/v1', '');
    calls.push(`${p}${url.search}`);
    const pages = world.crewPages ?? [[]];
    const before = url.searchParams.get('before');
    const page = before?.startsWith('page') ? Number(before.slice(4)) : 0;
    const body = p === '/captains' ? { items: [cap(world.cap)] }
      : p === '/captains/cap1/crew' ? { items: world.crew ?? [] }
      : p === '/threads/jam_crew/messages' ? { items: pages[page] ?? [], beforeCursor: page + 1 < pages.length ? `page${page + 1}` : null }
      : p.endsWith('/messages') ? { items: [] }
      : p === '/issues' ? { items: url.searchParams.get('status') === 'closed' ? listed(world.issues ?? [], url.searchParams) : [], cursor: null }
      : p.startsWith('/threads/') && world.threads && p.slice('/threads/'.length) in world.threads ? { id: p.slice('/threads/'.length), captain: world.threads[p.slice('/threads/'.length)] ? { jamId: world.threads[p.slice('/threads/'.length)], name: 'x', avatar: null } : null }
      : p === '/users' ? { items: [] }
      : p === '/issue-states' ? { items: [] }
      : null;
    return new Response(body ? JSON.stringify(body) : '', { status: body ? 200 : 404 });
  }));
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const asks = (t: Awaited<ReturnType<typeof capyTest>>) => t.query(api.home.waiting, {});
const agentRows = async (t: Awaited<ReturnType<typeof capyTest>>) => t.run(async (ctx) => {
  await ctx.db.insert('agentThreads', { connectionId: 'capy', kind: 'capy', externalId: 'cap1', title: 'Bramble', status: 'idle', needsYou: false, unread: false, lastActivityAt: 0, color: '#7A5AF8', avatar: { emoji: '🌿' } });
});

describe('Waiting on you follows Capy', () => {
  it('rereads the crew of a Captain yoji holds a crew ask for, even when Capy says nothing there needs you, and drops a withdrawn ask', async () => {
    const t = await capyTest();
    await agentRows(t);
    await t.run((ctx) => ctx.db.insert('askStates', { threadId: 'jam_crew', captainId: 'cap1', anchor: 'environment:toolu_k', state: 'open', seenAt: Date.parse('2026-11-21T13:32:00Z'), text: 'Add MAPS_API_KEY', acked: true }));
    expect(await asks(t)).toHaveLength(1);
    let calls = capy({ crew: [crewThread()] });
    await t.action(api.capy.list, {});
    expect(calls).toContain('/captains/cap1/crew');
    expect(await asks(t)).toHaveLength(1);
    calls = capy({ crew: [crewThread({ needsYou: false, ask: null, lastActivityAt: '2026-12-16T15:30:00Z' })] });
    await t.action(api.capy.list, {});
    expect(calls).toContain('/captains/cap1/crew');
    expect(await asks(t)).toEqual([]);
    calls = capy({ crew: [crewThread({ needsYou: false, ask: null })] });
    await t.action(api.capy.list, {});
    expect(calls).not.toContain('/captains/cap1/crew');
  });

  it('dates an ask from the row that raised it, reading back older pages once, not from the thread’s last activity', async () => {
    const t = await capyTest();
    await agentRows(t);
    const raised = { id: 'toolu_k', source: 'tool', tool: 'environment_request_variables', text: '', createdAt: '2026-11-06T21:15:51Z' };
    const later = { id: 'M9', source: 'assistant', text: 'Still waiting on the key.', createdAt: '2026-11-21T13:32:00Z' };
    let calls = capy({ cap: { crewNeedsYou: 1 }, crew: [crewThread()], crewPages: [[later], [raised]] });
    await t.action(api.capy.list, {});
    expect(calls.filter((c) => c.startsWith('/threads/jam_crew/messages'))).toHaveLength(2);
    const [ask] = await asks(t);
    expect({ ...ask, agent: ask?.agent.name }).toEqual({ threadId: 'jam_crew', anchor: 'environment:toolu_k', agent: 'Bramble', text: 'Add MAPS_API_KEY', at: Date.parse('2026-11-06T21:15:51Z'), kind: 'environment' });
    calls = capy({ cap: { crewNeedsYou: 1 }, crew: [crewThread()], crewPages: [[later], [raised]] });
    await t.action(api.capy.list, {});
    expect(calls.filter((c) => c.startsWith('/threads/jam_crew/messages'))).toHaveLength(0);
  });

  it('checks an undated open ask once more for when it was asked, keeping the oldest row read when the ask is older than that', async () => {
    const t = await capyTest();
    await agentRows(t);
    await t.run((ctx) => ctx.db.insert('askStates', { threadId: 'jam_crew', captainId: 'cap1', anchor: 'environment:toolu_k', state: 'open', seenAt: Date.parse('2026-11-21T13:32:00Z'), text: 'Add MAPS_API_KEY' }));
    const calls = capy({ cap: { crewNeedsYou: 1 }, crew: [crewThread()], crewPages: [[{ id: 'M9', source: 'assistant', text: 'Still waiting.', createdAt: '2026-11-20T10:00:00Z' }]] });
    await t.action(api.capy.list, {});
    expect(calls.filter((c) => c.startsWith('/threads/jam_crew/messages'))).toHaveLength(1);
    expect((await asks(t))[0]!.at).toBe(Date.parse('2026-11-20T10:00:00Z'));
  });
});

describe('a thread’s decision requests over time', () => {
  const decision = (key: string, text: string) => ({ key: `ask:${key}`, kind: 'conversation', requestKind: 'conversation', text, causeKey: null });
  const rows = [
    { id: 'D1', source: 'tool', tool: 'request_decision', text: 'Ship engine#964', createdAt: '2026-12-15T23:25:00Z' },
    { id: 'U1', source: 'user', text: 'ship it on engine#964', sender: null, createdAt: '2026-12-16T09:00:00Z' },
    { id: 'D2', source: 'tool', tool: 'request_decision', text: 'Ship engine#969', createdAt: '2026-12-16T17:13:58Z' },
    { id: 'M2', source: 'assistant', text: 'Ship card for #969 is up.', createdAt: '2026-12-16T17:14:10Z' },
  ];

  it('dates the open request from its own row, not from an earlier request or the oldest row read', async () => {
    const t = await capyTest();
    await agentRows(t);
    capy({ cap: { crewNeedsYou: 1 }, crew: [crewThread({ ask: decision('ship-969', 'Ship engine#969'), lastActivityAt: '2026-12-16T17:14:10Z' })], crewPages: [rows.slice(1), rows.slice(0, 1)] });
    await t.action(api.capy.list, {});
    expect(await asks(t)).toMatchObject([{ anchor: 'ask:ship-969', at: Date.parse('2026-12-16T17:13:58Z') }]);
  });

  it('dates again a request yoji dated before it knew which row raised it, even while the thread is quiet', async () => {
    const t = await capyTest();
    await agentRows(t);
    const seenAt = Date.parse('2026-12-16T17:14:10Z');
    await t.run((ctx) => ctx.db.insert('askStates', { threadId: 'jam_crew', captainId: 'cap1', anchor: 'ask:ship-969', state: 'open', seenAt, text: 'Ship engine#969', askedAt: Date.parse('2026-12-15T23:25:00Z') }));
    capy({ cap: { crewNeedsYou: 1 }, crew: [crewThread({ ask: decision('ship-969', 'Ship engine#969'), lastActivityAt: '2026-12-16T17:14:10Z' })], crewPages: [rows] });
    await t.action(api.capy.list, {});
    expect((await asks(t))[0]!.at).toBe(Date.parse('2026-12-16T17:13:58Z'));
    const calls = capy({ cap: { crewNeedsYou: 1 }, crew: [crewThread({ ask: decision('ship-969', 'Ship engine#969'), lastActivityAt: '2026-12-16T17:14:10Z' })], crewPages: [rows] });
    await t.action(api.capy.list, {});
    expect(calls.filter((c) => c.startsWith('/threads/jam_crew/messages'))).toHaveLength(0);
  });
});

describe('clearing an ask from Waiting on you', () => {
  it('counts it answered in yoji for the ask it showed, and takes it off the Captain’s crew count', async () => {
    const t = convexTest(schema, modules);
    await agentRows(t);
    await t.run(async (ctx) => {
      await ctx.db.insert('captains', { id: 'cap1', name: 'Bramble', color: '#7A5AF8', avatar: { emoji: '🌿' }, status: 'idle', needsYou: false, crewNeedsYou: 1, crewCount: 2, unread: false, lastActivityAt: 0 });
      await ctx.db.insert('askStates', { threadId: 'jam_crew', captainId: 'cap1', anchor: 'environment:toolu_k', state: 'open', seenAt: 1, text: 'Add MAPS_API_KEY' });
    });
    expect(await t.mutation(api.capy.clearAsk, { threadId: 'jam_crew', anchor: 'environment:toolu_old' })).toBe(false);
    expect(await asks(t)).toHaveLength(1);
    expect(await t.mutation(api.capy.clearAsk, { threadId: 'jam_crew', anchor: 'environment:toolu_k' })).toBe(true);
    expect(await asks(t)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('askStates').collect())).toMatchObject([{ state: 'you', anchor: 'environment:toolu_k' }]);
    expect((await t.run((ctx) => ctx.db.query('captains').collect()))[0]!.crewNeedsYou).toBe(0);
    expect(await t.mutation(api.capy.clearAsk, { threadId: 'jam_crew', anchor: 'environment:toolu_k' })).toBe(false);
  });

  it('shows the thread’s next ask again', async () => {
    const t = await capyTest();
    await agentRows(t);
    await t.run((ctx) => ctx.db.insert('askStates', { threadId: 'jam_crew', captainId: 'cap1', anchor: 'environment:toolu_k', state: 'you', seenAt: Date.parse('2026-11-21T13:32:00Z'), text: 'Add MAPS_API_KEY', askedAt: 5 }));
    expect(await asks(t)).toEqual([]);
    const next = { key: 'environment:toolu_n', kind: 'environment', text: 'Add ROUTES_KEY', causeKey: null };
    capy({ cap: { crewNeedsYou: 1 }, crew: [crewThread({ ask: next, lastActivityAt: '2026-12-16T10:00:00Z' })], crewPages: [[{ id: 'toolu_n', source: 'tool', tool: 'environment_request_variables', text: '', createdAt: '2026-12-16T10:00:00Z' }]] });
    await t.action(api.capy.list, {});
    expect(await asks(t)).toMatchObject([{ anchor: 'environment:toolu_n', text: 'Add ROUTES_KEY', at: Date.parse('2026-12-16T10:00:00Z') }]);
  });
});

describe('Done this week: your agents’ done issues', () => {
  const closed = (id: string, closedAt: string | null, x: Record<string, unknown> = {}) => ({ id, code: id.toUpperCase(), title: `Issue ${id}`, state: { name: 'Done', type: 'closed' }, updatedAt: closedAt ?? '2026-12-16T00:00:00Z', closedAt, assignees: [{ kind: 'thread', id: 'jam_crew' }], ...x });

  it('keeps issues closed as done in the window, filed under the Captain whose crew was on them', () => {
    const since = Date.parse('2026-12-01T00:00:00Z');
    const rows = doneRows([closed('a', '2026-12-15T18:00:00Z'), closed('b', '2026-11-20T00:00:00Z'), closed('c', '2026-12-15T18:00:00Z', { state: { name: 'Canceled', type: 'closed' } }), closed('d', null), closed('e', '2026-12-15T19:00:00Z', { assignees: [] }), closed('f', '2026-12-15T19:00:00Z', { state: { name: 'In progress', type: 'open' } })] as never, new Map([['jam_crew', 'cap1']]), since);
    expect(rows).toEqual([{ id: 'a', code: 'A', title: 'Issue a', closedAt: Date.parse('2026-12-15T18:00:00Z'), captainId: 'cap1' }, { id: 'e', code: 'E', title: 'Issue e', closedAt: Date.parse('2026-12-15T19:00:00Z') }]);
  });

  it('reads them on the In flight refresh at most once every few minutes, by Captain and by crew, and home:done lists them with the agent', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-16T18:00:00Z'), toFake: ['Date'] });
    const t = await capyTest();
    await t.run((ctx) => ctx.db.insert('captains', { id: 'cap1', name: 'Bramble', color: '#7A5AF8', avatar: { emoji: '🌿' }, status: 'idle', needsYou: false, crewNeedsYou: 0, crewCount: 2, unread: false, lastActivityAt: 0 }));
    let calls = capy({ crew: [crewThread({ needsYou: false, ask: null })], issues: [closed('a', '2026-12-15T18:00:00Z')] });
    await t.action(api.capy.refreshFlight, {});
    const closedCalls = calls.filter((c) => c.startsWith('/issues?') && c.includes('status=closed'));
    expect(closedCalls.map((c) => new URLSearchParams(c.slice('/issues?'.length))).map((q) => [q.getAll('creator'), q.getAll('assignee'), q.get('order'), q.get('match')])).toEqual([[['cap1'], [], 'updated', 'any'], [[], ['cap1', 'jam_crew'], 'updated', 'any']]);
    expect(await t.query(api.home.done, { from: Date.parse('2026-12-07T07:00:00Z') })).toEqual([{ id: 'a', code: 'A', title: 'Issue a', at: Date.parse('2026-12-15T18:00:00Z'), agent: 'Bramble' }]);
    calls = capy({ crew: [crewThread({ needsYou: false, ask: null })], issues: [] });
    await t.action(api.capy.refreshFlight, {});
    expect(calls.some((c) => c.includes('status=closed'))).toBe(false);
    vi.setSystemTime(Date.now() + READ_EVERY);
    capy({ crew: [crewThread({ needsYou: false, ask: null })], issues: [closed('a', '2026-12-15T18:00:00Z')] });
    await t.action(api.capy.refreshFlight, {});
    expect((await t.query(api.home.done, { from: 0 })).map((r) => r.id)).toEqual(['a']);
  });

  it('files an issue under the Captain that made it even once its crew thread has left the crew, and fixes rows stored without one', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-16T18:00:00Z'), toFake: ['Date'] });
    const t = await capyTest();
    await t.run(async (ctx) => {
      await ctx.db.insert('captains', { id: 'cap1', name: 'Bramble', color: '#7A5AF8', avatar: { emoji: '🌿' }, status: 'idle', needsYou: false, crewNeedsYou: 0, crewCount: 2, unread: false, lastActivityAt: 0 });
      await ctx.db.insert('doneIssues', { id: 'made', code: 'MADE', title: 'Issue made', closedAt: Date.parse('2026-12-15T10:00:00Z') });
    });
    const gone = [{ kind: 'thread', id: 'jam_gone' }];
    capy({
      crew: [crewThread({ needsYou: false, ask: null })],
      issues: [
        { ...closed('made', '2026-12-15T10:00:00Z', { assignees: gone }), creator: 'cap1' },
        { ...closed('stray', '2026-12-15T11:00:00Z', { assignees: gone }), creator: 'jam_someone' },
        { ...closed('crew', '2026-12-15T12:00:00Z'), creator: 'jam_someone' },
      ],
    });
    await t.action(api.capy.refreshFlight, {});
    expect((await t.query(api.home.done, { from: 0 })).map((r) => [r.id, r.agent])).toEqual([['made', 'Bramble'], ['crew', 'Bramble']]);
    expect((await t.run((ctx) => ctx.db.query('doneIssues').collect())).map((r) => [r.id, r.captainId])).toEqual([['made', 'cap1'], ['crew', 'cap1']]);
  });

  it('drops issues older than it keeps', async () => {
    const t = convexTest(schema, modules);
    const now = Date.parse('2026-12-16T18:00:00Z');
    await t.run((ctx) => ctx.db.insert('doneIssues', { id: 'old', code: 'OLD', title: 'Old', closedAt: now - 40 * 864e5 }));
    await t.mutation(internal.done.store, { rows: [], since: now - 15 * 864e5, whole: false, now });
    expect(await t.run((ctx) => ctx.db.query('doneIssues').collect())).toEqual([]);
  });
});
