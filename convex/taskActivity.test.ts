// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from './_generated/api';
import { runOp, runOps } from './lib';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');
const base = { status: 'todo' as const, priority: 0, tags: [], length: 30, notes: '', link: '' };
const MIN = 60_000;

async function setup() {
  vi.useFakeTimers({ now: Date.parse('2026-12-04T19:00:00Z'), toFake: ['Date'] });
  const t = convexTest(schema, modules);
  await t.mutation(api.data.init, {});
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
  const events = async (task: string) => (await t.query(api.taskActivity.list, { task })).events.map(({ at: _a, ...e }) => e);
  const make = async (title = 'Pricing FAQ', extra: Record<string, unknown> = {}) => (await t.mutation(api.tasks.create, { task: { ...base, title, ...extra } })).taskId!;
  return { t, later, events, make };
}

afterEach(() => void vi.useRealTimers());

describe('task Activity is recorded where every task write lands', () => {
  it('records the creation, then each kind of change with who made it and what it went from and to', async () => {
    const { t, later, events, make } = await setup();
    const id = await make();
    const p = await t.run((ctx) => ctx.db.insert('projects', { name: 'Website', color: 'blue', order: 9, createdAt: 1 }));
    later(10 * MIN);
    await t.mutation(api.tasks.setStatus, { ids: [id], status: 'progress' });
    await t.mutation(api.tasks.setPriority, { ids: [id], priority: 2 });
    await t.mutation(api.tasks.update, { id, patch: { owner: { id: 'U1', name: 'Mara Quinn' }, due: '2026-12-12', project: p, title: 'Pricing FAQ accordion', link: 'https://example.com/faq', tags: ['website'] } });
    await t.mutation(api.tasks.update, { id, patch: { notes: 'Match the plan cards.' } });
    expect(await events(id)).toEqual([
      { kind: 'created', actor: 'you' },
      { kind: 'status', actor: 'you', from: 'todo', to: 'progress' },
      { kind: 'priority', actor: 'you', to: '2' },
      { kind: 'owner', actor: 'you', to: 'Mara Quinn' },
      { kind: 'due', actor: 'you', to: '2026-12-12' },
      { kind: 'project', actor: 'you', from: expect.any(String), to: p },
      { kind: 'title', actor: 'you', from: 'Pricing FAQ', to: 'Pricing FAQ accordion' },
      { kind: 'link', actor: 'you', to: 'https://example.com/faq' },
      { kind: 'labels', actor: 'you', added: ['website'] },
      { kind: 'notes', actor: 'you' },
    ]);
  });

  it('folds a burst of edits into one entry, drops one that ends where it started, and keeps edits far apart separate', async () => {
    const { t, later, events, make } = await setup();
    const id = await make('P');
    later(10 * MIN);
    for (const title of ['Pr', 'Pri', 'Pricing']) await t.mutation(api.tasks.update, { id, patch: { title } });
    for (const notes of ['M', 'Ma', 'Match']) await t.mutation(api.tasks.update, { id, patch: { notes } });
    await t.mutation(api.tasks.setStatus, { ids: [id], status: 'done' });
    later(MIN);
    await t.mutation(api.tasks.setStatus, { ids: [id], status: 'todo' });
    later(10 * MIN);
    await t.mutation(api.tasks.setStatus, { ids: [id], status: 'review' });
    expect(await events(id)).toEqual([
      { kind: 'created', actor: 'you' },
      { kind: 'title', actor: 'you', from: 'P', to: 'Pricing' },
      { kind: 'notes', actor: 'you' },
      { kind: 'status', actor: 'you', from: 'todo', to: 'review' },
    ]);
  });

  it('records subtasks added, completed, reopened, renamed and removed, and labels netted out', async () => {
    const { t, later, events, make } = await setup();
    const id = await make();
    later(10 * MIN);
    const one = { text: 'Mobile spacing', done: false }, two = { text: 'Hand off to eng', done: false };
    await t.mutation(api.tasks.update, { id, patch: { checklist: [one, two], tags: ['web', 'q4'] } });
    later(10 * MIN);
    await t.mutation(api.tasks.update, { id, patch: { checklist: [{ ...one, done: true }, two], tags: ['web'] } });
    later(10 * MIN);
    await t.mutation(api.tasks.update, { id, patch: { checklist: [{ ...one, done: true }, { ...two, text: 'Hand off to design' }] } });
    later(10 * MIN);
    await t.mutation(api.tasks.update, { id, patch: { checklist: [{ ...two, text: 'Hand off to design' }, one] } });
    later(10 * MIN);
    await t.mutation(api.tasks.update, { id, patch: { checklist: [one] } });
    expect((await events(id)).slice(1)).toEqual([
      { kind: 'labels', actor: 'you', added: ['web', 'q4'] },
      { kind: 'subtaskAdded', actor: 'you', added: ['Mobile spacing', 'Hand off to eng'] },
      { kind: 'labels', actor: 'you', removed: ['q4'] },
      { kind: 'subtaskDone', actor: 'you', added: ['Mobile spacing'] },
      { kind: 'subtaskRenamed', actor: 'you', from: 'Hand off to eng', to: 'Hand off to design' },
      { kind: 'subtaskReopened', actor: 'you', added: ['Mobile spacing'] },
      { kind: 'subtaskRemoved', actor: 'you', added: ['Hand off to design'] },
    ]);
  });

  it('names yoji Agent and yoji as the actor, and leaves out what the maker does to a task just after making it', async () => {
    const { t, later, events } = await setup();
    const id = await t.run(async (ctx) => {
      const r = await runOp(ctx, { kind: 'createTask', task: { ...base, title: 'Orbit launch' } }, 'agent');
      await runOp(ctx, { kind: 'updateTask', id: r.taskId!, patch: { checklist: [{ text: 'Brief', done: false }] } }, 'agent');
      return r.taskId!;
    });
    later(10 * MIN);
    await t.run((ctx) => runOps(ctx, [{ kind: 'setStatus', ids: [id], status: 'done' }], 'yoji'));
    expect(await events(id)).toEqual([
      { kind: 'created', actor: 'agent' },
      { kind: 'status', actor: 'yoji', from: 'todo', to: 'done' },
    ]);
  });

  it('records a reschedule as a due date change, including moving a task’s own block, which writes only its session', async () => {
    const { t, later, events, make } = await setup();
    const id = await make();
    later(10 * MIN);
    await t.mutation(api.tasks.schedule, { id, day: '2026-12-10', time: 600 });
    later(10 * MIN);
    await t.mutation(api.tasks.schedule, { id, day: '2026-12-11', time: 600 });
    later(10 * MIN);
    await t.mutation(api.tasks.unschedule, { id });
    expect((await events(id)).slice(1)).toEqual([
      { kind: 'due', actor: 'you', to: '2026-12-10' },
      { kind: 'due', actor: 'you', from: '2026-12-10', to: '2026-12-11' },
      { kind: 'due', actor: 'you', from: '2026-12-11' },
    ]);
  });

  it('takes a change back off the timeline when undo puts it back soon after', async () => {
    const { t, later, events, make } = await setup();
    const id = await make();
    later(10 * MIN);
    const { undo } = await t.mutation(api.tasks.setPriority, { ids: [id], priority: 1 });
    await t.mutation(api.undo.restore, { entries: undo });
    expect(await events(id)).toEqual([{ kind: 'created', actor: 'you' }]);
  });

  it('keeps a deleted task’s Activity and comments for undo, moves them to the id it comes back under, and sweeps them otherwise', async () => {
    const { t, later, events, make } = await setup();
    const id = await make();
    await t.mutation(api.taskActivity.comment, { task: id, text: 'Ship after review' });
    later(10 * MIN);
    const { undo } = await t.mutation(api.tasks.remove, { id });
    const { remap } = await t.mutation(api.undo.restore, { entries: undo });
    const back = remap[id]!;
    expect(back).not.toBe(id);
    expect(await events(back)).toEqual([{ kind: 'created', actor: 'you' }]);
    expect((await t.query(api.taskActivity.list, { task: back })).comments.map((c) => c.text)).toEqual(['Ship after review']);
    const gone = await make('Throwaway');
    await t.mutation(api.taskActivity.comment, { task: gone, text: 'Never mind' });
    await t.mutation(api.tasks.remove, { id: gone });
    await t.mutation(internal.taskActivity.sweep, { task: gone });
    await t.mutation(internal.taskActivity.sweep, { task: back });
    expect(await t.query(api.taskActivity.list, { task: gone })).toEqual({ events: [], comments: [] });
    expect((await t.query(api.taskActivity.list, { task: back })).comments).toHaveLength(1);
  });
});

describe('task comments', () => {
  it('posts, edits and deletes a comment with its files, and refuses an empty one or a file that never uploaded', async () => {
    const { t, later, make } = await setup();
    const id = await make();
    const png = await t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })));
    later(MIN);
    const c = await t.mutation(api.taskActivity.comment, { task: id, text: '  Looks right  ', files: [{ storageId: png, name: 'cards.png' }] });
    let list = await t.query(api.taskActivity.list, { task: id });
    expect(list.comments).toEqual([{ id: c, at: expect.any(Number), text: 'Looks right', files: [{ name: 'cards.png', type: 'image/png', bytes: 4, url: expect.any(String) }] }]);
    later(MIN);
    await t.mutation(api.taskActivity.editComment, { id: c, text: 'Looks right to me' });
    list = await t.query(api.taskActivity.list, { task: id });
    expect(list.comments[0]).toMatchObject({ text: 'Looks right to me', editedAt: expect.any(Number) });
    await expect(t.mutation(api.taskActivity.comment, { task: id, text: '   ' })).rejects.toThrow(/Write a comment/);
    const gone = await t.run(async (ctx) => {
      const s = await ctx.storage.store(new Blob(['x'], { type: 'image/png' }));
      await ctx.storage.delete(s);
      return s;
    });
    await expect(t.mutation(api.taskActivity.comment, { task: id, text: 'see', files: [{ storageId: gone, name: 'lost.png' }] })).rejects.toThrow(/didn’t upload/);
    await t.mutation(api.taskActivity.removeComment, { id: c });
    expect((await t.query(api.taskActivity.list, { task: id })).comments).toEqual([]);
    expect(await t.run((ctx) => ctx.db.system.get(png))).toBeNull();
  });

  it('threads replies under the first comment, one level deep, and deletes a thread with its first comment', async () => {
    const { t, later, make } = await setup();
    const id = await make(), other = await make('Other');
    const root = await t.mutation(api.taskActivity.comment, { task: id, text: 'First item open on mobile?' });
    later(MIN);
    const reply = await t.mutation(api.taskActivity.comment, { task: id, text: 'Yes, open', parent: root });
    later(MIN);
    await t.mutation(api.taskActivity.comment, { task: id, text: 'Done', parent: reply });
    const list = await t.query(api.taskActivity.list, { task: id });
    expect(list.comments.map((c) => [c.text, c.parent ?? null])).toEqual([['First item open on mobile?', null], ['Yes, open', root], ['Done', root]]);
    await expect(t.mutation(api.taskActivity.comment, { task: other, text: 'Wrong place', parent: root })).rejects.toThrow(/another task/);
    await expect(t.mutation(api.taskActivity.editComment, { id: root, text: ' ' })).rejects.toThrow(/Delete it instead/);
    await t.mutation(api.taskActivity.removeComment, { id: reply });
    expect((await t.query(api.taskActivity.list, { task: id })).comments).toHaveLength(2);
    await t.mutation(api.taskActivity.removeComment, { id: root });
    expect((await t.query(api.taskActivity.list, { task: id })).comments).toEqual([]);
  });
});
