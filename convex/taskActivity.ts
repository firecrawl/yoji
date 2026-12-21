// A task's Activity and comments, for the task page on the Mac and the phone. Changes are recorded in taskEvents.ts; the
// timeline, folding and sentences are src/shared/taskActivity.ts. Comment files upload to Convex storage the way a chat's
// do (plainChats:uploadUrl) and are deleted with their comment.
import { ConvexError, v } from 'convex/values';
import { chatFileKind } from '../src/shared/chatFiles';
import { mediaTypeOf, UPLOAD_MAX } from '../src/shared/uploads';
import type { ActivityComment, ActivityEvent } from '../src/shared/taskActivity';
import { deleteFiles } from './chatAttachments';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { userMutation, userQuery } from './lib';

/** The longest comment, in characters. */
export const COMMENT_MAX = 20_000;
/** What a comment's files may add up to. */
const COMMENT_FILES_MAX = 25 * 1024 * 1024;

const fileArg = v.object({ storageId: v.id('_storage'), name: v.string() });

/** Uploaded files as a comment keeps them: each one must have finished uploading, and be an image, a PDF or a text file. */
async function commentFiles(ctx: MutationCtx, files: readonly { storageId: Id<'_storage'>; name: string }[]): Promise<NonNullable<Doc<'taskComments'>['files']>> {
  if (files.length > UPLOAD_MAX) throw new ConvexError(`Attach at most ${UPLOAD_MAX} files to one comment`);
  const out: NonNullable<Doc<'taskComments'>['files']> = [];
  for (const f of files) {
    const meta = await ctx.db.system.get(f.storageId);
    if (!meta) throw new ConvexError(`${f.name} didn’t upload. Attach it again.`);
    const type = meta.contentType || mediaTypeOf({ name: f.name });
    if (!type.startsWith('image/') && !chatFileKind({ name: f.name, type })) throw new ConvexError(`${f.name} isn’t an image, a PDF or a text file`);
    out.push({ storageId: f.storageId, name: f.name, type, bytes: meta.size });
  }
  if (out.reduce((n, f) => n + f.bytes, 0) > COMMENT_FILES_MAX) throw new ConvexError(`One comment’s files can add up to ${COMMENT_FILES_MAX / 1024 / 1024} MB`);
  return out;
}

async function taskOf(ctx: MutationCtx, task: string): Promise<Doc<'tasks'>> {
  const id = ctx.db.normalizeId('tasks', task), doc = id && (await ctx.db.get(id));
  if (!doc) throw new ConvexError('This task no longer exists');
  return doc;
}

async function commentOf(ctx: MutationCtx, id: string): Promise<Doc<'taskComments'>> {
  const cid = ctx.db.normalizeId('taskComments', id), doc = cid && (await ctx.db.get(cid));
  if (!doc) throw new ConvexError('This comment no longer exists');
  return doc;
}

const textOf = (text: string): string => {
  const body = text.trim();
  if (body.length > COMMENT_MAX) throw new ConvexError(`A comment can be at most ${COMMENT_MAX.toLocaleString('en-US')} characters`);
  return body;
};

/** A task's recorded changes and its comments, oldest first; the apps add what the task itself shows (activityTimeline). */
export const list = userQuery({
  args: { task: v.string() },
  handler: async (ctx, { task }): Promise<{ events: ActivityEvent[]; comments: ActivityComment[] }> => {
    const events = await ctx.db.query('taskEvents').withIndex('by_task', (q) => q.eq('task', task)).collect();
    const comments = await ctx.db.query('taskComments').withIndex('by_task', (q) => q.eq('task', task)).collect();
    return {
      events: events.map(({ _id, _creationTime, task: _t, ...e }) => (void _id, void _creationTime, void _t, e)),
      comments: await Promise.all(
        comments.map(async (c) => ({
          id: c._id,
          ...(c.parent ? { parent: c.parent } : {}),
          at: c.at,
          text: c.text,
          ...(c.editedAt ? { editedAt: c.editedAt } : {}),
          files: await Promise.all((c.files ?? []).map(async (f) => ({ name: f.name, type: f.type, bytes: f.bytes, url: await ctx.storage.getUrl(f.storageId) }))),
        })),
      ),
    };
  },
});

/**
 * Leaves a comment on a task: text, files (uploaded with plainChats:uploadUrl), or both. With `parent` it's a reply in
 * that comment's thread; a reply to a reply joins the same thread, so threads stay one level deep.
 */
export const comment = userMutation({
  args: { task: v.string(), text: v.string(), files: v.optional(v.array(fileArg)), parent: v.optional(v.string()) },
  handler: async (ctx, { task, text, files = [], parent }): Promise<string> => {
    const t = await taskOf(ctx, task), body = textOf(text);
    if (!body && !files.length) throw new ConvexError('Write a comment first');
    const root = parent ? await commentOf(ctx, parent) : null;
    if (root && root.task !== t._id) throw new ConvexError('That comment is on another task');
    const kept = await commentFiles(ctx, files);
    const thread = root ? (root.parent ?? root._id) : undefined;
    return ctx.db.insert('taskComments', { task: t._id, at: Date.now(), text: body, ...(thread ? { parent: thread } : {}), ...(kept.length ? { files: kept } : {}) });
  },
});

/** Changes a comment's text; its files stay. Emptying a comment without files deletes it. */
export const editComment = userMutation({
  args: { id: v.string(), text: v.string() },
  handler: async (ctx, { id, text }): Promise<void> => {
    const c = await commentOf(ctx, id), body = textOf(text);
    if (body === c.text) return;
    if (!body && !c.files?.length) {
      const replies = c.parent ? [] : (await ctx.db.query('taskComments').withIndex('by_task', (q) => q.eq('task', c.task)).collect()).filter((r) => r.parent === c._id);
      if (replies.length) throw new ConvexError('A comment with replies can’t be empty. Delete it instead.');
      await ctx.db.delete(c._id);
      return;
    }
    await ctx.db.patch(c._id, { text: body, editedAt: Date.now() });
  },
});

/** Deletes a comment and its files, and with a thread's first comment, every reply in it. */
export const removeComment = userMutation({
  args: { id: v.string() },
  handler: async (ctx, { id }): Promise<void> => {
    const c = await commentOf(ctx, id);
    const replies = c.parent ? [] : (await ctx.db.query('taskComments').withIndex('by_task', (q) => q.eq('task', c.task)).collect()).filter((r) => r.parent === c._id);
    for (const r of [...replies, c]) {
      await deleteFiles(ctx, r.files);
      await ctx.db.delete(r._id);
    }
  },
});

/** A day after a task was deleted (recordTaskChange): its entries, comments and their files go unless undo brought it back. */
export const sweep = internalMutation({
  args: { task: v.string() },
  handler: async (ctx, { task }): Promise<void> => {
    const id = ctx.db.normalizeId('tasks', task);
    if (id && (await ctx.db.get(id))) return;
    for (const e of await ctx.db.query('taskEvents').withIndex('by_task', (q) => q.eq('task', task)).collect()) await ctx.db.delete(e._id);
    for (const c of await ctx.db.query('taskComments').withIndex('by_task', (q) => q.eq('task', task)).collect()) {
      await deleteFiles(ctx, c.files);
      await ctx.db.delete(c._id);
    }
  },
});
