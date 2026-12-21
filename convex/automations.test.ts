/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';
import { sealedBefore } from './sealed.fixture';
import type { RawAutomation, RawRun } from './automations';

const modules = import.meta.glob('./**/*.ts');

afterEach(() => vi.unstubAllGlobals());

const raw = (id: string, x: Partial<RawAutomation> = {}): RawAutomation => ({
  id, name: id, description: null, triggers: [{ type: 'schedule', cron: '0 8 * * 1', timezone: 'America/New_York' }, { type: 'on_demand' }], singleJamId: null, enabled: true, deleted: false,
  disabledReason: null, runAsKind: 'human', runAsId: 'user_me', runCount: 0, lastTriggeredAt: null, nextRunAt: '2026-12-21T14:00:00.000Z', ...x,
});
const run = (x: Partial<RawRun> = {}): RawRun => ({ id: 'run_1', automationId: 'a', status: 'completed', jamId: 'jam_1', failure: null, startedAt: '2026-12-14T14:00:00.000Z', completedAt: '2026-12-14T14:05:00.000Z', createdAt: '2026-12-14T14:00:00.000Z', ...x });

async function connected(me?: string) {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    await ctx.db.insert('agentConnections', { kind: 'capy', label: 'Capy', secret: await sealedBefore('capy-test'), status: 'active', createdAt: 0, updatedAt: 0 });
    if (me) await ctx.db.insert('capyIssueMeta', { me, states: [], at: 0 });
  });
  return t;
}

type Call = { url: string; method: string; body?: string };
function capy(routes: (c: Call) => unknown): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const c = { url: String(url), method: init.method ?? 'GET', ...(typeof init.body === 'string' ? { body: init.body } : {}) };
    calls.push(c);
    const out = routes(c);
    return out instanceof Response ? out : new Response(JSON.stringify(out), { status: 200 });
  }));
  return calls;
}

describe('automations', () => {
  it('lists the automations that run as you, with schedules, next run and the newest run, across pages', async () => {
    const t = await connected('user_me');
    const calls = capy(({ url }) => {
      if (url.includes('/runs')) return { items: url.includes('/automations/mine/') ? [run({ status: 'failed', failure: 'Model refused' })] : [] };
      if (url.includes('cursor=')) return { items: [raw('later', { triggers: [{ type: 'incoming_webhook' }, { type: 'github' }], runCount: 2 })], cursor: null };
      return { items: [raw('mine', { lastTriggeredAt: '2026-12-14T14:00:00.000Z', runCount: 4, singleJamId: 'jam_standing' }), raw('theirs', { runAsId: 'user_other' }), raw('service', { runAsKind: 'service', runAsId: 'svc_1' }), raw('gone', { deleted: true }), raw('off', { enabled: false, disabledReason: 'run_as_unavailable' })], cursor: '1:next' };
    });
    const list = await t.action(api.automations.list, {});
    expect(list.mine).toBe(true);
    expect(list.items.map((a) => a.id)).toEqual(['mine', 'off', 'later']);
    expect(list.items[0]).toEqual({ id: 'mine', name: 'mine', enabled: true, schedules: [{ cron: '0 8 * * 1', timezone: 'America/New_York' }], triggers: ['demand'], nextRunAt: Date.parse('2026-12-21T14:00:00.000Z'), lastRun: { status: 'failed', at: Date.parse('2026-12-14T14:05:00.000Z'), failure: 'Model refused', threadId: 'jam_1' }, runCount: 4, threadId: 'jam_standing' });
    expect(list.items[1]).toMatchObject({ enabled: false, disabledReason: 'run_as_unavailable' });
    expect(list.items[1]!.nextRunAt).toBeUndefined();
    expect(list.items[2]).toMatchObject({ schedules: [], triggers: ['webhook', 'github'] });
    expect(list.items[2]!.lastRun).toBeUndefined();
    expect(calls.filter((c) => c.url.includes('/runs')).map((c) => c.url.replace(/^.*\/automations\//, ''))).toEqual(['mine/runs?limit=1', 'later/runs?limit=1']);
    expect(calls[1]!.url).toContain('cursor=1%3Anext');
  });

  it('lists every automation the key sees until yoji knows your Capy user', async () => {
    const t = await connected();
    capy(({ url }) => (url.includes('/runs') ? { items: [] } : { items: [raw('a'), raw('b', { runAsId: 'user_other' })], cursor: null }));
    const list = await t.action(api.automations.list, {});
    expect(list).toMatchObject({ mine: false });
    expect(list.items.map((a) => a.id)).toEqual(['a', 'b']);
  });

  it('turns one on or off with Capy and answers it as Capy has it now', async () => {
    const t = await connected('user_me');
    const calls = capy(({ url }) => (url.includes('/runs') ? { items: [run()] } : raw('a', { enabled: !url.endsWith('/disable') })));
    expect(await t.action(api.automations.setEnabled, { id: 'a', enabled: false })).toMatchObject({ id: 'a', enabled: false, lastRun: { status: 'completed' } });
    expect(calls[0]).toMatchObject({ method: 'POST' });
    expect(calls[0]!.url).toMatch(/\/automations\/a\/disable$/);
    expect(await t.action(api.automations.setEnabled, { id: 'a', enabled: true })).toMatchObject({ enabled: true });
    expect(calls[2]!.url).toMatch(/\/automations\/a\/enable$/);
  });

  it('runs one now with the request id, and passes Capy’s refusal on', async () => {
    const t = await connected('user_me');
    const calls = capy(({ url }) => (url.includes('/nope/') ? new Response(JSON.stringify({ _tag: 'capy/AutomationNotFound' }), { status: 404 }) : run({ status: 'queued', completedAt: null, startedAt: null, jamId: null })));
    expect(await t.action(api.automations.run, { id: 'a', requestId: 'yoji-1' })).toEqual({ status: 'queued', at: Date.parse('2026-12-14T14:00:00.000Z') });
    expect(calls[0]).toMatchObject({ method: 'POST', body: JSON.stringify({ requestId: 'yoji-1' }) });
    expect(calls[0]!.url).toMatch(/\/automations\/a\/trigger$/);
    await expect(t.action(api.automations.run, { id: 'nope', requestId: 'yoji-2' })).rejects.toThrow(/Capy 404: capy\/AutomationNotFound/);
    await expect(t.action(api.automations.run, { id: '../x', requestId: 'yoji-3' })).rejects.toThrow(/Unknown automation/);
    await expect(t.action(api.automations.setEnabled, { id: 'a b', enabled: true })).rejects.toThrow(/Unknown automation/);
  });

  it('says Capy isn’t connected when there’s no key', async () => {
    const t = convexTest(schema, modules);
    await expect(t.action(api.automations.list, {})).rejects.toThrow(/Capy isn’t connected/);
  });
});
