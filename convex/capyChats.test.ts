/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';
import { sealedBefore } from './sealed.fixture';

const modules = import.meta.glob('./**/*.ts');
const at = (m: number) => `2026-11-18T13:${String(m).padStart(2, '0')}:00Z`;

async function capyTest() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => ctx.db.insert('agentConnections', { kind: 'capy', label: 'Capy', secret: await sealedBefore('capy-test'), status: 'active', createdAt: 0, updatedAt: 0 }));
  return t;
}

type Call = { method: string; path: string; body: Record<string, unknown> | null };

/** Capy's API as the new agents panel uses it; `crew` answers the crew move (409 refuses it). */
function capy(opts: { crew?: number; thread?: Record<string, unknown>; items?: object[]; projects?: object[] } = {}) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const path = url.pathname.replace('/api/v1', ''), method = init?.method ?? 'GET';
    calls.push({ method, path, body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null });
    const thread = { id: 'jam_chat', title: 'Cut the launch reel', status: 'working', archived: false, needsYou: false, hasUnreads: false, lastActivityAt: at(5), createdAt: at(5), ...opts.thread };
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (path === '/projects') return json({ items: opts.projects ?? [{ id: 'prj_1', name: 'Studio' }] });
    if (path === '/threads' && method === 'POST') return json(thread);
    if (path === '/threads/jam_chat') return json(thread);
    if (path === '/threads/jam_chat/messages') return json({ items: opts.items ?? [] });
    if (path === '/captains' && method === 'POST') return json({ id: 'cap_new' });
    if (path === '/captains/cap_new/crew') return opts.crew === 409 ? json({ _tag: 'capy/CrewRefused' }, 409) : json(thread);
    if (path === '/captains/jam_chat' || path === '/captains/jam_chat/digest' || path === '/captains/jam_chat/crew') return json({ _tag: 'capy/ThreadNotFound' }, 404);
    return new Response('', { status: 404 });
  }));
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

const opus = { modelId: 'anthropic/claude-opus-5-5', reasoningMode: 'high' as const };

describe('Capy chats (new agents panel)', () => {
  it('starts a chat as a plain Capy thread in the first project, on the picked model, and lists it', async () => {
    const t = await capyTest();
    const calls = capy();
    expect(await t.action(api.capyChats.start, { requestId: 'yoji-1', text: '  Cut a 6s loop from the launch film ', model: opus })).toEqual({ id: 'jam_chat' });
    expect(calls.find((c) => c.method === 'POST' && c.path === '/threads')!.body).toEqual({ requestId: 'yoji-1', projectId: 'prj_1', message: 'Cut a 6s loop from the launch film', model: opus });
    expect(await t.query(api.capyChats.list, {})).toMatchObject([{ id: 'jam_chat', title: 'Cut the launch reel', status: 'working', line: 'Cut a 6s loop from the launch film' }]);
  });

  it('keeps the model a chat started on as its own pick, so its next message stays on it', async () => {
    const t = await capyTest();
    capy();
    await t.action(api.capyChats.start, { requestId: 'yoji-3', text: 'Cut a loop', model: opus });
    expect((await t.query(api.capyModels.defaults, {})).chats).toEqual({ jam_chat: opus });
  });

  it('keeps no pick for a chat started without one', async () => {
    const t = await capyTest();
    capy();
    await t.action(api.capyChats.start, { requestId: 'yoji-4', text: 'hi' });
    expect((await t.query(api.capyModels.defaults, {})).chats).toBeUndefined();
  });

  it('uses the project picked in Settings', async () => {
    const t = await capyTest();
    const calls = capy();
    await t.mutation(api.capyModels.setProject, { projectId: 'prj_9' });
    await t.action(api.capyChats.start, { requestId: 'yoji-2', text: 'hi' });
    expect(calls.some((c) => c.path === '/projects')).toBe(false);
    expect(calls.find((c) => c.path === '/threads')!.body).toEqual({ requestId: 'yoji-2', projectId: 'prj_9', message: 'hi' });
  });

  it('starts the first chat with no project when the Capy account has none yet, instead of refusing it', async () => {
    const t = await capyTest();
    const calls = capy({ projects: [] });
    expect(await t.action(api.capyChats.start, { requestId: 'yoji-10', text: 'Plan the launch' })).toEqual({ id: 'jam_chat' });
    expect(calls.find((c) => c.method === 'POST' && c.path === '/threads')!.body).toEqual({ requestId: 'yoji-10', message: 'Plan the launch' });
    expect(await t.query(api.capyChats.list, {})).toMatchObject([{ id: 'jam_chat', line: 'Plan the launch' }]);
  });

  it('refreshes status from Capy and the newest message as the line once the chat moved on', async () => {
    const t = await capyTest();
    capy();
    await t.action(api.capyChats.start, { requestId: 'yoji-3', text: 'hi' });
    capy({ thread: { status: 'idle', lastActivityAt: at(9) }, items: [{ id: 'A', source: 'assistant', text: 'Here are\n three cuts.', createdAt: at(9) }, { id: 'U', source: 'user', text: 'hi', createdAt: at(5) }] });
    await t.action(api.capyChats.refresh, {});
    expect(await t.query(api.capyChats.list, {})).toMatchObject([{ status: 'idle', line: 'Here are three cuts.' }]);
  });

  it('lists a chat whose newest message is Markdown, or a row saved before, as one line of plain text', async () => {
    const t = await capyTest();
    capy();
    await t.action(api.capyChats.start, { requestId: 'yoji-11', text: 'hi' });
    capy({ thread: { status: 'idle', lastActivityAt: at(9) }, items: [{ id: 'A', source: 'assistant', text: '## Cuts\n\n- **Three** cuts in [the reel](https://x.dev/r)\n- Use `2 * 3` frames', createdAt: at(9) }] });
    await t.action(api.capyChats.refresh, {});
    expect(await t.query(api.capyChats.list, {})).toMatchObject([{ line: 'Cuts Three cuts in the reel Use 2 * 3 frames' }]);
    await t.run(async (ctx) => {
      const row = (await ctx.db.query('capyChats').first())!;
      await ctx.db.patch(row._id, { line: '**Done.** The _launch_ reel is up' });
    });
    expect(await t.query(api.capyChats.list, {})).toMatchObject([{ line: 'Done. The launch reel is up' }]);
  });

  it('opens a chat in the Captain chat by reading it as a thread', async () => {
    const t = await capyTest();
    const calls = capy({ thread: { status: 'idle' }, items: [{ id: '01JCHAT00000000000000000000', source: 'assistant', text: 'Done.', createdAt: at(6) }] });
    const view = await t.action(api.capy.view, { id: 'jam_chat' });
    expect(view.captain).toMatchObject({ id: 'jam_chat', name: 'Cut the launch reel', status: 'idle', crewCount: 0 });
    expect(calls.map((c) => c.path)).toContain('/threads/jam_chat');
  });
});

describe('Make this an agent', () => {
  it('makes a Captain from the name, instructions and model, takes the chat into its crew, and keeps the model as the agent default', async () => {
    const t = await capyTest();
    const calls = capy();
    await t.action(api.capyChats.start, { requestId: 'yoji-4', text: 'hi' });
    const made = await t.action(api.capyChats.makeAgent, { requestId: 'yoji-5', name: ' Editor ', instructions: 'Cut every launch film.', model: opus, chatId: 'jam_chat' });
    expect(made).toEqual({ captainId: 'cap_new', joined: true });
    const create = calls.find((c) => c.method === 'POST' && c.path === '/captains')!.body!;
    expect(create).toMatchObject({ requestId: 'yoji-5', projectId: 'prj_1', name: 'Editor', model: opus });
    expect(create.brief).toMatch(/^Cut every launch film\.\n\n.*now in your crew/);
    expect(calls.find((c) => c.path === '/captains/cap_new/crew')!.body).toEqual({ threadId: 'jam_chat' });
    expect(await t.query(api.capyChats.list, {})).toEqual([]);
    expect((await t.query(api.capyModels.defaults, {})).agents).toEqual({ cap_new: opus });
  });

  it('makes the first agent with no project when the Capy account has none yet', async () => {
    const t = await capyTest();
    const calls = capy({ projects: [] });
    expect(await t.action(api.capyChats.makeAgent, { requestId: 'yoji-11', name: 'Planner', instructions: 'Plan each launch.' })).toEqual({ captainId: 'cap_new', joined: false });
    const create = calls.find((c) => c.method === 'POST' && c.path === '/captains')!.body!;
    expect(create).toMatchObject({ requestId: 'yoji-11', name: 'Planner' });
    expect(create).not.toHaveProperty('projectId');
  });

  it('keeps the chat a chat when Capy refuses the crew move', async () => {
    const t = await capyTest();
    capy({ crew: 409 });
    await t.action(api.capyChats.start, { requestId: 'yoji-6', text: 'hi' });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await t.action(api.capyChats.makeAgent, { requestId: 'yoji-7', name: 'Editor', instructions: 'Cut.', chatId: 'jam_chat' })).toEqual({ captainId: 'cap_new', joined: false });
    expect(await t.query(api.capyChats.list, {})).toHaveLength(1);
  });

  it('links a chat from another backend in the brief, and refuses an agent with no instructions', async () => {
    const t = await capyTest();
    const calls = capy();
    await t.action(api.capyChats.makeAgent, { requestId: 'yoji-8', name: 'Reel', instructions: 'Keep cutting.', from: { title: 'Orbit film', url: 'https://example.com/chat/1' } });
    expect(calls.find((c) => c.path === '/captains')!.body!.brief).toBe('Keep cutting.\n\nYou were made from the chat “Orbit film” (https://example.com/chat/1). Read it for what we already said.');
    expect(calls.some((c) => c.path.endsWith('/crew'))).toBe(false);
    await expect(t.action(api.capyChats.makeAgent, { requestId: 'yoji-9', name: 'Reel', instructions: ' ' })).rejects.toThrow(/Write what the Captain should do/);
  });
});
