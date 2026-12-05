// @vitest-environment edge-runtime
/// <reference types="vite/client" />
// Cross-device sync rules: whatever one device handles (read, archive, clear, a shared setting) changes the
// live queries every device reads, the counters and badge, and what the next push tells the phone.
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';
import { sealedBefore } from './sealed.fixture';
import { CANVAS, CANVAS_NAME } from '../src/shared/canvasAgent';

const modules = import.meta.glob('./**/*.ts');

/** A deployment with Capy connected in Settings → Agents, under the key the fake Capy here expects. */
async function capyTest() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => ctx.db.insert('agentConnections', { kind: 'capy', label: 'Capy', secret: await sealedBefore('capy-test'), status: 'active', createdAt: 0, updatedAt: 0 }));
  return t;
}
const NOW = Date.parse('2026-10-21T18:00:00Z');

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

type T = ReturnType<typeof convexTest>;

async function inbox(t: T, items: { id: string; read?: boolean; archived?: boolean; notifiedAt?: number; createdAt?: number; canvas?: boolean }[]): Promise<Record<string, Id<'inbox'>>> {
  return t.run(async (ctx) => {
    const connectionId = await ctx.db.insert('connections', { provider: 'slack', accountId: 'T1:U1', label: 'Slack', status: 'active', accessToken: await sealedBefore('x'), createdAt: NOW } as never);
    const out: Record<string, Id<'inbox'>> = {};
    for (const i of items) {
      out[i.id] = await ctx.db.insert('inbox', {
        provider: i.canvas ? CANVAS : 'slack', connectionId, externalId: i.id, kind: i.canvas ? 'ready' : 'mention', title: i.id, body: i.id, author: 'Ana', context: '#design',
        url: 'https://slack.com', createdAt: i.createdAt ?? NOW - 60_000, read: i.read ?? false, archived: i.archived ?? false,
        ...(i.notifiedAt ? { notifiedAt: i.notifiedAt } : {}),
        ...(i.canvas ? { [CANVAS]: { eventId: `e-${i.id}`, canvasId: 'cv', chatId: i.id, turnId: `t-${i.id}`, outputs: [] } } : {}),
      } as never);
    }
    return out;
  });
}

const raw = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, authorId: 'u', status: 'idle', archived: false, member: true, needsYou: false, crewNeedsYou: 0, crewCount: 1, hasUnreads: false, lastActivityAt: '2026-10-21T17:00:00Z', ...extra });

function capy(list: () => Record<string, unknown>[]) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}${init?.body ? ` ${String(init.body)}` : ''}`);
    const crew = (id: string) => Array.from({ length: Number(list().find((c) => c.id === id)?.crewNeedsYou ?? 0) }, (_, n) => ({ id: `${id}-t${n}`, status: 'waiting', archived: false, needsYou: true, mentionCount: 1 }));
    const messages = { items: [{ id: '01M5FPAAAAAAAAAAAAAAAAAAA2' }, { id: '01M5FPAAAAAAAAAAAAAAAAAAA9', source: 'assistant', text: 'Done: the reply is ready.', createdAt: '2026-10-21T17:00:00Z' }, { id: 'toolu_01AbC' }, { id: '01M5FPAAAAAAAAAAAAAAAAAAA5' }] };
    const body = url.pathname.endsWith('/captains') ? { items: list() } : url.pathname.endsWith('/crew') ? { items: crew(url.pathname.split('/')[4]!) } : url.pathname.endsWith('/messages') ? messages : null;
    return new Response(body ? JSON.stringify(body) : '', { status: 200 });
  }));
  return calls;
}

describe('inbox read state', () => {
  it('reading on one device clears the item, the Inbox counter and the badge for every device', async () => {
    const t = await capyTest();
    const ids = await inbox(t, [{ id: 'a' }, { id: 'b' }]);
    expect(await t.query(api.attention.counts, {})).toMatchObject({ inbox: 2, badge: 2 });
    await t.mutation(api.inbox.setRead, { ids: [ids.a], read: true });
    const listed = await t.query(api.inbox.list, {});
    expect(listed.find((i) => i._id === ids.a)?.read).toBe(true);
    expect(await t.query(api.inbox.unreadCount, {})).toBe(1);
    expect(await t.query(api.attention.counts, {})).toMatchObject({ inbox: 1, badge: 1 });
    await t.mutation(api.inbox.setRead, { ids: [ids.a], read: false });
    expect(await t.query(api.attention.counts, {})).toMatchObject({ inbox: 2, badge: 2 });
  });

  it('archiving counts as handled and drops the item from every Inbox', async () => {
    const t = await capyTest();
    const ids = await inbox(t, [{ id: 'a', notifiedAt: NOW - 60_000 }]);
    await t.mutation(api.inbox.archive, { ids: [ids.a], archived: true });
    expect(await t.query(api.inbox.list, {})).toHaveLength(0);
    expect(await t.query(api.attention.counts, {})).toMatchObject({ inbox: 0, badge: 0, handled: [ids.a] });
  });

  it('names notified items once they are read or archived, and leaves unread or never-notified ones out', async () => {
    const t = await capyTest();
    const ids = await inbox(t, [
      { id: 'read', read: true, notifiedAt: NOW - 60_000 },
      { id: 'unread', notifiedAt: NOW - 60_000 },
      { id: 'quiet', read: true },
      { id: 'old', read: true, notifiedAt: NOW - 2 * 86_400_000, createdAt: NOW - 2 * 86_400_000 },
    ]);
    expect((await t.query(api.attention.counts, {})).handled).toEqual([ids.read]);
  });

  it(`counts an ${CANVAS_NAME} reply you have not read toward Agents and the badge until any device reviews the chat`, async () => {
    const t = await capyTest();
    await inbox(t, [{ id: 'chat1', canvas: true }, { id: 'm' }]);
    expect(await t.query(api.attention.counts, {})).toMatchObject({ inbox: 1, canvas: 1, agents: 1, badge: 2 });
    await t.mutation(api.agents.review, { canvasId: 'cv', chatId: 'chat1' });
    expect(await t.query(api.attention.counts, {})).toMatchObject({ canvas: 0, agents: 0, badge: 1 });
  });
});

describe('the push to the phone', () => {
  it('sends the badge and the handled ids when an item is read elsewhere, once', async () => {
    const t = await capyTest();
    const ids = await inbox(t, [{ id: 'a', notifiedAt: NOW - 60_000, createdAt: NOW - 60_000 }]);
    await t.run((ctx) => ctx.db.insert('pushTokens', { token: 'ExpoPushToken[x]', createdAt: NOW, badge: 1, handled: '' }));
    expect((await t.mutation(internal.push.claim, {})).badgeOnly).toEqual([]);
    await t.mutation(api.inbox.setRead, { ids: [ids.a], read: true });
    const claim = await t.mutation(internal.push.claim, {});
    expect(claim).toMatchObject({ badge: 0, handled: [ids.a], badgeOnly: ['ExpoPushToken[x]'] });
    expect((await t.mutation(internal.push.claim, {})).badgeOnly).toEqual([]);
  });

  it('sends again when an already-read item is archived, though the badge stays the same', async () => {
    const t = await capyTest();
    const ids = await inbox(t, [{ id: 'a', read: true, createdAt: NOW - 60_000 }]);
    await t.run((ctx) => ctx.db.insert('pushTokens', { token: 'ExpoPushToken[x]', createdAt: NOW, badge: 0, handled: '' }));
    await t.run((ctx) => ctx.db.patch(ids.a, { notifiedAt: NOW - 60_000, read: false }));
    await t.mutation(api.inbox.archive, { ids: [ids.a], archived: true });
    expect(await t.mutation(internal.push.claim, {})).toMatchObject({ badge: 0, handled: [ids.a], badgeOnly: ['ExpoPushToken[x]'] });
  });
});

describe('Captains', () => {
  it('every device reads the same stored list, and a refresh from one device shows on the other', async () => {
    const t = await capyTest();
    capy(() => [raw('c1', { needsYou: true }), raw('c2'), raw('gone', { archived: true }), raw('theirs', { member: false })]);
    expect(await t.query(api.capy.captains, {})).toEqual([]);
    await t.action(api.capy.list, {});
    const live = await t.query(api.capy.captains, {});
    expect(live.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(await t.query(api.attention.counts, {})).toMatchObject({ captains: 1, agents: 1, badge: 1 });
  });

  it('clearing a Captain on one device clears it on the other and from the counters, until it needs you again', async () => {
    const t = await capyTest();
    let list = [raw('c1', { needsYou: true })];
    capy(() => list);
    await t.action(api.capy.list, {});
    const [c1] = await t.query(api.capy.captains, {});
    await t.mutation(api.capy.clear, { id: 'c1', cleared: true, needs: c1!.needsYou, crew: c1!.crewNeedsYou });
    expect((await t.query(api.capy.captains, {}))[0]).toMatchObject({ id: 'c1', cleared: true });
    expect(await t.query(api.attention.counts, {})).toMatchObject({ captains: 0, badge: 0 });
    await t.action(api.capy.list, {});
    expect((await t.query(api.capy.captains, {}))[0]?.cleared).toBe(true);
    list = [raw('c1', { needsYou: true, crewNeedsYou: 1 })];
    await t.action(api.capy.list, {});
    expect((await t.query(api.capy.captains, {}))[0]?.cleared).toBeUndefined();
    expect(await t.query(api.attention.counts, {})).toMatchObject({ captains: 1 });
  });

  it('bringing a cleared Captain back on one device brings it back on the other', async () => {
    const t = await capyTest();
    capy(() => [raw('c1')]);
    await t.action(api.capy.list, {});
    await t.mutation(api.capy.clear, { id: 'c1', cleared: true, needs: false, crew: 0 });
    await t.mutation(api.capy.clear, { id: 'c1', cleared: false });
    expect((await t.query(api.capy.captains, {}))[0]?.cleared).toBeUndefined();
  });

  it('pinning a Captain on one device pins it on the other, through Capy rereads, until it is unpinned', async () => {
    const t = await capyTest();
    capy(() => [raw('c1'), raw('c2')]);
    await t.action(api.capy.list, {});
    await t.mutation(api.capy.pin, { id: 'c2', pinned: true });
    expect((await t.query(api.capy.captains, {})).map((c) => [c.id, c.pinnedAt])).toEqual([['c1', undefined], ['c2', NOW]]);
    await t.action(api.capy.list, {});
    expect((await t.query(api.capy.captains, {})).find((c) => c.id === 'c2')?.pinnedAt).toBe(NOW);
    await t.mutation(api.capy.pin, { id: 'c2', pinned: true });
    expect(await t.run((ctx) => ctx.db.query('pinnedCaptains').collect())).toHaveLength(1);
    await t.mutation(api.capy.pin, { id: 'c2', pinned: false });
    expect((await t.query(api.capy.captains, {})).every((c) => c.pinnedAt === undefined)).toBe(true);
  });

  it('clearing a pinned Captain unpins it, as archiving a chat does, and bringing it back leaves it unpinned', async () => {
    const t = await capyTest();
    capy(() => [raw('c1')]);
    await t.action(api.capy.list, {});
    await t.mutation(api.capy.pin, { id: 'c1', pinned: true });
    await t.mutation(api.capy.clear, { id: 'c1', cleared: true, needs: false, crew: 0 });
    expect((await t.query(api.capy.captains, {}))[0]).toMatchObject({ id: 'c1', cleared: true });
    expect((await t.query(api.capy.captains, {}))[0]?.pinnedAt).toBeUndefined();
    await t.mutation(api.capy.clear, { id: 'c1', cleared: false });
    expect((await t.query(api.capy.captains, {}))[0]?.pinnedAt).toBeUndefined();
  });

  it('reading a Captain marks it read in Capy and in the stored copy every device shows', async () => {
    const t = await capyTest();
    const calls = capy(() => [raw('c1', { hasUnreads: true })]);
    await t.action(api.capy.list, {});
    expect((await t.query(api.capy.captains, {}))[0]?.unread).toBe(true);
    await t.action(api.capy.read, { id: 'c1' });
    expect(calls).toContain('PUT /api/v1/threads/c1/read {"eventId":"01M5FPAAAAAAAAAAAAAAAAAAA9"}');
    expect((await t.query(api.capy.captains, {}))[0]?.unread).toBe(false);
  });

  it('leaves the stored rows alone when Capy says nothing new, and drops Captains Capy no longer lists', async () => {
    const t = await capyTest();
    let list = [raw('c1'), raw('c2')];
    capy(() => list);
    await t.action(api.capy.list, {});
    const before = await t.run((ctx) => ctx.db.query('captains').collect());
    await t.action(api.capy.list, {});
    expect(await t.run((ctx) => ctx.db.query('captains').collect())).toEqual(before);
    list = [raw('c2')];
    await t.action(api.capy.list, {});
    expect((await t.query(api.capy.captains, {})).map((c) => c.id)).toEqual(['c2']);
  });

  it('the cron skips quietly without a Capy key', async () => {
    const t = await capyTest();
    await t.action(internal.capy.poll, {});
    expect(await t.query(api.capy.captains, {})).toEqual([]);
  });
});

describe('shared settings', () => {
  it('moves the first device’s local value over once, then follows whichever device changes it', async () => {
    const t = await capyTest();
    expect(await t.query(api.prefs.get, {})).toEqual({});
    await t.mutation(api.prefs.set, { name: 'clearChats', value: '1w', ifUnset: true });
    await t.mutation(api.prefs.set, { name: 'clearChats', value: 'never', ifUnset: true });
    expect(await t.query(api.prefs.get, {})).toEqual({ clearChats: '1w' });
    await t.mutation(api.prefs.set, { name: 'clearChats', value: 'never' });
    expect(await t.query(api.prefs.get, {})).toEqual({ clearChats: 'never' });
  });

  it('replaces the retired 3-day default and leaves a value someone picked', async () => {
    const t = await capyTest();
    await t.mutation(api.prefs.set, { name: 'clearChats', value: '3d' });
    await t.mutation(api.prefs.set, { name: 'clearChats', value: '1w', ifUnset: true });
    expect(await t.query(api.prefs.get, {})).toEqual({ clearChats: '1w' });
    await t.mutation(api.prefs.set, { name: 'clearChats', value: '1d' });
    await t.mutation(api.prefs.set, { name: 'clearChats', value: '1w', ifUnset: true });
    expect(await t.query(api.prefs.get, {})).toEqual({ clearChats: '1d' });
    await t.mutation(api.prefs.set, { name: 'clearChats', value: '3d' });
    await t.mutation(api.prefs.set, { name: 'clearChats', value: '3d', ifUnset: true });
    expect(await t.query(api.prefs.get, {})).toEqual({ clearChats: '3d' });
  });

  it('the sync migration rewrites a stored 3d once and leaves a picked value', async () => {
    const t = await capyTest();
    await t.mutation(api.prefs.set, { name: 'clearChats', value: '3d' });
    expect(await t.mutation(internal.prefs.migrate, {})).toBe(true);
    expect(await t.query(api.prefs.get, {})).toEqual({ clearChats: '1w' });
    expect(await t.mutation(internal.prefs.migrate, {})).toBe(false);
    await t.mutation(api.prefs.set, { name: 'clearChats', value: 'never' });
    expect(await t.query(api.prefs.get, {})).toEqual({ clearChats: 'never' });
  });

  it('turns down unknown settings and values', async () => {
    const t = await capyTest();
    await expect(t.mutation(api.prefs.set, { name: 'clearChats', value: 'forever' })).rejects.toThrow(/Unknown setting/);
    await expect(t.mutation(api.prefs.set, { name: 'theme', value: 'dark' })).rejects.toThrow(/Unknown setting/);
  });
});
