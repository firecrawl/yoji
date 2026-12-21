// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';
import { canvasAgent } from './canvasAgent.fixture';
import { sealedBefore } from './sealed.fixture';
import { CANVAS, CANVAS_NAME } from '../src/shared/canvasAgent';

// Files on a question to yoji Agent go to its model as a plain chat's do: text files as their words in the question on
// every model, images and PDFs as base64 blocks for Anthropic and image_url parts for an OpenAI-compatible server, on
// every step of the turn and again on later turns within the budget.
// Send refuses what the chat's model can't read, and the message keeps them, so the chat shows them and Try again resends them.

const extensions = vi.hoisted(() => ({ messages: [] as unknown[] }));
vi.mock('@extensions/convex', () => ({ default: { model: { id: 'brain', name: 'Brain', model: 'house', generate: async (_token: string, messages: unknown[]) => (extensions.messages.push(messages), { text: '{"reply": "From the brain."}', claude: true, finish: 'stop', cost: null }) } } }));

const modules = import.meta.glob('./**/*.ts');
const ENC = btoa(String.fromCharCode(...new Uint8Array(32).fill(5)));
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG64 = btoa(String.fromCharCode(...PNG));
const PDF = new TextEncoder().encode('%PDF-1.7 tiny');
const PDF64 = btoa(String.fromCharCode(...PDF));
const ANTHROPIC = 'https://api.anthropic.com/v1/messages';
const LOCAL = 'http://localhost:11434/v1/chat/completions';

let sent: { url: string; body: any }[] = [];
let replies: string[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  sent = [];
  replies = [];
  extensions.messages = [];
  vi.stubEnv('YOJI_ENCRYPTION_KEY', ENC);
  vi.stubEnv('YOJI_ALLOW_PRIVATE_URLS', '1');
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input), body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (url.endsWith('/models') || url.endsWith('/models?limit=100')) return json({ data: [{ id: 'claude-sonnet-9' }, { id: 'llava' }] });
    if (url !== ANTHROPIC && url !== LOCAL) return json({}, 404);
    sent.push({ url, body });
    const text = replies.shift() ?? '{"reply": "A cat on a mat."}';
    return json(url === ANTHROPIC ? { content: [{ type: 'text', text }], stop_reason: 'end_turn' } : { choices: [{ message: { content: text }, finish_reason: 'stop' }] });
  }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function setup() {
  const t = convexTest(schema, modules);
  await t.mutation(api.data.init, {});
  const claude = (await t.action(api.models.connect, { kind: 'anthropic', apiKey: 'sk-ant', model: 'claude-sonnet-9' })) as string;
  const local = (await t.action(api.models.connect, { kind: 'openaiCompatible', apiKey: '', baseUrl: 'http://localhost:11434/v1', model: 'llava' })) as string;
  sent = [];
  return { t, claude: { provider: claude, model: 'claude-sonnet-9' }, local: { provider: local, model: 'llava' } };
}

type T = ReturnType<typeof convexTest>;
const store = (t: T, bytes: Uint8Array<ArrayBuffer>, type: string) => t.run((ctx) => ctx.storage.store(new Blob([bytes], { type })));

async function ask(t: T, args: { text: string; chatId?: string; model?: { provider: string; model: string }; files?: { storageId: Id<'_storage'>; name: string }[]; requestId?: string }) {
  vi.useFakeTimers();
  const s = await t.mutation(api.agent.send, { today: '2026-12-10', timezone: 'America/New_York', ...args });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  vi.useRealTimers();
  const messages = await t.query(api.agent.messages, { chatId: s.chatId });
  return { ...s, messages, reply: messages.find((m) => m._id === s.messageId)! };
}

/** The user turns of one model call, last one last. */
const userTurns = (body: any): any[] => body.messages.filter((m: any) => m.role === 'user');

describe('yoji Agent attachments', () => {
  it('sends an image and a PDF to Anthropic as base64 blocks with the question, keeps them on the message, and shows them with links', async () => {
    const { t, claude } = await setup();
    const img = await store(t, PNG, 'image/png'), pdf = await store(t, PDF, 'application/pdf');
    const r = await ask(t, { text: 'What is in these?', model: claude, files: [{ storageId: img, name: 'cat.png' }, { storageId: pdf, name: 'brief.pdf' }] });
    expect(r.reply).toMatchObject({ status: 'done', text: 'A cat on a mat.' });
    expect(sent).toHaveLength(1);
    const last = userTurns(sent[0]!.body).at(-1)!;
    expect(last.content.slice(0, 2)).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG64 } },
      { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: PDF64 } },
    ]);
    expect(JSON.stringify(last.content.slice(2))).toContain('What is in these?');
    expect(JSON.stringify(last.content.slice(2))).toContain('[Attached: cat.png, brief.pdf]');
    const mine = r.messages.find((m) => m.role === 'user')!;
    expect(mine.files).toEqual([
      { name: 'cat.png', type: 'image/png', bytes: PNG.length, url: expect.stringContaining('http') },
      { name: 'brief.pdf', type: 'application/pdf', bytes: PDF.length, url: expect.stringContaining('http') },
    ]);
    expect(mine.fileIds).toEqual([img, pdf]);
  });

  it('sends a photo as an image_url part on every step of the turn, and again on the next question', async () => {
    const { t, local } = await setup();
    const img = await store(t, PNG, 'image/png');
    replies.push('{"calls": [{"tool": "findTasks", "args": {"text": "cat"}}]}', '{"reply": "A cat, and no cat tasks."}');
    const first = await ask(t, { text: 'Any tasks about this?', model: local, files: [{ storageId: img, name: 'cat.png' }] });
    expect(first.reply.text).toBe('A cat, and no cat tasks.');
    expect(sent).toHaveLength(2);
    for (const call of sent) expect(userTurns(call.body)[0].content).toContainEqual({ type: 'image_url', image_url: { url: `data:image/png;base64,${PNG64}` } });
    sent = [];
    await ask(t, { text: 'And its colour?', chatId: first.chatId });
    const turns = userTurns(sent[0]!.body);
    expect(turns[0].content).toContainEqual({ type: 'image_url', image_url: { url: `data:image/png;base64,${PNG64}` } });
    expect(turns.at(-1)!.content).toContain('And its colour?');
  });

  it('takes a message that is only files, and names the new chat after the first one', async () => {
    const { t, local } = await setup();
    const img = await store(t, PNG, 'image/png');
    const r = await ask(t, { text: '  ', model: local, files: [{ storageId: img, name: 'receipt.png' }] });
    expect(r.reply.status).toBe('done');
    const chats = await t.query(api.agent.chats, {});
    expect(chats.find((c) => c._id === r.chatId)?.title).toBe('receipt.png');
    expect(userTurns(sent[0]!.body).at(-1)!.content).toContainEqual({ type: 'text', text: '[Attached: receipt.png]' });
  });

  it('refuses what the model cannot read, and an empty message with nothing attached', async () => {
    const { t, local } = await setup();
    const pdf = await store(t, PDF, 'application/pdf'), img = await store(t, PNG, 'image/png');
    await expect(ask(t, { text: 'Read this', model: local, files: [{ storageId: pdf, name: 'brief.pdf' }] })).rejects.toThrow('brief.pdf can’t go to llava: it reads text files and PNG, JPEG, GIF and WebP images.');
    await expect(ask(t, { text: ' ', model: local })).rejects.toThrow('Type a message');
    const eleven = Array.from({ length: 11 }, (_, i) => ({ storageId: img, name: `p${i}.png` }));
    await expect(ask(t, { text: 'All of these', model: local, files: eleven })).rejects.toThrow('Attach at most 10 files to one message');
    const gone = await store(t, PNG, 'image/png');
    await t.run((ctx) => ctx.storage.delete(gone));
    await expect(ask(t, { text: 'This one', model: local, files: [{ storageId: gone, name: 'gone.png' }] })).rejects.toThrow('gone.png didn’t upload. Attach it again.');
    expect(sent).toHaveLength(0);
  });

  it('refuses images on the house model, which reads text only, naming the model', async () => {
    const { t } = await setup();
    for (const p of await t.run((ctx) => ctx.db.query('modelProviders').collect())) await t.mutation(api.models.remove, { id: p._id });
    await t.run(async (ctx) => ctx.db.insert('connections', { provider: CANVAS, agent: canvasAgent(), accountId: 'u1', label: CANVAS_NAME, status: 'active', accessToken: await sealedBefore('agent-token'), createdAt: 1 }));
    const img = await store(t, PNG, 'image/png');
    await expect(ask(t, { text: 'What is this?', files: [{ storageId: img, name: 'cat.png' }] })).rejects.toThrow('cat.png can’t go to house: it reads text files.');
  });

  it('takes a .md on the house model and gives the model its words in the question', async () => {
    const { t } = await setup();
    for (const p of await t.run((ctx) => ctx.db.query('modelProviders').collect())) await t.mutation(api.models.remove, { id: p._id });
    await t.run(async (ctx) => ctx.db.insert('connections', { provider: CANVAS, agent: canvasAgent(), accountId: 'u1', label: CANVAS_NAME, status: 'active', accessToken: await sealedBefore('agent-token'), createdAt: 1 }));
    const md = await store(t, new TextEncoder().encode('# Orbit launch plan\n\n- Confirm launch product facts\n'), '');
    const r = await ask(t, { text: 'Turn this into tasks', files: [{ storageId: md, name: 'orbit-launch-plan.md' }] });
    expect(r.reply).toMatchObject({ status: 'done', text: 'From the brain.' });
    const turns = extensions.messages[0] as { role: string; content: string; files?: unknown }[];
    const last = turns.filter((m) => m.role === 'user').at(-1)!;
    expect(last.content).toContain('Turn this into tasks');
    expect(last.content).toContain('<file name="orbit-launch-plan.md">\n# Orbit launch plan\n\n- Confirm launch product facts\n</file>');
    expect(last).not.toHaveProperty('files');
    expect(r.messages.find((m) => m.role === 'user')!.files).toEqual([{ name: 'orbit-launch-plan.md', type: 'text/markdown', bytes: 52, url: expect.stringContaining('http') }]);
  });

  it('sends a text file to Anthropic as words in the question, not as a document block', async () => {
    const { t, claude } = await setup();
    const json = await store(t, new TextEncoder().encode('{"launch": "Dec 23"}'), 'application/json');
    await ask(t, { text: 'When is launch?', model: claude, files: [{ storageId: json, name: 'plan.json' }] });
    const last = userTurns(sent[0]!.body).at(-1)!;
    expect(JSON.stringify(last.content)).toContain('<file name=\\"plan.json\\">\\n{\\\"launch\\\": \\\"Dec 23\\\"}\\n</file>');
    expect(JSON.stringify(last.content)).not.toContain('"document"');
  });

  it('checks files against the model the chat started on, not the one a later send names', async () => {
    const { t, local, claude } = await setup();
    const first = await ask(t, { text: 'Hi', model: local });
    const pdf = await store(t, PDF, 'application/pdf');
    await expect(ask(t, { text: 'Read this', chatId: first.chatId, model: claude, files: [{ storageId: pdf, name: 'brief.pdf' }] })).rejects.toThrow('brief.pdf can’t go to llava');
  });

  it('resends the same files on Try again, and deleting the chat deletes them once', async () => {
    const { t, local } = await setup();
    const img = await store(t, PNG, 'image/png');
    const first = await ask(t, { text: 'What is this?', model: local, files: [{ storageId: img, name: 'cat.png' }], requestId: 'q1' });
    const again = await ask(t, { text: 'What is this?', chatId: first.chatId, files: [{ storageId: img, name: 'cat.png' }], requestId: 'q2' });
    expect(again.messages.filter((m) => m.role === 'user').map((m) => m.fileIds)).toEqual([[img], [img]]);
    const same = await t.mutation(api.agent.send, { text: 'What is this?', today: '2026-12-10', timezone: 'America/New_York', chatId: first.chatId, files: [{ storageId: img, name: 'cat.png' }], requestId: 'q2' });
    expect(same.messageId).toBe(again.messageId);
    await t.mutation(api.agent.deleteChat, { chatId: first.chatId });
    expect(await t.run((ctx) => ctx.db.system.get(img))).toBeNull();
    expect(await t.run((ctx) => ctx.db.query('agentMessages').collect())).toEqual([]);
  });
});
