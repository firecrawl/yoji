/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, expect, it } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');

const thread = (externalId: string, title: string, parentId?: string) => ({ connectionId: 'capy', kind: 'capy' as const, externalId, title, status: 'waiting' as const, needsYou: true, unread: false, lastActivityAt: 0, ...(parentId ? { parentId } : { color: '#7A5AF8', avatar: { emoji: '🌿' } }) });

describe('Home reads', () => {
  it('lists the asks still waiting on you with their agent and the crew thread that asked, not the answered ones', async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await ctx.db.insert('agentThreads', thread('cap1', 'Juniper'));
      await ctx.db.insert('agentThreads', thread('crew1', 'Orbit cover', 'cap1'));
      await ctx.db.insert('agentThreads', thread('cap2', 'Halcyon'));
      await ctx.db.insert('askStates', { threadId: 'cap1', anchor: 'conversation@m1', state: 'open', seenAt: 100, text: 'Pick a time for the review' });
      await ctx.db.insert('askStates', { threadId: 'crew1', captainId: 'cap1', anchor: 'conversation@m2', state: 'kept', seenAt: 200, text: 'Approve the cover', acked: true });
      await ctx.db.insert('askStates', { threadId: 'cap2', anchor: 'conversation@m3', state: 'you', seenAt: 300, text: 'Answered already' });
      await ctx.db.insert('askStates', { threadId: 'gone', anchor: 'conversation@m4', state: 'open', seenAt: 400 });
    });
    const asks = await t.query(api.home.waiting, {});
    expect(asks).toEqual([
      { threadId: 'cap1', anchor: 'conversation@m1', agent: { id: 'cap1', name: 'Juniper', color: '#7A5AF8', avatar: { emoji: '🌿' } }, text: 'Pick a time for the review', at: 100 },
      { threadId: 'crew1', anchor: 'conversation@m2', agent: { id: 'cap1', name: 'Juniper', color: '#7A5AF8', avatar: { emoji: '🌿' } }, thread: 'Orbit cover', text: 'Approve the cover', at: 200 },
    ]);
  });

  it('lists ship-card pull requests that merged or landed since a time, with when', async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await ctx.db.insert('pullStates', { key: 'acme/app#1', state: 'merged', at: 500, checkedAt: 600 });
      await ctx.db.insert('pullStates', { key: 'acme/app#2', state: 'landed', at: 700, checkedAt: 800 });
      await ctx.db.insert('pullStates', { key: 'acme/app#3', state: 'open', checkedAt: 900 });
      await ctx.db.insert('pullStates', { key: 'acme/app#4', state: 'closed', at: 950, checkedAt: 990 });
      await ctx.db.insert('pullStates', { key: 'acme/app#5', state: 'merged', at: 100, checkedAt: 200 });
    });
    expect(await t.query(api.home.shipped, { from: 400 })).toEqual([{ key: 'acme/app#1', at: 500 }, { key: 'acme/app#2', at: 700 }]);
  });

  it('says when each task last went In Progress or In Review, from its Activity', async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await ctx.db.insert('taskEvents', { task: 'a', at: 10, actor: 'you', kind: 'created' });
      await ctx.db.insert('taskEvents', { task: 'a', at: 20, actor: 'you', kind: 'status', from: 'todo', to: 'progress' });
      await ctx.db.insert('taskEvents', { task: 'a', at: 30, actor: 'you', kind: 'status', from: 'progress', to: 'todo' });
      await ctx.db.insert('taskEvents', { task: 'a', at: 40, actor: 'agent', kind: 'status', from: 'todo', to: 'progress' });
      await ctx.db.insert('taskEvents', { task: 'b', at: 50, actor: 'you', kind: 'status', from: 'progress', to: 'review' });
      await ctx.db.insert('taskEvents', { task: 'c', at: 60, actor: 'you', kind: 'title', from: 'x', to: 'y' });
    });
    expect(await t.query(api.home.started, { tasks: ['a', 'b', 'c', 'd'] })).toEqual([{ task: 'a', at: 40 }, { task: 'b', at: 50 }]);
  });
});
