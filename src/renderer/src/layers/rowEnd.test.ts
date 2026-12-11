// @vitest-environment jsdom
// Every menu ends its rows the same way (RowEnd): the check has a slot of its own that every row keeps, the shortcut
// column sits at the row's end, and every row keeps the chevron's room when any row has one. So a check never pushes a
// digit or key out of its column and no row reflows when it is picked: in the palette, the context menus and their
// cards (the right-click submenus and the task page's property cards), and the Inbox menus. The account menu's rows are
// checked the same way in accounts.test.ts.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../../shared/model';
import type { MenuItem, MenuSpec } from '../store';

vi.mock('../data', async (original) => ({ ...(await original<typeof import('../data')>()), useModel: vi.fn(), getModel: vi.fn() }));
const { useModel, getModel } = await import('../data');
const { Menu } = await import('./Menu');
const { SubmenuCard } = await import('./Submenu');
const { Menu: InboxMenu } = await import('../Inbox');

let host: HTMLDivElement, root: Root;
beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Element.prototype.scrollIntoView = () => undefined;
});
beforeEach(() => {
  const m = new Model({ tasks: [], sessions: [], tags: [], nextNum: 1 } as ConstructorParameters<typeof Model>[0]);
  vi.mocked(useModel).mockReturnValue(m);
  vi.mocked(getModel).mockReturnValue(m);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.querySelectorAll('[data-submenu]').forEach((el) => el.remove());
});
const render = (el: ReactElement) => act(() => root.render(el));

/** A row's end as the layout sees it: each slot in order, with the check slot the same whether it holds a check or not. */
const endOf = (row: Element) => {
  const end = row.querySelector(':scope > .row-end');
  expect(end, row.textContent ?? '').not.toBeNull();
  expect(row.lastElementChild).toBe(end);
  return [...end!.children].map((c) => [...c.classList].filter((k) => k !== 'ctx-check').sort().join('.'));
};
/** Every row in the menu ends alike, a checked row included, with the check in its slot and the keys after it. */
const sameEnds = (rows: Element[], checked: number[]) => {
  expect(rows.length).toBeGreaterThan(1);
  const ends = rows.map(endOf);
  for (const e of ends) expect(e).toEqual(ends[0]);
  expect(ends[0]!.slice(0, 2)).toEqual(['row-check', expect.stringMatching(/^keys/)]);
  rows.forEach((r, i) => expect(!!r.querySelector('.row-check svg'), r.textContent ?? '').toBe(checked.includes(i)));
};

const rows = (n: number, extra: (i: number) => Partial<MenuItem> = () => ({})): MenuItem[] =>
  Array.from({ length: n }, (_, i) => ({ label: 'Row ' + i, keys: [String(i + 1)], run: () => undefined, ...extra(i) }));

describe('the palette', () => {
  it('keeps the key column still on the current row', () => {
    render(createElement(Menu, { spec: { placeholder: 'Set priority…', numbers: true, items: () => rows(5, (i) => ({ current: i === 2 })) } satisfies MenuSpec }));
    sameEnds([...document.querySelectorAll('.ck .opt')], [2]);
  });

  it('puts a multi-value tick in the same slot', () => {
    render(createElement(Menu, { spec: { placeholder: 'Filter…', multi: true, items: () => rows(4, (i) => ({ checked: i % 2 === 0, keys: [] })) } satisfies MenuSpec }));
    sameEnds([...document.querySelectorAll('.ck .opt')], [0, 2]);
  });

  it('keeps the chevron room on every row when one row opens a card', () => {
    render(createElement(Menu, { spec: { placeholder: 'Search…', items: () => rows(3, (i) => (i === 1 ? { submenu: () => ({ note: 'x' }) } : { current: i === 2 })) } satisfies MenuSpec }));
    const all = [...document.querySelectorAll('.ck .opt')];
    sameEnds(all, [2]);
    expect(endOf(all[0]!)).toEqual(['row-check', 'keys', 'ctx-more']);
  });
});

describe('the cards', () => {
  const card = (spec: MenuSpec, head?: { keys?: string[] }) =>
    render(createElement(SubmenuCard, { picker: () => spec, focus: true, head, below: true, anchor: () => ({ menu: { left: 0, top: 0, right: 10, bottom: 10 }, trigger: { left: 0, top: 0, right: 10, bottom: 10 } }), onPlace: () => undefined, onEnter: () => undefined, onBack: () => undefined, onDone: () => undefined }));

  it.each([
    ['a right-click card with digits', undefined],
    ['a property card', { keys: ['P'] }],
  ])('%s keeps the digit column still on the current row', (_, head) => {
    card({ placeholder: 'Priority…', bare: true, numbers: true, items: () => rows(5, (i) => ({ num: i, current: i === 3 })) }, head);
    const all = [...document.querySelectorAll('[data-submenu] .opt')];
    sameEnds(all, [3]);
    expect(all.map((r) => r.querySelector('.keys.num')?.textContent)).toEqual(['0', '1', '2', '3', '4']);
  });

  it('puts a picked tag in the same slot, and a create row keeps it empty', () => {
    card({ placeholder: 'Tags…', multi: true, numbers: true, items: () => [...rows(3, (i) => ({ checked: i === 0 })), { label: 'Create tag “x”', run: () => undefined }] }, { keys: ['L'] });
    sameEnds([...document.querySelectorAll('[data-submenu] .opt')], [0]);
  });

  it('keeps a row with a note (a date) in line', () => {
    card({ placeholder: 'Date…', numbers: true, items: () => rows(3, (i) => ({ num: i + 1, sub: 'Dec ' + (10 + i), current: i === 1 })) }, { keys: ['⇧', 'D'] });
    sameEnds([...document.querySelectorAll('[data-submenu] .opt')], [1]);
  });
});

describe('the Inbox menus', () => {
  it('keeps the keys still on the checked source, and the chevron room on every row', () => {
    render(
      createElement(InboxMenu, {
        x: 10,
        y: 10,
        onClose: () => undefined,
        sections: [
          [
            { label: 'All', icon: null, keys: ['1'], run: () => undefined, checked: true },
            { label: 'Slack', icon: null, keys: ['2'], run: () => undefined },
            { label: 'Later', icon: null, keys: ['L'], run: () => undefined, submenu: () => ({ note: 'x' }) },
          ],
        ],
      }),
    );
    sameEnds([...document.querySelectorAll('.ibx-menu .opt')], [0]);
  });
});

describe('one shared layout', () => {
  const src = join(__dirname, '..');
  const files = [...readdirSync(src).map((f) => join(src, f)), ...readdirSync(__dirname).map((f) => join(__dirname, f))].filter((f) => /\.tsx$/.test(f) && !f.endsWith('Submenu.tsx'));

  it('draws every menu row end through RowEnd, never its own check or chevron', () => {
    for (const f of ['Menu.tsx', 'ContextMenu.tsx', 'AccountMenu.tsx'].map((n) => join(__dirname, n)).concat(['Inbox.tsx', 'Documents.tsx'].map((n) => join(src, n)))) expect(readFileSync(f, 'utf8'), f).toContain('<RowEnd');
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      expect(text, f).not.toMatch(/className="(tick|ctx-check|docs-menu-check)"/);
      expect(text, f).not.toMatch(/\bsubArrow\b/);
    }
  });

  it('gives the check slot a fixed width and puts the row end at the row end', () => {
    const css = readFileSync(join(src, 'styles.css'), 'utf8');
    expect(css).toContain('.row-end{margin-left:auto;display:flex;align-items:center;gap:8px;flex:none}');
    expect(css).toContain('.row-end .row-check{width:14px;flex:none;');
    expect(css).toContain('.row-end .ctx-more{width:12px}');
  });
});
