// @vitest-environment jsdom
// Status keys on the task row under the pointer, end to end on Home: the real keyboard, store, status menu and hover
// cards, with the backend mocked. S on a hovered row in a Cycle card opens the status menu for that row (not the
// selected task), a number key sets it through the same setStatus the task list sends, the row changes in place, and
// the card stays open the whole time. Keys typed into a field never reach a row.
import { act as draw, createElement, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../shared/model';
import type { Op } from '../../shared/ops';
import { STATUS_KEY, type Status, type Task } from '../../shared/types';
import { t as tr } from '../../shared/i18n';
import { act, getModel, useModel } from './data';
import { DEFAULT_PREFS, getUI, setUI } from './store';
import { Home } from './Home';
import { Layers } from './layers/Layers';
import { installKeyboard } from './keyboard';
import { CARD_GRACE, TIP_DELAY } from './InFlight';
import { DUR } from '../../shared/motion';

vi.mock('./data', () => ({ ...Object.fromEntries(['projectAct', 'pushUndo', 'pushUndoStep', 'run', 'undo', 'getConn', 'useConn', 'getClient', 'subscribeModel', 'errorText', 'uploadImage', 'useAgentConn', 'getAgentConn', 'tagAct'].map((k) => [k, vi.fn()])), act: vi.fn(), actMany: vi.fn(), actBatch: vi.fn(), getModel: vi.fn(), useModel: vi.fn() }));
vi.mock('./integrationsData', async (original) => ({
  ...(await original<typeof import('./integrationsData')>()),
  useIntegrationsSource: () => null,
  useInbox: () => ({ items: [], source: null }),
  useCaptains: () => ({ captains: [] }),
  useFlight: () => ({ threads: [], crew: [], hides: undefined, issues: [], meta: undefined }),
  useFlightHides: () => new Map(),
}));
vi.mock('./agentsUi', async (original) => ({ ...(await original<typeof import('./agentsUi')>()), useAgents: () => ({ chats: [] }), useKnownChats: () => [], useNow: () => NOW }));
vi.mock('../../shared/integrations', async (original) => ({ ...(await original<typeof import('../../shared/integrations')>()), useHomeZone: () => 'UTC', useHomeStarted: () => new Map(), useHomeDone: () => [], useHomeWaiting: () => [] }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NOW = Date.parse('2026-12-16T15:00:00Z'), TODAY = '2026-12-16';
const T = (num: number, title: string, x: Partial<Task> = {}): Task => ({
  _id: 't' + num, _creationTime: 0, num, title, notes: '', status: 'progress', priority: 0, tags: [], length: 30, link: '', checklist: [], day: TODAY, createdAt: NOW - 864e5, updatedAt: 0, ...x,
});

/* jsdom has no pointer, so :hover is the chain of elements under a pointer this test moves. */
const HOVER = 'data-test-hover';
const sub = (s: string) => s.replaceAll(':hover', `[${HOVER}]`);
const docAll = Document.prototype.querySelectorAll, elAll = Element.prototype.querySelectorAll, elMatches = Element.prototype.matches;
let under: Element | null = null;

/** Marks `el` and its ancestors as hovered, without events, as after an overlay under a still pointer goes away. */
function mark(el: Element | null) {
  for (const x of docAll.call(document, `[${HOVER}]`)) x.removeAttribute(HOVER);
  for (let n = el; n; n = n.parentElement) n.setAttribute(HOVER, '');
}

/** Moves the pointer onto `el`: the hover chain, then the mouseout and mouseover React turns into leave and enter. */
function point(el: Element | null) {
  const from = under;
  under = el;
  mark(el);
  draw(() => {
    from?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: el }));
    el?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: from }));
  });
}

function key(k: string, target: Element = document.body) {
  draw(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
}

let host: HTMLDivElement, root: ReturnType<typeof createRoot>, stored: Task[], uninstall: () => void;

function show(tasks: Task[]) {
  stored = tasks;
  const model = new Model({ tasks, sessions: [], tags: [], nextNum: tasks.length + 1 });
  vi.mocked(getModel).mockReturnValue(model);
  vi.mocked(useModel).mockReturnValue(model);
  draw(() => root.render(createElement(Fragment, null, createElement(Home, { loading: false }), createElement(Layers))));
}

const $ = <E extends Element = HTMLElement>(sel: string) => document.querySelector<E>(sel);
const card = () => $('.home-card');
const cardRow = (id: string) => card()?.querySelector<HTMLElement>(`.home-row[data-task="${id}"]`) ?? null;
const statKey = (label: string) => [...document.querySelectorAll<HTMLElement>('.home-tile.cycle .home-cy-s')].find((b) => b.textContent?.includes(label))!;
const menuInput = () => $<HTMLInputElement>('#layer .pop.ck input');
const NUM: Record<Status, string> = { backlog: '1', todo: '2', progress: '3', review: '4', blocked: '5', done: '6', canceled: '7' };

/** Opens Started's card and rests the pointer on one of its rows. */
function hoverStartedRow(id: string) {
  point(statKey(tr('home.cycle.started')));
  draw(() => vi.advanceTimersByTime(TIP_DELAY));
  expect(card()).not.toBeNull();
  point(cardRow(id));
}

/** S, then the overlay's scrim covers the pointer, then a number key picks the status. */
function setByKeys(status: Status) {
  key('s');
  expect(getUI().layers.at(-1)?.type).toBe('menu');
  point($('#layer .scrim'));
  draw(() => vi.advanceTimersByTime(CARD_GRACE * 3));
  expect(card(), 'the card holds while the menu shows').not.toBeNull();
  key(NUM[status], menuInput()!);
}

beforeAll(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  Document.prototype.querySelectorAll = function (this: Document, s: string) { return docAll.call(this, sub(s)); } as typeof docAll;
  Element.prototype.querySelectorAll = function (this: Element, s: string) { return elAll.call(this, sub(s)); } as typeof elAll;
  Element.prototype.matches = function (this: Element, s: string) { return elMatches.call(this, sub(s)); };
  Element.prototype.scrollIntoView ??= () => undefined;
  Element.prototype.animate ??= (() => ({ cancel: () => undefined })) as unknown as typeof Element.prototype.animate;
});
afterAll(() => {
  vi.useRealTimers();
  Document.prototype.querySelectorAll = docAll;
  Element.prototype.querySelectorAll = elAll;
  Element.prototype.matches = elMatches;
});
beforeEach(() => {
  setUI({ ...DEFAULT_PREFS, page: 'home', homeOpen: null, sel: null, picked: [], layers: [] });
  vi.mocked(act).mockReset().mockImplementation((op: Op) => {
    if (op.kind === 'setStatus') show(stored.map((x) => (op.ids.includes(x._id) ? { ...x, status: op.status, ...(op.status === 'done' ? { completedAt: NOW } : {}) } : x)));
    return Promise.resolve(null);
  });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  uninstall = installKeyboard();
  under = null;
});
afterEach(() => {
  uninstall();
  draw(() => root.unmount());
  host.remove();
  mark(null);
});

describe('status keys on a hovered row in a Home card', () => {
  const tasks = () => [T(1, 'Check in with Tobias'), T(2, 'Draft the launch post'), T(3, 'Review the pricing page')];

  it('set the hovered row, not the selected task, and the row changes in place in a card that stays open', () => {
    show(tasks());
    draw(() => setUI({ sel: { kind: 'task', id: 't1' } }));
    hoverStartedRow('t2');
    setByKeys('done');
    expect(vi.mocked(act).mock.calls.map(([op]) => op)).toEqual([{ kind: 'setStatus', ids: ['t2'], status: 'done' }]);
    expect(stored.map((x) => x.status)).toEqual(['progress', 'done', 'progress']);
    expect(getUI().layers).toEqual([]);
    mark(cardRow('t2'));
    draw(() => vi.advanceTimersByTime(CARD_GRACE * 3));
    expect(card(), 'the card stays open after the change').not.toBeNull();
    const rows = [...card()!.querySelectorAll<HTMLElement>('.home-row[data-task]')].map((r) => r.dataset.task);
    expect(rows, 'a finished task keeps its place in Started until the card closes').toEqual(['t1', 't2', 't3']);
    expect(cardRow('t2')!.textContent).toContain(tr(STATUS_KEY.done));
  });

  it('change one row after another while the card stays open', () => {
    show(tasks());
    hoverStartedRow('t1');
    setByKeys('review');
    point(cardRow('t3'));
    setByKeys('blocked');
    expect(vi.mocked(act).mock.calls.map(([op]) => op)).toEqual([
      { kind: 'setStatus', ids: ['t1'], status: 'review' },
      { kind: 'setStatus', ids: ['t3'], status: 'blocked' },
    ]);
    mark(cardRow('t3'));
    draw(() => vi.advanceTimersByTime(CARD_GRACE * 3));
    expect(card()).not.toBeNull();
  });

  it('let Escape close the status menu first, then the card', () => {
    show(tasks());
    hoverStartedRow('t2');
    key('s');
    key('Escape', menuInput()!);
    expect(getUI().layers).toEqual([]);
    expect(card(), 'Escape closed only the menu').not.toBeNull();
    expect(act).not.toHaveBeenCalled();
    key('Escape');
    expect(card()).toBeNull();
  });

  it('pulse the changed row in the neutral flash tint, not the accent, on the usual timing', () => {
    show(tasks());
    hoverStartedRow('t2');
    const pulse = vi.spyOn(Element.prototype, 'animate');
    setByKeys('review');
    draw(() => vi.advanceTimersByTime(100));
    const call = pulse.mock.calls.find((_, i) => (pulse.mock.contexts[i] as HTMLElement).dataset?.task === 't2');
    pulse.mockRestore();
    expect(call, 'the changed row pulses').toBeTruthy();
    const [frames, opts] = call!;
    expect(JSON.stringify(frames)).toContain('var(--flash)');
    expect(JSON.stringify(frames)).not.toContain('--acc');
    expect((opts as KeyframeAnimationOptions).duration).toBe(DUR.long);
  });

  it('still close a moment after the pointer leaves the card', () => {
    show(tasks());
    hoverStartedRow('t2');
    point(document.body);
    draw(() => vi.advanceTimersByTime(CARD_GRACE + 10));
    expect(card()).toBeNull();
  });

  it('leave the selected task to S when no row is hovered', () => {
    show(tasks());
    draw(() => setUI({ sel: { kind: 'task', id: 't3' } }));
    key('s');
    key(NUM.todo, menuInput()!);
    expect(vi.mocked(act).mock.calls.map(([op]) => op)).toEqual([{ kind: 'setStatus', ids: ['t3'], status: 'todo' }]);
  });

  it('never fire while typing in a field, even with a row hovered', () => {
    show(tasks());
    hoverStartedRow('t2');
    const field = card()!.appendChild(document.createElement('input'));
    field.focus();
    key('s', field);
    key(NUM.done, field);
    expect(getUI().layers).toEqual([]);
    expect(act).not.toHaveBeenCalled();
  });
});

describe("status keys on Home's other task rows", () => {
  it('reach a Due today row under the pointer', () => {
    show([T(1, 'Check in with Tobias', { status: 'todo' }), T(2, 'Draft the launch post', { status: 'todo' })]);
    const row = [...document.querySelectorAll<HTMLElement>('.home-tile.due .home-row[data-task]')].find((r) => r.textContent?.includes('Draft the launch post'))!;
    point(row);
    key('s');
    key(NUM.progress, menuInput()!);
    expect(vi.mocked(act).mock.calls.map(([op]) => op)).toEqual([{ kind: 'setStatus', ids: ['t2'], status: 'progress' }]);
  });

  it('reach a finished task in a Done this week day card, which keeps the row with its new status', () => {
    show([T(1, 'Check in with Tobias', { status: 'done', completedAt: NOW - 3600e3 })]);
    point([...document.querySelectorAll<HTMLElement>('.home-tile.ship [aria-haspopup="dialog"]')].at(-1)!);
    draw(() => vi.advanceTimersByTime(TIP_DELAY));
    point(cardRow('t1'));
    setByKeys('todo');
    expect(vi.mocked(act).mock.calls.map(([op]) => op)).toEqual([{ kind: 'setStatus', ids: ['t1'], status: 'todo' }]);
    mark(cardRow('t1'));
    draw(() => vi.advanceTimersByTime(CARD_GRACE * 3));
    expect(cardRow('t1')).not.toBeNull();
  });
});
