// Turns the checklist items left on tasks from before subtasks were tasks into subtasks of their own: one task each,
// under the task it was on, in the same order, with its status, owner and date, numbered after the newest task. Never
// runs on its own. Once the desktop and phone builds that show subtasks as tasks are out, run it by hand:
//   npx convex run subtaskMigration:run '{"dryRun":true}'   reports what it would do and the numbers it would give
//   npx convex run subtaskMigration:run                     does it
// It works through the tasks a page at a time, each page in one transaction, and a task it has done keeps no checklist,
// so running it again (or after a page failed) only picks up what is left. A subtask's checklist stays as it is:
// subtasks go one level deep.
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalAction, internalMutation } from './_generated/server';
import { counter } from './lib';
import { defaultProject } from './taskProject';
import { PREFIX } from '../src/shared/types';

const PAGE = 100;

export interface PageReport {
  scanned: number;
  tasks: number;
  subtasks: number;
  /** Subtasks with checklist items of their own, left as they are. */
  nested: number;
  /** "YJ-12 Launch: YJ-301 Brief, YJ-302 Teaser" for each task moved, at most 20 a page. */
  lines: string[];
  next: number;
  cursor: string;
  done: boolean;
}

const status = (it: Doc<'tasks'>['checklist'][number]): Doc<'tasks'>['status'] => (it.done ? (it.status === 'canceled' ? 'canceled' : 'done') : it.status && it.status !== 'done' ? it.status : 'todo');

/** One page: what it would make (dryRun), or makes it. `next` carries the next number from page to page on a dry run. */
export const page = internalMutation({
  args: { cursor: v.union(v.string(), v.null()), dryRun: v.boolean(), next: v.optional(v.number()) },
  handler: async (ctx, { cursor, dryRun, next }): Promise<PageReport> => {
    const c = await counter(ctx);
    let num = next ?? c.value + 1;
    const res = await ctx.db.query('tasks').paginate({ cursor, numItems: PAGE });
    const out: PageReport = { scanned: res.page.length, tasks: 0, subtasks: 0, nested: 0, lines: [], next: num, cursor: res.continueCursor, done: res.isDone };
    const now = Date.now();
    for (const t of res.page) {
      if (!t.checklist.length) continue;
      if (t.parent) {
        out.nested++;
        continue;
      }
      const project = t.project ?? (await defaultProject(ctx));
      const kids = await ctx.db.query('tasks').withIndex('by_parent', (q) => q.eq('parent', t._id)).collect();
      let rank = Math.max(0, ...kids.map((k) => (k.rank ?? k.num) + 1));
      const made: string[] = [];
      for (const it of t.checklist) {
        const s = status(it);
        if (!dryRun)
          await ctx.db.insert('tasks', {
            num,
            title: it.text,
            notes: '',
            status: s,
            priority: 0,
            tags: [],
            length: 30,
            link: '',
            checklist: [],
            parent: t._id,
            rank: rank,
            createdAt: now,
            updatedAt: now,
            ...(project ? { project } : {}),
            ...(it.owner ? { owner: it.owner } : {}),
            ...(it.date ? { day: it.date } : {}),
            ...(s === 'done' ? { completedAt: now } : {}),
          });
        made.push(`${PREFIX}-${num} ${it.text.length > 40 ? `${it.text.slice(0, 40)}…` : it.text}`);
        num++;
        rank++;
      }
      if (!dryRun) await ctx.db.patch(t._id, { checklist: [] });
      out.tasks++;
      out.subtasks += made.length;
      if (out.lines.length < 20) out.lines.push(`${PREFIX}-${t.num} ${t.title.slice(0, 40)}: ${made.join(', ')}`);
    }
    if (!dryRun && num !== c.value + 1) await ctx.db.patch(c._id, { value: num - 1 });
    out.next = num;
    return out;
  },
});

export interface Report {
  dryRun: boolean;
  scanned: number;
  tasks: number;
  subtasks: number;
  nested: number;
  /** The task numbers it gives (or would give), first to last. */
  numbers: string | null;
  lines: string[];
}

/** Works through every task a page at a time and adds up what each page did, or would do with dryRun. */
export const run = internalAction({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (ctx, { dryRun = false }): Promise<Report> => {
    const r: Report = { dryRun, scanned: 0, tasks: 0, subtasks: 0, nested: 0, numbers: null, lines: [] };
    let cursor: string | null = null, next: number | undefined, first: number | undefined;
    for (;;) {
      const p: PageReport = await ctx.runMutation(internal.subtaskMigration.page, { cursor, dryRun, ...(dryRun && next !== undefined ? { next } : {}) });
      if (p.subtasks && first === undefined) first = p.next - p.subtasks;
      r.scanned += p.scanned;
      r.tasks += p.tasks;
      r.subtasks += p.subtasks;
      r.nested += p.nested;
      r.lines.push(...p.lines.slice(0, Math.max(0, 50 - r.lines.length)));
      next = p.next;
      if (p.done) break;
      cursor = p.cursor;
    }
    if (first !== undefined && next !== undefined) r.numbers = `${PREFIX}-${first} to ${PREFIX}-${next - 1}`;
    return r;
  },
});
