// @vitest-environment jsdom
// The New task modal: the title has the keyboard on the first frame, the pills are the task's own properties (no Length)
// and open the task menu's cards (a short list picks by number or letter, a long one filters, a date previews), Create more keeps the pills for the next task, and the
// box stays on screen while it closes, turning around (not mounting again) when it reopens part way out. It sits centred
// on the window and grows from its own centre.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../../shared/model';
import { DEFAULT_TAGS } from '../../../shared/types';

const motion = vi.hoisted(() => ({ ins: [] as boolean[], outs: [] as { done: () => void }[] }));
vi.mock('./modalMotion', () => ({
  modalIn: (_box: HTMLElement, _scrim: HTMLElement | null, fresh: boolean) => void motion.ins.push(fresh),
  modalOut: () => new Promise<void>((done) => void motion.outs.push({ done })),
}));
vi.mock('../data', async (original) => ({ ...(await original<typeof import('../data')>()), act: vi.fn(() => Promise.resolve({ taskId: 'new' })), getModel: vi.fn(), useModel: vi.fn() }));
vi.mock('../actions', async (original) => ({ ...(await original<typeof import('../actions')>()), showCreated: vi.fn() }));

const { act: run, getModel, useModel } = await import('../data');
const { openQuick } = await import('../actions');
const { getUI, setUI } = await import('../store');
const { Layers } = await import('./Layers');

let host: HTMLDivElement, root: Root;
const model = new Model({ tasks: [], sessions: [], tags: DEFAULT_TAGS.map((t, i) => ({ ...t, _id: `tag-${i}`, _creationTime: 0 })), nextNum: 7 });

beforeAll(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));
beforeEach(() => {
  motion.ins.length = 0;
  motion.outs.length = 0;
  vi.mocked(getModel).mockReturnValue(model);
  vi.mocked(useModel).mockReturnValue(model);
  vi.mocked(run).mockClear();
  setUI({ layers: [], page: 'calendar', sel: null, picked: [] });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(createElement(Layers)));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.querySelectorAll('[data-submenu]').forEach((el) => el.remove());
});

const box = () => document.querySelector<HTMLElement>('.qa');
const title = () => box()!.querySelector<HTMLTextAreaElement>('.qin textarea')!;
const pill = (kind: string) => box()!.querySelector<HTMLButtonElement>(`.qchips [data-quick-picker="${kind}"]`)!;
const card = () => document.querySelector<HTMLElement>('[data-submenu]');
const rows = () => [...card()!.querySelectorAll('.opt .lab')].map((r) => r.textContent);
const key = (el: Element, k: string, init: KeyboardEventInit = {}) => act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })));
const type = (el: HTMLInputElement | HTMLTextAreaElement, text: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

describe('New task modal', () => {
  it('opens with the title focused, its property pills and its scrim, moving in from nothing', () => {
    act(() => openQuick());
    expect(document.activeElement).toBe(title());
    expect(title().placeholder).toBe('Task title');
    expect([...box()!.querySelectorAll('.qchips .qc')].map((b) => b.textContent)).toEqual(['Todo', 'Priority', 'Owner', 'Project', 'Date', 'Tags']);
    expect(document.querySelector('#layer > .scrim.qa-scrim')).not.toBeNull();
    expect(motion.ins).toEqual([true]);
  });

  it('opens a pill from its key when the title does not have the keyboard: a short list has no field, and a number or first letter picks', () => {
    act(() => openQuick());
    act(() => pill('status').focus());
    key(pill('status'), 'p');
    expect(card()!.querySelector('input')).toBeNull();
    expect(document.activeElement).toBe(card());
    expect(rows()).toEqual(['No priority', 'Urgent', 'High', 'Medium', 'Low']);
    key(card()!, '2');
    expect(card()).toBeNull();
    expect(pill('priority').textContent).toBe('High');
    expect(pill('priority').classList.contains('on')).toBe(true);
    act(() => pill('status').focus());
    key(pill('status'), 's');
    expect(card()!.querySelector('.opt.on .lab')!.textContent).toBe('Todo');
    key(card()!, 'k');
    expect(pill('status').textContent).toBe('Blocked');
  });

  it('filters tags as you type and offers to create one that does not exist yet', () => {
    act(() => openQuick());
    act(() => pill('tags').click());
    const input = card()!.querySelector('input')!;
    expect(document.activeElement).toBe(input);
    type(input, 'Garden beds');
    expect(rows()).toEqual(['Create tag “garden-beds”']);
    expect(card()!.textContent).not.toContain('No matches');
  });

  it('shows the project list’s empty state, and a typed name to create', () => {
    act(() => openQuick());
    act(() => pill('project').click());
    expect(card()!.querySelector('.ctx-none')!.textContent).toBe('No projects yet. Type a name to create one.');
    type(card()!.querySelector('input')!, 'Garden');
    expect(rows()).toEqual(['Create project “Garden”']);
  });

  it('previews a typed due date once, and says so when it can’t read one', () => {
    act(() => openQuick());
    act(() => pill('when').click());
    const input = card()!.querySelector('input')!;
    expect(rows()).toContain('Tomorrow');
    type(input, 'tomorrow');
    expect(rows()).toHaveLength(1);
    expect(card()!.querySelector('.opt .keys')!.textContent).toBe('↵');
    type(input, 'zzzz');
    expect(card()!.querySelector('.opts')).toBeNull();
    expect(card()!.querySelector('.ctx-none')!.textContent).toBe('Can’t read “zzzz” as a date');
    key(input, 'Enter');
    expect(card()).not.toBeNull();
    expect(pill('when').classList.contains('on')).toBe(false);
  });

  it('keeps the pills, clears the text and refocuses the title with Create more on', () => {
    act(() => openQuick());
    act(() => pill('priority').click());
    key(card()!, '1');
    act(() => box()!.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
    type(title(), 'Write the launch notes');
    key(title(), 'Enter', { metaKey: true });
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ kind: 'createTask', task: expect.objectContaining({ title: 'Write the launch notes', priority: 1 }) }));
    expect(getUI().layers).toHaveLength(1);
    expect(title().value).toBe('');
    expect(document.activeElement).toBe(title());
    expect(pill('priority').textContent).toBe('Urgent');
  });

  it('stays on screen, inert, while it closes, and goes once the motion ends', async () => {
    act(() => openQuick());
    key(title(), 'Escape');
    expect(getUI().layers).toHaveLength(0);
    expect(box()).not.toBeNull();
    expect(box()!.hasAttribute('inert')).toBe(true);
    expect(document.activeElement).not.toBe(title());
    await act(async () => motion.outs[0]!.done());
    expect(box()).toBeNull();
    expect(document.querySelector('.qa-scrim')).toBeNull();
  });

  it('turns the same box around when it reopens part way out, with a fresh form', () => {
    act(() => openQuick());
    type(title(), 'Half typed');
    const first = box();
    key(title(), 'Escape');
    act(() => openQuick());
    expect(box()).toBe(first);
    expect(document.querySelectorAll('.qa')).toHaveLength(1);
    expect(box()!.hasAttribute('inert')).toBe(false);
    expect(motion.ins).toEqual([true, false]);
    expect(title().value).toBe('');
    expect(document.activeElement).toBe(title());
  });

  it('centres on the window with its margins rather than a transform, so its scale grows from the middle of the box', () => {
    const css = readFileSync(resolve(import.meta.dirname, 'QuickAdd.css'), 'utf8');
    const rule = css.match(/^\.pop\.qa\{([^}]*)\}/m)?.[1] ?? '';
    expect(rule).toContain('left:0;right:0;margin-inline:auto');
    expect(rule).toContain('transform:none');
  });
});
