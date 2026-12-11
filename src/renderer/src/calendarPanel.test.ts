// @vitest-environment jsdom
import { act as react, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../shared/model';
import { todayKey } from '../../shared/time';
import type { Session, Task } from '../../shared/types';
import { CANVAS_NAME } from '../../shared/canvasAgent';

vi.hoisted(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

vi.mock('./data', () => ({
  act: vi.fn(() => Promise.resolve(null)),
  getModel: vi.fn(),
  useModel: vi.fn(),
  useConn: () => ({ ready: true, error: null }),
  useAgentConn: () => null,
}));
vi.mock('./integrationsData', async (original) => ({
  ...(await original<typeof import('./integrationsData')>()),
  useCaptains: () => ({ captains: [] }),
  useInboxUnread: () => 0,
  useIntegrations: () => ({ ready: true, connections: [{ provider: 'google' }] }),
  useCalendarEvents: () => ({ events: [] }),
}));
vi.mock('./agentsUi', async (original) => ({ ...(await original<typeof import('./agentsUi')>()), useAgents: () => ({ chats: [], needsYou: 0 }) }));
vi.mock('./sideFit', () => ({ useSideFit: () => undefined }));
vi.mock('./actions', async (original) => ({ ...(await original<typeof import('./actions')>()), openBlockPop: vi.fn() }));

const { act, getModel, useModel } = await import('./data');
const { HOUR, openBlockPop } = await import('./actions');
const { installDrag } = await import('./drag');
const { CalendarView } = await import('./CalendarView');
const { Sidebar } = await import('./Sidebar');
const { setUI } = await import('./store');
const { tabsStore } = await import('./tabsStore');
const { activeRoute } = await import('./tabsModel');

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const day = todayKey();
const base = { _creationTime: 1, notes: '', priority: 0, tags: [], length: 60, link: '', checklist: [], createdAt: 1, updatedAt: 1, status: 'todo' as const };
const scheduled: Task = { ...base, _id: 'sched', num: 1, title: 'Write launch post', sessionId: 'blk' };
const unscheduled: Task = { ...base, _id: 'loose', num: 2, title: 'Brain boxing' };
const overdue: Task = { ...base, _id: 'late', num: 3, title: `${CANVAS_NAME} landing page`, day: '2020-01-01' };
const session: Session = { _id: 'blk', _creationTime: 1, day, start: 10 * 60, end: 11 * 60, title: '' };
const model = new Model({ tasks: [scheduled, unscheduled, overdue], sessions: [session], tags: [], nextNum: 4 });

let host: HTMLDivElement, root: ReturnType<typeof createRoot>, offDrag: () => void;
const $ = (sel: string) => host.querySelector<HTMLElement>(sel);
const block = () => $(`.grid .col[data-day="${day}"] .blk[data-block="blk"]`);
const pointer = (target: EventTarget, type: string, clientY: number) =>
  react(() => void target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY })));

beforeEach(() => {
  vi.mocked(useModel).mockReturnValue(model);
  vi.mocked(getModel).mockReturnValue(model);
  vi.mocked(act).mockClear();
  vi.mocked(openBlockPop).mockClear();
  setUI({ page: 'cal', calView: 'week', anchor: Date.now(), sel: null, ghost: null, moving: null, lift: null, sideHidden: false });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  offDrag = installDrag();
});
afterEach(() => {
  offDrag();
  react(() => root.unmount());
  host.remove();
});

describe('Calendar without the task list', () => {
  it('leaves the sidebar on Calendar with no Overdue or To schedule list', () => {
    react(() => root.render(createElement(Sidebar)));
    const text = $('.side')!.textContent!;
    expect(text).toContain('Calendar');
    expect(text).not.toContain('To schedule');
    expect(text).not.toContain('Everything has a time');
    expect(text).not.toContain('Brain boxing');
    expect(text).not.toContain(`${CANVAS_NAME} landing page`);
    expect(host.querySelector('.tdi, .todo-h')).toBeNull();
  });

  it('still draws a scheduled task’s block on the grid, with both resize edges', () => {
    react(() => root.render(createElement(CalendarView)));
    expect(block()).not.toBeNull();
    expect(block()!.textContent).toContain('Write launch post');
    expect(block()!.querySelectorAll('[data-rs="blk"]')).toHaveLength(2);
    expect(host.textContent).not.toContain('To schedule');
  });

  it('opens the task a block holds on click', () => {
    react(() => root.render(createElement(CalendarView)));
    pointer(block()!, 'pointerdown', 10.5 * HOUR);
    pointer(document, 'pointerup', 10.5 * HOUR);
    expect(activeRoute(tabsStore.getState())).toMatchObject({ kind: 'task', id: 'sched' });
    expect(openBlockPop).not.toHaveBeenCalled();
  });

  it('moves a block by dragging it, and resizes it by its edge', () => {
    react(() => root.render(createElement(CalendarView)));
    const col = $(`.grid .col[data-day="${day}"]`)!;
    document.elementFromPoint = () => col;

    pointer(block()!.querySelector('.bt')!, 'pointerdown', 10 * HOUR);
    pointer(document, 'pointermove', 12 * HOUR);
    pointer(document, 'pointerup', 12 * HOUR);
    expect(act).toHaveBeenLastCalledWith({ kind: 'moveSession', id: 'blk', day, start: 12 * 60, end: 13 * 60 });

    pointer(block()!.querySelector('[data-edge="end"]')!, 'pointerdown', 11 * HOUR);
    pointer(document, 'pointermove', 11.5 * HOUR);
    pointer(document, 'pointerup', 11.5 * HOUR);
    expect(act).toHaveBeenLastCalledWith({ kind: 'moveSession', id: 'blk', day, start: 10 * 60, end: 11.5 * 60 });
  });
});
