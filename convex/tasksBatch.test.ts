// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, expect, it } from 'vitest';
import type { Doc } from './_generated/dataModel';
import { api } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');

type T = ReturnType<typeof convexTest>;
/** Every task is in a project (convex/taskProject.ts). */
const row = { notes: '', status: 'todo' as const, priority: 0, tags: [], length: 60, link: '', checklist: [], createdAt: 1, updatedAt: 1 };

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const home = await ctx.db.insert('projects', { name: 'Home', color: 'red', order: 0, createdAt: 1 });
    const p1 = await ctx.db.insert('projects', { name: 'Launch', color: 'blue', order: 1, createdAt: 1 });
    const base = { ...row, project: home };
    const solo = await ctx.db.insert('sessions', { day: '2026-11-16', start: 600, end: 660, title: '' });
    const shared = await ctx.db.insert('sessions', { day: '2026-11-16', start: 720, end: 840, title: 'Design block' });
    const a = await ctx.db.insert('tasks', { ...base, num: 1, title: 'In a solo session', sessionId: solo });
    const b = await ctx.db.insert('tasks', { ...base, num: 2, title: 'In a named session', sessionId: shared });
    const c = await ctx.db.insert('tasks', { ...base, num: 3, title: 'On a day', day: '2026-11-17', due: '2026-11-20' });
    const d = await ctx.db.insert('tasks', { ...base, num: 4, title: 'With subtasks', checklist: [{ text: 'One', done: false }, { text: 'Two', done: false, date: '2026-11-18' }, { text: 'Three', done: false }] });
    return { solo, shared, a, b, c, d, p1 };
  });
  return { t, ...ids };
}

const state = (t: T) =>
  t.run(async (ctx) => ({
    tasks: (await ctx.db.query('tasks').collect()).map(({ _creationTime: _c, updatedAt: _u, ...rest }) => rest).sort((x, y) => x.num - y.num),
    sessions: (await ctx.db.query('sessions').collect()).map(({ _creationTime: _c, mirrorJob: _j, ...rest }) => rest),
  }));

const byNum = (tasks: Omit<Doc<'tasks'>, '_creationTime' | 'updatedAt'>[], num: number) => tasks.find((x) => x.num === num)!;

/** The documents with ids swapped for what identifies them, since undo brings a deleted task or session back under a new id. */
async function shape(t: T) {
  const { tasks, sessions } = await state(t);
  const at = (id: string | undefined) => sessions.find((s) => s._id === id);
  return {
    tasks: tasks.map(({ _id: _i, sessionId, ...x }) => ({ ...x, session: at(sessionId)?.start })),
    sessions: sessions.map(({ _id: _i, ...x }) => x).sort((x, y) => x.start - y.start),
  };
}

describe('tasks:batch, the bulk actions on picked rows', () => {
  it('moves every task to a day the way a single date change does: each leaves its session, an empty untitled one goes', async () => {
    const { t, a, b, c, solo, shared } = await setup();
    const single = convexTest(schema, modules);
    const before = await state(t);
    await t.mutation(api.tasks.batch, { ops: [a, b, c].map((id) => ({ kind: 'schedule' as const, id, day: '2026-11-27', time: null })) });
    const after = await state(t);
    for (const n of [1, 2, 3]) expect(byNum(after.tasks, n)).toMatchObject({ day: '2026-11-27' });
    for (const n of [1, 2, 3]) expect(byNum(after.tasks, n).sessionId).toBeUndefined();
    expect(after.sessions.map((s) => s._id)).toEqual([shared]);
    expect(after.sessions.some((s) => s._id === solo)).toBe(false);

    await single.run(async (ctx) => {
      for (const s of before.sessions) await ctx.db.insert('sessions', { day: s.day, start: s.start, end: s.end, title: s.title });
    });
    const singleIds = await single.run(async (ctx) => {
      const [soloS, sharedS] = await ctx.db.query('sessions').collect();
      const base = { ...row, project: await ctx.db.insert('projects', { name: 'Home', color: 'red', order: 0, createdAt: 1 }) };
      const one = await ctx.db.insert('tasks', { ...base, num: 1, title: 'x', sessionId: soloS._id });
      const two = await ctx.db.insert('tasks', { ...base, num: 2, title: 'y', sessionId: sharedS._id });
      return { one, two };
    });
    await single.mutation(api.tasks.schedule, { id: singleIds.one, day: '2026-11-27', time: null });
    await single.mutation(api.tasks.schedule, { id: singleIds.two, day: '2026-11-27', time: null });
    const s = await state(single);
    expect(s.sessions.map((x) => x.title)).toEqual(after.sessions.map((x) => x.title));
  });

  it('undoes the whole bulk date change in one restore, sessions included', async () => {
    const { t, a, b, c } = await setup();
    const before = await shape(t);
    const r = await t.mutation(api.tasks.batch, { ops: [a, b, c].map((id) => ({ kind: 'schedule' as const, id, day: '2026-11-27', time: null })) });
    await t.mutation(api.undo.restore, { entries: r.undo });
    expect(await shape(t)).toEqual(before);
  });

  it('clears dates on tasks and picked subtasks together, and undo brings them back', async () => {
    const { t, b, c, d } = await setup();
    const before = await state(t);
    const r = await t.mutation(api.tasks.batch, {
      ops: [
        { kind: 'unschedule', id: b },
        { kind: 'unschedule', id: c },
        { kind: 'updateTask', id: c, patch: { due: null } },
        { kind: 'updateTask', id: d, patch: { checklist: [{ text: 'One', done: false }, { text: 'Two', done: false }, { text: 'Three', done: false }] } },
      ],
    });
    const after = await state(t);
    expect(byNum(after.tasks, 2).sessionId).toBeUndefined();
    expect([byNum(after.tasks, 3).day, byNum(after.tasks, 3).due]).toEqual([undefined, undefined]);
    expect(byNum(after.tasks, 4).checklist[1]).toEqual({ text: 'Two', done: false });
    expect(after.sessions).toHaveLength(2);
    expect(r.undo.filter((e) => e.table === 'tasks')).toHaveLength(3);
    await t.mutation(api.undo.restore, { entries: r.undo });
    expect(await state(t)).toEqual(before);
  });

  it('sets status, priority, project, owner and tags across tasks in one call, with one undo entry per document', async () => {
    const { t, a, b, c, d, p1 } = await setup();
    const before = await state(t);
    const owner = { id: 'U1', name: 'Sam Rivera' };
    const r = await t.mutation(api.tasks.batch, {
      ops: [
        { kind: 'setStatus', ids: [a, b], status: 'progress' },
        { kind: 'setPriority', ids: [a, b, c], priority: 2 },
        ...[a, b, c].map((id) => ({ kind: 'updateTask' as const, id, patch: { project: p1, owner, tags: ['brand'] } })),
        { kind: 'updateTask', id: d, patch: { checklist: [{ text: 'One', done: false, status: 'progress' as const, owner }, { text: 'Two', done: false, date: '2026-11-18' }, { text: 'Three', done: false }] } },
      ],
    });
    const after = await state(t);
    for (const n of [1, 2]) expect(byNum(after.tasks, n)).toMatchObject({ status: 'progress', priority: 2, project: p1, owner, tags: ['brand'] });
    expect(byNum(after.tasks, 3)).toMatchObject({ status: 'todo', priority: 2, project: p1 });
    expect(byNum(after.tasks, 4).checklist[0]).toEqual({ text: 'One', done: false, status: 'progress', owner });
    expect(new Set(r.undo.map((e) => ('id' in e ? e.id : e.table))).size).toBe(r.undo.length);
    await t.mutation(api.undo.restore, { entries: r.undo });
    expect(await state(t)).toEqual(before);
  });

  it('deletes picked tasks and drops picked subtasks of other tasks, and undo restores them all', async () => {
    const { t, a, c, d, solo } = await setup();
    const before = await shape(t);
    const r = await t.mutation(api.tasks.batch, {
      ops: [
        { kind: 'deleteTask', id: a },
        { kind: 'deleteTask', id: c },
        { kind: 'updateTask', id: d, patch: { checklist: [{ text: 'Two', done: false, date: '2026-11-18' }] } },
      ],
    });
    const after = await state(t);
    expect(after.tasks.map((x) => x.num)).toEqual([2, 4]);
    expect(byNum(after.tasks, 4).checklist).toEqual([{ text: 'Two', done: false, date: '2026-11-18' }]);
    expect(after.sessions).toHaveLength(1);
    const { remap } = await t.mutation(api.undo.restore, { entries: r.undo });
    expect(Object.keys(remap).sort()).toEqual([a, c, solo].sort());
    expect(await shape(t)).toEqual(before);
  });

  it('refuses a bulk edit over the limit before it writes anything', async () => {
    const { t, a } = await setup();
    const before = await state(t);
    const ops = Array.from({ length: 401 }, () => ({ kind: 'setPriority' as const, ids: [a], priority: 1 }));
    await expect(t.mutation(api.tasks.batch, { ops })).rejects.toThrow(/at most 400/);
    expect(await state(t)).toEqual(before);
  });
});

describe('tasks:setStatus, one task at a time', () => {
  it('keeps two tasks In Progress when they are set back to back', async () => {
    const { t, a, c } = await setup();
    await t.mutation(api.tasks.setStatus, { ids: [a], status: 'progress' });
    await t.mutation(api.tasks.setStatus, { ids: [c], status: 'progress' });
    const { tasks } = await state(t);
    expect([1, 2, 3].map((n) => byNum(tasks, n).status)).toEqual(['progress', 'todo', 'progress']);
  });
});
