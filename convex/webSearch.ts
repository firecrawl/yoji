// Web search for plain Chats: a Firecrawl key (Settings › Chats; the deployment's FIRECRAWL_API_KEY when none is
// added), sealed like every stored key (tokens.ts), else the workspace's own web search (convex/extensions.ts) on the
// agent connection's token, and a switch that is on until the person turns it off. With a key
// and the switch on, a plain chat's reply can call web_search and web_fetch (src/shared/webSearch.ts); each call shows
// as a step on the reply, and the pages its answer cites show under it.
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalMutation, internalQuery, type ActionCtx, type QueryCtx } from './_generated/server';
import { userAction, userMutation, userQuery } from './lib';
import { accessToken } from './integrations';
import { convexExtensions } from './extensions';
import * as firecrawl from './providers/firecrawl';
import type { ToolKit } from './providers/models';
import { ProviderError } from './providers/shared';
import { bindRow, openToken, sealInput } from './tokens';
import { CANVAS } from '../src/shared/canvasAgent';
import { answerSources, readStep, searchedStep, unavailableStep, unreadStep, WEB_FETCH, WEB_LIMITS, WEB_SEARCH, WEB_TOOLS, type WebOff } from '../src/shared/webSearch';

declare const process: { env: Record<string, string | undefined> };

/** The prefs row that holds the switch: 'off' when the person turned web search off, absent while it's on. */
const SWITCH = 'chatWebSearch';
/** The prefs row that holds when the workspace last refused web search; chats try it again RETRY after that. */
const REFUSED = 'chatWebWorkspace';
const RETRY = 60 * 60_000;

const envKey = (): string | null => process.env.FIRECRAWL_API_KEY?.trim() || null;
const keyRow = (ctx: QueryCtx) => ctx.db.query('webKeys').withIndex('by_service', (q) => q.eq('service', 'firecrawl')).first();
const switchRow = (ctx: QueryCtx) => ctx.db.query('prefs').withIndex('by_name', (q) => q.eq('name', SWITCH)).unique();
const refusedRow = (ctx: QueryCtx) => ctx.db.query('prefs').withIndex('by_name', (q) => q.eq('name', REFUSED)).unique();

/**
 * The workspace's own web search, used while no key is set: null when this deployment has none or its agent
 * connection isn't signed in, 'unavailable' for an hour after it refused, else 'on'.
 */
async function workspace(ctx: QueryCtx): Promise<{ state: 'on' | 'unavailable'; refused: boolean } | null> {
  if (!convexExtensions.web) return null;
  const c = await ctx.db.query('connections').withIndex('by_provider', (q) => q.eq('provider', CANVAS)).first();
  if (!c || c.signedOut) return null;
  const at = Number((await refusedRow(ctx))?.value);
  return { state: at && Date.now() - at < RETRY ? 'unavailable' : 'on', refused: !!at };
}

/**
 * What Settings › Chats and the chat pane show: the key added (never the key itself), whether the deployment has its
 * own, the switch, and `on`: whether a chat searches the web right now.
 */
export const status = userQuery({
  args: {},
  handler: async (ctx) => {
    const [row, sw, ws] = await Promise.all([keyRow(ctx), switchRow(ctx), workspace(ctx)]);
    const enabled = sw?.value !== 'off', env = !!envKey();
    return { firecrawl: row ? { connectedAt: row.createdAt } : null, env, workspace: ws?.state ?? null, enabled, on: enabled && (!!row || env || ws?.state === 'on') };
  },
});

/** Adds a Firecrawl key: checked with Firecrawl first (its credit balance, which costs nothing), then stored sealed. */
export const connect = userAction({
  args: { apiKey: v.string() },
  handler: async (ctx, { apiKey }): Promise<void> => {
    const key = apiKey.trim();
    if (!key) throw new ConvexError('Paste your Firecrawl API key');
    try {
      await firecrawl.checkKey(key);
    } catch (e) {
      throw e instanceof ProviderError ? new ConvexError(e.message) : e;
    }
    await bindRow(ctx, 'webKeys', await ctx.runMutation(internal.webSearch.saveKey, { apiKey: await sealInput(key, { table: 'webKeys', field: 'apiKey', id: '' }) }));
  },
});

export const saveKey = internalMutation({
  args: { apiKey: v.string() },
  handler: async (ctx, { apiKey }): Promise<Id<'webKeys'>> => {
    for (const r of await ctx.db.query('webKeys').withIndex('by_service', (q) => q.eq('service', 'firecrawl')).collect()) await ctx.db.delete(r._id);
    return ctx.db.insert('webKeys', { service: 'firecrawl', apiKey, createdAt: Date.now() });
  },
});

/** Removes the Firecrawl key; chats search on the deployment's key or the workspace's search if there is one, else not at all. */
export const disconnect = userMutation({
  args: {},
  handler: async (ctx): Promise<void> => {
    for (const r of await ctx.db.query('webKeys').withIndex('by_service', (q) => q.eq('service', 'firecrawl')).collect()) await ctx.db.delete(r._id);
  },
});

/** Turns web search in Chats on or off. */
export const setEnabled = userMutation({
  args: { enabled: v.boolean() },
  handler: async (ctx, { enabled }): Promise<void> => {
    const row = await switchRow(ctx);
    if (enabled && row) await ctx.db.delete(row._id);
    else if (!enabled && !row) await ctx.db.insert('prefs', { name: SWITCH, value: 'off' });
    else if (!enabled && row && row.value !== 'off') await ctx.db.patch(row._id, { value: 'off' });
  },
});

/**
 * What a reply searches on: the sealed key with its row, else the deployment's, else the workspace's search (and
 * whether it refused before), or why it can't search.
 */
export const config = internalQuery({
  args: {},
  handler: async (ctx): Promise<{ sealed: { id: Id<'webKeys'>; apiKey: string } } | { env: true } | { workspace: { refused: boolean } } | { off: WebOff }> => {
    if ((await switchRow(ctx))?.value === 'off') return { off: 'off' };
    const row = await keyRow(ctx);
    if (row) return { sealed: { id: row._id, apiKey: row.apiKey } };
    if (envKey()) return { env: true };
    const ws = await workspace(ctx);
    if (!ws) return { off: 'noKey' };
    return ws.state === 'on' ? { workspace: { refused: ws.refused } } : { off: 'unavailable' };
  },
});

/** Records that the workspace refused web search now (`at`), or that it answers again (null). */
export const markRefused = internalMutation({
  args: { at: v.union(v.number(), v.null()) },
  handler: async (ctx, { at }): Promise<void> => {
    const row = await refusedRow(ctx);
    if (at === null) return void (row && (await ctx.db.delete(row._id)));
    if (row) await ctx.db.patch(row._id, { value: String(at) });
    else await ctx.db.insert('prefs', { name: REFUSED, value: String(at) });
  },
});

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n\n(Cut at ${n} characters.)` : s);

/**
 * A reply's web tools, or why it has none. Each call is recorded as a step on the reply (`messageId`) while it runs;
 * after WEB_LIMITS.calls calls the tools answer that the reply has to use what it has. `sources` picks the pages an
 * answer cites from what the calls saw.
 */
export async function webTools(ctx: ActionCtx, messageId: Id<'agentMessages'>): Promise<{ kit: ToolKit; sources: (answer: string) => ReturnType<typeof answerSources> } | { off: WebOff }> {
  const c = await ctx.runQuery(internal.webSearch.config, {});
  if ('off' in c) return c;
  const web = 'workspace' in c ? await workspaceSearch(ctx, c.workspace.refused) : await keySearch(c);
  if (!web) return { off: 'noKey' };
  const seen: string[] = [], read: string[] = [];
  let calls = 0, refused = false;
  const step = (text: string) => ctx.runMutation(internal.agent.progress, { messageId, step: text });
  const failed = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const unavailable = async () => {
    if (!refused) (refused = true, await step(unavailableStep));
    return UNAVAILABLE;
  };
  const kit: ToolKit = {
    specs: WEB_TOOLS,
    rounds: WEB_LIMITS.rounds,
    async run(name, args) {
      if (refused) return UNAVAILABLE;
      if (++calls > WEB_LIMITS.calls) return 'No more web requests in this reply. Answer from what you have.';
      if (name === WEB_SEARCH) {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) return 'web_search needs a query.';
        await step(searchedStep(query));
        try {
          const found = await web.search(query, WEB_LIMITS.results);
          seen.push(...found.map((f) => f.url));
          return found.length ? found.map((f, i) => `${i + 1}. ${f.title || f.url}\n   ${f.url}${f.description ? `\n   ${f.description.replace(/\s+/g, ' ').slice(0, WEB_LIMITS.snippetChars)}` : ''}`).join('\n') : 'No results.';
        } catch (e) {
          if (web.refused(e)) return unavailable();
          return `The search failed: ${failed(e)}`;
        }
      }
      if (name === WEB_FETCH) {
        const url = typeof args.url === 'string' ? args.url.trim() : '';
        if (!/^https?:\/\/[^\s]+$/i.test(url)) return 'web_fetch needs a full http or https address.';
        try {
          const page = await web.scrape(url);
          seen.push(url, page.url);
          read.push(page.url);
          await step(readStep(page.url));
          return `${page.title ? `${page.title}\n` : ''}${page.url}\n\n${clip(page.markdown.trim(), WEB_LIMITS.pageChars) || '(The page has no text.)'}`;
        } catch (e) {
          if (web.refused(e)) return unavailable();
          await step(unreadStep(url));
          return `Couldn't read ${url}: ${failed(e)}`;
        }
      }
      return `There is no tool named ${name}.`;
    },
  };
  return { kit, sources: (answer) => answerSources(answer, seen, read) };
}

const UNAVAILABLE = "Web search isn't available in this workspace yet. Answer from what you know and say plainly that it may be out of date.";

/** Search and read on one source, and whether an error means that source doesn't serve web search at all. */
interface WebSource {
  search(query: string, limit: number): Promise<firecrawl.Found[]>;
  scrape(url: string): Promise<firecrawl.Page>;
  refused(e: unknown): boolean;
}

async function keySearch(c: { sealed: { id: Id<'webKeys'>; apiKey: string } } | { env: true }): Promise<WebSource> {
  const key = 'sealed' in c ? await openToken(c.sealed.apiKey, { table: 'webKeys', field: 'apiKey', id: c.sealed.id }) : envKey()!;
  return { search: (query, limit) => firecrawl.search(key, query, limit), scrape: (url) => firecrawl.scrape(key, url), refused: () => false };
}

/**
 * The workspace's search on the agent connection's token. A refusal marks it unavailable for RETRY, so chats are told
 * they can't search instead of trying on every reply; the first answer after one clears it.
 */
async function workspaceSearch(ctx: ActionCtx, wasRefused: boolean): Promise<WebSource | null> {
  const web = convexExtensions.web, c = await ctx.runQuery(internal.ai.canvasConnection, {});
  if (!web || !c || c.signedOut) return null;
  const token = await accessToken(ctx, c);
  let cleared = !wasRefused;
  const answered = async <T>(p: Promise<T>): Promise<T> => {
    try {
      const r = await p;
      if (!cleared) (cleared = true, await ctx.runMutation(internal.webSearch.markRefused, { at: null }));
      return r;
    } catch (e) {
      if (web.refused(e)) await ctx.runMutation(internal.webSearch.markRefused, { at: Date.now() });
      throw e;
    }
  };
  return { search: (query, limit) => answered(web.search(token, query, limit)), scrape: (url) => answered(web.scrape(token, url)), refused: (e) => web.refused(e) };
}
