import { ConvexError, v } from 'convex/values';
import { runOp, runOps, userMutation } from './lib';
import { checklistItem, status, taskOwner } from './validators';

const newTask = v.object({
  title: v.string(),
  status,
  priority: v.number(),
  tags: v.array(v.string()),
  length: v.number(),
  notes: v.string(),
  link: v.string(),
  due: v.optional(v.string()),
  project: v.optional(v.string()),
  owner: v.optional(taskOwner),
  aiDraft: v.optional(v.literal('claude')),
  checklist: v.optional(v.array(checklistItem)),
  launch: v.optional(v.boolean()),
  parent: v.optional(v.string()),
  subtasks: v.optional(v.array(v.object({ title: v.string(), status: v.optional(status), owner: v.optional(taskOwner), day: v.optional(v.string()) }))),
});

/** Create a task, optionally tagged into a session, given its own block (day + time) or a day. */
export const create = userMutation({
  args: { task: newTask, sessionId: v.optional(v.string()), day: v.optional(v.string()), time: v.optional(v.number()) },
  handler: (ctx, a) => runOp(ctx, { kind: 'createTask', ...a }),
});

/** Plain field edits: title, notes, priority, tags, deadline (null clears it), link, checklist, manual rank. */
const taskPatch = v.object({
  title: v.optional(v.string()),
  notes: v.optional(v.string()),
  priority: v.optional(v.number()),
  tags: v.optional(v.array(v.string())),
  due: v.optional(v.union(v.string(), v.null())),
  link: v.optional(v.string()),
  checklist: v.optional(v.array(checklistItem)),
  rank: v.optional(v.number()),
  project: v.optional(v.union(v.string(), v.null())),
  owner: v.optional(v.union(taskOwner, v.null())),
});

export const update = userMutation({
  args: { id: v.string(), patch: taskPatch },
  handler: (ctx, a) => runOp(ctx, { kind: 'updateTask', ...a }),
});

/** The edits a bulk action on picked rows is made of; each has the same fields and rules as its own mutation. */
const batchOp = v.union(
  v.object({ kind: v.literal('updateTask'), id: v.string(), patch: taskPatch }),
  v.object({ kind: v.literal('setStatus'), ids: v.array(v.string()), status }),
  v.object({ kind: v.literal('setPriority'), ids: v.array(v.string()), priority: v.number() }),
  v.object({ kind: v.literal('schedule'), id: v.string(), day: v.string(), time: v.union(v.number(), v.null()), length: v.optional(v.number()) }),
  v.object({ kind: v.literal('unschedule'), id: v.string() }),
  v.object({ kind: v.literal('deleteTask'), id: v.string() }),
);

/** The most edits one bulk action may carry, which keeps it well inside a transaction's read and write limits. */
const BATCH_MAX = 400;

/**
 * Several task edits as one transaction, for bulk actions on picked rows: each task's session follows the same
 * rules as a single edit, and the returned undo puts every document back in one step.
 */
export const batch = userMutation({
  args: { ops: v.array(batchOp) },
  handler: (ctx, { ops }) => {
    if (ops.length > BATCH_MAX) throw new ConvexError(`A bulk edit can change at most ${BATCH_MAX} tasks at once`);
    return runOps(ctx, ops);
  },
});

export const setStatus = userMutation({
  args: { ids: v.array(v.string()), status },
  handler: (ctx, a) => runOp(ctx, { kind: 'setStatus', ...a }),
});

export const setPriority = userMutation({
  args: { ids: v.array(v.string()), priority: v.number() },
  handler: (ctx, a) => runOp(ctx, { kind: 'setPriority', ...a }),
});

/** A task's length; also the length of its solo session. */
export const setLength = userMutation({
  args: { id: v.string(), length: v.number() },
  handler: (ctx, a) => runOp(ctx, { kind: 'setLength', ...a }),
});

/** Schedule on a day (time null) or as its own block. Rescheduling a solo task moves its session. */
export const schedule = userMutation({
  args: { id: v.string(), day: v.string(), time: v.union(v.number(), v.null()), length: v.optional(v.number()) },
  handler: (ctx, a) => runOp(ctx, { kind: 'schedule', ...a }),
});

export const unschedule = userMutation({
  args: { id: v.string() },
  handler: (ctx, a) => runOp(ctx, { kind: 'unschedule', ...a }),
});

/** Move a task to a day's All day row. */
export const setDay = userMutation({
  args: { id: v.string(), day: v.string() },
  handler: (ctx, a) => runOp(ctx, { kind: 'setDay', ...a }),
});

/** Tag a task into a session. Backlog tasks become todo. */
export const attach = userMutation({
  args: { id: v.string(), sessionId: v.string() },
  handler: (ctx, a) => runOp(ctx, { kind: 'attach', ...a }),
});

/** Take a task out of its session. An untitled session left empty is deleted. */
export const detach = userMutation({
  args: { id: v.string() },
  handler: (ctx, a) => runOp(ctx, { kind: 'detach', ...a }),
});

export const remove = userMutation({
  args: { id: v.string() },
  handler: (ctx, a) => runOp(ctx, { kind: 'deleteTask', ...a }),
});
