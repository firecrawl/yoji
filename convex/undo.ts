import { v } from 'convex/values';
import type { WithoutSystemFields } from 'convex/server';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { counter, scheduleMirror, userMutation, type Mirror, type UndoEntry } from './lib';
import { undoEntry } from './validators';
import { withProject } from './taskProject';
import { moveActivity, recordRestore } from './taskEvents';
import { deleteDocument, dropFolder, putDocument, restoreDocument, saveDocument } from './documents';
import { mergeDocuments } from '../src/shared/documentMerge';

/**
 * Puts documents back the way an action found them. Documents the action created are
 * deleted; documents it deleted come back with new ids, returned in `remap` so the client
 * can update older undo entries. Sessions keep their current Google mirror and draft state, then sync.
 */
export const restore = userMutation({
  args: { entries: v.array(undoEntry) },
  handler: (ctx, { entries }) => restoreEntries(ctx, entries),
});

/** What restore does, for yoji Agent's change cards too. */
export async function restoreEntries(ctx: MutationCtx, entries: UndoEntry[]): Promise<{ remap: Record<string, string> }> {
  const remap: Record<string, string> = {};
  const touched: string[] = [], gone: Mirror[] = [];
  for (const e of entries) {
    if (e.table !== 'counter') continue;
    const c = await counter(ctx);
    if (c.value === e.after) await ctx.db.patch(c._id, { value: e.before });
  }
  for (const e of entries) {
    if (e.table !== 'tags') continue;
    const id = ctx.db.normalizeId('tags', e.id);
    const cur = id ? await ctx.db.get(id) : null;
    if (!e.before) {
      if (cur) await ctx.db.delete(cur._id);
    } else if (cur) await ctx.db.replace(cur._id, e.before);
    else remap[e.id] = await ctx.db.insert('tags', e.before);
  }
  const unmade: string[] = [];
  for (const e of entries) {
    if (e.table !== 'projects') continue;
    const id = ctx.db.normalizeId('projects', e.id);
    const cur = id ? await ctx.db.get(id) : null;
    if (!e.before) {
      if (cur) await ctx.db.delete(cur._id);
      if (cur) unmade.push(cur._id);
    } else if (cur) await ctx.db.replace(cur._id, e.before);
    else remap[e.id] = await ctx.db.insert('projects', e.before);
  }
  for (const e of entries) {
    if (e.table !== 'sessions') continue;
    const id = ctx.db.normalizeId('sessions', e.id);
    const cur = id ? await ctx.db.get(id) : null;
    if (!e.before) {
      if (cur) await ctx.db.delete(cur._id);
      if (cur?.mirror) gone.push(cur.mirror);
    } else if (cur) {
      await ctx.db.replace(cur._id, { ...e.before, draft: cur.draft, mirror: cur.mirror, mirrorJob: cur.mirrorJob });
      touched.push(cur._id);
    } else {
      const { draft: _d, mirror: _m, mirrorJob: _j, ...fresh } = e.before;
      remap[e.id] = await ctx.db.insert('sessions', fresh);
      touched.push(remap[e.id]);
    }
  }
  const tasksFirst = entries.filter((e) => e.table === 'tasks').sort((a, b) => Number(!!(a.table === 'tasks' && a.before?.parent)) - Number(!!(b.table === 'tasks' && b.before?.parent)));
  for (const e of tasksFirst) {
    if (e.table !== 'tasks') continue;
    const id = ctx.db.normalizeId('tasks', e.id);
    const cur = id ? await ctx.db.get(id) : null;
    if (cur?.sessionId) touched.push(cur.sessionId);
    if (!e.before) {
      if (cur) {
        await ctx.db.delete(cur._id);
        await recordRestore(ctx, cur._id, cur, null);
      }
      continue;
    }
    const before: WithoutSystemFields<Doc<'tasks'>> = { ...e.before };
    if (before.project && remap[before.project]) before.project = remap[before.project];
    if (before.parent && remap[before.parent]) before.parent = remap[before.parent];
    if (before.sessionId) {
      const sid = ctx.db.normalizeId('sessions', remap[before.sessionId] ?? before.sessionId);
      before.sessionId = sid && (await ctx.db.get(sid)) ? (sid as Id<'sessions'>) : undefined;
    }
    if (before.sessionId) touched.push(before.sessionId);
    const filed = await withProject(ctx, before);
    if (cur) {
      await ctx.db.replace(cur._id, filed);
      await recordRestore(ctx, cur._id, cur, filed);
    } else {
      remap[e.id] = await ctx.db.insert('tasks', filed);
      await moveActivity(ctx, e.id, remap[e.id]);
    }
  }
  for (const t of unmade.length ? await ctx.db.query('tasks').collect() : []) {
    if (t.project && unmade.includes(t.project)) await ctx.db.patch(t._id, await withProject(ctx, { project: t.project }));
  }
  await restoreDocuments(ctx, entries, remap);
  await scheduleMirror(ctx, touched, gone);
  return { remap };
}

/**
 * Takes back what yoji Agent did in Documents. A document it made is deleted and one it deleted comes back under a new
 * id. Its edit is taken back as a three-way merge against what it saved (`after`), the same merge an editor runs
 * on another device's version, so anything you typed in that document since stays. A move goes back to the folder and
 * sub-page it had. A folder it made is removed, and anything put in it since moves up a level.
 */
async function restoreDocuments(ctx: MutationCtx, entries: UndoEntry[], remap: Record<string, string>): Promise<void> {
  const docs = entries.filter((e): e is Extract<UndoEntry, { table: 'documents' }> => e.table === 'documents');
  const parent = (id: Id<'documents'> | undefined) => (id && remap[id] ? (remap[id] as Id<'documents'>) : id);
  for (const e of docs) {
    const id = ctx.db.normalizeId('documents', e.id), cur = id && (await ctx.db.get(id));
    if (!cur && e.before) remap[e.id] = await restoreDocument(ctx, e.before);
  }
  for (const e of docs) {
    const id = ctx.db.normalizeId('documents', e.id), cur = id && (await ctx.db.get(id));
    if (!cur) continue;
    if (!e.before) {
      await deleteDocument(ctx, cur);
      continue;
    }
    const placed = { folderId: e.before.folderId && (await ctx.db.get(e.before.folderId)) ? e.before.folderId : undefined, parentId: parent(e.before.parentId), rank: e.before.rank };
    if (e.after) {
      const merged = mergeDocuments(e.after, { title: e.before.title, content: e.before.content }, { title: cur.title, content: cur.content });
      await saveDocument(ctx, cur, merged ? merged.draft : { title: e.before.title, content: e.before.content });
    } else if (placed.folderId !== cur.folderId || placed.parentId !== cur.parentId) {
      const { _id, _creationTime, ...fields } = cur;
      await putDocument(ctx, _id, { ...fields, ...placed });
    }
  }
  for (const e of entries) {
    if (e.table !== 'folders') continue;
    const id = ctx.db.normalizeId('folders', e.id), folder = id && (await ctx.db.get(id));
    if (folder) await dropFolder(ctx, folder);
  }
}
