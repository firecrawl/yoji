import { afterEach, describe, expect, it, vi } from 'vitest';
import { extensions } from './extensions';
import { automationRows, cronWords, groupAutomations, lastWords, nextLine, nextWords, refreshAutomations, resetAutomations, runAutomationNow, scheduleWords, setAutomationEnabled, shown, withAutomation, withRun, type Automation, type AutomationsApi } from './automations';

/** UTC-7 all year, so the instants below read the same on every tz database. */
const PHX = 'America/Phoenix';
/** A winter instant, when Los Angeles is UTC-8. */
const NOW = Date.parse('2026-12-16T19:00:00Z');

const A = (id: string, x: Partial<Automation> = {}): Automation => ({ id, name: id, enabled: true, schedules: [], triggers: [], runCount: 0, ...x });

afterEach(() => {
  resetAutomations();
  vi.useRealTimers();
});

describe('schedules in plain words, in your zone', () => {
  const words = (cron: string, tz = PHX) => cronWords({ cron, timezone: tz }, PHX, NOW);
  it('names daily, weekday, weekly and several-day schedules', () => {
    expect(words('0 9 * * *')).toBe('Every day at 9:00 am');
    expect(words('30 6 * * 1-5')).toBe('Weekdays at 6:30 am');
    expect(words('0 8 * * 1')).toBe('Every Monday at 8:00 am');
    expect(words('0 10 * * 3,5,1')).toBe('Mon, Wed, Fri at 10:00 am');
    expect(words('0 9,16 * * *')).toBe('Every day at 9:00 am, 4:00 pm');
    expect(words('0 9 * * 0-6')).toBe('Every day at 9:00 am');
  });
  it('names intervals, hourly, monthly and one-date schedules', () => {
    expect(words('*/20 * * * *')).toBe('Every 20 minutes');
    expect(words('* * * * *')).toBe('Every minute');
    expect(words('15 * * * *')).toBe('Every hour at :15');
    expect(words('0 */4 * * *')).toBe('Every 4 hours');
    expect(words('0 9 1 * *')).toBe('Monthly on day 1 at 9:00 am');
    expect(words('0 9 24 12 *')).toBe('Dec 24 at 9:00 am');
  });
  it('moves a schedule kept in another zone to yours, across midnight too', () => {
    expect(words('0 10 * * *', 'America/Los_Angeles')).toBe('Every day at 11:00 am');
    expect(words('30 23 * * 1', 'America/Los_Angeles')).toBe('Every Tuesday at 12:30 am');
    expect(words('0 1 * * 1', 'Asia/Tokyo')).toBe('Every Sunday at 9:00 am');
  });
  it('gives the cron and its zone when it can’t say it plainly', () => {
    expect(words('0 9 L * *')).toBe('0 9 L * * (America/Phoenix)');
    expect(words('0 9 * *')).toBe('0 9 * * (America/Phoenix)');
    expect(words('0-59/7 0-23 * * *')).toBe('0-59/7 0-23 * * * (America/Phoenix)');
  });
  it('says what starts an automation without a schedule', () => {
    expect(scheduleWords({ schedules: [], triggers: ['webhook', 'demand'] }, PHX)).toBe('A webhook');
    expect(scheduleWords({ schedules: [], triggers: ['demand'] }, PHX)).toBe('Run by hand');
    expect(scheduleWords({ schedules: [], triggers: ['github', 'slack'] }, PHX)).toBe('GitHub events, Slack messages');
  });
});

describe('the machine’s own time zone', () => {
  const machine = process.env.TZ;
  afterEach(() => {
    if (machine === undefined) delete process.env.TZ;
    else process.env.TZ = machine;
  });
  it.each([['UTC', 0], ['Asia/Tokyo', -540], ['Pacific/Auckland', -780], ['America/New_York', 300]] as const)('changes nothing: schedule and next run both read in your zone with the process in %s', (tz, offset) => {
    process.env.TZ = tz;
    expect(new Date(NOW).getTimezoneOffset()).toBe(offset);
    const daily = A('daily', { schedules: [{ cron: '0 11 * * *', timezone: PHX }], nextRunAt: Date.parse('2026-12-17T18:00:00Z') });
    const coast = A('coast', { schedules: [{ cron: '0 9 24 12 *', timezone: 'America/Los_Angeles' }], nextRunAt: Date.parse('2026-12-24T17:00:00Z') });
    expect(scheduleWords(daily, PHX, NOW)).toBe('Every day at 11:00 am');
    expect(nextLine(daily, PHX, NOW)).toBe('Tomorrow, 11:00 am');
    expect(scheduleWords(coast, PHX, NOW)).toBe('Dec 24 at 10:00 am');
    expect(nextLine(coast, PHX, NOW)).toBe('Thu, Dec 24, 10:00 am');
  });
});

describe('next and last runs', () => {
  it('says today, tomorrow or the day, in your zone', () => {
    expect(nextWords(Date.parse('2026-12-16T22:00:00Z'), PHX, NOW)).toBe('Today, 3:00 pm');
    expect(nextWords(Date.parse('2026-12-17T16:00:00Z'), PHX, NOW)).toBe('Tomorrow, 9:00 am');
    expect(nextWords(Date.parse('2026-12-21T15:00:00Z'), PHX, NOW)).toBe('Mon, Dec 21, 8:00 am');
    expect(nextWords(Date.parse('2026-12-17T06:30:00Z'), PHX, NOW)).toBe('Today, 11:30 pm');
  });
  it('says how the last run went and how long ago', () => {
    expect(lastWords(undefined, NOW)).toBe('Not run yet');
    expect(lastWords({ status: 'completed', at: NOW - 3 * 3600_000 }, NOW)).toBe('Ran 3h ago');
    expect(lastWords({ status: 'failed', at: NOW - 2 * 86_400_000 }, NOW)).toBe('Failed 2d ago');
    expect(lastWords({ status: 'completed', at: NOW - 5_000 }, NOW)).toBe('Ran 1m ago');
    expect(lastWords({ status: 'running', at: NOW }, NOW)).toBe('Running now');
    expect(lastWords({ status: 'queued', at: NOW }, NOW)).toBe('Queued');
  });
  it('shows off, and why Capy turned it off', () => {
    expect(nextLine(A('a', { enabled: false }), PHX, NOW)).toBe('Off');
    expect(nextLine(A('a', { enabled: false, disabledReason: 'run_as_unavailable' }), PHX, NOW)).toBe('Off · its owner left');
    expect(nextLine(A('a', { triggers: ['webhook'] }), PHX, NOW)).toBe('When triggered');
    expect(nextLine(A('a', { schedules: [{ cron: '0 9 * * *', timezone: PHX }] }), PHX, NOW)).toBe('No run scheduled');
  });
});

describe('grouping', () => {
  const plans = [
    { name: 'Weekly summary', schedule: 'Every Monday at 8:00 am', match: 'summary' },
    { name: 'Friday digest', schedule: 'Every Friday at 9:00 am', match: 'digest' },
  ];
  it('puts planned routines first with the automation that carries them, then scheduled, then the rest', () => {
    const daily = A('daily', { schedules: [{ cron: '0 9 * * *', timezone: PHX }], nextRunAt: NOW + 2 }), soon = A('soon', { schedules: [{ cron: '0 * * * *', timezone: PHX }], nextRunAt: NOW + 1 });
    const off = A('off', { enabled: false, schedules: [{ cron: '0 9 * * *', timezone: PHX }] }), hook = A('hook', { triggers: ['webhook'] });
    const summary = A('sum', { name: 'Monday Summary post', schedules: [{ cron: '0 8 * * 1', timezone: PHX }] });
    const g = groupAutomations([off, hook, daily, summary, soon], plans);
    expect(g.routines.map((r) => [r.plan.name, r.automation?.id])).toEqual([['Weekly summary', 'sum'], ['Friday digest', undefined]]);
    expect(g.scheduled.map((a) => a.id)).toEqual(['soon', 'daily', 'off']);
    expect(g.events.map((a) => a.id)).toEqual(['hook']);
    expect(automationRows(g).map((a) => a.id)).toEqual(['sum', 'soon', 'daily', 'off', 'hook']);
  });
  it('lists only automations when no routines are planned, and skips a pattern that isn’t valid', () => {
    expect(groupAutomations([A('a')], []).routines).toEqual([]);
    expect(groupAutomations([A('a')], [{ name: 'x', schedule: '', match: '(' }]).routines).toEqual([{ plan: { name: 'x', schedule: '', match: '(' } }]);
  });
  it("ties each of this build's routines to an automation that carries its name", () => {
    const plans = extensions.routines ?? [];
    const g = groupAutomations(plans.map((r, i) => A(`r${i}`, { name: r.name })), plans);
    expect(g.routines.map((r) => r.automation?.id)).toEqual(plans.map((_, i) => `r${i}`));
  });
  it('fills the Friday routine with an automation named Last week in yoji, or one under its earlier name', () => {
    const friday = (extensions.routines ?? []).filter((r) => r.schedule.startsWith('Every Friday'));
    for (const name of ['Last week in yoji', 'What changed in yoji carousel']) {
      expect(groupAutomations([A('fri', { name })], friday).routines.map((r) => r.automation?.id)).toEqual(friday.map(() => 'fri'));
    }
  });
});

describe('changes shown at once', () => {
  it('applies a switch and a starting run before Capy answers', () => {
    const items = [A('a', { enabled: false, disabledReason: 'run_as_unavailable' }), A('b')];
    const s = shown(items, { a: { enabled: true }, b: { running: true } });
    expect(s[0]).toMatchObject({ enabled: true, disabledReason: undefined });
    expect(s[1]!.lastRun?.status).toBe('queued');
    expect(withAutomation(items, A('a', { enabled: true, name: 'new' }))[0]!.name).toBe('new');
    expect(withRun(items, 'b', { status: 'running', at: 5 })[1]).toMatchObject({ lastRun: { status: 'running', at: 5 }, runCount: 1 });
  });

  const fake = (over: Partial<AutomationsApi> = {}): AutomationsApi => ({
    automations: vi.fn(async () => ({ items: [A('a'), A('b', { enabled: false })], mine: true, at: 1 })),
    setAutomation: vi.fn(async (id: string, enabled: boolean) => A(id, { enabled, name: 'from Capy' })),
    runAutomation: vi.fn(async () => ({ status: 'queued' as const, at: 9 })),
    ...over,
  });

  it('reads once at a time, and keeps Capy’s answer after a switch', async () => {
    const src = fake();
    await Promise.all([refreshAutomations('s', src), refreshAutomations('s', src)]);
    expect(src.automations).toHaveBeenCalledTimes(1);
    await setAutomationEnabled('s', src, 'b', true);
    expect(src.setAutomation).toHaveBeenCalledWith('b', true);
  });

  it('rejects with Capy’s reason and leaves nothing pending when a switch or run is refused', async () => {
    const src = fake({ setAutomation: vi.fn(async () => { throw Object.assign(new Error('x'), { data: 'Capy 403: capy/Forbidden' }); }), runAutomation: vi.fn(async () => { throw new Error('Uncaught ConvexError: Capy 404: capy/AutomationNotFound\n at x'); }) });
    await refreshAutomations('s', src);
    await expect(setAutomationEnabled('s', src, 'a', false)).rejects.toThrow('Capy 403: capy/Forbidden');
    await expect(runAutomationNow('s', src, 'a')).rejects.toThrow('Capy 404: capy/AutomationNotFound');
  });

  it('says so when the server has no automations calls', async () => {
    await expect(setAutomationEnabled('s', {}, 'a', true)).rejects.toThrow(/can’t change automations/);
    await expect(runAutomationNow('s', null, 'a')).rejects.toThrow(/can’t change automations/);
  });

  it('sends a fresh request id for each run and reads the list again after', async () => {
    vi.useFakeTimers();
    const src = fake();
    await refreshAutomations('s', src);
    await runAutomationNow('s', src, 'a');
    await runAutomationNow('s', src, 'a');
    const ids = (src.runAutomation as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[1]);
    expect(new Set(ids).size).toBe(2);
    await vi.advanceTimersByTimeAsync(8_000);
    expect((src.automations as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(1);
  });
});
