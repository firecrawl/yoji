/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';
import { flightGroups } from '../src/shared/inFlight';
import { sealedBefore } from './sealed.fixture';

const modules = import.meta.glob('./**/*.ts');

/** A deployment with Capy connected in Settings → Agents, under the key the fake Capy here expects. */
async function capyTest() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => ctx.db.insert('agentConnections', { kind: 'capy', label: 'Capy', secret: await sealedBefore('capy-test'), status: 'active', createdAt: 0, updatedAt: 0 }));
  return t;
}

const NOW = Date.parse('2026-12-03T18:00:00Z');
const iso = (ago: number) => new Date(NOW - ago * 60_000).toISOString();
const cap = { id: 'cap1', name: 'Juniper', authorId: 'u', status: 'working', archived: false, member: true, needsYou: false, crewNeedsYou: 0, crewCount: 2, hasUnreads: false, lastActivityAt: iso(1) };
const crewThread = (id: string, title: string, status: string, ago: number) => ({ id, title, status, archived: false, needsYou: false, lastActivityAt: iso(ago) });
const subagent = (n: number, title: string, status: string) => ({ id: `sa_${n}`, threadId: 'th_badges', parentId: 'th_badges', subagentPath: String(n), taskPath: String(n), projectId: null, title, status, archived: false, createdAt: iso(30 - n), updatedAt: iso(1), lastActivityAt: iso(1) });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('in flight: subtasks', () => {
  it('reads a thread’s subagents as its subtasks with their briefs, rereads only while one moves or the thread acts, and drops them with the thread', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const t = await capyTest();
    let crew = [crewThread('th_badges', 'Badges v2', 'working', 1), crewThread('th_cut', '15s social cut', 'waiting', 3)];
    let subagents = [subagent(1, 'Kindling', 'done'), subagent(2, 'Spark', 'working'), subagent(3, 'Seeker', 'failed'), subagent(4, 'Wildfire', 'idle'), { ...subagent(5, 'Old', 'done'), archived: true }, { ...subagent(6, 'Nested', 'working'), subagentPath: '2.1' }];
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const p = url.pathname.replace('/api/v1', '');
      calls.push(p + url.search);
      const body = p === '/captains' ? { items: [cap] }
        : p === '/captains/cap1/crew' ? { items: crew }
        : p === '/issues' ? { items: [], cursor: null }
        : p === '/threads/th_badges/subagents' ? { items: subagents, cursor: null }
        : p === '/threads/th_cut/subagents' ? { items: [], cursor: null }
        : p.startsWith('/subagents/') ? { items: [{ id: '01A', source: 'user', text: `Make the ${p.split('/')[2]} badge in the v2 style. Keep the ring.`, createdAt: iso(20) }] }
        : p.endsWith('/messages') ? { items: [{ id: '01A', source: 'user', text: 'Build the badges.', createdAt: iso(40) }] }
        : null;
      return new Response(body ? JSON.stringify(body) : '', { status: body ? 200 : 500 });
    }));
    const subtaskReads = () => [...new Set(calls.filter((c) => c.endsWith('/subagents?limit=100')))].sort();
    const refresh = async () => {
      calls.length = 0;
      await t.action(api.capy.refreshFlight, {});
      await t.action(api.capy.refreshSubtasks, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
    };

    expect((await t.query(api.capy.flight, {})).every((r) => r.subtasks === undefined)).toBe(true);
    await refresh();
    expect(subtaskReads()).toEqual(['/threads/th_badges/subagents?limit=100', '/threads/th_cut/subagents?limit=100']);
    const rows = await t.query(api.capy.flight, {});
    const badges = rows.find((r) => r.id === 'th_badges')!;
    expect(badges.subtasks!.map((s) => [s.title, s.status])).toEqual([['Kindling', 'done'], ['Spark', 'running'], ['Seeker', 'failed'], ['Wildfire', 'queued']]);
    expect(badges.subtasks![1]).toEqual({ id: 'sa_2', title: 'Spark', status: 'running', at: NOW - 28 * 60_000, summary: 'Make the sa_2 badge in the v2 style.' });
    expect(rows.find((r) => r.id === 'th_cut')!.subtasks).toEqual([]);
    expect(calls.filter((c) => c.startsWith('/subagents/')).sort()).toEqual(['sa_1', 'sa_2', 'sa_3', 'sa_4'].map((id) => `/subagents/${id}/messages?after=00000000000000000000000000&limit=10`));
    expect((await t.query(api.agents.flight, {})).find((r) => r.id === 'th_badges')!.subtasks).toEqual(badges.subtasks);
    const groups = flightGroups(await t.query(api.capy.captains, {}), await t.query(api.agents.flight, {}), [], NOW);
    expect(groups[0]!.rows.map((r) => [r.title, r.subtasks?.length ?? 0])).toEqual([['Badges v2', 4], ['15s social cut', 0]]);

    await refresh();
    expect(subtaskReads()).toEqual(['/threads/th_badges/subagents?limit=100']);
    expect(calls.filter((c) => c.startsWith('/subagents/'))).toEqual([]);

    subagents = subagents.map((s) => ({ ...s, status: s.status === 'failed' ? 'failed' : 'done' }));
    await refresh();
    expect((await t.query(api.capy.flight, {})).find((r) => r.id === 'th_badges')!.subtasks!.map((s) => s.status)).toEqual(['done', 'done', 'failed', 'done']);
    await refresh();
    expect(subtaskReads()).toEqual([]);
    crew = [{ ...crew[0]!, lastActivityAt: iso(0) }, crew[1]!];
    await refresh();
    expect(subtaskReads()).toEqual(['/threads/th_badges/subagents?limit=100']);
    await refresh();
    expect(subtaskReads()).toEqual([]);

    crew = [crew[1]!];
    await refresh();
    expect(await t.run(async (ctx) => (await ctx.db.query('crewSubtasks').collect()).map((r) => r.thread))).toEqual(['th_cut']);
  });
});
