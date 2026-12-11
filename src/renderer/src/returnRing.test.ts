// @vitest-environment jsdom
// Coming back from a task marks no row: no ring and no fill. A row only lights while the pointer is on it. The selected
// row shows (as a soft fill, never a ring) only after a key moves the selection through the list, and goes as soon as the
// mouse moves. Closing a picker opened from its key (S, P, ⇧D, O, L, ⇧P, R) marks no row either, by a pick or by Esc,
// while focus goes back where it was so J/K carry on. The row's look is worked out from the real style sheets, so a rule
// that marks a row some other way fails here.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act as flush, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../shared/model';
import type { Task } from '../../shared/types';

vi.hoisted(() => {
  globalThis.requestAnimationFrame = () => 0;
});

vi.mock('./data', () => ({ ...Object.fromEntries(['projectAct', 'pushUndo', 'pushUndoStep', 'run', 'tagAct', 'undo', 'useModel', 'getConn', 'useConn', 'getClient', 'subscribeModel', 'errorText', 'uploadImage', 'useAgentConn', 'getAgentConn', 'act', 'actMany', 'actBatch'].map((k) => [k, vi.fn()])), getModel: vi.fn() }));
vi.mock('./integrationsData', async (original) => ({
  ...(await original<typeof import('./integrationsData')>()),
  getIntegrationsSource: () => ({ owners: () => Promise.resolve([{ id: 'u1', name: 'Mara Quinn' }, { id: 'u2', name: 'Theo Park' }]) }),
}));

import { getModel, useModel } from './data';
import { boardStep, loadOwners, moveSel } from './actions';
import { installKeyboard } from './keyboard';
import { Layers } from './layers/Layers';
import { TaskSubtasks } from './TaskSubtasks';
import { leaveList, returnToList } from './listReturn';
import { clearRowHover, endKeyNav, HOV, KEY_NAV } from './rowHover';
import { getUI, setUI } from './store';

const task = (num: number, f: Partial<Task> = {}): Task => ({ _id: `t${num}`, _creationTime: 0, num, title: `Task ${num}`, notes: '', status: 'todo', priority: 0, tags: [], length: 45, link: '', checklist: [], createdAt: num, updatedAt: num, ...f });

/** Every rule in the style sheets the task rows, board cards and task page subtask rows use. */
const rules = ['styles.css', 'TaskPage.css', 'subtasks.css']
  .map((f) => readFileSync(resolve(__dirname, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''))
  .flatMap((css) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, sels, body]) => sels!.split(/,(?![^(]*\))/).map((s) => ({ sel: s.trim(), body: body! }))))
  .filter((r) => r.sel && !r.sel.startsWith('@'));

/** The declarations that reach `el` (or its ::before when `before`), in sheet order. Pointer states never match here. */
function reaching(el: Element, before: boolean): string[] {
  return rules.flatMap(({ sel, body }) => {
    if (before !== sel.endsWith('::before')) return [];
    const plain = before ? sel.slice(0, -'::before'.length) : sel;
    if (/::|:hover|:active|:focus|:has|:where|:is\(/.test(plain)) return [];
    try {
      return el.matches(plain) ? [body] : [];
    } catch {
      return [];
    }
  });
}

/** How a list row looks: lit (its card shows), a ring, or a fill other than the hover one. */
function look(row: Element): 'none' | 'ring' | 'hover' | 'fill' {
  const bodies = reaching(row, true);
  const lit = bodies.some((b) => /opacity:1/.test(b));
  if (!lit) return 'none';
  if (bodies.some((b) => /box-shadow/.test(b))) return 'ring';
  return row.hasAttribute(HOV) ? 'hover' : 'fill';
}
/** A board card marked beyond its resting look. */
const cardMarked = (card: Element): boolean => reaching(card, false).some((b) => /--card-hover|border-color/.test(b));

const ids = ['t1', 't2', 't3', 't4'];
/** The list as TasksView draws it from the store: the selected row carries `sel`. */
function paint(): HTMLElement[] {
  const sel = getUI().sel?.id;
  const rows = [...document.querySelectorAll<HTMLElement>('.row')];
  for (const r of rows) r.classList.toggle('sel', r.dataset.task === sel);
  for (const c of document.querySelectorAll<HTMLElement>('.card')) c.classList.toggle('sel', c.dataset.task === sel);
  return rows;
}
const looks = (): Record<string, string> => Object.fromEntries(paint().map((r) => [r.dataset.task!, look(r)]));
const clean = { t1: 'none', t2: 'none', t3: 'none', t4: 'none' };
/** A real mouse move somewhere on the page (not over the list). */
const mouse = (dx = 4): void => {
  const e = new MouseEvent('pointermove', { bubbles: true });
  Object.defineProperty(e, 'movementX', { value: dx });
  Object.defineProperty(e, 'movementY', { value: 0 });
  document.body.dispatchEvent(e);
};
/** Back from task `id` to the list, as App's navigate does it. */
const comeBack = (id: string): void => {
  setUI({ page: 'tasks', sel: { kind: 'task', id }, detail: null });
  returnToList('tasks', id);
};

beforeEach(() => {
  vi.mocked(getModel).mockReturnValue(new Model({ tasks: ids.map((_, i) => task(i + 1)), sessions: [], tags: [], nextNum: 9 }));
  document.body.innerHTML = `<div class="views"><div class="tl">${ids.map((id) => `<div class="row" data-task="${id}"></div>`).join('')}</div></div>`;
  setUI({ page: 'tasks', layout: 'list', sel: null, picked: [], detail: null, project: null, tag: null });
});

afterEach(() => {
  mouse();
  endKeyNav();
  clearRowHover();
});

describe('the row you come back to', () => {
  it('shows no ring and no fill after you click a task and come back', () => {
    setUI({ sel: { kind: 'task', id: 't3' } });
    leaveList('tasks');
    comeBack('t3');
    expect(getUI().sel?.id).toBe('t3');
    expect(looks()).toEqual(clean);
  });

  it('shows nothing even when the task was opened and closed from the keyboard', () => {
    moveSel(1);
    moveSel(1);
    expect(looks().t2).toBe('fill');
    leaveList('tasks');
    comeBack('t2');
    expect(document.documentElement.classList.contains(KEY_NAV)).toBe(false);
    expect(looks()).toEqual(clean);
  });

  it('keeps the selection, so the next key moves on from the row you came back to', () => {
    comeBack('t2');
    moveSel(1);
    expect(getUI().sel?.id).toBe('t3');
    expect(looks()).toEqual({ ...clean, t3: 'fill' });
  });

  it('a clicked row shows only the hover, and only while the pointer is on it', () => {
    setUI({ sel: { kind: 'task', id: 't1' } });
    const [a] = paint();
    a!.setAttribute(HOV, '');
    expect(look(a!)).toBe('hover');
    a!.removeAttribute(HOV);
    expect(looks()).toEqual(clean);
  });
});

describe('the keyboard highlight', () => {
  it('shows on the row a key moved to, as a soft fill with no ring', () => {
    moveSel(1);
    expect(looks()).toEqual({ ...clean, t1: 'fill' });
    moveSel(1);
    expect(looks()).toEqual({ ...clean, t2: 'fill' });
    moveSel(-1);
    expect(looks()).toEqual({ ...clean, t1: 'fill' });
  });

  it('is the fill the pointer gives a row, with no border of any kind', () => {
    moveSel(1);
    const [a] = paint();
    const keyed = reaching(a!, true).join(';');
    expect(keyed).toContain('background:var(--row-hover)');
    expect(keyed).not.toMatch(/box-shadow|border(?!-radius)|outline/);
    expect(reaching(a!, false).join(';')).not.toMatch(/box-shadow|outline/);
  });

  it('goes as soon as the mouse moves, anywhere, and stays gone', () => {
    moveSel(1);
    moveSel(1);
    expect(looks().t2).toBe('fill');
    mouse(0);
    expect(looks().t2).toBe('fill');
    mouse();
    expect(looks()).toEqual(clean);
    expect(getUI().sel?.id).toBe('t2');
  });

  it('keeps a picked row tinted', () => {
    moveSel(1);
    const [a] = paint();
    a!.classList.add('picked');
    expect(look(a!)).toBe('fill');
    expect(reaching(a!, true).some((b) => b.includes('--acc'))).toBe(true);
  });
});

describe('the board', () => {
  beforeEach(() => {
    document.body.innerHTML = `<div class="board">${ids.map((id) => `<div class="card" data-task="${id}"></div>`).join('')}</div>`;
    setUI({ layout: 'board' });
  });
  const marked = (): string[] => (paint(), [...document.querySelectorAll<HTMLElement>('.card')].filter(cardMarked).map((c) => c.dataset.task!));

  it('marks no card after you come back from a task', () => {
    comeBack('t2');
    expect(marked()).toEqual([]);
  });

  it('marks the card a key moved to with a fill only, never its border', () => {
    boardStep(1, false);
    const [c] = [...document.querySelectorAll<HTMLElement>('.card')];
    paint();
    const keyed = reaching(c!, false).filter((b) => b.includes('--card-hover'));
    expect(keyed.length).toBeGreaterThan(0);
    expect(keyed.join(';')).not.toMatch(/border|box-shadow|outline/);
  });

  it('marks the card a key moved to until the mouse moves', () => {
    expect(boardStep(1, false)).toBe(true);
    expect(marked()).toEqual(['t1']);
    mouse();
    expect(marked()).toEqual([]);
    moveSel(1);
    expect(marked()).toEqual(['t2']);
  });
});

describe('the task page subtask rows', () => {
  const page = rules.filter((r) => r.sel.startsWith('.tp-sub') || r.sel.includes(' .tp-sub'));
  it('light from hover or a pick, and from focus only while the keyboard is moving', () => {
    const lights = page.filter((r) => r.sel.endsWith('::before') && /opacity:1|box-shadow/.test(r.body)).map((r) => r.sel);
    const keyed = /^:root(:not\(\.pointer\))?\.key-nav /;
    for (const sel of lights) expect(sel, sel).toMatch(new RegExp(`:hover|\\.picked|${keyed.source}`));
    expect(lights.some((s) => keyed.test(s) && s.includes(':focus-visible'))).toBe(true);
    expect(page.some((r) => r.sel.includes(':focus-within'))).toBe(false);
  });

  it('show keyboard focus as a soft fill, never a ring', () => {
    const focused = page.filter((r) => r.sel.includes(':focus-visible') && r.sel.endsWith('::before'));
    expect(focused.length).toBeGreaterThan(0);
    for (const r of focused) expect(r.body, r.sel).not.toMatch(/box-shadow|outline|border(?!-radius)|background:transparent/);
  });
});

describe('after a keyboard-shortcut picker closes', () => {
  const root = document.documentElement;
  let host: HTMLElement, view: Root, unhook: () => void;
  /** Each picker's key, as the list and the subtask rows take it. */
  const KEYS = [
    ['Status', 's'],
    ['Priority', 'p'],
    ['Date', 'D'],
    ['Owner', 'o'],
    ['Labels', 'l'],
    ['Project', 'P'],
  ] as const;
  const press = async (key: string, at: Element = document.activeElement ?? document.body): Promise<void> => {
    await flush(async () => void at.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: key !== key.toLowerCase(), bubbles: true, cancelable: true })));
    await settle();
  };
  /** Lets timers, frames and the owners load run, as the next frames would. */
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 3; i++) await flush(async () => void (await new Promise((r) => setTimeout(r, 0))));
  };
  const field = (): HTMLElement => document.querySelector<HTMLElement>('.pop input, .pop textarea, [data-submenu] input')!;
  /** Closes the open picker from the keyboard: Return on its first row, or Esc. */
  const close = async (how: 'pick' | 'esc'): Promise<void> => {
    await press(how === 'pick' ? 'Enter' : 'Escape', field());
    if (getUI().layers.length) await press('Escape', document.activeElement ?? document.body);
  };
  /** A click somewhere earlier, so the pointer was driving (the root's `.pointer`). */
  const click = (el: Element): void => {
    el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    (el as HTMLElement).focus?.();
  };

  beforeAll(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Element.prototype.scrollIntoView ??= (() => undefined) as unknown as Element['scrollIntoView'];
    Element.prototype.animate ??= (() => ({ finished: Promise.resolve(), cancel: () => undefined })) as unknown as Element['animate'];
    await loadOwners();
  });
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => setTimeout(() => f(0), 0) as unknown as number);
    vi.stubGlobal('cancelAnimationFrame', (n: number) => clearTimeout(n));
    vi.mocked(useModel).mockImplementation(() => getModel());
    unhook = installKeyboard();
    host = document.body.appendChild(document.createElement('div'));
    view = createRoot(host);
    flush(() => view.render(createElement(Layers)));
    root.classList.remove('pointer');
  });
  afterEach(() => {
    flush(() => setUI({ layers: [] }));
    flush(() => view.unmount());
    host.remove();
    unhook();
    vi.unstubAllGlobals();
    vi.stubGlobal('requestAnimationFrame', () => 0);
  });

  describe('on a hovered list row', () => {
    /** The pointer rests on t2: the row is lit, and the key acts on it (what keyboard.ts does for the row under the pointer). */
    const hover = (): void => {
      document.querySelector('.row[data-task="t2"]')!.setAttribute(HOV, '');
      setUI({ sel: { kind: 'task', id: 't2' } });
    };

    it.each(KEYS.flatMap(([name, key]) => (['pick', 'esc'] as const).map((how) => [name, key, how] as const)))('%s (%s), closed by %s, leaves only the pointer’s own highlight', async (_, key, how) => {
      click(document.querySelector('.row[data-task="t1"]')!);
      hover();
      await press(key, document.body);
      expect(getUI().layers).toHaveLength(1);
      await close(how);
      expect(getUI().layers).toHaveLength(0);
      expect(root.classList.contains(KEY_NAV)).toBe(false);
      expect(looks()).toEqual({ ...clean, t2: 'hover' });
      document.querySelector('.row[data-task="t2"]')!.removeAttribute(HOV);
      expect(looks()).toEqual(clean);
      expect(getUI().sel?.id).toBe('t2');
    });

    it.each(['pick', 'esc'] as const)('Rename (R), closed by %s, leaves no mark either', async (how) => {
      hover();
      await press('r', document.body);
      expect(getUI().layers).toHaveLength(1);
      if (how === 'pick') {
        const f = field() as HTMLTextAreaElement;
        await flush(async () => {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(f, 'Task 2 renamed');
          f.dispatchEvent(new Event('input', { bubbles: true }));
        });
      }
      await close(how);
      expect(getUI().layers).toHaveLength(0);
      expect(root.classList.contains(KEY_NAV)).toBe(false);
      document.querySelector('.row[data-task="t2"]')!.removeAttribute(HOV);
      expect(looks()).toEqual(clean);
    });

    it('a chip you clicked before gets focus back without its ring', async () => {
      const chip = document.querySelector('.row[data-task="t1"]')!.appendChild(document.createElement('button'));
      click(chip);
      expect(root.classList.contains('pointer')).toBe(true);
      hover();
      await press('D', chip);
      await close('pick');
      expect(document.activeElement).toBe(chip);
      expect(root.classList.contains('pointer')).toBe(true);
    });

    it('J then carries on from that row, with the keyboard fill', async () => {
      hover();
      await press('D', document.body);
      await close('esc');
      document.querySelector('.row[data-task="t2"]')!.removeAttribute(HOV);
      await press('j', document.body);
      expect(getUI().sel?.id).toBe('t3');
      expect(looks()).toEqual({ ...clean, t3: 'fill' });
    });
  });

  describe('on a subtask row of the task page', () => {
    const parent = task(10, { title: 'Ship onboarding' });
    const kids = [1, 2, 3].map((n) => task(10 + n, { _id: `c${n}`, title: `Step ${n}`, parent: 't10', rank: n }));
    let page: Root, pageHost: HTMLElement;
    const sub = (n: number): HTMLElement => document.querySelector<HTMLElement>(`.tp-sub[data-task="c${n}"]`)!;
    /** How a subtask row looks, from the sheets: focus counts as keyboard focus (what Chromium shows after a key). */
    const subLook = (el: Element): 'none' | 'ring' | 'fill' => {
      const bodies = rules.flatMap(({ sel, body }) => {
        if (!sel.endsWith('::before') || !sel.includes('.tp-sub')) return [];
        const plain = sel.slice(0, -'::before'.length).replace(/:focus-visible/g, ':focus');
        if (/:hover(?![^(]*\))/.test(plain)) return [];
        try {
          return el.matches(plain) ? [body] : [];
        } catch {
          return [];
        }
      });
      if (!bodies.some((b) => /opacity:1/.test(b))) return 'none';
      return bodies.some((b) => /box-shadow/.test(b)) ? 'ring' : 'fill';
    };

    beforeEach(() => {
      vi.mocked(getModel).mockReturnValue(new Model({ tasks: [parent, ...kids], sessions: [], tags: [], nextNum: 20 }));
      setUI({ page: 'task', detail: 't10', sel: { kind: 'task', id: 't10' } });
      document.querySelector('.views')?.remove();
      pageHost = document.body.appendChild(document.createElement('div'));
      page = createRoot(pageHost);
      flush(() => page.render(createElement(TaskSubtasks, { task: parent })));
      for (const el of document.querySelectorAll<HTMLElement>('[data-prop]')) {
        const r = { left: 600, top: 200, right: 640, bottom: 224, width: 40, height: 24, x: 600, y: 200, toJSON: () => ({}) };
        el.getBoundingClientRect = () => r as DOMRect;
        el.getClientRects = () => [r] as unknown as DOMRectList;
      }
    });
    afterEach(() => {
      flush(() => page.unmount());
      pageHost.remove();
    });

    it.each(KEYS.flatMap(([name, key]) => (['pick', 'esc'] as const).map((how) => [name, key, how] as const)))('%s (%s) on a clicked row, closed by %s: focus is back on the row with no ring and no fill', async (_, key, how) => {
      click(sub(2));
      expect(document.activeElement).toBe(sub(2));
      expect(subLook(sub(2))).toBe('none');
      await press(key, sub(2));
      expect(getUI().layers).toHaveLength(1);
      await close(how);
      expect(getUI().layers).toHaveLength(0);
      expect(document.activeElement).toBe(sub(2));
      expect(root.classList.contains(KEY_NAV)).toBe(false);
      expect(root.classList.contains('pointer')).toBe(true);
      expect(subLook(sub(2))).toBe('none');
    });

    it('J from there moves on and shows the next row as a fill, never a ring', async () => {
      click(sub(1));
      await press('D', sub(1));
      await close('esc');
      await press('j', sub(1));
      expect(document.activeElement).toBe(sub(2));
      expect(subLook(sub(2))).toBe('fill');
      expect(subLook(sub(1))).toBe('none');
    });

    it('a picker opened while the keyboard was moving hands the fill back, not a ring', async () => {
      sub(1).focus();
      await press('j', sub(1));
      expect(subLook(sub(2))).toBe('fill');
      await press('s', sub(2));
      await close('pick');
      expect(document.activeElement).toBe(sub(2));
      expect(subLook(sub(2))).toBe('fill');
    });
  });
});
