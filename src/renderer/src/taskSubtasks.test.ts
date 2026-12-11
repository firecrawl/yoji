// @vitest-environment jsdom
// The task page's Subtasks: inline add (Enter adds a subtask task and stays open for the next one, Enter on an empty
// line or Esc ends it), reorder from the keyboard (⌥↑ and ⌥↓ past the neighbour shown, focus following the subtask),
// and a progress count that follows the task as it changes, over its subtasks and any checklist items left from before
// subtasks were tasks. A subtask's own page shows the line back to its task. Every edit is one undoable act(). On a task
// with none, the Add subtasks row turns into the first one's field in the same box, so nothing below it moves.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../shared/model';
import type { Op } from '../../shared/ops';
import type { ChecklistItem, Task } from '../../shared/types';

const ops = vi.hoisted(() => [] as Op[]);
const state = vi.hoisted(() => ({ model: null as unknown as Model }));
const opened = vi.hoisted(() => [] as string[]);
vi.mock('./Tabs', async (original) => ({
  ...(await original<typeof import('./Tabs')>()),
  openTask: (id: string) => void opened.push(id),
}));
vi.mock('./data', async (original) => ({
  ...(await original<typeof import('./data')>()),
  act: (op: Op) => {
    ops.push(op);
    return Promise.resolve(null);
  },
  getModel: () => state.model,
  useModel: () => state.model,
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView ??= (() => undefined) as unknown as Element['scrollIntoView'];
  Element.prototype.animate ??= (() => ({})) as unknown as Element['animate'];
});

const { ParentLine, TaskSubtasks } = await import('./TaskSubtasks');
const { setUI } = await import('./store');

const task = (checklist: ChecklistItem[]): Task => ({
  _id: 'task', _creationTime: 1, num: 7, title: 'Ship onboarding', notes: '', status: 'todo', priority: 0, tags: [], length: 60, link: '', checklist, createdAt: 1, updatedAt: 1,
});
const items = (...names: string[]): ChecklistItem[] => names.map((text) => ({ text, done: false }));
const child = (num: number, title: string, o: Partial<Task> = {}): Task => ({ ...task([]), _id: `c${num}`, num, title, parent: 'task', rank: num, ...o });

let root: Root | null = null, host: HTMLElement;
function mount(t: Task, kids: Task[] = [], canAdd = true) {
  state.model = new Model({ tasks: [t, ...kids], sessions: [], tags: [], nextNum: 8 });
  act(() => root!.render(createElement(TaskSubtasks, { task: t, canAdd })));
}
beforeEach(() => {
  ops.length = 0;
  opened.length = 0;
  setUI({ picked: [], pickAnchor: null, layers: [] });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const frame = async () => {
  await act(() => new Promise((r) => requestAnimationFrame(() => r(undefined))));
};
const field = () => host.querySelector<HTMLTextAreaElement>('.tp-adding textarea');
function type(el: HTMLTextAreaElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const key = (el: Element, k: string, o: KeyboardEventInit = {}) => act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o })));
const checklists = () => ops.map((op) => (op.kind === 'updateTask' ? op.patch.checklist?.map((x) => x.text) : null));
const made = () => ops.map((op) => (op.kind === 'createTask' ? [op.task.title, op.task.parent] : null));

describe('inline add', () => {
  it('starts from the muted Add subtasks row, adds on Enter and stays open for the next one', async () => {
    mount(task([]));
    const add = host.querySelector<HTMLButtonElement>('.tp-subs-add')!;
    expect(add.textContent).toBe('Add subtasks');
    act(() => add.click());
    await frame();
    expect(document.activeElement).toBe(field());
    type(field()!, 'Write the welcome copy');
    key(field()!, 'Enter');
    expect(made()).toEqual([['Write the welcome copy', 'task']]);
    mount(task([]), [child(8, 'Write the welcome copy')]);
    expect(field()).not.toBeNull();
    expect(field()!.value).toBe('');
    expect(document.activeElement).toBe(field());
    type(field()!, 'Pick a palette');
    key(field()!, 'Enter');
    expect(made()).toEqual([['Write the welcome copy', 'task'], ['Pick a palette', 'task']]);
  });

  it('turns the Add subtasks row into the field in the same box, with no header, and back on Esc', async () => {
    mount(task([]));
    const box = host.querySelector<HTMLElement>('.tp-subs')!;
    const shape = () => [box.className, [...box.children].map((e) => e.className.split(' ')[0])];
    expect(shape()).toEqual(['tp-subs subtasks unset', ['tp-subs-add']]);
    act(() => host.querySelector<HTMLButtonElement>('.tp-subs-add')!.click());
    await frame();
    expect(host.querySelector('.tp-subs')).toBe(box);
    expect(shape()).toEqual(['tp-subs subtasks unset', ['tp-subs-new']]);
    expect(host.querySelector('.tp-subhead')).toBeNull();
    expect(document.activeElement).toBe(field());
    key(field()!, 'Escape');
    expect(shape()).toEqual(['tp-subs subtasks unset', ['tp-subs-add']]);
    expect(ops).toEqual([]);
  });

  it('draws the field in the Add subtasks row\'s own box, so neither it nor the divider and Activity below move', () => {
    const css = readFileSync(resolve(import.meta.dirname, 'TaskPage.css'), 'utf8');
    const rule = (sel: string) => Object.fromEntries(css.match(new RegExp('^' + sel.replace('.', '\\.') + '\\{([^}]*)\\}', 'm'))![1]!.split(';').filter(Boolean).map((d) => d.split(':') as [string, string]));
    const pill = rule('.tp-subs-add'), row = rule('.tp-subs-new');
    expect(row['min-height']).toBe(pill.height);
    expect(row.height).toBeUndefined();
    for (const p of ['padding', 'margin-left', 'gap', 'align-items']) expect([p, row[p]]).toEqual([p, pill[p]]);
    for (const p of ['margin', 'margin-top', 'margin-bottom', 'padding-top', 'padding-bottom', 'border', 'box-shadow', 'outline']) expect([p, row[p]]).toEqual([p, undefined]);
    expect(css).not.toMatch(/\.tp-subs\.unset[^{]*\.tp-adding|\.tp-subs-new[^{]*\{[^}]*(margin-top|margin-bottom|border:|box-shadow)/);
  });

  it('ends on Enter with nothing typed, and on Esc without adding what was typed', async () => {
    mount(task(items('One')));
    act(() => host.querySelector<HTMLButtonElement>('.tp-ib[aria-label="New subtask"]')!.click());
    await frame();
    key(field()!, 'Enter');
    expect(field()).toBeNull();
    act(() => host.querySelector<HTMLButtonElement>('.tp-ib[aria-label="New subtask"]')!.click());
    await frame();
    type(field()!, 'Half typed');
    key(field()!, 'Escape');
    expect(field()).toBeNull();
    expect(ops).toEqual([]);
  });
});

describe('reorder', () => {
  it('moves the focused subtask with ⌥↑ and ⌥↓, and keeps the focus on it', async () => {
    mount(task(items('A', 'B', 'C')));
    const rows = () => [...host.querySelectorAll<HTMLElement>('.tp-sub[data-index]')];
    act(() => rows()[1]!.focus());
    key(rows()[1]!, 'ArrowUp', { altKey: true });
    expect(checklists().at(-1)).toEqual(['B', 'A', 'C']);
    mount(task(items('B', 'A', 'C')));
    await frame();
    expect(document.activeElement).toBe(rows()[0]);
    key(rows()[0]!, 'ArrowDown', { altKey: true });
    expect(checklists().at(-1)).toEqual(['A', 'B', 'C']);
    key(rows()[0]!, 'ArrowUp', { altKey: true });
    expect(ops).toHaveLength(2);
  });

  it('steps one place at a time and stops at either end', async () => {
    const { nudgedSubtask } = await import('../../shared/tasksModel');
    expect(nudgedSubtask(3, 1, -1)).toEqual({ to: 0, at: 0 });
    expect(nudgedSubtask(3, 1, 1)).toEqual({ to: 3, at: 2 });
    expect(nudgedSubtask(3, 0, 1)).toEqual({ to: 2, at: 1 });
    expect(nudgedSubtask(3, 2, 1)).toBeNull();
    expect(nudgedSubtask(3, 0, -1)).toBeNull();
  });
});

describe('progress', () => {
  it('counts done subtasks and follows the task as it changes', () => {
    const list = items('A', 'B', 'C');
    mount(task([{ ...list[0]!, done: true }, list[1]!, list[2]!]));
    const progress = () => host.querySelector('.tp-progress')!;
    expect(progress().textContent).toBe('1/3');
    expect(progress().getAttribute('aria-label')).toBe('1 of 3 subtasks done');
    mount(task([{ ...list[0]!, done: true }, { ...list[1]!, done: true }, list[2]!, { text: 'D', done: false }]));
    expect(progress().textContent).toBe('2/4');
    mount(task(list.map((x) => ({ ...x, done: true }))));
    expect(progress().textContent).toBe('3/3');
    expect(progress().className).toContain('all');
  });
});

describe('subtasks that are tasks', () => {
  it('lists them before leftover checklist items, opens one on click, and counts both', () => {
    mount(task(items('Old item')), [child(9, 'Brief', { status: 'done' }), child(8, 'Teaser', { rank: 20 })]);
    const rows = [...host.querySelectorAll<HTMLElement>('.tp-sub[tabindex]')];
    expect(rows.map((r) => r.querySelector('.subtask-text')!.textContent)).toEqual(['Brief', 'Teaser', 'Old item']);
    expect(rows[0]!.dataset.task).toBe('c9');
    expect(host.querySelector('.tp-progress')!.textContent).toBe('1/3');
    act(() => rows[1]!.click());
    expect(opened).toEqual(['c8']);
  });

  it('always lists done ones dimmed, with no display button, even where hiding them was saved before', () => {
    localStorage.setItem('yoji:subtasks:hideDone', '1');
    mount(task([{ text: 'Old item', done: true }]), [child(9, 'Brief', { status: 'done' }), child(8, 'Teaser', { rank: 20 })]);
    const rows = [...host.querySelectorAll<HTMLElement>('.tp-sub[tabindex]')];
    expect(rows.map((r) => [r.querySelector('.subtask-text')!.textContent, r.classList.contains('on')])).toEqual([['Brief', true], ['Teaser', false], ['Old item', true]]);
    expect(host.querySelector('[aria-label="Display options"]')).toBeNull();
    expect([...host.querySelectorAll('.tp-subhead button')].map((b) => b.className)).toEqual(['tp-sublab ', 'tp-ib']);
    localStorage.removeItem('yoji:subtasks:hideDone');
  });

  it('moves one with ⌥↓ by giving it a rank past its neighbour', () => {
    mount(task([]), [child(8, 'A', { rank: 10 }), child(9, 'B', { rank: 20 }), child(10, 'C', { rank: 30 })]);
    const first = host.querySelector<HTMLElement>('.tp-sub[data-child="c8"]')!;
    act(() => first.focus());
    key(first, 'ArrowDown', { altKey: true });
    expect(ops).toEqual([{ kind: 'updateTask', id: 'c8', patch: { rank: 25 } }]);
  });

  it('has no add row or button on a subtask, which goes one level deep', () => {
    mount(child(8, 'Brief'), [], false);
    expect(host.querySelector('.tp-subs-add')).toBeNull();
    mount(child(8, 'Brief', { checklist: items('Left over') }), [], false);
    expect(host.querySelector('.tp-ib[aria-label="New subtask"]')).toBeNull();
    expect(host.querySelector('.subtask-text')!.textContent).toBe('Left over');
  });
});

describe('parent line', () => {
  it('shows "Subtask of" with its task\'s status, number, title and progress, and opens it', () => {
    const parent = { ...task([]), status: 'progress' as const };
    const me = child(8, 'Brief', { status: 'done' });
    state.model = new Model({ tasks: [parent, me, child(9, 'Teaser')], sessions: [], tags: [], nextNum: 10 });
    act(() => root!.render(createElement(ParentLine, { task: me })));
    const line = host.querySelector('.tp-parent')!;
    expect(line.querySelector('.tp-parent-lab')!.textContent).toBe('Subtask of');
    expect(line.querySelector('.tp-parent-id')!.textContent).toBe('YJ-7');
    expect(line.querySelector('.tp-parent-title')!.textContent).toBe('Ship onboarding');
    expect(line.querySelector('.tp-parent-link svg')).not.toBeNull();
    expect(line.querySelector('.tp-parent-ring')!.textContent).toBe('1/2');
    expect(line.querySelector('.tp-parent-ring')!.getAttribute('aria-label')).toBe('1 of 2 subtasks done');
    act(() => line.querySelector<HTMLButtonElement>('.tp-parent-link')!.click());
    expect(opened).toEqual(['task']);
  });

  it('shows nothing on a task that is not a subtask, or whose task is gone', () => {
    state.model = new Model({ tasks: [task([]), child(8, 'Orphan', { parent: 'gone' })], sessions: [], tags: [], nextNum: 9 });
    act(() => root!.render(createElement('div', null, createElement(ParentLine, { task: task([]) }), createElement(ParentLine, { task: child(8, 'Orphan', { parent: 'gone' }) }))));
    expect(host.querySelector('.tp-parent')).toBeNull();
  });
});
