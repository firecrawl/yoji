// Automations: the Capy automations that run for you (convex/automations.ts), as the Automations page lists them on the
// Mac and the phone. Each shows its schedule in plain words in your time zone, when it runs next, its last run and how
// that went, and whether it's on. The switch turns one on or off and Run now starts a run, both through Capy's API on
// the Capy connection, shown at once and put back with an error when Capy refuses. The list is read when the page
// opens, again every AUTOMATIONS_EVERY while it stays open, and after each change, so no cron reads it in the background.
import { useEffect, useSyncExternalStore } from 'react';
import { t } from './i18n';
import { formatDate, hm } from './time';
import { zoneMinutes } from './timeZone';
import { newRequestId } from './newChat';
import { extensions, type RoutinePlan } from './extensions';

export type AutomationRunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'skipped' | 'cancelled';

/** A cron schedule as Capy keeps it: five fields, read in `timezone`. */
export interface AutomationSchedule { cron: string; timezone: string }

/** What else starts an automation: an event source, a webhook, or only a person. */
export type AutomationTrigger = 'github' | 'slack' | 'sentry' | 'linear' | 'webhook' | 'demand';

export interface AutomationRun { status: AutomationRunStatus; at: number; failure?: string; threadId?: string }

/** One automation as yoji shows it; times are epoch ms. */
export interface Automation {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  /** Why Capy turned it off by itself: the person it runs as is gone, or its standing thread was archived. */
  disabledReason?: 'run_as_unavailable' | 'standing_thread_archived';
  schedules: AutomationSchedule[];
  triggers: AutomationTrigger[];
  nextRunAt?: number;
  lastRun?: AutomationRun;
  runCount: number;
  /** The standing thread each run continues, when it has one. */
  threadId?: string;
}

/** automations:list's answer: `mine` is false when yoji doesn't know your Capy user yet, so the list is every one the key sees. */
export interface AutomationList { items: Automation[]; mine: boolean; at: number }

export type { RoutinePlan };

export interface AutomationGroups {
  /** Each planned routine with the automation that carries it, or none while it isn't set up. */
  routines: { plan: RoutinePlan; automation?: Automation }[];
  scheduled: Automation[];
  events: Automation[];
}

/** How often an open Automations page reads the list again. */
export const AUTOMATIONS_EVERY = 60_000;

/** On first, then the next to run, then by name. */
const order = (a: Automation, b: Automation): number => Number(b.enabled) - Number(a.enabled) || (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity) || a.name.localeCompare(b.name);

const matcher = (match: string): RegExp | null => {
  try {
    return new RegExp(match, 'i');
  } catch {
    return null;
  }
};

/** Planned routines first (each matched to the first automation whose name fits), then the rest: scheduled, then started by events. */
export function groupAutomations(items: readonly Automation[], plans: readonly RoutinePlan[] = extensions.routines ?? []): AutomationGroups {
  const left = [...items].sort(order);
  const routines = plans.map((plan) => {
    const re = matcher(plan.match), at = re ? left.findIndex((a) => re.test(a.name)) : -1;
    return at < 0 ? { plan } : { plan, automation: left.splice(at, 1)[0]! };
  });
  return { routines, scheduled: left.filter((a) => a.schedules.length), events: left.filter((a) => !a.schedules.length) };
}

/** The rows the page lists, top to bottom, for J and K. */
export const automationRows = (g: AutomationGroups): Automation[] => [...g.routines.flatMap((r) => (r.automation ? [r.automation] : [])), ...g.scheduled, ...g.events];

/* ---------- schedules in words ---------- */

type Field = number[] | null;

/** One cron field as the values it allows, or null for every value. Handles *, lists, ranges and steps. */
function field(text: string, min: number, max: number): Field | undefined {
  if (text === '*') return null;
  const out = new Set<number>();
  for (const part of text.split(',')) {
    const m = /^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(part);
    if (!m) return undefined;
    const from = m[1] === '*' ? min : Number(m[1]), to = m[2] !== undefined ? Number(m[2]) : m[1] === '*' || m[3] ? max : from, step = m[3] ? Number(m[3]) : 1;
    if (from < min || to > max || from > to || step < 1) return undefined;
    for (let v = from; v <= to; v += step) out.add(max === 7 && v === 7 ? 0 : v);
  }
  return [...out].sort((a, b) => a - b);
}

/** A date to name weekday `d` (0 Sunday) by, for Intl. */
const weekdayDate = (d: number): Date => new Date(Date.UTC(2024, 0, 7 + d, 12));
const weekdayLong = (d: number): string => formatDate(weekdayDate(d), { weekday: 'long', timeZone: 'UTC' });
const weekdayShort = (d: number): string => formatDate(weekdayDate(d), { weekday: 'short', timeZone: 'UTC' });

const list = (parts: string[]): string => {
  try {
    return new Intl.ListFormat(undefined, { style: 'narrow', type: 'conjunction' }).format(parts);
  } catch {
    return parts.join(', ');
  }
};

/** Minutes `zone` is ahead of `from` at `at`; 0 when either can't be read. */
const zoneShift = (from: string, zone: string, at: number): number => (zoneMinutes(zone, at) ?? 0) - (zoneMinutes(from, at) ?? 0);

/**
 * A cron schedule in plain words, at its times in `zone`: "Every day at 9:00 am", "Every Monday at 8:00 am", "Weekdays at
 * 6:00 am", "Mon, Wed and Fri at 10:00 am", "Every 20 minutes", "Dec 24 at 9:00 am". A schedule kept in another zone is
 * moved to `zone` as it stands at `now`, days included. One it can't put in words comes back as its cron and zone.
 */
export function cronWords(s: AutomationSchedule, zone: string, now = Date.now()): string {
  const raw = t('auto.cron.raw', { cron: s.cron, zone: s.timezone });
  const parts = s.cron.trim().split(/\s+/);
  if (parts.length !== 5) return raw;
  const [mi, ho, dm, mo, dw] = [field(parts[0]!, 0, 59), field(parts[1]!, 0, 23), field(parts[2]!, 1, 31), field(parts[3]!, 1, 12), field(parts[4]!, 0, 7)];
  if (mi === undefined || ho === undefined || dm === undefined || mo === undefined || dw === undefined) return raw;
  if (dm === null && mo === null && dw === null) {
    if (mi === null && ho === null) return t('auto.cron.minutes', { count: 1 });
    const step = /^\*\/(\d+)$/.exec(parts[0]!);
    if (step && ho === null) return t('auto.cron.minutes', { count: Number(step[1]) });
    const hstep = /^\*\/(\d+)$/.exec(parts[1]!);
    if (mi?.length === 1 && hstep) return t('auto.cron.hours', { count: Number(hstep[1]) });
    if (mi?.length === 1 && ho === null) return t('auto.cron.hourly', { minute: String(((mi[0]! + zoneShift(s.timezone, zone, now)) % 60 + 60) % 60).padStart(2, '0') });
  }
  if (!mi || !ho || mi.length * ho.length > 4) return raw;
  const shift = zoneShift(s.timezone, zone, now);
  const times = ho.flatMap((h) => mi.map((m) => h * 60 + m + shift)).sort((a, b) => a - b);
  const days = new Set(times.map((m) => Math.floor(m / 1440)));
  if (days.size !== 1) return raw;
  const dayShift = [...days][0]!;
  const time = list(times.map((m) => hm(((m % 1440) + 1440) % 1440, true)));
  if (dm === null && mo === null && dw === null) return t('auto.cron.daily', { time });
  if (dm === null && mo === null && dw) {
    const ds = [...new Set(dw.map((d) => (((d + dayShift) % 7) + 7) % 7))].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    if (ds.length === 7) return t('auto.cron.daily', { time });
    if (ds.length === 5 && [1, 2, 3, 4, 5].every((d) => ds.includes(d))) return t('auto.cron.weekdays', { time });
    if (ds.length === 1) return t('auto.cron.weekly', { day: weekdayLong(ds[0]!), time });
    return t('auto.cron.days', { days: list(ds.map(weekdayShort)), time });
  }
  if (dm?.length === 1 && dw === null) {
    const day = dm[0]! + dayShift;
    if (mo === null) return day >= 1 && day <= 28 ? t('auto.cron.monthly', { day, time }) : raw;
    if (mo.length === 1) {
      const date = new Date(Date.UTC(2024, mo[0]! - 1, day, 12));
      return t('auto.cron.date', { date: formatDate(date, { month: 'short', day: 'numeric', timeZone: 'UTC' }), time });
    }
  }
  return raw;
}

/** What starts an automation, in words: its schedules, else what it listens for. */
export function scheduleWords(a: Pick<Automation, 'schedules' | 'triggers'>, zone: string, now = Date.now()): string {
  if (a.schedules.length) return a.schedules.map((s) => cronWords(s, zone, now)).join(' · ');
  const on = a.triggers.filter((x) => x !== 'demand');
  return on.length ? list(on.map((x) => t(`auto.on.${x}`))) : t('auto.on.demand');
}

/** The day `at` falls on in `zone`, as YYYY-MM-DD. */
const zoneDay = (at: number, zone: string): string => formatDate(at, { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone }, 'en-CA');

/** The time of day `at` shows in `zone`, in minutes. */
const zoneClock = (at: number, zone: string): number => {
  const d = new Date(at + (zoneMinutes(zone, at) ?? 0) * 60_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};

/** When the next run is, in `zone`: "Today, 10:00 am", "Tomorrow, 9:00 am", "Mon, Dec 21, 8:00 am". */
export function nextWords(at: number, zone: string, now = Date.now()): string {
  const time = hm(zoneClock(at, zone), true), day = zoneDay(at, zone);
  if (day === zoneDay(now, zone)) return t('auto.next.today', { time });
  if (day === zoneDay(now + 86_400_000, zone)) return t('auto.next.tomorrow', { time });
  return t('auto.next.day', { date: formatDate(at, { weekday: 'short', month: 'short', day: 'numeric', timeZone: zone }), time });
}

/** The last run and how it went: "Ran 3h ago", "Failed 2d ago", "Running now", "Not run yet". */
export function lastWords(run: AutomationRun | undefined, now = Date.now()): string {
  if (!run) return t('auto.last.never');
  if (run.status === 'running') return t('auto.last.running');
  if (run.status === 'queued') return t('auto.last.queued');
  const m = Math.floor(Math.max(0, now - run.at) / 60_000);
  const age = m < 60 ? t('time.ageM', { n: Math.max(1, m) }) : m < 1440 ? t('time.ageH', { n: Math.floor(m / 60) }) : t('time.ageD', { n: Math.floor(m / 1440) });
  return t(`auto.last.${run.status}`, { age });
}

/** A last run that went wrong, for the quiet red mark beside it. */
export const runFailed = (run: AutomationRun | undefined): boolean => run?.status === 'failed';

/** What the row says where its next run goes. */
export function nextLine(a: Automation, zone: string, now = Date.now()): string {
  if (!a.enabled) return a.disabledReason ? t(`auto.off.${a.disabledReason}`) : t('auto.off');
  return a.nextRunAt ? nextWords(a.nextRunAt, zone, now) : a.schedules.length ? t('auto.next.none') : t('auto.next.onEvent');
}

/* ---------- the list, with changes shown at once ---------- */

/** What the source does for this page (src/shared/integrations.ts). */
export interface AutomationsApi {
  automations?(): Promise<AutomationList>;
  setAutomation?(id: string, enabled: boolean): Promise<Automation>;
  runAutomation?(id: string, requestId: string): Promise<AutomationRun>;
}

/** A change on its way: the switch's new place, or a run being started. */
export interface Pending { enabled?: boolean; running?: boolean }

export interface AutomationsState {
  list: AutomationList | null;
  error: string | null;
  loading: boolean;
  pending: Readonly<Record<string, Pending>>;
}

/** The list as it shows: each change on its way already applied. */
export function shown(items: readonly Automation[], pending: Readonly<Record<string, Pending>>): Automation[] {
  return items.map((a) => {
    const p = pending[a.id];
    if (!p) return a;
    return { ...a, ...(p.enabled !== undefined ? { enabled: p.enabled, ...(p.enabled ? { disabledReason: undefined } : {}) } : {}), ...(p.running ? { lastRun: { status: 'queued' as const, at: Date.now() } } : {}) };
  });
}

/** The list with Capy's answer for one automation in place of what it had; a run keeps its next run. */
export const withAutomation = (items: readonly Automation[], next: Automation): Automation[] => items.map((a) => (a.id === next.id ? next : a));

/** The list once a run Capy admitted is in: the automation's last run is that run. */
export const withRun = (items: readonly Automation[], id: string, run: AutomationRun): Automation[] => items.map((a) => (a.id === id ? { ...a, lastRun: run, runCount: a.runCount + 1 } : a));

const EMPTY: AutomationsState = { list: null, error: null, loading: false, pending: {} };

type Store = { state: AutomationsState; listeners: Set<() => void>; reading: Promise<void> | null; watchers: number; timer: ReturnType<typeof setInterval> | null; source: AutomationsApi | null };

const stores = new Map<string, Store>();

const storeOf = (scope: string): Store => {
  let s = stores.get(scope);
  if (!s) stores.set(scope, (s = { state: EMPTY, listeners: new Set(), reading: null, watchers: 0, timer: null, source: null }));
  return s;
};

const set = (s: Store, patch: Partial<AutomationsState>): void => {
  s.state = { ...s.state, ...patch };
  for (const l of s.listeners) l();
};

const message = (e: unknown): string => {
  const data = (e as { data?: unknown } | null)?.data;
  return typeof data === 'string' ? data : e instanceof Error ? e.message.replace(/^.*Uncaught ConvexError: /s, '').split('\n')[0]! : String(e);
};

/** Reads the list again, once at a time. */
export function refreshAutomations(scope: string, source: AutomationsApi | null): Promise<void> {
  const s = storeOf(scope);
  if (!source?.automations) return Promise.resolve();
  s.source = source;
  s.reading ??= (async () => {
    set(s, { loading: true });
    try {
      set(s, { list: await source.automations!(), error: null });
    } catch (e) {
      set(s, { error: message(e) });
    } finally {
      set(s, { loading: false });
      s.reading = null;
    }
  })();
  return s.reading;
}

const setPending = (s: Store, id: string, p: Pending | null): void => {
  const { [id]: _, ...rest } = s.state.pending;
  set(s, { pending: p ? { ...rest, [id]: { ...s.state.pending[id], ...p } } : rest });
};

/** Turns an automation on or off, shown at once; rejects with Capy's reason after putting the switch back. */
export async function setAutomationEnabled(scope: string, source: AutomationsApi | null, id: string, enabled: boolean): Promise<void> {
  const s = storeOf(scope);
  if (!source?.setAutomation) throw new Error(t('auto.unavailable'));
  setPending(s, id, { enabled });
  try {
    const next = await source.setAutomation(id, enabled);
    if (s.state.list) set(s, { list: { ...s.state.list, items: withAutomation(s.state.list.items, next) } });
  } catch (e) {
    throw new Error(message(e));
  } finally {
    const { enabled: _, ...rest } = s.state.pending[id] ?? {};
    setPending(s, id, null);
    if (Object.keys(rest).length) setPending(s, id, rest);
  }
}

/** Starts a run now, shown as queued at once; rejects with Capy's reason. Reads the list again a little later for how it went. */
export async function runAutomationNow(scope: string, source: AutomationsApi | null, id: string): Promise<void> {
  const s = storeOf(scope);
  if (!source?.runAutomation) throw new Error(t('auto.unavailable'));
  if (s.state.pending[id]?.running) return;
  setPending(s, id, { running: true });
  try {
    const run = await source.runAutomation(id, newRequestId());
    if (s.state.list) set(s, { list: { ...s.state.list, items: withRun(s.state.list.items, id, run) } });
    setTimeout(() => void refreshAutomations(scope, source), 8_000);
  } catch (e) {
    throw new Error(message(e));
  } finally {
    const { running: _, ...rest } = s.state.pending[id] ?? {};
    setPending(s, id, null);
    if (Object.keys(rest).length) setPending(s, id, rest);
  }
}

/** The Automations page's list for this source: read on open and every AUTOMATIONS_EVERY while a page shows it. */
export function useAutomations(scope: string | null, source: AutomationsApi | null): AutomationsState {
  const key = scope ?? '';
  const s = storeOf(key);
  const state = useSyncExternalStore((l) => (s.listeners.add(l), () => void s.listeners.delete(l)), () => s.state, () => s.state);
  useEffect(() => {
    if (!scope || !source?.automations) return;
    s.watchers++;
    void refreshAutomations(key, source);
    s.timer ??= setInterval(() => void refreshAutomations(key, s.source), AUTOMATIONS_EVERY);
    return () => {
      if (--s.watchers > 0) return;
      if (s.timer) clearInterval(s.timer);
      s.timer = null;
    };
  }, [scope, source]);
  return state;
}

/** Forgets every list (an account switch). */
export const resetAutomations = (): void => {
  for (const s of stores.values()) if (s.timer) clearInterval(s.timer);
  stores.clear();
};
