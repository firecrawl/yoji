// @vitest-environment jsdom
// A task property's picker opens as a compact card under the pill or chip that shows it (the task page's properties, a
// subtask's chips), from a click or its key, instead of the palette: a field line with the property's own text and its
// key boxed at the end, no task line, a plain check on the current value and plain digits; numbers, letters, arrows,
// Return and Esc pick and close as in the right-click cards, and a long list keeps its filter, empty and create states.
import { act as flush, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../../shared/model';
import type { Task } from '../../../shared/types';

vi.mock('../data', () => ({ ...Object.fromEntries(['projectAct', 'pushUndo', 'pushUndoStep', 'run', 'undo', 'getConn', 'useConn', 'getClient', 'subscribeModel', 'errorText', 'uploadImage', 'useAgentConn', 'getAgentConn'].map((k) => [k, vi.fn()])), tagAct: vi.fn(() => Promise.resolve({ id: 'tag-new', error: null })), act: vi.fn(), actMany: vi.fn(), actBatch: vi.fn(), getModel: vi.fn(), useModel: vi.fn() }));
vi.mock('../integrationsData', async (original) => ({
  ...(await original<typeof import('../integrationsData')>()),
  getIntegrationsSource: () => ({ owners: () => Promise.resolve([{ id: 'u1', name: 'Mara Quinn' }, { id: 'u2', name: 'Theo Park' }]) }),
}));

const { act, getModel, useModel } = await import('../data');
const { loadOwners, openPropCard, pick, PROP_KEYS, subtaskStatusMenu } = await import('../actions');
const { getUI, setUI, closeTop } = await import('../store');
const { PropCard } = await import('./Submenu');
const { useUI } = await import('../store');

const task: Task = { _id: 'task', _creationTime: 1, num: 12, title: 'Fix sync on reconnect', notes: '', status: 'progress', priority: 2, tags: ['design'], length: 30, link: '', checklist: [{ text: 'Review', done: false }], createdAt: 1, updatedAt: 1 };
const model = new Model({ tasks: [task], sessions: [], tags: [{ _id: 'g1', _creationTime: 0, name: 'design', color: 'red', order: 0 }], nextNum: 13 } as ConstructorParameters<typeof Model>[0]);

/** The prop layers as Layers draws them. */
function Cards() {
  const ui = useUI();
  return createElement(
    'div',
    null,
    ui.layers.map((l) => (l.type === 'prop' ? createElement(PropCard, { key: l.key, el: l.el, picker: l.picker, keys: l.keys, onClose: () => closeTop() }) : null)),
  );
}

const KINDS = ['status', 'prio', 'when', 'link', 'owner', 'tags', 'project'] as const;
const RECT = { status: [900, 100], prio: [900, 132], when: [900, 164], link: [900, 196], owner: [900, 228], tags: [900, 284], project: [900, 340] } as const;
let host: HTMLDivElement, root: Root, side: HTMLElement;
const pill = (kind: string, id = 'task') => document.querySelector<HTMLElement>('[data-prop="' + kind + '"][data-prop-for="' + id + '"]')!;
const card = () => document.querySelector<HTMLElement>('[data-submenu]');
const rows = () => [...card()!.querySelectorAll<HTMLElement>('.opt')];
const labels = () => rows().map((r) => r.querySelector('.lab')!.textContent);
const on = () => labels()[rows().findIndex((r) => r.classList.contains('on'))];
const props = () => getUI().layers.filter((l) => l.type === 'prop');
const key = (k: string, target: EventTarget = card()!.querySelector('input') ?? card()!) => flush(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
const type = (text: string) =>
  flush(() => {
    const input = card()!.querySelector('input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const click = async (el: HTMLElement) => {
  await flush(async () => {
    setUI({ sel: { kind: 'task', id: el.dataset.propFor! }, picked: [] });
    pick(el.dataset.prop as (typeof KINDS)[number]);
    await Promise.resolve();
  });
  await flush(async () => void (await new Promise((r) => setTimeout(r, 0))));
};
const rect = (el: HTMLElement, left: number, top: number, width = 180, height = 28) => {
  const r = { left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) };
  el.getBoundingClientRect = () => r as DOMRect;
  el.getClientRects = () => [r] as unknown as DOMRectList;
};

beforeAll(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return (this as HTMLElement).classList.contains('ctx-card') ? 400 : 0; } });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return (this as HTMLElement).classList.contains('ctx-card') ? 240 : 0; } });
  Object.assign(window, { innerWidth: 1440, innerHeight: 900 });
  vi.mocked(getModel).mockReturnValue(model);
  vi.mocked(useModel).mockReturnValue(model);
  await loadOwners();
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getModel).mockReturnValue(model);
  vi.mocked(useModel).mockReturnValue(model);
  setUI({ sel: { kind: 'task', id: 'task' }, picked: [], page: 'task', detail: 'task', layers: [] });
  side = document.body.appendChild(document.createElement('aside'));
  side.className = 'tp-side';
  for (const k of KINDS) {
    const b = side.appendChild(document.createElement('button'));
    b.className = 'tp-prop';
    b.dataset.prop = k;
    b.dataset.propFor = 'task';
    rect(b, RECT[k][0], RECT[k][1]);
  }
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  flush(() => root.render(createElement(Cards)));
});
afterEach(() => {
  flush(() => setUI({ layers: [] }));
  flush(() => root.unmount());
  host.remove();
  side.remove();
});

describe('anchoring', () => {
  it.each(KINDS)('%s opens a card under its own pill, not the palette', async (kind) => {
    await click(pill(kind));
    expect(props()).toHaveLength(1);
    expect(getUI().layers.some((l) => l.type === 'menu')).toBe(false);
    const l = props()[0]!;
    expect(l.type === 'prop' && l.el).toBe(pill(kind));
    const c = card()!;
    expect(c.classList.contains('head')).toBe(true);
    expect(c.classList.contains('below')).toBe(true);
    expect(c.style.left).toBe(RECT[kind][0] + 'px');
    expect(c.style.top).toBe(RECT[kind][1] + 28 + 4 + 'px');
    expect(c.querySelector('.ctx')).toBeNull();
  });

  it.each([
    ['status', 'Change status…', 'S'],
    ['prio', 'Change priority…', 'P'],
    ['when', 'Change date…', '⇧D'],
    ['owner', 'Change owner…', 'O'],
    ['tags', 'Change labels…', 'L'],
    ['project', 'Change project…', '⇧P'],
  ] as const)('%s has a field line saying %s, with its key %s boxed at the end', async (kind, text, keys) => {
    await click(pill(kind));
    const input = card()!.querySelector<HTMLInputElement>('.ctx-head > input.ctx-q')!;
    expect(input.placeholder).toBe(text);
    expect([...card()!.querySelectorAll('.ctx-head .ctx-hint kbd')].map((k) => k.textContent).join('')).toBe(keys);
    expect(document.activeElement).toBe(input);
  });

  it('gives the link its field and no key', async () => {
    await click(pill('link'));
    expect(card()!.querySelector('input')!.placeholder).toBe('Paste a Figma, doc or Slack link…');
    expect(card()!.querySelector('.ctx-hint')).toBeNull();
  });

  it('opens the same card from the key, under the pill', async () => {
    await flush(async () => pick('prio'));
    expect(props()).toHaveLength(1);
    expect(card()!.style.top).toBe(RECT.prio[1] + 32 + 'px');
  });

  it('opens the palette when the property is not on screen', async () => {
    pill('prio').getClientRects = () => [] as unknown as DOMRectList;
    await flush(async () => pick('prio'));
    expect(props()).toHaveLength(0);
    expect(getUI().layers.at(-1)?.type).toBe('menu');
  });

  it('opens the palette for picked rows', async () => {
    setUI({ picked: ['task'] });
    await flush(async () => pick('status'));
    expect(props()).toHaveLength(0);
    expect(getUI().layers.at(-1)?.type).toBe('menu');
  });

  it('closes when the same pill is clicked again, and moves to another pill', async () => {
    await click(pill('status'));
    await click(pill('prio'));
    expect(props()).toHaveLength(1);
    expect(card()!.querySelector('input')!.placeholder).toBe('Change priority…');
    await click(pill('prio'));
    expect(props()).toHaveLength(0);
    expect(card()).toBeNull();
  });

  it('closes when its pill goes away', async () => {
    await click(pill('status'));
    pill('status').remove();
    await flush(async () => setUI({ tick: getUI().tick + 1 }));
    expect(props()).toHaveLength(0);
  });

  it('hangs from the pill by its right edge when the window has no room to its right', async () => {
    rect(pill('prio'), 1100, 132, 250, 28);
    await click(pill('prio'));
    expect(card()!.style.left).toBe(1350 - 400 + 'px');
    expect(card()!.style.top).toBe(132 + 28 + 4 + 'px');
  });

  it('anchors a subtask chip the same way', async () => {
    const chip = side.appendChild(document.createElement('button'));
    chip.dataset.prop = 'prio';
    chip.dataset.propFor = 'sub1';
    rect(chip, 300, 500, 24, 22);
    vi.mocked(getModel).mockReturnValue(new Model({ tasks: [task, { ...task, _id: 'sub1', num: 13, parent: 'task', priority: 0 }], sessions: [], tags: [], nextNum: 14 } as ConstructorParameters<typeof Model>[0]));
    await click(chip);
    expect(props()).toHaveLength(1);
    expect(card()!.style.left).toBe('300px');
    expect(card()!.style.top).toBe(500 + 22 + 4 + 'px');
  });

  it('anchors a checklist item status under its circle', async () => {
    const circle = side.appendChild(document.createElement('button'));
    rect(circle, 120, 400, 18, 18);
    await flush(async () => openPropCard(circle, 'status', () => subtaskStatusMenu('task', 0)));
    expect(card()!.style.left).toBe('120px');
    expect(card()!.querySelector('input')!.placeholder).toBe('Change status…');
    expect(PROP_KEYS.status).toEqual(['S']);
  });
});

describe('rows', () => {
  it('marks the current value with a plain check and a fill, and shows plain digits', async () => {
    await click(pill('prio'));
    expect(labels()).toEqual(['No priority', 'Urgent', 'High', 'Medium', 'Low']);
    const cur = rows().filter((r) => r.querySelector('.ctx-check'));
    expect(cur.map((r) => r.querySelector('.lab')!.textContent)).toEqual(['High']);
    expect(cur[0]!.classList.contains('cur')).toBe(true);
    expect(rows().map((r) => r.querySelector('.keys.num')?.textContent)).toEqual(['0', '1', '2', '3', '4']);
    expect(card()!.querySelector('.opts kbd')).toBeNull();
    expect(on()).toBe('High');
  });

  it('gives the create row an empty check slot', async () => {
    await click(pill('tags'));
    type('garden');
    expect(rows()[0]!.querySelector('.row-check')!.childElementCount).toBe(0);
  });

  it('checks the task\'s tags in the same slot as a current value', async () => {
    await click(pill('tags'));
    expect(rows()[0]!.querySelector('.row-check.ctx-check svg')).not.toBeNull();
  });
});

describe('keys', () => {
  it('picks a priority by number', async () => {
    await click(pill('prio'));
    key('4');
    expect(vi.mocked(act).mock.calls[0]![0]).toEqual({ kind: 'setPriority', ids: ['task'], priority: 4 });
    expect(props()).toHaveLength(0);
  });

  it('picks a status by its letter', async () => {
    await click(pill('status'));
    key('d');
    expect(vi.mocked(act).mock.calls[0]![0]).toEqual({ kind: 'setStatus', ids: ['task'], status: 'done' });
  });

  it('picks a priority by its first letter', async () => {
    await click(pill('prio'));
    key('u');
    expect(vi.mocked(act).mock.calls[0]![0]).toEqual({ kind: 'setPriority', ids: ['task'], priority: 1 });
  });

  it('lets a letter that picks nothing type into the filter', async () => {
    await click(pill('prio'));
    const e = new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true });
    card()!.querySelector('input')!.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    type('ow');
    expect(labels()).toEqual(['Low']);
    expect(rows()[0]!.querySelector('.keys kbd')?.textContent).toBe('↵');
    type('zz');
    expect(card()!.querySelector('.ctx-none')!.textContent).toBe('Nothing matches “zz”');
  });

  it('moves with the arrows and picks with Return', async () => {
    await click(pill('status'));
    expect(on()).toBe('In Progress');
    key('ArrowDown');
    expect(on()).toBe('In Review');
    key('ArrowUp');
    key('ArrowUp');
    key('Enter');
    expect(vi.mocked(act).mock.calls[0]![0]).toEqual({ kind: 'setStatus', ids: ['task'], status: 'todo' });
  });

  it('closes on Esc without the page seeing it', async () => {
    await click(pill('status'));
    const seen = vi.fn();
    document.addEventListener('keydown', seen);
    key('Escape');
    document.removeEventListener('keydown', seen);
    expect(props()).toHaveLength(0);
    expect(seen).not.toHaveBeenCalled();
    expect(act).not.toHaveBeenCalled();
  });

  it('keeps the owner filter and its empty state', async () => {
    await click(pill('owner'));
    type('theo');
    expect(labels()).toEqual(['Theo Park']);
    type('zzzz');
    expect(card()!.querySelector('.ctx-none')!.textContent).toBe('No one matches “zzzz”');
  });

  it('offers to create a tag or a project from the filter', async () => {
    await click(pill('tags'));
    type('Garden');
    expect(labels()).toEqual(['Create tag “garden”']);
    closeTop();
    await click(pill('project'));
    type('Garden');
    expect(labels()).toEqual(['Create project “Garden”']);
  });

  it('previews a typed date and sets it with Return', async () => {
    await click(pill('when'));
    type('dec 24');
    expect(rows()[0]!.textContent).toMatch(/24/);
    key('Enter');
    expect(vi.mocked(act).mock.calls[0]![0]).toMatchObject({ kind: 'schedule', id: 'task', day: expect.stringMatching(/-12-24$/) });
  });

  it('says when a typed date can not be read', async () => {
    await click(pill('when'));
    type('zzzz');
    expect(card()!.querySelector('.ctx-none')!.textContent).toBe('Can’t read “zzzz” as a date');
  });

  it('adds a typed link with Return', async () => {
    await click(pill('link'));
    type('example.com/brief');
    expect(labels()).toEqual(['Add link']);
    key('Enter');
    expect(vi.mocked(act).mock.calls[0]![0]).toEqual({ kind: 'updateTask', id: 'task', patch: { link: 'https://example.com/brief' } });
  });

});
