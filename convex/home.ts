// Home's reads that the task snapshot doesn't carry (src/shared/home.ts): the asks your agents are waiting on you for,
// your agents' issues closed as done, and when a task last went In Progress. Each is a plain read of rows yoji keeps
// (askStates, agentThreads, doneIssues, captains, taskEvents). askStates follows Capy on every poll (capy.ts), and
// doneIssues on the In flight refresh (done.ts). home:shipped stays for apps from before Done this week.
import { v } from 'convex/values';
import { userQuery } from './lib';
import { CAPY_CONNECTION } from './agentTables';
import { askAnswered } from '../src/shared/captains';
import type { AgentDone, HomeAsk, Landed } from '../src/shared/home';
import { isStarted } from '../src/shared/home';
import type { Status } from '../src/shared/types';

/** The most tasks one started read looks up, which is more than a week's started work. */
export const STARTED_MAX = 200;

/**
 * Every ask still waiting on you (yoji hasn't counted it answered), with the agent it's from, the thread that asked,
 * since when it was asked (the thread's last activity until yoji has read back to the ask), its kind and its context.
 */
export const waiting = userQuery({
  args: {},
  handler: async (ctx): Promise<HomeAsk[]> => {
    const asks = (await ctx.db.query('askStates').collect()).filter((a) => !askAnswered(a));
    if (!asks.length) return [];
    const threads = new Map((await ctx.db.query('agentThreads').withIndex('by_external', (q) => q.eq('connectionId', CAPY_CONNECTION)).collect()).map((r) => [r.externalId, r]));
    return asks.flatMap((a): HomeAsk[] => {
      const agent = threads.get(a.captainId ?? a.threadId);
      if (!agent || agent.parentId !== undefined) return [];
      const crew = a.captainId ? threads.get(a.threadId) : undefined;
      return [{
        threadId: a.threadId,
        anchor: a.anchor,
        agent: { id: agent.externalId, name: agent.title, color: agent.color ?? '#5AAB6B', avatar: agent.avatar ?? { emoji: '🛠️' } },
        ...(crew ? { thread: crew.title } : {}),
        ...(a.text ? { text: a.text } : {}),
        at: a.askedAt ?? a.seenAt,
        ...(a.kind ? { kind: a.kind } : {}),
        ...(a.context ? { context: a.context } : {}),
      }];
    });
  },
});

/** The pull requests behind ship cards that merged (or landed on their base branch) since `from`, with when. */
export const shipped = userQuery({
  args: { from: v.number() },
  handler: async (ctx, { from }): Promise<Landed[]> =>
    (await ctx.db.query('pullStates').collect()).flatMap((p) => ((p.state === 'merged' || p.state === 'landed') && p.at !== undefined && p.at >= from ? [{ key: p.key, at: p.at }] : [])),
});

/** Your agents' issues Capy closed as done since `from`, with the Captain whose crew did each, in closing order. */
export const done = userQuery({
  args: { from: v.number() },
  handler: async (ctx, { from }): Promise<AgentDone[]> => {
    const rows = await ctx.db.query('doneIssues').withIndex('by_closed', (q) => q.gte('closedAt', from)).collect();
    const names = new Map((await ctx.db.query('captains').collect()).map((c) => [c.id, c.name]));
    return rows.map((r) => {
      const agent = r.captainId ? names.get(r.captainId) : undefined;
      return { id: r.id, code: r.code, title: r.title, at: r.closedAt, ...(agent ? { agent } : {}) };
    });
  },
});

/** When each of these tasks last went In Progress or In Review, from its Activity; a task with no such change is left out. */
export const started = userQuery({
  args: { tasks: v.array(v.string()) },
  handler: async (ctx, { tasks }): Promise<{ task: string; at: number }[]> => {
    const out: { task: string; at: number }[] = [];
    for (const task of tasks.slice(0, STARTED_MAX)) {
      const events = await ctx.db.query('taskEvents').withIndex('by_task', (q) => q.eq('task', task)).order('desc').collect();
      const e = events.find((x) => x.kind === 'status' && !!x.to && isStarted({ status: x.to as Status }));
      if (e) out.push({ task, at: e.at });
    }
    return out;
  },
});
