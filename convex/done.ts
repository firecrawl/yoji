// Your agents' finished work for Home's Done this week (home:done): the Capy issues your Captains made or their crews
// were on that Capy closed as done, kept in doneIssues with when each closed. The In flight refresh reads them (capy.ts
// refreshFlight), at most once every READ_EVERY however often it runs, so there's no cron or poll of its own: Capy is
// asked only while an app shows In flight or Home. One read lists the closed issues by Captain and by assignee, newest
// change first, and stops at the first page that reaches past WINDOW_DAYS (usually one call each). An issue is filed
// under the Captain that made it, as each Captain's own issues are listed apart, else under the Captain whose crew
// thread is on it.
import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalMutation, internalQuery, type ActionCtx } from './_generated/server';
import { capyRequest, type CapyConn } from './adapters/capy';
import type { CrewThread } from '../src/shared/captains';
import { doneIssueFields } from './integrationsSchema';

const DAY_MS = 864e5;
/** How far back a read looks: last week from its Monday, and this week up to its Sunday, in any zone. */
export const WINDOW_DAYS = 15;
/** How long a closed issue is kept. */
export const KEEP_DAYS = 35;
/** The least time between two reads. */
export const READ_EVERY = 10 * 60_000;
/** The most pages of 200 one list goes through. */
export const DONE_PAGES = 3;
/** The most ids one list call names. */
const IDS_PER_CALL = 40;
/** The counters row that says when the last read finished. */
export const DONE_READ = 'doneReadAt';

/** A closed Capy issue as GET /issues lists it, as far as Done goes. */
export interface RawClosed { id: string; code: string; title: string; state: { name: string; type: string }; updatedAt: string; closedAt?: string | null; assignees: { kind: string; id: string }[] }

export type DoneIssue = { id: string; code: string; title: string; closedAt: number; captainId?: string };

/** A state that closes an issue without its work done: canceled, a duplicate, won't do. */
const notDone = (name: string) => /cancel|duplicate|won.?t|declin|invalid/i.test(name);

/**
 * The issues done since `since` in one list's pages, filed under `maker` for a list of one Captain's own issues, else
 * under the Captain their crew thread or Captain belongs to.
 */
export function doneRows(items: readonly RawClosed[], owner: ReadonlyMap<string, string>, since: number, maker?: string): DoneIssue[] {
  return items.flatMap((i) => {
    const closedAt = Date.parse(i.closedAt ?? '');
    if (i.state.type !== 'closed' || notDone(i.state.name) || !Number.isFinite(closedAt) || closedAt < since) return [];
    const captainId = maker ?? i.assignees.map((a) => owner.get(a.id)).find(Boolean);
    return [{ id: i.id, code: i.code, title: i.title, closedAt, ...(captainId ? { captainId } : {}) }];
  });
}

/** One filtered list of closed issues, newest change first, until a page reaches past `since`; null when Capy refused it. */
async function closedSince(conn: CapyConn, filter: string, since: number): Promise<{ items: RawClosed[]; whole: boolean } | null> {
  const items: RawClosed[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < DONE_PAGES; page++) {
    const r: { items: RawClosed[]; cursor?: string | null } | null = await capyRequest<{ items: RawClosed[]; cursor?: string | null }>(conn, `/issues?${filter}&match=any&status=closed&order=updated&direction=desc&limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`).catch((e: unknown) => (console.warn(`capy done issues: ${e instanceof Error ? e.message : String(e)}`), null));
    if (!r) return null;
    items.push(...r.items);
    cursor = r.cursor ?? null;
    if (!cursor || r.items.some((i) => Date.parse(i.updatedAt) < since)) return { items, whole: true };
  }
  return { items, whole: false };
}

/**
 * Your agents' issues done in the last WINDOW_DAYS: the closed issues your Captains made (`creator`, one list per Captain,
 * so each is filed under its maker even once its crew thread has left the crew) or that they or a thread in a crew read
 * now is on (`assignee`), done (not canceled) and closed in the window. `whole` says every list
 * reached past the window, so a stored issue in it that's missing has been reopened. Null when nothing could be read.
 */
export async function readDone(conn: CapyConn, crews: ReadonlyMap<string, readonly CrewThread[]>, captains: readonly string[], now: number): Promise<{ rows: DoneIssue[]; since: number; whole: boolean } | null> {
  const since = now - WINDOW_DAYS * DAY_MS, owner = new Map<string, string>();
  for (const id of captains) owner.set(id, id);
  for (const [captainId, crew] of crews) for (const t of crew) owner.set(t.id, captainId);
  const ids = [...owner.keys()], filters: { filter: string; maker?: string }[] = captains.map((id) => ({ filter: `creator=${encodeURIComponent(id)}`, maker: id }));
  for (let n = 0; n < ids.length; n += IDS_PER_CALL) filters.push({ filter: ids.slice(n, n + IDS_PER_CALL).map((id) => `assignee=${encodeURIComponent(id)}`).join('&') });
  const lists = await Promise.all(filters.map(async (f) => ({ maker: f.maker, list: await closedSince(conn, f.filter, since) })));
  if (lists.every((l) => !l.list)) return null;
  const rows = new Map<string, DoneIssue>();
  for (const l of lists) for (const r of doneRows(l.list?.items ?? [], owner, since, l.maker)) if (!rows.get(r.id)?.captainId) rows.set(r.id, r);
  return { rows: [...rows.values()], since, whole: lists.every((l) => l.list?.whole) };
}

/** Reads your agents' done issues when the last read is older than READ_EVERY (called by the In flight refresh). */
export async function refreshDone(ctx: ActionCtx, conn: CapyConn, crews: ReadonlyMap<string, readonly CrewThread[]>, captains: readonly string[]): Promise<void> {
  const now = Date.now();
  if (now - (await ctx.runQuery(internal.done.readAt, {})) < READ_EVERY) return;
  const read = await readDone(conn, crews, captains, now);
  if (read) await ctx.runMutation(internal.done.store, { ...read, now });
}

/** When the last read finished, 0 before the first. */
export const readAt = internalQuery({
  args: {},
  handler: async (ctx): Promise<number> => (await ctx.db.query('counters').withIndex('by_name', (q) => q.eq('name', DONE_READ)).unique())?.value ?? 0,
});

/**
 * Writes the done issues that are new or changed, drops the ones a whole read no longer lists in its window (reopened)
 * and the ones older than KEEP_DAYS, and notes the read.
 */
export const store = internalMutation({
  args: { rows: v.array(v.object(doneIssueFields)), since: v.number(), whole: v.boolean(), now: v.number() },
  handler: async (ctx, { rows, since, whole, now }): Promise<void> => {
    const listed = new Set(rows.map((r) => r.id));
    for (const r of rows) {
      const old = await ctx.db.query('doneIssues').withIndex('by_issue', (q) => q.eq('id', r.id)).unique();
      if (old && old.code === r.code && old.title === r.title && old.closedAt === r.closedAt && old.captainId === r.captainId) continue;
      if (old) await ctx.db.replace(old._id, r);
      else await ctx.db.insert('doneIssues', r);
    }
    for (const old of await ctx.db.query('doneIssues').withIndex('by_closed', (q) => q.gte('closedAt', since)).collect()) if (whole && !listed.has(old.id)) await ctx.db.delete(old._id);
    for (const old of await ctx.db.query('doneIssues').withIndex('by_closed', (q) => q.lt('closedAt', now - KEEP_DAYS * DAY_MS)).collect()) await ctx.db.delete(old._id);
    const mark = await ctx.db.query('counters').withIndex('by_name', (q) => q.eq('name', DONE_READ)).unique();
    if (mark) await ctx.db.patch(mark._id, { value: now });
    else await ctx.db.insert('counters', { name: DONE_READ, value: now });
  },
});
