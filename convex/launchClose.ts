import type { Doc } from './_generated/dataModel';
import { internalMutation } from './_generated/server';
import { runOps } from './lib';
import { userZone } from './prefs';
import { dayKey } from './providers/time';
import { closesToday, launchDay } from '../src/shared/launchTasks';

const OPEN = ['backlog', 'todo', 'progress', 'review', 'blocked'] as const;

/**
 * Marks launch tasks done the day after their launch, in the owner's zone (crons.ts runs it hourly, so it lands in the
 * first hour after local midnight). Each one keeps `autoClosed` with the launch day, so a task reopened after that is
 * left alone until its launch moves to another day.
 */
export const run = internalMutation({
  args: {},
  handler: async (ctx): Promise<number[]> => {
    const now = Date.now(), today = dayKey(now, await userZone(ctx));
    const open: Doc<'tasks'>[] = [];
    for (const status of OPEN) open.push(...(await ctx.db.query('tasks').withIndex('by_status', (q) => q.eq('status', status)).collect()));
    const due: { task: Doc<'tasks'>; day: string }[] = [];
    for (const task of open) {
      const session = task.sessionId ? (await ctx.db.get(task.sessionId)) ?? undefined : undefined;
      if (closesToday(task, session, today)) due.push({ task, day: launchDay(task, session)! });
    }
    if (!due.length) return [];
    await runOps(ctx, [{ kind: 'setStatus', ids: due.map((x) => x.task._id), status: 'done' }], 'yoji');
    for (const { task, day } of due) await ctx.db.patch(task._id, { autoClosed: { at: now, day } });
    const nums = due.map((x) => x.task.num);
    console.log(`Closed automatically the day after launch: ${nums.map((n) => `YJ-${n}`).join(', ')}`);
    return nums;
  },
});
