// Records a task's Activity (src/shared/taskActivity.ts) where task writes land: commit in lib.ts, which every task
// mutation, yoji Agent and the launch close go through, and undo.ts putting tasks back. Kept apart from taskActivity.ts,
// which serves the timeline and comments, because lib.ts imports this.
import type { Change } from '../src/shared/ops';
import { CREATE_QUIET_MS, MERGE_MS, mergeChange, subtaskChanges, taskChanges, type ActivityActor, type ActivityChange, type ActivityEvent, type TaskSnapshot } from '../src/shared/taskActivity';
import type { TaskFields } from '../src/shared/types';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';

/** How long a deleted task's Activity and comments wait for an undo that brings the task back before they go. */
export const SWEEP_AFTER_MS = 24 * 3600_000;

type Fields = Pick<TaskFields, 'status' | 'priority' | 'title' | 'notes' | 'tags' | 'checklist' | 'link' | 'project' | 'owner' | 'day' | 'due' | 'sessionId' | 'parent'>;

const snapshot = (t: Fields, sessionDay: string | undefined): TaskSnapshot => ({
  status: t.status,
  priority: t.priority,
  title: t.title,
  notes: t.notes,
  tags: t.tags,
  checklist: t.checklist,
  link: t.link,
  ...(t.project ? { project: t.project } : {}),
  ...(t.owner ? { owner: t.owner } : {}),
  ...(t.day ? { day: t.day } : {}),
  ...(t.due ? { due: t.due } : {}),
  ...(sessionDay ? { when: sessionDay } : {}),
});

const eventOf = (e: Doc<'taskEvents'>): ActivityEvent => {
  const { _id, _creationTime, task, ...rest } = e;
  void _id, void _creationTime, void task;
  return rest;
};

/** Adds one change, folded into the newest entry of the same kind by the same actor when it's recent (mergeChange). */
async function record(ctx: MutationCtx, task: string, change: ActivityChange, actor: ActivityActor, at: number): Promise<void> {
  const recent = await ctx.db.query('taskEvents').withIndex('by_task', (q) => q.eq('task', task).gte('at', at - MERGE_MS)).order('desc').take(50);
  const made = recent.find((e) => e.kind === 'created');
  if (change.kind !== 'created' && made && made.actor === actor && at - made.at < CREATE_QUIET_MS) return;
  const prev = recent.find((e) => e.kind === change.kind);
  if (prev) {
    const merged = mergeChange(eventOf(prev), { ...change, at, actor });
    if (merged === null) return void (await ctx.db.delete(prev._id));
    if (merged !== 'separate') return void (await ctx.db.replace(prev._id, { ...(merged as ActivityChange & { at: number }), kind: prev.kind, task, actor }));
  }
  await ctx.db.insert('taskEvents', { task, at, actor, ...(change as Omit<Doc<'taskEvents'>, '_id' | '_creationTime' | 'task' | 'at' | 'actor'>) });
}

/**
 * Records what one write did to a task. A deleted task records nothing; its entries and comments stay for a day in case
 * undo brings it back (moveActivity), then sweep removes them.
 */
export async function recordTaskChange(ctx: MutationCtx, task: string, before: TaskSnapshot | null, after: TaskSnapshot | null, actor: ActivityActor, at = Date.now()): Promise<void> {
  if (before && !after) {
    await ctx.scheduler.runAfter(SWEEP_AFTER_MS, internal.taskActivity.sweep, { task });
    return;
  }
  for (const change of taskChanges(before, after)) await record(ctx, task, change, actor, at);
}

async function dayOf(ctx: MutationCtx, sessionId: string | undefined): Promise<string | undefined> {
  const id = sessionId ? ctx.db.normalizeId('sessions', sessionId) : null;
  return id ? (await ctx.db.get(id))?.day : undefined;
}

/**
 * Records a committed draft (commit in lib.ts): each task it wrote, with the day of the session it sat in before and
 * after, and each task left in a session whose day moved (rescheduling a task's own block moves only its session).
 * `ids` maps a new document's draft id to its real one.
 */
export async function recordChanges(ctx: MutationCtx, changes: readonly Change[], ids: ReadonlyMap<string, string>, actor: ActivityActor): Promise<void> {
  const days = new Map<string, { before?: string; after?: string }>();
  for (const c of changes) if (c.table === 'sessions') days.set(ids.get(c.id) ?? c.id, { before: c.before?.day, after: c.after?.day });
  const before = async (sid: string | undefined) => (sid && days.has(sid) ? days.get(sid)!.before : dayOf(ctx, sid));
  const after = async (sid: string | undefined) => (sid && days.has(sid) ? days.get(sid)!.after : dayOf(ctx, sid));
  const written = new Set<string>();
  for (const c of changes) {
    if (c.table !== 'tasks') continue;
    const id = ids.get(c.id) ?? c.id;
    written.add(id);
    const sid = (s: string | undefined) => (s ? (ids.get(s) ?? s) : undefined);
    await recordTaskChange(ctx, id, c.before ? snapshot(c.before, await before(sid(c.before.sessionId))) : null, c.after ? snapshot(c.after, await after(sid(c.after.sessionId))) : null, actor);
  }
  const gone = new Set(changes.flatMap((c) => (c.table === 'tasks' && c.before && !c.after ? [ids.get(c.id) ?? c.id] : [])));
  for (const c of changes) {
    if (c.table !== 'tasks') continue;
    const raw = c.after?.parent ?? c.before?.parent, parent = raw ? (ids.get(raw) ?? raw) : undefined;
    if (!parent || gone.has(parent)) continue;
    for (const change of subtaskChanges(c.before ?? null, c.after ?? null)) await record(ctx, parent, change, actor, Date.now());
  }
  for (const [sid, d] of days) {
    if (!d.before || !d.after || d.before === d.after) continue;
    const id = ctx.db.normalizeId('sessions', sid);
    if (!id) continue;
    for (const t of await ctx.db.query('tasks').withIndex('by_session', (q) => q.eq('sessionId', id)).collect()) {
      if (written.has(t._id) || t.day) continue;
      await record(ctx, t._id, { kind: 'due', from: d.before, to: d.after }, actor, Date.now());
    }
  }
}

/** Records undo putting a task back as it was (undo.ts): what it changes from the task as it stands. */
export async function recordRestore(ctx: MutationCtx, task: string, current: Fields | null, restored: Fields | null): Promise<void> {
  await recordTaskChange(ctx, task, current ? snapshot(current, await dayOf(ctx, current.sessionId)) : null, restored ? snapshot(restored, await dayOf(ctx, restored.sessionId)) : null, 'you');
  const parent = restored?.parent ?? current?.parent;
  const pid = parent ? ctx.db.normalizeId('tasks', parent) : null;
  if (pid && (await ctx.db.get(pid))) for (const change of subtaskChanges(current, restored)) await record(ctx, pid, change, 'you', Date.now());
}

/** Moves a task's entries and comments to the id undo brought it back under. */
export async function moveActivity(ctx: MutationCtx, from: string, to: string): Promise<void> {
  for (const e of await ctx.db.query('taskEvents').withIndex('by_task', (q) => q.eq('task', from)).collect()) await ctx.db.patch(e._id, { task: to });
  for (const c of await ctx.db.query('taskComments').withIndex('by_task', (q) => q.eq('task', from)).collect()) await ctx.db.patch(c._id, { task: to });
}
