// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, expect, it } from 'vitest';
import { api, internal } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');
const base = { status: 'todo' as const, priority: 0, tags: [], length: 60, notes: '', link: '' };

const tasks = async (t: ReturnType<typeof convexTest>) => (await t.query(api.data.snapshot, {})).tasks.sort((a, b) => a.num - b.num);

describe('subtasks as tasks', () => {
  it('numbers a new task\'s subtasks after it, under it, in its project', async () => {
    const t = convexTest(schema, modules);
    const project = await t.run((ctx) => ctx.db.insert('projects', { name: 'Orbit', color: 'red', order: 1, createdAt: 1 }));
    const { taskId } = await t.mutation(api.tasks.create, { task: { ...base, title: 'Launch', project, subtasks: [{ title: 'Brief' }, { title: 'Teaser', day: '2026-12-14' }] } });
    await t.mutation(api.tasks.create, { task: { ...base, title: 'Recap', parent: taskId } });
    await t.mutation(api.tasks.create, { task: { ...base, title: 'Next' } });
    expect((await tasks(t)).map((x) => [x.num, x.title, x.parent ?? null, x.project ?? null, x.day ?? null])).toEqual([
      [1, 'Launch', null, project, null],
      [2, 'Brief', taskId, project, null],
      [3, 'Teaser', taskId, project, '2026-12-14'],
      [4, 'Recap', taskId, project, null],
      [5, 'Next', null, project, null],
    ]);
    const kids = (await tasks(t)).filter((x) => x.parent === taskId);
    expect(kids.map((x) => x.rank)).toEqual([...kids.map((x) => x.rank)].sort((a, b) => a! - b!));
    await expect(t.mutation(api.tasks.create, { task: { ...base, title: 'Deeper', parent: kids[0]._id } })).rejects.toThrow(/no subtasks of its own/);
  });

  it('deletes a task with its subtasks, and undo brings them all back under it', async () => {
    const t = convexTest(schema, modules);
    const { taskId } = await t.mutation(api.tasks.create, { task: { ...base, title: 'Launch', subtasks: [{ title: 'Brief' }, { title: 'Teaser', status: 'done' }] } });
    const gone = await t.mutation(api.tasks.remove, { id: taskId! });
    expect(await tasks(t)).toEqual([]);
    const { remap } = await t.mutation(api.undo.restore, { entries: gone.undo });
    const back = await tasks(t);
    expect(back.map((x) => [x.num, x.title, x.status, x.parent ?? null])).toEqual([
      [1, 'Launch', 'todo', null],
      [2, 'Brief', 'todo', remap[taskId!]],
      [3, 'Teaser', 'done', remap[taskId!]],
    ]);
  });

  it('shows a subtask\'s changes on its task\'s Activity', async () => {
    const t = convexTest(schema, modules);
    const taskId = await t.run((ctx) => ctx.db.insert('tasks', { ...base, num: 1, title: 'Launch', checklist: [], createdAt: 1, updatedAt: 1 }));
    const { taskId: kid } = await t.mutation(api.tasks.create, { task: { ...base, title: 'Brief', parent: taskId } });
    await t.mutation(api.tasks.setStatus, { ids: [kid!], status: 'done' });
    await t.mutation(api.tasks.remove, { id: kid! });
    const kinds = (await t.query(api.taskActivity.list, { task: taskId! })).events.map((e) => [e.kind, e.added?.[0] ?? null]);
    expect(kinds).toEqual(expect.arrayContaining([['subtaskAdded', 'Brief'], ['subtaskDone', 'Brief'], ['subtaskRemoved', 'Brief']]));
  });
});

describe('subtask migration', () => {
  async function seeded() {
    const t = convexTest(schema, modules);
    const owner = { id: 'U1', name: 'Theo Park' };
    await t.run(async (ctx) => {
      const project = await ctx.db.insert('projects', { name: 'Orbit', color: 'red', order: 1, createdAt: 1 });
      const at = { notes: '', priority: 0, tags: [], length: 60, link: '', createdAt: 1, updatedAt: 1 };
      await ctx.db.insert('tasks', { ...at, num: 1, title: 'Launch', status: 'todo', project, checklist: [{ text: 'Brief', done: true }, { text: 'Teaser', done: false, date: '2026-12-14', owner }, { text: 'Cut', done: false, status: 'blocked' }] });
      await ctx.db.insert('tasks', { ...at, num: 2, title: 'Plain', status: 'todo', checklist: [] });
      await ctx.db.insert('tasks', { ...at, num: 3, title: 'Recap', status: 'done', checklist: [{ text: 'Post', done: true }] });
      await ctx.db.insert('counters', { name: 'tasks', value: 3 });
    });
    return t;
  }

  it('reports what it would do on a dry run and changes nothing', async () => {
    const t = await seeded();
    const before = await tasks(t);
    const r = await t.action(internal.subtaskMigration.run, { dryRun: true });
    expect(r).toMatchObject({ dryRun: true, scanned: 3, tasks: 2, subtasks: 4, nested: 0, numbers: 'YJ-4 to YJ-7' });
    expect(r.lines).toEqual(['YJ-1 Launch: YJ-4 Brief, YJ-5 Teaser, YJ-6 Cut', 'YJ-3 Recap: YJ-7 Post']);
    expect(await tasks(t)).toEqual(before);
  });

  it('turns checklist items into subtasks once, with their status, owner, date and project', async () => {
    const t = await seeded();
    const r = await t.action(internal.subtaskMigration.run, {});
    expect(r).toMatchObject({ dryRun: false, tasks: 2, subtasks: 4, numbers: 'YJ-4 to YJ-7' });
    const all = await tasks(t), launch = all[0];
    expect(all.map((x) => [x.num, x.title, x.status, x.parent ? all.find((p) => p._id === x.parent)!.num : null, x.checklist.length])).toEqual([
      [1, 'Launch', 'todo', null, 0],
      [2, 'Plain', 'todo', null, 0],
      [3, 'Recap', 'done', null, 0],
      [4, 'Brief', 'done', 1, 0],
      [5, 'Teaser', 'todo', 1, 0],
      [6, 'Cut', 'blocked', 1, 0],
      [7, 'Post', 'done', 3, 0],
    ]);
    expect(all[4]).toMatchObject({ day: '2026-12-14', owner: { id: 'U1', name: 'Theo Park' }, project: launch.project });
    expect(all[6].project).toBe(launch.project);
    expect(await t.action(internal.subtaskMigration.run, {})).toMatchObject({ tasks: 0, subtasks: 0, numbers: null });
    expect(await t.action(internal.subtaskMigration.run, { dryRun: true })).toMatchObject({ tasks: 0, subtasks: 0, numbers: null });
    const { taskId } = await t.mutation(api.tasks.create, { task: { ...base, title: 'After' } });
    expect((await tasks(t)).find((x) => x._id === taskId)?.num).toBe(8);
  });
});
