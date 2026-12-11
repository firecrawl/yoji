// @vitest-environment jsdom
// A click on a calendar block that is one task opens that task's page, where its description is. Blocks placed by
// yoji Agent are untitled sessions whose only link to the task is the task's sessionId, the task has no day of its
// own, and the launch it prepares for sits in its own block later in the week with a canceled subtask dated on the
// same day. A block with several tasks, or a title of its own, still opens the session popover.
import { act as react, createElement, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../shared/model';
import type { Session, Task } from '../../shared/types';

vi.hoisted(() => {
  process.env.TZ = 'America/New_York';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 11, 13, 30));
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

vi.mock('./data', () => ({
  act: vi.fn(() => Promise.resolve(null)),
  run: vi.fn(() => Promise.resolve(null)),
  getModel: vi.fn(),
  useModel: vi.fn(),
  useConn: () => ({ ready: true, error: null }),
  useAgentConn: () => null,
}));
vi.mock('./integrationsData', async (original) => ({
  ...(await original<typeof import('./integrationsData')>()),
  useIntegrations: () => ({ ready: true, connections: [{ provider: 'google' }], calendars: [] }),
  useCalendarEvents: () => ({ events: [] }),
  useEventDetails: () => undefined,
}));

const { getModel, useModel } = await import('./data');
const { HOUR } = await import('./actions');
const { installDrag } = await import('./drag');
const { CalendarView } = await import('./CalendarView');
const { Layers } = await import('./layers/Layers');
const { tabsStore } = await import('./tabsStore');
const { activeRoute } = await import('./tabsModel');
const { getUI, setUI } = await import('./store');

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const base = { _creationTime: 1, priority: 2, tags: [], length: 60, link: '', checklist: [], createdAt: 1, updatedAt: 1, status: 'todo' as const, owner: { id: 'u_mara', name: 'Mara' } };
const mirror = { calendar: 'cal1', eventId: 'ev1', synced: '[]' };
const visual: Task = { ...base, _id: 'visual', num: 157, title: 'Design visual for the marketplace launch', notes: 'Final post copy: https://example.com/post', sessionId: 'nine' };
const launch: Task = { ...base, _id: 'launch', num: 148, title: 'Launch: marketplace', notes: '', sessionId: 'eleven', launch: true };
const lockup: Task = { ...base, _id: 'lockup', num: 149, title: 'Plugin lockup', notes: '', status: 'canceled', day: '2026-12-14', parent: 'launch' };
const pair: Task[] = [
  { ...base, _id: 'a', num: 161, title: 'Draft the post', notes: '', sessionId: 'pair' },
  { ...base, _id: 'b', num: 162, title: 'Pick the image', notes: '', sessionId: 'pair' },
];
const named: Task = { ...base, _id: 'named-task', num: 163, title: 'Review copy', notes: '', sessionId: 'named' };
const sessions: Session[] = [
  { _id: 'nine', _creationTime: 1, day: '2026-12-14', start: 540, end: 600, title: '', mirror, mirrorJob: 'job1' },
  { _id: 'eleven', _creationTime: 1, day: '2026-12-15', start: 660, end: 720, title: '', mirror, mirrorJob: 'job2' },
  { _id: 'pair', _creationTime: 1, day: '2026-12-16', start: 540, end: 600, title: '' },
  { _id: 'named', _creationTime: 1, day: '2026-12-17', start: 540, end: 600, title: 'Writing time' },
];
const model = new Model({ tasks: [visual, launch, lockup, ...pair, named], sessions, tags: [], nextNum: 164 });

let host: HTMLDivElement, root: ReturnType<typeof createRoot>, offDrag: () => void;
const block = (id: string) => host.querySelector<HTMLElement>(`.blk[data-block="${id}"]`)!;
const pointer = (target: EventTarget, type: string, clientY: number) =>
  react(() => void target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY })));
const click = (id: string, start: number) => {
  pointer(block(id).querySelector('.bt')!, 'pointerdown', (start / 60 + 0.5) * HOUR);
  pointer(document, 'pointerup', (start / 60 + 0.5) * HOUR);
};
const route = () => activeRoute(tabsStore.getState());
const popovers = () => getUI().layers.filter((l) => l.type === 'bpop');

beforeEach(() => {
  vi.mocked(useModel).mockReturnValue(model);
  vi.mocked(getModel).mockReturnValue(model);
  tabsStore.open({ kind: 'cal' });
  setUI({ page: 'cal', calView: 'week', anchor: new Date(2026, 11, 14).getTime(), sel: null, layers: [], moving: null, lift: null, ghost: null });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  offDrag = installDrag();
  react(() => root.render(createElement(Fragment, null, createElement(CalendarView), createElement(Layers))));
});
afterEach(() => {
  offDrag();
  react(() => root.unmount());
  host.remove();
});

describe('clicking a calendar block', () => {
  it('opens the task a 9:00 block holds, on its page with the description', () => {
    expect(block('nine').textContent).toContain('Design visual for the marketplace launch');
    click('nine', 540);
    expect(route()).toMatchObject({ kind: 'task', id: 'visual' });
    expect(popovers()).toHaveLength(0);
  });

  it('opens the launch task from its own block, not a canceled subtask dated that day', () => {
    click('eleven', 660);
    expect(route()).toMatchObject({ kind: 'task', id: 'launch' });
  });

  it('still opens the session popover for a block with several tasks or a name of its own', () => {
    click('pair', 540);
    expect(popovers()).toMatchObject([{ id: 'pair' }]);
    expect(route().kind).toBe('cal');
    click('named', 540);
    expect(popovers()).toMatchObject([{ id: 'named' }]);
    expect(route().kind).toBe('cal');
  });

  it('moves the block when the pointer drags it, without opening anything', () => {
    const col = host.querySelector('.grid .col[data-day="2026-12-14"]')!;
    document.elementFromPoint = () => col;
    pointer(block('nine').querySelector('.bt')!, 'pointerdown', 9.5 * HOUR);
    pointer(document, 'pointermove', 11.5 * HOUR);
    pointer(document, 'pointerup', 11.5 * HOUR);
    expect(route().kind).toBe('cal');
    expect(popovers()).toHaveLength(0);
  });
});
