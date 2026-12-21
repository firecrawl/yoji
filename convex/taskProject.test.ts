// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, expect, it } from 'vitest';
import { api, internal } from './_generated/api';
import schema from './schema';
import { sealedBefore } from './sealed.fixture';

const modules = import.meta.glob('./**/*.ts');
const base = { status: 'todo' as const, priority: 0, tags: [], length: 60, notes: '', link: '' };
const COLOR = 'oklch(70% .14 240)';

async function setup(names: string[] = ['Home', 'Firecrawl']) {
  const t = convexTest(schema, modules);
  await t.mutation(api.data.init, {});
  const ids: Record<string, string> = {};
  for (const name of names) ids[name] = (await t.mutation(api.projects.create, { name, color: COLOR })).id;
  const snap = () => t.query(api.data.snapshot, {});
  const task = async (id: string | undefined) => (await snap()).tasks.find((x) => x._id === id)!;
  return { t, ids, snap, task };
}

describe('every task is in a project', () => {
  it('puts a new task without one in your default project', async () => {
    const { t, ids, task } = await setup();
    await t.mutation(api.prefs.set, { name: 'defaultProject', value: ids.Firecrawl! });
    const { taskId } = await t.mutation(api.tasks.create, { task: { ...base, title: 'From the Mac' } });
    expect((await task(taskId)).project).toBe(ids.Firecrawl);
  });

  it('keeps a project the task names, and replaces one that no longer exists', async () => {
    const { t, ids, task } = await setup();
    const kept = await t.mutation(api.tasks.create, { task: { ...base, title: 'In Home', project: ids.Home } });
    expect((await task(kept.taskId)).project).toBe(ids.Home);
    const gone = await t.mutation(api.tasks.create, { task: { ...base, title: 'Stale id', project: 'jn70000000000000000000000000000' } });
    expect((await task(gone.taskId)).project).toBe(ids.Home);
  });

  it('falls back to the first project without a default, or when the default was deleted', async () => {
    const { t, ids, task } = await setup();
    expect((await task((await t.mutation(api.tasks.create, { task: { ...base, title: 'A' } })).taskId)).project).toBe(ids.Home);
    await t.mutation(api.prefs.set, { name: 'defaultProject', value: ids.Firecrawl! });
    await t.mutation(api.projects.remove, { id: ids.Firecrawl! });
    expect((await task((await t.mutation(api.tasks.create, { task: { ...base, title: 'B' } })).taskId)).project).toBe(ids.Home);
  });

  it('makes a project when there is none, rather than keep a task outside one', async () => {
    const { t, snap } = await setup([]);
    await t.mutation(api.tasks.create, { task: { ...base, title: 'First task' } });
    const s = await snap();
    expect(s.projects.map((p) => p.name)).toEqual(['Tasks']);
    expect(s.tasks[0]!.project).toBe(s.projects[0]!._id);
  });

  it('files a task made from an inbox item, whichever service it came from', async () => {
    const { t, ids, task } = await setup();
    await t.mutation(api.prefs.set, { name: 'defaultProject', value: ids.Firecrawl! });
    const item = await t.run(async (ctx) => {
      const connectionId = await ctx.db.insert('connections', { provider: 'slack', accountId: 'T1:U1', label: 'Studio', status: 'active', accessToken: await sealedBefore('xoxp-fake'), createdAt: 0 } as never);
      return ctx.db.insert('inbox', { provider: 'slack', connectionId, externalId: 'C1:1.0', kind: 'mention', title: 'Ship the share image', body: '', author: 'Laura', context: '#launch', url: 'https://example.com/m', createdAt: 1, read: false, archived: false } as never);
    });
    const { taskId } = await t.mutation(api.inbox.toTask, { id: item });
    expect((await task(taskId)).project).toBe(ids.Firecrawl);
  });

  it('moves a task to your default project when an edit clears its project', async () => {
    const { t, ids, task } = await setup();
    await t.mutation(api.prefs.set, { name: 'defaultProject', value: ids.Firecrawl! });
    const { taskId } = await t.mutation(api.tasks.create, { task: { ...base, title: 'X', project: ids.Home } });
    await t.mutation(api.tasks.update, { id: taskId!, patch: { project: null } });
    expect((await task(taskId)).project).toBe(ids.Firecrawl);
  });

  it('moves a deleted project’s tasks to your default project, and refuses to delete the last one that holds tasks', async () => {
    const { t, ids, task } = await setup(['Home', 'Firecrawl', 'Writing']);
    await t.mutation(api.prefs.set, { name: 'defaultProject', value: ids.Writing! });
    const { taskId } = await t.mutation(api.tasks.create, { task: { ...base, title: 'X', project: ids.Home } });
    await t.mutation(api.projects.remove, { id: ids.Home! });
    expect((await task(taskId)).project).toBe(ids.Writing);
    await t.mutation(api.projects.remove, { id: ids.Firecrawl! });
    await expect(t.mutation(api.projects.remove, { id: ids.Writing! })).rejects.toThrow('Every task needs a project');
    expect((await task(taskId)).project).toBe(ids.Writing);
  });

  it('files a task brought back by Undo whose project is gone', async () => {
    const { t, ids, task } = await setup();
    const made = await t.mutation(api.tasks.create, { task: { ...base, title: 'X', project: ids.Firecrawl } });
    const removed = await t.mutation(api.tasks.remove, { id: made.taskId! });
    await t.run(async (ctx) => void (await ctx.db.delete(ids.Firecrawl as never)));
    await t.mutation(api.undo.restore, { entries: removed.undo });
    const back = (await t.query(api.data.snapshot, {})).tasks.find((x) => x.title === 'X')!;
    expect(back.project).toBe(ids.Home);
    expect(await task(back._id)).toBeDefined();
  });

  it('only takes a project id as the default project setting', async () => {
    const { t, ids } = await setup();
    await expect(t.mutation(api.prefs.set, { name: 'defaultProject', value: 'Firecrawl!' })).rejects.toThrow('Unknown setting');
    await t.mutation(api.prefs.set, { name: 'defaultProject', value: ids.Home! });
    expect((await t.query(api.prefs.get, {})).defaultProject).toBe(ids.Home);
  });
});

describe('the backfill', () => {
  it('moves every task without a project into your default project once, and finds nothing the second time', async () => {
    const { t, ids, snap } = await setup();
    await t.mutation(api.prefs.set, { name: 'defaultProject', value: ids.Firecrawl! });
    await t.run(async (ctx) => {
      const row = { ...base, checklist: [], createdAt: 1, updatedAt: 1 };
      await ctx.db.insert('tasks', { ...row, num: 101, title: 'Unfiled' });
      await ctx.db.insert('tasks', { ...row, num: 102, title: 'Done unfiled', status: 'done' });
      await ctx.db.insert('tasks', { ...row, num: 103, title: 'Deleted project', project: 'jn70000000000000000000000000000' });
      await ctx.db.insert('tasks', { ...row, num: 104, title: 'Filed', project: ids.Home });
    });
    expect(await t.query(internal.taskProject.unfiled, {})).toBe(3);
    expect(await t.mutation(internal.taskProject.backfill, {})).toBe(3);
    const s = await snap();
    expect(Object.fromEntries(s.tasks.map((x) => [x.num, x.project]))).toEqual({ 101: ids.Firecrawl, 102: ids.Firecrawl, 103: ids.Firecrawl, 104: ids.Home });
    expect(await t.mutation(internal.taskProject.backfill, {})).toBe(0);
    expect(await t.query(internal.taskProject.unfiled, {})).toBe(0);
  });
});

describe('Show in Home and Calendar', () => {
  it('saves the switch on the project, leaves its tasks alone, and undoes back to unset', async () => {
    const { t, ids, snap } = await setup();
    await t.mutation(api.tasks.create, { task: { ...base, title: 'Side task', project: ids.Home! } });
    const before = (await snap()).tasks;
    const r = await t.mutation(api.projects.update, { id: ids.Home!, homeAndCalendar: false });
    const s = await snap();
    expect(s.projects.find((p) => p._id === ids.Home)!.homeAndCalendar).toBe(false);
    expect(s.projects.find((p) => p._id === ids.Firecrawl)!.homeAndCalendar).toBeUndefined();
    expect(s.tasks).toEqual(before);
    await t.mutation(api.undo.restore, { entries: r.undo });
    expect((await snap()).projects.find((p) => p._id === ids.Home)!.homeAndCalendar).toBeUndefined();
    await t.mutation(api.projects.update, { id: ids.Home!, homeAndCalendar: true });
    expect((await snap()).projects.find((p) => p._id === ids.Home)!.homeAndCalendar).toBe(true);
  });
});
