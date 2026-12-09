// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';
import { UNFINISHED } from './turns';
import { canvasAgent } from './canvasAgent.fixture';
import { sealedBefore } from './sealed.fixture';
import { CANVAS, CANVAS_NAME } from '../src/shared/canvasAgent';
import { ASK, LEAKED, LEAKED_RAW } from '../src/shared/agentStep.fixture';
import { replyLeaked } from '../src/shared/agentReply';
import { retryOf } from '../src/shared/agentView';

// A yoji Agent turn on the house model that corrected itself partway: prose to nobody, then the proposal. It ends as
// the proposal card, nothing created until Apply, and step JSON never lands in the reply. A reply saved before the fix
// draws as one that couldn't finish, and Try again on it gives the card.

const extensions = vi.hoisted(() => ({ replies: [] as string[], messages: [] as { role: string; content: string }[][] }));
vi.mock('@extensions/convex', () => ({ default: { model: { id: 'brain', name: 'Brain', model: 'house', generate: async (_token: string, messages: { role: string; content: string }[]) => (extensions.messages.push(messages), { text: extensions.replies.shift() ?? '{"reply": "Done."}', claude: true, finish: 'stop', cost: null }) } } }));

const modules = import.meta.glob('./**/*.ts');
const ENC = btoa(String.fromCharCode(...new Uint8Array(32).fill(5)));
const READ = '{"note": "Reading playbooks", "calls": [{"tool": "listPlaybooks", "args": {}}], "propose": false}';
const ANSWER = '{"reply": "Ten tasks are waiting for Apply: a visual and a launch session for each launch."}';

beforeEach(() => {
  extensions.replies = [];
  extensions.messages = [];
  vi.stubEnv('YOJI_ENCRYPTION_KEY', ENC);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function setup() {
  const t = convexTest(schema, modules);
  await t.mutation(api.data.init, {});
  await t.mutation(api.projects.create, { name: 'Launches', color: 'red' });
  await t.mutation(api.tasks.create, { task: { status: 'done', priority: 0, tags: [], length: 60, notes: '', link: '', title: 'Old launch visual', owner: { id: 'U1', name: 'Mara Lind' } }, day: '2026-11-20' });
  await t.run(async (ctx) => ctx.db.insert('connections', { provider: CANVAS, agent: canvasAgent(), accountId: 'u1', label: CANVAS_NAME, status: 'active', accessToken: await sealedBefore('agent-token'), createdAt: 1 }));
  return t;
}

async function ask(t: ReturnType<typeof convexTest>, text: string, chatId?: string) {
  vi.useFakeTimers();
  const s = await t.mutation(api.agent.send, { text, today: '2026-12-04', timezone: 'America/New_York', ...(chatId ? { chatId } : {}) });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  vi.useRealTimers();
  const all = await t.query(api.agent.messages, { chatId: s.chatId });
  return { all, chatId: s.chatId, reply: all.find((m) => m._id === s.messageId)! };
}

const taskCount = async (t: ReturnType<typeof convexTest>) => t.run(async (ctx) => (await ctx.db.query('tasks').collect()).length);

describe('yoji Agent: a step the model corrected partway', () => {
  for (const [name, text] of [['as saved', LEAKED], ['as sent, markup first', LEAKED_RAW], ['fenced', `\`\`\`json\n${LEAKED.split('\n\n').pop()}\n\`\`\`\n\nTell me if you want other days.`]] as const) {
    it(`ends as the proposal card, nothing created (${name})`, async () => {
      const t = await setup();
      const before = await taskCount(t);
      extensions.replies.push(READ, text, ANSWER);
      const { reply } = await ask(t, ASK);
      expect(reply).toMatchObject({ status: 'done', text: 'Ten tasks are waiting for Apply: a visual and a launch session for each launch.' });
      expect(reply.cards).toHaveLength(1);
      expect(reply.cards[0]).toMatchObject({ kind: 'edit', state: 'proposed' });
      expect(reply.cards[0]!.lines).toHaveLength(10);
      expect(reply.cards[0]!.lines.map((l) => l.check ?? null)).toEqual(['nextWeek', null, null, null, null, null, null, null, null, null]);
      expect(await taskCount(t)).toBe(before);
      expect(extensions.messages).toHaveLength(3);
      expect(JSON.stringify(extensions.messages[2]!.at(-1))).toContain('flags 1 date(s) to check');
    });
  }

  it('never saves step JSON it could not read twice: it ends as one that could not finish', async () => {
    const t = await setup();
    const broken = 'Here is the plan:\n\n{"note": "Plan", "propose": true, "calls": [{"tool": "createTask", "args": {"title": "Alpha"}}';
    extensions.replies.push(broken, broken);
    const { reply } = await ask(t, ASK);
    expect(extensions.messages).toHaveLength(2);
    expect(JSON.stringify(extensions.messages[1]![0])).toContain('wasn’t one JSON object');
    expect(reply).toMatchObject({ status: 'error', text: UNFINISHED.agent });
  });

  it('still keeps an answer written as plain prose twice', async () => {
    const t = await setup();
    extensions.replies.push('The launches are next week.', 'The launches are next week.');
    const { reply } = await ask(t, 'when are the launches?');
    expect(reply).toMatchObject({ status: 'done', text: 'The launches are next week.' });
  });

  it('the reply saved before the fix draws with Try again, and Try again gives the card', async () => {
    const t = await setup();
    extensions.replies.push(READ);
    const first = await ask(t, ASK);
    await t.run(async (ctx) => ctx.db.patch(first.reply._id as never, { text: LEAKED, status: 'done', cards: [] }));
    const all = await t.query(api.agent.messages, { chatId: first.chatId });
    const old = all.find((m) => m._id === first.reply._id)!;
    expect(replyLeaked(old)).toBe(true);
    const again = retryOf(all, old._id)!;
    expect(again.text).toBe(ASK);
    const before = await taskCount(t);
    extensions.messages = [];
    extensions.replies.push(READ, LEAKED, ANSWER);
    const { reply } = await ask(t, again.text, first.chatId);
    expect(reply.cards[0]).toMatchObject({ state: 'proposed' });
    expect(reply.cards[0]!.lines).toHaveLength(10);
    expect(await taskCount(t)).toBe(before);
    expect(JSON.stringify(extensions.messages[0])).not.toContain('Proposing 5 visual tasks');
  });
});
