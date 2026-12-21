// The Automations page's backend (src/shared/automations.ts): your Capy automations, read through the Capy connection
// (GET /automations and each one's newest run), turned on or off (POST /automations/{id}/enable or /disable) and run
// now (POST /automations/{id}/trigger). Capy keeps the automations, so yoji stores none of it: each call asks Capy, and
// the apps read it when the page opens and while it stays open.
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { internalQuery } from './_generated/server';
import { capyAction } from './capy';
import { capyRequest, type CapyConn } from './adapters/capy';
import type { Automation, AutomationList, AutomationRun, AutomationRunStatus, AutomationTrigger } from '../src/shared/automations';

/** An automation as GET /automations lists it, the fields yoji reads. */
export type RawAutomation = {
  id: string;
  name: string;
  description: string | null;
  triggers: { type: string; cron?: string; timezone?: string }[];
  singleJamId: string | null;
  enabled: boolean;
  deleted: boolean;
  disabledReason: 'run_as_unavailable' | 'standing_thread_archived' | null;
  runAsKind: 'human' | 'service';
  runAsId: string;
  runCount: number;
  lastTriggeredAt: string | null;
  nextRunAt?: string;
};

/** A run as GET /automations/{id}/runs lists it. */
export type RawRun = { id: string; automationId: string; status: AutomationRunStatus; jamId: string | null; failure: string | null; startedAt: string | null; completedAt: string | null; createdAt: string };

/** The most pages of automations one read follows. */
export const LIST_PAGES = 5;
/** How many newest-run reads go to Capy at once. */
const RUN_READS = 6;

const ID = /^[\w-]{1,128}$/;
const TRIGGERS: Record<string, AutomationTrigger> = { github: 'github', slack: 'slack', sentry: 'sentry', linear: 'linear', incoming_webhook: 'webhook', on_demand: 'demand' };
const time = (s: string | null | undefined): number | undefined => {
  const n = s ? Date.parse(s) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

/** A run as the apps show it. */
export function runOf(r: RawRun): AutomationRun {
  return { status: r.status, at: time(r.completedAt) ?? time(r.startedAt) ?? time(r.createdAt) ?? 0, ...(r.failure ? { failure: r.failure } : {}), ...(r.jamId ? { threadId: r.jamId } : {}) };
}

/** An automation as the apps show it, with its newest run when there is one. */
export function automationOf(a: RawAutomation, run?: RawRun | null): Automation {
  const schedules = a.triggers.flatMap((x) => (x.type === 'schedule' && x.cron && x.timezone ? [{ cron: x.cron, timezone: x.timezone }] : []));
  const triggers = [...new Set(a.triggers.flatMap((x) => (TRIGGERS[x.type] ? [TRIGGERS[x.type]!] : [])))];
  const nextRunAt = time(a.nextRunAt), last = time(a.lastTriggeredAt);
  return {
    id: a.id,
    name: a.name,
    ...(a.description ? { description: a.description } : {}),
    enabled: a.enabled,
    ...(a.disabledReason ? { disabledReason: a.disabledReason } : {}),
    schedules,
    triggers,
    ...(nextRunAt && a.enabled ? { nextRunAt } : {}),
    ...(run ? { lastRun: runOf(run) } : last ? { lastRun: { status: 'completed' as const, at: last } } : {}),
    runCount: a.runCount,
    ...(a.singleJamId ? { threadId: a.singleJamId } : {}),
  };
}

/** Your Capy user, as the In flight refresh last read it (capy.ts readMeta). */
export const me = internalQuery({ args: {}, handler: async (ctx): Promise<string | null> => (await ctx.db.query('capyIssueMeta').first())?.me ?? null });

async function readAll(conn: CapyConn): Promise<RawAutomation[]> {
  const out: RawAutomation[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < LIST_PAGES; page++) {
    const r: { items: RawAutomation[]; cursor?: string | null } = await capyRequest(conn, `/automations?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    out.push(...r.items);
    cursor = r.cursor ?? null;
    if (!cursor) break;
  }
  return out;
}

/** Each automation's newest run, a few reads at a time; one that can't be read keeps none. */
async function newestRuns(conn: CapyConn, items: readonly RawAutomation[]): Promise<Map<string, RawRun>> {
  const runs = new Map<string, RawRun>(), queue = items.filter((a) => a.lastTriggeredAt || a.runCount > 0);
  await Promise.all(Array.from({ length: Math.min(RUN_READS, queue.length) }, async () => {
    for (let a = queue.shift(); a; a = queue.shift()) {
      const id = a.id;
      const r = await capyRequest<{ items: RawRun[] }>(conn, `/automations/${encodeURIComponent(id)}/runs?limit=1`).catch(() => null);
      if (r?.items[0]) runs.set(id, r.items[0]);
    }
  }));
  return runs;
}

/**
 * The automations that run as you, each with its newest run. Until yoji knows your Capy user (the In flight refresh
 * reads it), every automation the key can see, marked `mine: false`.
 */
export const list = capyAction({
  args: {},
  handler: async (ctx, _args, conn): Promise<AutomationList> => {
    const [all, you] = await Promise.all([readAll(conn), ctx.runQuery(internal.automations.me, {})]);
    const items = all.filter((a) => !a.deleted && (!you || (a.runAsKind === 'human' && a.runAsId === you)));
    const runs = await newestRuns(conn, items);
    return { items: items.map((a) => automationOf(a, runs.get(a.id))), mine: !!you, at: Date.now() };
  },
});

/** Turns one automation on or off and answers it as Capy now has it, with its newest run. */
export const setEnabled = capyAction({
  args: { id: v.string(), enabled: v.boolean() },
  handler: async (_ctx, { id, enabled }, conn): Promise<Automation> => {
    if (!ID.test(id)) throw new ConvexError('Unknown automation');
    const a = await capyRequest<RawAutomation>(conn, `/automations/${encodeURIComponent(id)}/${enabled ? 'enable' : 'disable'}`, { method: 'POST' });
    const run = (await capyRequest<{ items: RawRun[] }>(conn, `/automations/${encodeURIComponent(id)}/runs?limit=1`).catch(() => null))?.items[0];
    return automationOf(a, run);
  },
});

/** Starts a run now, whether the automation is on or off; the same requestId never starts two. */
export const run = capyAction({
  args: { id: v.string(), requestId: v.string() },
  handler: async (_ctx, { id, requestId }, conn): Promise<AutomationRun> => {
    if (!ID.test(id)) throw new ConvexError('Unknown automation');
    if (!requestId || requestId.length > 160) throw new ConvexError('Bad request id');
    return runOf(await capyRequest<RawRun>(conn, `/automations/${encodeURIComponent(id)}/trigger`, { method: 'POST', body: JSON.stringify({ requestId }) }));
  },
});
