// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');
const base = { status: 'todo' as const, priority: 0, tags: [], length: 30, notes: '', link: '' };

async function setup(zone = 'America/Regina') {
  vi.useFakeTimers({ now: Date.parse('2026-12-04T19:00:00Z'), toFake: ['Date'] });
  const t = convexTest(schema, modules);
  await t.mutation(api.data.init, {});
  await t.mutation(api.prefs.set, { name: 'deviceTimeZone', value: zone });
  const task = async (id: string) => (await t.query(api.data.snapshot, {})).tasks.find((x) => x._id === id)!;
  /** A launch made the way yoji Agent makes one: a task, then its own block at the launch time. */
  const launch = async (title: string, day: string, extra: { launch?: boolean } = {}) => {
    const { taskId } = await t.mutation(api.tasks.create, { task: { ...base, title, ...extra } });
    await t.mutation(api.tasks.schedule, { id: taskId!, day, time: 630 });
    return taskId!;
  };
  const runAt = async (iso: string) => {
    vi.setSystemTime(Date.parse(iso));
    return t.mutation(internal.launchClose.run, {});
  };
  return { t, task, launch, runAt };
}

afterEach(() => void vi.useRealTimers());

describe('launch tasks close the day after their launch', () => {
  it('closes at local midnight after the launch day in the owner’s zone (UTC-6 all year here), not at UTC midnight', async () => {
    const { task, launch, runAt } = await setup();
    const id = await launch('Launch: Gov & Legal relaunch', '2026-12-07');
    expect(await runAt('2026-12-08T00:30:00Z')).toEqual([]);
    expect(await runAt('2026-12-08T05:59:00Z')).toEqual([]);
    expect((await task(id)).status).toBe('todo');
    const nums = await runAt('2026-12-08T06:00:00Z');
    expect(nums).toEqual([(await task(id)).num]);
    const done = await task(id);
    expect(done.status).toBe('done');
    expect(done.completedAt).toBe(Date.parse('2026-12-08T06:00:00Z'));
    expect(done.autoClosed).toEqual({ at: Date.parse('2026-12-08T06:00:00Z'), day: '2026-12-07' });
    expect(done.sessionId).toBeDefined();
    expect(await runAt('2026-12-08T08:00:00Z')).toEqual([]);
  });

  it('follows another zone too', async () => {
    const { task, launch, runAt } = await setup('Asia/Tokyo');
    const id = await launch('Launch: Free search', '2026-12-09');
    expect(await runAt('2026-12-09T14:59:00Z')).toEqual([]);
    await runAt('2026-12-09T15:00:00Z');
    expect((await task(id)).status).toBe('done');
  });

  it('leaves a task reopened after an auto-close open, until its launch moves to a new day', async () => {
    const { t, task, launch, runAt } = await setup();
    const id = await launch('Launch: Local business search', '2026-12-08');
    await runAt('2026-12-09T07:00:00Z');
    expect((await task(id)).status).toBe('done');
    await t.mutation(api.tasks.setStatus, { ids: [id], status: 'todo' });
    await runAt('2026-12-09T08:00:00Z');
    await runAt('2026-12-12T08:00:00Z');
    expect((await task(id)).status).toBe('todo');
    const s = (await task(id)).sessionId!;
    await t.mutation(api.sessions.move, { id: s, day: '2026-12-14', start: 630, end: 660 });
    await runAt('2026-12-14T20:00:00Z');
    expect((await task(id)).status).toBe('todo');
    await runAt('2026-12-15T07:00:00Z');
    expect((await task(id)).status).toBe('done');
    expect((await task(id)).autoClosed?.day).toBe('2026-12-14');
  });

  it('never touches tasks that are not launches, already done or canceled, or have no date', async () => {
    const { t, task, launch, runAt } = await setup();
    const og = (await t.mutation(api.tasks.create, { task: { ...base, title: 'Design new og.png share image', link: 'https://slack.test/og' }, day: '2026-12-01' })).taskId!;
    const visual = await launch('Firecrawl Local crawl launch: visual', '2026-12-01');
    const relaunch = await launch('Gov & Legal relaunch', '2026-12-02');
    const done = await launch('Launch: Firecrawl Local crawl', '2026-12-02');
    await t.mutation(api.tasks.setStatus, { ids: [done], status: 'done' });
    const doneAt = (await task(done)).completedAt;
    const canceled = await launch('Launch: PDF fixes for agents', '2026-12-03');
    await t.mutation(api.tasks.setStatus, { ids: [canceled], status: 'canceled' });
    const undated = (await t.mutation(api.tasks.create, { task: { ...base, title: 'Launch: someday' } })).taskId!;
    expect(await runAt('2026-12-06T07:00:00Z')).toEqual([]);
    for (const id of [og, visual, relaunch, undated]) expect((await task(id)).status).toBe('todo');
    expect((await task(og)).autoClosed).toBeUndefined();
    expect((await task(done)).completedAt).toBe(doneAt);
    expect((await task(done)).autoClosed).toBeUndefined();
    expect((await task(canceled)).status).toBe('canceled');
  });

  it('closes a task flagged as a launch whatever its title, and a flag of false overrides the title', async () => {
    const { t, task, runAt } = await setup();
    const flagged = (await t.mutation(api.tasks.create, { task: { ...base, title: 'Ship the Hirebase post', launch: true }, day: '2026-12-10' })).taskId!;
    const unflagged = (await t.mutation(api.tasks.create, { task: { ...base, title: 'Launch: notes to self', launch: false }, day: '2026-12-10' })).taskId!;
    expect((await task(flagged)).launch).toBe(true);
    await runAt('2026-12-11T07:00:00Z');
    expect((await task(flagged)).status).toBe('done');
    expect((await task(unflagged)).status).toBe('todo');
  });
});
