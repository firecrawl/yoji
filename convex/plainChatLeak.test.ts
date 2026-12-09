// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';
import { canvasAgent } from './canvasAgent.fixture';
import { sealedBefore } from './sealed.fixture';
import { UNFINISHED } from './turns';
import { CANVAS, CANVAS_NAME } from '../src/shared/canvasAgent';
import { LEAKED_FETCH } from '../src/shared/toolCallText.fixture';

// Dec 2: a plain chat on the house model (text only, web tools on the text protocol) asked where Horde buy Alterac
// Valley gear in WoW Forever. The model searched once, then wrote its page read as a tag in Anthropic's namespace, left
// open, and that tag was saved as the whole answer. Here the same replies come from a fake house model and a fake
// Firecrawl: the call runs and the answer comes back; markup that can't run gets one more go, then ends as a reply that
// couldn't finish, never as markup; a provider's own tool route gets the same one recovery; and Try again runs it again.

const extensions = vi.hoisted(() => ({ messages: [] as { role: string; content: string }[][], replies: [] as string[] }));
vi.mock('@extensions/convex', () => ({ default: { model: { id: 'brain', name: 'Brain', model: 'house', generate: async (_token: string, messages: { role: string; content: string }[]) => (extensions.messages.push(messages), { text: extensions.replies.shift() ?? 'From the brain.', claude: true, finish: 'stop', cost: null }) } } }));

const modules = import.meta.glob('./**/*.ts');
const ENC = btoa(String.fromCharCode(...new Uint8Array(32).fill(5)));
const Q = 'in wow forever, where does horde buy alterac valley gear, what’s the zone and waypoint';
const SEARCH = '<web_search>WoW Forever Alterac Valley Horde gear vendor location</web_search>';
const PAGE = 'https://www.warcrafttavern.com/forever/guides/pvp-vendors/';
const ANSWER = 'Horde buy Alterac Valley gear from the Frostwolf quartermaster in Alterac Mountains, at /way 62.6 59.1 by the Frostwolf Keep entrance, and from the PvP vendors in Orgrimmar’s Hall of Legends ([warcrafttavern.com](' + PAGE + ')).';
const LOCAL = 'http://localhost:11434/v1/chat/completions';

type Call = { url: string; body: any };
let calls: Call[] = [];
let local: unknown[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  calls = [];
  local = [];
  extensions.messages = [];
  extensions.replies = [];
  vi.stubEnv('YOJI_ENCRYPTION_KEY', ENC);
  vi.stubEnv('YOJI_ALLOW_PRIVATE_URLS', '1');
  vi.stubEnv('FIRECRAWL_API_KEY', '');
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const c = { url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    if (c.url.endsWith('/models')) return json({ data: [{ id: 'llama' }] });
    if (c.url.endsWith('/team/credit-usage')) return json({ success: true, data: { remainingCredits: 500 } });
    if (c.url.endsWith('/search')) return json({ success: true, data: { web: [{ url: PAGE, title: 'WoW Forever PvP vendors', description: 'Where to buy honor and Alterac Valley gear.' }] } });
    if (c.url.endsWith('/scrape')) return json({ success: true, data: { markdown: '# PvP vendors\n\nHorde: Frostwolf quartermaster, Alterac Mountains /way 62.6 59.1. Hall of Legends, Orgrimmar.', metadata: { title: 'PvP vendors', sourceURL: PAGE, statusCode: 200 } } });
    if (c.url === LOCAL) return json(local.length > 1 ? local.shift() : local[0]);
    return json({}, 404);
  }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** A deployment on the house model (no provider connected), with a Firecrawl key; or on a local server. */
async function setup(route: 'house' | 'local' = 'house') {
  const t = convexTest(schema, modules);
  await t.mutation(api.data.init, {});
  if (route === 'house') await t.run(async (ctx) => ctx.db.insert('connections', { provider: CANVAS, agent: canvasAgent(), accountId: 'u1', label: CANVAS_NAME, status: 'active', accessToken: await sealedBefore('agent-token'), createdAt: 1 }));
  else await t.action(api.models.connect, { kind: 'openaiCompatible', apiKey: '', baseUrl: 'http://localhost:11434/v1', model: 'llama' });
  await t.action(api.webSearch.connect, { apiKey: 'fc-test-key' });
  calls = [];
  return t;
}

async function settle(t: ReturnType<typeof convexTest>, start: () => Promise<unknown>) {
  vi.useFakeTimers();
  await start();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  vi.useRealTimers();
}

async function ask(t: ReturnType<typeof convexTest>, text = Q) {
  let chatId = '';
  await settle(t, async () => ({ chatId } = await t.mutation(api.plainChats.send, { text, today: '2026-12-02', timezone: 'America/New_York' })));
  return { chatId, reply: (await t.query(api.agent.messages, { chatId })).at(-1)! };
}

const firecrawl = () => calls.filter((c) => c.url.startsWith('https://api.firecrawl.dev/')).map((c) => c.url.split('/').pop());

describe('the Dec 2 reply on the house model', () => {
  it('runs the page read the model wrote in its own namespace, left open, and saves the answer it gives next', async () => {
    const t = await setup();
    extensions.replies = [SEARCH, LEAKED_FETCH, ANSWER];
    const { reply } = await ask(t);
    expect(firecrawl()).toEqual(['search', 'scrape']);
    expect(calls.find((c) => c.url.endsWith('/scrape'))!.body.url).toBe(PAGE);
    expect(extensions.messages).toHaveLength(3);
    expect(extensions.messages[2]!.at(-2)).toEqual({ role: 'assistant', content: LEAKED_FETCH });
    expect(extensions.messages[2]!.at(-1)!.content).toContain('Frostwolf quartermaster');
    expect(reply).toMatchObject({ status: 'done', text: ANSWER, steps: ['Searched the web for “WoW Forever Alterac Valley Horde gear vendor location”', 'Read warcrafttavern.com/forever/guides/pvp-vendors'], sources: [{ kind: 'url', id: PAGE, label: 'warcrafttavern.com' }] });
  });

  it('asks once more, with the note in the system prompt, when the markup names nothing it can run, then answers', async () => {
    const t = await setup();
    const stray = '<' + 'ant' + 'ml:open_page>' + PAGE;
    extensions.replies = [SEARCH, stray, ANSWER];
    const { reply } = await ask(t);
    const retry = extensions.messages[2]!;
    expect(retry[0]!.content).toContain('Note from yoji, not from the person');
    expect(retry.slice(1).some((m) => /Note from yoji/.test(m.content))).toBe(false);
    expect(reply).toMatchObject({ status: 'done', text: ANSWER });
  });

  it('ends a reply that slips again as one that couldn’t finish, with no markup, no sources and one recovery only', async () => {
    const t = await setup();
    const stray = '<' + 'ant' + 'ml:open_page>' + PAGE;
    extensions.replies = [SEARCH, stray, stray, ANSWER];
    const { chatId, reply } = await ask(t);
    expect(extensions.messages).toHaveLength(3);
    expect(reply).toMatchObject({ status: 'error', text: UNFINISHED.plain });
    expect(reply.sources).toBeUndefined();
    const row = (await t.query(api.plainChats.list, {})).find((c) => c._id === chatId)!;
    expect(row).toMatchObject({ failed: true, line: UNFINISHED.plain });
  });
});

describe('Try again', () => {
  it('runs the same reply again for a reply saved as markup before this fix, and it reads as failed until then', async () => {
    const t = await setup();
    extensions.replies = ['Hi.'];
    const { chatId, reply } = await ask(t, 'hello');
    await t.run((ctx) => ctx.db.patch(reply._id as never, { text: LEAKED_FETCH, sources: [{ kind: 'url', id: PAGE, label: 'warcrafttavern.com' }] }));
    expect((await t.query(api.plainChats.list, {})).find((c) => c._id === chatId)).toMatchObject({ failed: true, line: UNFINISHED.plain });
    extensions.replies = [ANSWER];
    await settle(t, () => t.mutation(api.plainChats.retry, { messageId: reply._id, today: '2026-12-02', timezone: 'America/New_York' }));
    const all = await t.query(api.agent.messages, { chatId });
    expect(all).toHaveLength(2);
    expect(all[1]).toMatchObject({ _id: reply._id, status: 'done', text: ANSWER });
    expect((await t.query(api.plainChats.list, {})).find((c) => c._id === chatId)!.failed).toBeUndefined();
  });

  it('refuses a reply that finished with an answer, and one that isn’t the newest', async () => {
    const t = await setup();
    extensions.replies = ['First.', 'Second.'];
    const { chatId, reply: first } = await ask(t, 'one');
    await expect(t.mutation(api.plainChats.retry, { messageId: first._id, today: '2026-12-02', timezone: 'UTC' })).rejects.toThrow('can be tried again');
    await t.run((ctx) => ctx.db.patch(first._id as never, { status: 'error', text: 'boom' }));
    await settle(t, () => t.mutation(api.plainChats.send, { chatId, text: 'two', today: '2026-12-02', timezone: 'UTC' }));
    await expect(t.mutation(api.plainChats.retry, { messageId: first._id, today: '2026-12-02', timezone: 'UTC' })).rejects.toThrow('can be tried again');
  });
});

describe('a provider’s own tool calls', () => {
  it('runs a call the model wrote as JSON text instead of a tool call, then answers', async () => {
    const t = await setup('local');
    local = [
      { choices: [{ message: { content: '{"name": "web_fetch", "arguments": {"url": "' + PAGE + '"}}' }, finish_reason: 'stop' }] },
      { choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] },
    ];
    const { reply } = await ask(t);
    expect(firecrawl()).toEqual(['scrape']);
    expect(calls.filter((c) => c.url === LOCAL).at(-1)!.body.messages.at(-1).content).toContain('Frostwolf quartermaster');
    expect(reply).toMatchObject({ status: 'done', text: ANSWER, steps: ['Read warcrafttavern.com/forever/guides/pvp-vendors'] });
  });

  it('asks once more with a system note when the markup names no tool, and ends unfinished when it slips again', async () => {
    const t = await setup('local');
    local = [{ choices: [{ message: { content: '<' + 'ant' + 'ml:lookup>' + PAGE }, finish_reason: 'stop' }] }];
    const { reply } = await ask(t);
    const sent = calls.filter((c) => c.url === LOCAL);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.body.messages[0].content).toContain('wrote a tool call as text');
    expect(reply).toMatchObject({ status: 'error', text: UNFINISHED.plain });
  });
});
