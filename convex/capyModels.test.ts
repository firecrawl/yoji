/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from './_generated/api';
import schema from './schema';
import { sealedBefore } from './sealed.fixture';

const modules = import.meta.glob('./**/*.ts');

afterEach(() => vi.unstubAllGlobals());

describe('model defaults', () => {
  it('keeps the workspace’s and each agent’s model and the Capy project, and clears them back to Capy’s', async () => {
    const t = convexTest(schema, modules);
    const opus = { modelId: 'anthropic/claude-opus-5-5', reasoningMode: 'high' as const };
    await t.mutation(api.capyModels.setDefault, { target: 'workspace', model: opus });
    await t.mutation(api.capyModels.setDefault, { target: 'agent:cap1', model: { modelId: 'openai/gpt-6.2-sol', modes: { fast: true } } });
    await t.mutation(api.capyModels.setProject, { projectId: 'proj_1' });
    expect(await t.query(api.capyModels.defaults, {})).toEqual({ workspace: opus, agents: { cap1: { modelId: 'openai/gpt-6.2-sol', modes: { fast: true } } }, projectId: 'proj_1' });
    await t.mutation(api.capyModels.setDefault, { target: 'agent:cap1', model: null });
    await t.mutation(api.capyModels.setProject, { projectId: null });
    expect(await t.query(api.capyModels.defaults, {})).toEqual({ workspace: opus, agents: {}, projectId: null });
    await expect(t.mutation(api.capyModels.setDefault, { target: 'project', model: opus })).rejects.toThrow(/Unknown default/);
  });

  it('reads Capy’s catalog through the Capy connection', async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => ctx.db.insert('agentConnections', { kind: 'capy', label: 'Capy', secret: await sealedBefore('capy-test'), status: 'active', createdAt: 0, updatedAt: 0 }));
    const item = { id: 'zai/glm-5.3', name: 'GLM 5.3', billing: 'OpenRouter key', route: 'openrouter', reasoningModes: ['low', 'high'], fast: false, pro: false, ultrafast: false };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ items: [item], default: { modelId: 'zai/glm-5.3', source: 'organization', extra: 1 } }), { status: 200 })));
    expect(await t.action(api.capyModels.list, {})).toEqual({ items: [item], default: { modelId: 'zai/glm-5.3', source: 'organization' } });
  });

  it('keeps a plain Capy chat’s own pick, only for a chat yoji keeps that is still a chat', async () => {
    const t = convexTest(schema, modules);
    const chat = { id: 'jam_chat', title: 'Cut the launch reel', status: 'idle', needsYou: false, unread: false, lastActivityAt: 1, createdAt: 1 };
    await t.run(async (ctx) => {
      await ctx.db.insert('capyChats', chat);
      await ctx.db.insert('capyChats', { ...chat, id: 'jam_crew', captainId: 'cap1' });
    });
    const pick = { modelId: 'openai/gpt-6.2-sol', reasoningMode: 'high' as const };
    await t.mutation(api.capyModels.setDefault, { target: 'chat:jam_chat', model: pick });
    expect(await t.query(api.capyModels.defaults, {})).toEqual({ workspace: null, agents: {}, projectId: null, chats: { jam_chat: pick } });
    await expect(t.mutation(api.capyModels.setDefault, { target: 'chat:jam_gone', model: pick })).rejects.toThrow(/Unknown chat jam_gone/);
    await expect(t.mutation(api.capyModels.setDefault, { target: 'chat:jam_crew', model: pick })).rejects.toThrow(/Unknown chat jam_crew/);
    for (const target of ['chat:', 'chat:a/b', 'thread:jam_chat', 'chats:jam_chat', 'agent:', `chat:${'x'.repeat(101)}`]) await expect(t.mutation(api.capyModels.setDefault, { target, model: pick }), target).rejects.toThrow(/Unknown default/);
    await t.mutation(api.capyModels.setDefault, { target: 'chat:jam_chat', model: null });
    expect(await t.query(api.capyModels.defaults, {})).toEqual({ workspace: null, agents: {}, projectId: null });
  });

  it('answers the shape older apps read, with chats only as an extra field', async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => ctx.db.insert('capyChats', { id: 'jam_chat', title: 'Chat', status: 'idle', needsYou: false, unread: false, lastActivityAt: 1, createdAt: 1 }));
    const opus = { modelId: 'anthropic/claude-opus-5-5' };
    await t.mutation(api.capyModels.setDefault, { target: 'workspace', model: opus });
    await t.mutation(api.capyModels.setDefault, { target: 'agent:cap1', model: opus });
    expect(Object.keys(await t.query(api.capyModels.defaults, {})).sort()).toEqual(['agents', 'projectId', 'workspace']);
    await t.mutation(api.capyModels.setDefault, { target: 'chat:jam_chat', model: opus });
    const both = await t.query(api.capyModels.defaults, {});
    expect(both.workspace).toEqual(opus);
    expect(both.agents).toEqual({ cap1: opus });
    expect(both.projectId).toBeNull();
    expect(both.chats).toEqual({ jam_chat: opus });
  });

  it('drops a chat’s pick once the chat joins an agent’s crew, so no row outlives its chat', async () => {
    const t = convexTest(schema, modules);
    const row = { id: 'jam_chat', title: 'Chat', status: 'idle', needsYou: false, unread: false, lastActivityAt: 1, createdAt: 1, archived: false };
    await t.run(async (ctx) => {
      await ctx.db.insert('capyChats', row);
      await ctx.db.insert('capyChats', { ...row, id: 'jam_two' });
    });
    const pick = { modelId: 'zai/glm-5.3' };
    await t.mutation(api.capyModels.setDefault, { target: 'chat:jam_chat', model: pick });
    await t.mutation(api.capyModels.setDefault, { target: 'chat:jam_two', model: pick });
    await t.mutation(internal.capyChats.agentMade, { captainId: 'cap_new', model: pick, chatId: 'jam_chat' });
    expect((await t.query(api.capyModels.defaults, {})).chats).toEqual({ jam_two: pick });
    await t.mutation(internal.capyChats.save, { rows: [{ ...row, id: 'jam_two', captainId: 'cap_other' }] });
    const after = await t.query(api.capyModels.defaults, {});
    expect(after.chats).toBeUndefined();
    expect(after.agents).toEqual({ cap_new: pick });
  });
});
