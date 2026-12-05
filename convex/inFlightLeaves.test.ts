/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';
import { flightGroups } from '../src/shared/inFlight';
import { sealedBefore } from './sealed.fixture';

const modules = import.meta.glob('./**/*.ts');

const NOW = Date.parse('2026-12-04T19:10:00Z');
const iso = (ago: number) => new Date(NOW - ago * 60_000).toISOString();

async function capyTest() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => ctx.db.insert('agentConnections', { kind: 'capy', label: 'Capy', secret: await sealedBefore('capy-test'), status: 'active', createdAt: 0, updatedAt: 0 }));
  return t;
}

type Thread = { id: string; title: string; status: string; archived: boolean; needsYou: boolean; lastActivityAt: string; queuedAt?: string | null };
type Issue = { id: string; code: string; title: string; state: { id: string; name: string; type: string }; updatedAt: string; assignees: { kind: string; id: string; code: null }[]; prs: string[] };

const thread = (id: string, status: string, ago: number, archived = false): Thread => ({ id, title: `${id} title`, status, archived, needsYou: false, lastActivityAt: iso(ago) });
const issue = (code: string, threads: string[], prs: string[] = [], state = 'In progress'): Issue => ({ id: `is_${code}`, code, title: `${code} title`, state: { id: `st_${state}`, name: state, type: 'open' }, updatedAt: iso(30), assignees: threads.map((id) => ({ kind: 'thread', id, code: null })), prs });

/**
 * A fake Capy for one Captain (cap1, Halcyon): its crew (null when the crew can't be read), the open issues
 * assigned to it, each with its pull requests, and every thread by id (GET /threads/{id}; absent fails).
 */
function fakeCapy(world: { crew: Thread[] | null; issues: Issue[]; threads?: Record<string, Thread> }) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const p = url.pathname.replace('/api/v1', '');
    calls.push(p);
    const who = url.searchParams.getAll('assignee');
    const code = /^\/issues\/([A-Z0-9-]+)$/.exec(p)?.[1];
    const th = /^\/threads\/(\w+)$/.exec(p)?.[1];
    const i = code ? world.issues.find((x) => x.code === code) : undefined;
    const t = th ? (world.threads?.[th] ?? world.crew?.find((x) => x.id === th)) : undefined;
    const body = p === '/captains' ? { items: [{ id: 'cap1', name: 'Halcyon', authorId: 'u', status: 'waiting', archived: false, member: true, needsYou: false, crewNeedsYou: 0, crewCount: 3, hasUnreads: false, lastActivityAt: iso(0) }] }
      : p === '/captains/cap1/crew' ? (world.crew ? { items: world.crew } : null)
      : p === '/issues' && who.length && !who.includes('me') ? { items: world.issues.filter((x) => x.assignees.some((a) => who.includes(a.id))), cursor: null }
      : p === '/issues' ? { items: [], cursor: null }
      : i ? { ...i, description: '', threads: [], pullRequests: i.prs.map((state, n) => ({ repoFullName: 'acme/orbit', number: 850 + n, state })) }
      : t ? t
      : p.endsWith('/messages') ? { items: [] }
      : p.endsWith('/subagents') ? { items: [], cursor: null }
      : null;
    return new Response(body ? JSON.stringify(body) : '', { status: body ? 200 : 500 });
  }));
  return calls;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** What both apps draw for the Captain: the panel's rows from capy:flight (phone) and agents:flight (Mac), which must agree. */
async function rows(t: Awaited<ReturnType<typeof capyTest>>, now = NOW) {
  const [captains, phone, mac, crew] = await Promise.all([t.query(api.capy.captains, {}), t.query(api.capy.flight, {}), t.query(api.agents.flight, {}), t.query(api.capy.crewIssues, {})]);
  const draw = (threads: typeof phone) => flightGroups(captains, threads, [], now, [], null, crew).flatMap((g) => g.rows.map((r) => r.issue?.code ?? r.key));
  expect(draw(mac)).toEqual(draw(phone));
  return draw(phone);
}

async function refresh(t: Awaited<ReturnType<typeof capyTest>>) {
  await t.action(api.capy.refreshFlight, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

describe('In flight lets finished work go on its own', () => {
  it('drops a thread once Capy archives it, whether its crew lists it archived or not at all', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const t = await capyTest();
    const world = { crew: [thread('th_ship', 'waiting', 5), thread('th_docs', 'working', 1)] as Thread[] | null, issues: [] };
    fakeCapy(world);
    await refresh(t);
    expect((await rows(t)).sort()).toEqual(['th_docs', 'th_ship']);

    world.crew = [{ ...thread('th_ship', 'archived', 5, true) }, thread('th_docs', 'working', 1)];
    await refresh(t);
    expect(await rows(t)).toEqual(['th_docs']);

    world.crew = [];
    await refresh(t);
    expect(await rows(t)).toEqual([]);
  });

  it('drops a thread that finished without being archived: idle with its report delivered, or failed', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const t = await capyTest();
    const world = { crew: [thread('th_done', 'working', 1), thread('th_fail', 'waiting', 3), thread('th_live', 'working', 0)] as Thread[] | null, issues: [] };
    fakeCapy(world);
    await refresh(t);
    expect((await rows(t)).sort()).toEqual(['th_done', 'th_fail', 'th_live']);

    world.crew = [thread('th_done', 'idle', 0), thread('th_fail', 'failed', 0), thread('th_live', 'working', 0)];
    await refresh(t);
    expect(await rows(t)).toEqual(['th_live']);
  });

  it('checks each stored thread on its own when its Captain’s crew can’t be read, so an archived or finished one still leaves', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const t = await capyTest();
    const world = { crew: [thread('th_arch', 'waiting', 5), thread('th_idle', 'working', 2), thread('th_live', 'working', 1)] as Thread[] | null, issues: [] as Issue[], threads: {} as Record<string, Thread> };
    fakeCapy(world);
    await refresh(t);
    expect((await rows(t)).sort()).toEqual(['th_arch', 'th_idle', 'th_live']);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    world.crew = null;
    world.threads = { th_arch: thread('th_arch', 'archived', 4, true), th_idle: thread('th_idle', 'idle', 0), th_live: thread('th_live', 'working', 0) };
    await refresh(t);
    expect(await rows(t)).toEqual(['th_live']);
    expect(warn.mock.calls.map((c) => String(c[0])).filter((m) => m.startsWith('yoji in flight')).sort()).toEqual([
      "yoji in flight: crew of cap1 couldn't be read; th_arch is archived in Capy, so its row leaves",
      "yoji in flight: crew of cap1 couldn't be read; th_idle is idle in Capy, so its row leaves",
    ]);

    world.threads = {};
    await refresh(t);
    expect(await rows(t)).toEqual(['th_live']);
  });

  it('drops an issue once its pull request merged, even while the rollout thread it was handed to works, and keeps the thread out after the issue closes until it acts again', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const t = await capyTest();
    const p0 = issue('ORB-41', ['th_rollout'], ['open']);
    const world = { crew: [thread('th_rollout', 'working', 0)] as Thread[] | null, issues: [p0] };
    fakeCapy(world);
    await refresh(t);
    expect(await rows(t)).toEqual(['ORB-41']);

    p0.prs = ['merged'];
    vi.setSystemTime(NOW + 3 * 60_000);
    await refresh(t);
    expect(await rows(t, NOW + 3 * 60_000)).toEqual(['th_rollout']);

    world.crew = [thread('th_rollout', 'waiting', -3)];
    await refresh(t);
    expect(await rows(t, NOW + 3 * 60_000)).toEqual([]);

    world.issues = [];
    vi.setSystemTime(NOW + 6 * 60_000);
    await refresh(t);
    expect(await rows(t, NOW + 6 * 60_000)).toEqual([]);

    world.crew = [thread('th_rollout', 'waiting', -5)];
    await refresh(t);
    expect(await rows(t, NOW + 6 * 60_000)).toEqual(['th_rollout']);
  });

  it('reads a merged pull request for an issue a live thread is on within TRUTH_FRESH, not at the next 10-minute check', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const t = await capyTest();
    const p0 = issue('ORB-1', ['th_w'], ['open']);
    const calls = fakeCapy({ crew: [thread('th_w', 'waiting', 1)], issues: [p0] });
    await refresh(t);
    expect(await rows(t)).toEqual(['ORB-1']);
    p0.prs = ['merged'];
    calls.length = 0;
    vi.setSystemTime(NOW + 60_000);
    await refresh(t);
    expect(calls.filter((c) => c === '/issues/ORB-1')).toEqual([]);
    expect(await rows(t, NOW + 60_000)).toEqual(['ORB-1']);
    vi.setSystemTime(NOW + 2 * 60_000 + 1);
    await refresh(t);
    expect(calls.filter((c) => c === '/issues/ORB-1')).toEqual(['/issues/ORB-1']);
    expect(await rows(t, NOW + 2 * 60_000 + 1)).toEqual([]);
  });
});
