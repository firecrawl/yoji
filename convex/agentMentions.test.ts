// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';
import { documentText } from '../src/shared/documentContent';

// What yoji Agent reads with a message: the document open in the panel (its context chip) and each task or document
// named with @, each once, read for the turn the way getDocument reads them, so a document's block numbers work with
// editDocument straight away. The message keeps its chips, and the chat's title shows them as plain @names.

const replies: string[] = [];
vi.mock('./ai', async (orig) => ({
  ...(await orig<typeof import('./ai')>()),
  generate: vi.fn(async () => ({ text: replies.shift() ?? '{"reply": "Done."}', claude: true, finish: 'stop', cost: 0 })),
}));

const modules = import.meta.glob('./**/*.ts');
const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const head = (text: string, level = 2) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] });
const doc = (...blocks: object[]) => JSON.stringify({ type: 'doc', content: blocks });
const PLAN = doc(head('Harbor plan', 1), para('Open the dock on Saturday.'), head('Crew'), para('Ines rows, Tobi steers.'));
const task = { status: 'todo' as const, priority: 0, tags: [], length: 60, notes: 'Check the tide table first.', link: '' };

afterEach(() => {
  replies.length = 0;
  vi.useRealTimers();
});

async function setup() {
  const t = convexTest(schema, modules);
  await t.mutation(api.data.init, {});
  const plan = await t.mutation(api.documents.create, { title: 'Harbor plan', content: PLAN });
  const notes = await t.mutation(api.documents.create, { title: 'Field notes', content: doc(para('Gulls nest on pier 3.')) });
  const { taskId } = await t.mutation(api.tasks.create, { task: { ...task, title: 'Paint the rowboat' } });
  return { t, plan, notes, taskId: taskId as string };
}

async function prompts() {
  const { generate } = await import('./ai');
  return (generate as unknown as { mock: { calls: [unknown, { role: string; content: string }[]][] } }).mock.calls.map((c) => c[1]);
}

describe('yoji Agent reads what a message names', () => {
  it('sends the open document and each @ chip in full, once each, and the doc chip makes block numbers work without getDocument', async () => {
    vi.useFakeTimers();
    const { t, plan, notes, taskId } = await setup();
    replies.push(JSON.stringify({ calls: [{ tool: 'editDocument', args: { doc: plan, action: 'replaceBlocks', block: 3, markdown: 'Ines and Tobi row.' } }] }), '{"reply": "Changed the crew line."}');
    const text = `Compare with <@doc:${notes}|Field notes> and <@task:${taskId}|Paint the rowboat>, and <@doc:${plan}|Harbor plan> again`;
    const sent = await t.mutation(api.agent.send, { text, context: { kind: 'doc', label: 'Harbor plan', ids: [plan] }, today: '2026-12-10', timezone: 'America/New_York' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const turn = (await prompts())[0]!.filter((m) => m.role === 'user').at(-1)!.content;
    expect(turn).toContain(`[the user has the document "Harbor plan" [${plan}] open]`);
    expect(turn).toContain('[2] ## Crew');
    expect(turn).toContain('Gulls nest on pier 3.');
    expect(turn).toContain('Notes: Check the tide table first.');
    expect(turn.split('--- document "Harbor plan" ---')).toHaveLength(2);
    expect(turn).toContain('--- task YJ-1 ---');
    expect(turn.endsWith('Compare with @Field notes and @Paint the rowboat, and @Harbor plan again')).toBe(true);
    expect(turn).not.toContain('<@');
    const msgs = await t.query(api.agent.messages, { chatId: sent.chatId });
    const reply = msgs.find((m) => m._id === sent.messageId)!;
    expect(reply.cards[0]).toMatchObject({ state: 'applied', kind: 'edit' });
    expect(documentText((await t.query(api.documents.get, { id: plan }))!.content)).toContain('Ines and Tobi row.');
    expect(msgs.find((m) => m.role === 'user')).toMatchObject({ text, context: { kind: 'doc', ids: [plan] } });
    expect((await t.query(api.agent.chats, {}))[0]!.title).toBe('Compare with @Field notes and @Paint the rowboat, and @Harbor plan again'.slice(0, 60));
  });

  it('says so when a named document is gone, and names chips in earlier messages without sending them again', async () => {
    vi.useFakeTimers();
    const { t, notes } = await setup();
    const first = await t.mutation(api.agent.send, { text: `What's in <@doc:${notes}|Field notes>?`, today: '2026-12-10', timezone: 'America/New_York' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await t.mutation(api.documents.remove, { id: notes, revision: 0 });
    await t.mutation(api.agent.send, { chatId: first.chatId, text: `And now <@doc:${notes}|Field notes>?`, today: '2026-12-10', timezone: 'America/New_York' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const users = (await prompts()).at(-1)!.filter((m) => m.role === 'user').map((m) => m.content);
    expect(users[0]).toContain(`[the user named with @: @Field notes is the document [${notes}]]`);
    expect(users[0]).not.toContain('Gulls nest');
    expect(users.at(-1)).toContain('This document no longer exists.');
  });
});
