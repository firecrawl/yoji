/// <reference types="vite/client" />
// A Captain whose chat holds only agent traffic, in the shape a busy Captain had: 40 messages between it and its crew
// and peers, a tool row or two after each, nothing for you since, and 3 of its 21 crew threads still in flight.
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';
import { sealedBefore } from './sealed.fixture';
import { captainsBadge, foldAgentRuns, restingLine, restWords } from '../src/shared/captains';

const modules = import.meta.glob('./**/*.ts');

async function capyTest() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => ctx.db.insert('agentConnections', { kind: 'capy', label: 'Capy', secret: await sealedBefore('capy-test'), status: 'active', createdAt: 0, updatedAt: 0 }));
  return t;
}

const at = (m: number) => new Date(Date.parse('2026-12-04T17:00:00Z') + m * 60_000).toISOString();
const ulid = (n: number) => `01M916${String(n).padStart(20, '0')}`;
const PEERS = [
  { id: 'jam_major', title: 'Juniper' },
  { id: 'jam_bramble', title: 'Bramble' },
  { id: 'jam_story', title: 'Storyboard pass' },
];

type Row = { id: string; source: string; tool?: string; text?: string; sender?: { id: string; relation: string }; createdAt: string };

/** 40 agent messages, each answered by the Captain with tool rows only: a program run and an end of turn. */
function agentTraffic(from = 0, count = 40): Row[] {
  return Array.from({ length: count }, (_, k) => {
    const i = from + k, p = PEERS[i % PEERS.length]!;
    return [
      { id: ulid(i * 3), source: 'user', text: `${p.title}: note ${i + 1} on the Orbit film.`, sender: { id: p.id, relation: 'peer' }, createdAt: at(i * 3) },
      { id: `toolu_exec${i}`, source: 'tool', tool: 'execute', text: '', createdAt: at(i * 3 + 1) },
      { id: `toolu_end${i}`, source: 'tool', tool: 'end_turn', text: `Passed note ${i + 1} to ORB-4.`, createdAt: at(i * 3 + 2) },
    ];
  }).flat();
}

const crew = Array.from({ length: 21 }, (_, i) => ({ id: `jam_crew${i}`, title: `Halcyon crew ${i}`, status: i === 0 ? 'working' : i < 3 ? 'waiting' : 'idle', archived: false, needsYou: false, lastActivityAt: at(100) }));

type World = { items: Row[]; cap?: Record<string, unknown> };

/** Capy's API for Halcyon; returns every call yoji made, with the body of each read. */
function capy(world: () => World) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const p = url.pathname.replace('/api/v1', ''), w = world();
    calls.push(`${init?.method ?? 'GET'} ${p}${init?.body ? ` ${String(init.body)}` : ''}`);
    const last = w.items.at(-1)!;
    const halcyon = { id: 'halcyon', name: 'Halcyon', authorId: 'u', status: 'waiting', archived: false, member: true, needsYou: false, ask: null, crewNeedsYou: 0, crewCount: 21, hasUnreads: true, lastActivityAt: last.createdAt, ...w.cap };
    const peer = PEERS.find((x) => p === `/threads/${x.id}`);
    const body = p === '/captains' ? { items: [halcyon] }
      : p === '/captains/halcyon' || p === '/threads/halcyon' ? halcyon
      : p === '/captains/halcyon/crew' ? { items: crew }
      : p === '/captains/halcyon/digest' ? { markdown: '' }
      : p === '/threads/halcyon/messages' ? { items: w.items, beforeCursor: null }
      : p === '/threads/halcyon/read' ? halcyon
      : peer ? { title: peer.title }
      : null;
    return new Response(body ? JSON.stringify(body) : '', { status: body ? 200 : 404 });
  }));
  return calls;
}

const halcyon = async (t: ReturnType<typeof convexTest>) => (await t.query(api.capy.captains, {})).find((c) => c.id === 'halcyon')!;
const reads = (calls: string[]) => calls.filter((c) => c.startsWith('GET /threads/halcyon/messages')).length;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a Captain with only agent traffic', () => {
  it('is not unread: agent messages and tool rows are not for you, though Capy keeps it unread', async () => {
    const t = await capyTest();
    capy(() => ({ items: agentTraffic() }));
    await t.action(api.capy.list, {});
    const c = await halcyon(t);
    expect(c).toMatchObject({ status: 'waiting', unread: false, needsYou: false });
    expect(captainsBadge([c])).toBe(0);
    expect(await t.query(api.attention.counts, {})).toMatchObject({ captains: 0, agents: 0 });
  });

  it('is unread once the Captain writes to you, and opening it clears it for good while agent traffic goes on', async () => {
    const t = await capyTest();
    let w: World = { items: agentTraffic() };
    const calls = capy(() => w);
    await t.action(api.capy.list, {});
    expect((await halcyon(t)).unread).toBe(false);
    const said: Row = { id: ulid(200), source: 'assistant', text: 'Mara, the Orbit film cut is ready to look at.', createdAt: at(200) };
    w = { items: [...w.items, said] };
    await t.action(api.capy.list, {});
    expect((await halcyon(t)).unread).toBe(true);
    await t.action(api.capy.read, { id: 'halcyon' });
    expect(calls).toContain(`PUT /threads/halcyon/read {"eventId":"${ulid(200)}"}`);
    expect((await halcyon(t)).unread).toBe(false);
    w = { items: [...w.items, ...agentTraffic(70, 40)] };
    await t.action(api.capy.list, {});
    expect((await halcyon(t)).unread).toBe(false);
    expect(await t.query(api.attention.counts, {})).toMatchObject({ captains: 0 });
  });

  it('clears on opening when the newest rows are tool rows the read marker cannot reach', async () => {
    const t = await capyTest();
    const said: Row = { id: ulid(1), source: 'assistant', text: 'Starting the film.', createdAt: at(0) };
    const w: World = { items: [said, ...agentTraffic(1, 40)] };
    capy(() => w);
    await t.action(api.capy.list, {});
    expect((await halcyon(t)).unread).toBe(true);
    await t.action(api.capy.read, { id: 'halcyon' });
    await t.action(api.capy.list, {});
    expect((await halcyon(t)).unread).toBe(false);
  });

  it('reads the transcript only when an unread Captain has moved since the last check', async () => {
    const t = await capyTest();
    let w: World = { items: agentTraffic() };
    let calls = capy(() => w);
    await t.action(api.capy.list, {});
    expect(reads(calls)).toBe(1);
    calls = capy(() => w);
    await t.action(api.capy.list, {});
    expect(reads(calls)).toBe(0);
    w = { items: agentTraffic(), cap: { hasUnreads: false, lastActivityAt: at(500) } };
    calls = capy(() => w);
    await t.action(api.capy.list, {});
    expect(reads(calls)).toBe(0);
  });

  it("keeps Capy's word when the transcript can't be read", async () => {
    const t = await capyTest();
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).pathname.replace('/api/v1', '');
      calls.push(p);
      const body = p === '/captains' ? { items: [{ id: 'halcyon', name: 'Halcyon', authorId: 'u', status: 'waiting', archived: false, member: true, needsYou: false, ask: null, crewNeedsYou: 0, crewCount: 0, hasUnreads: true, lastActivityAt: at(1) }] } : null;
      return new Response(body ? JSON.stringify(body) : '', { status: body ? 200 : 500 });
    }));
    await t.action(api.capy.list, {});
    expect(calls).toContain('/threads/halcyon/messages');
    expect((await halcyon(t)).unread).toBe(true);
  });

  it("shows the Captain's latest word, the newest agent messages and the crew it waits on, instead of one folded row", async () => {
    const t = await capyTest();
    capy(() => ({ items: agentTraffic() }));
    const view = await t.action(api.capy.view, { id: 'halcyon' });
    expect(view.messages).toHaveLength(40);
    expect(view.messages.every((m) => !!m.from)).toBe(true);
    expect(view.latest).toMatchObject({ text: 'Passed note 40 to ORB-4.', at: Date.parse(at(119)) });
    expect(view.waitingOn).toHaveLength(3);
    expect(restWords(restingLine(view.captain, view.waitingOn ?? [])!)).toMatchObject({ count: '3 threads' });
    const items = foldAgentRuns(view.messages, false);
    expect(items.map((x) => x.kind)).toEqual(['agents', 'message', 'message', 'message']);
    expect(items[0]).toMatchObject({ kind: 'agents', open: false });
    expect(items[0]!.kind === 'agents' && items[0]!.notes).toHaveLength(37);
    expect(items.slice(1).map((x) => x.kind === 'message' && x.m.text)).toEqual(['Bramble: note 38 on the Orbit film.', 'Storyboard pass: note 39 on the Orbit film.', 'Juniper: note 40 on the Orbit film.']);
  });

  it('has no latest word once the Captain has written to you, and folds its agent messages as before', async () => {
    const t = await capyTest();
    capy(() => ({ items: [{ id: ulid(0), source: 'assistant', text: 'Here is the plan.', createdAt: at(0) }, ...agentTraffic(1, 40)] }));
    const view = await t.action(api.capy.view, { id: 'halcyon' });
    expect(view.latest).toBeNull();
    expect(foldAgentRuns(view.messages, false).map((x) => x.kind)).toEqual(['message', 'agents']);
  });
});
