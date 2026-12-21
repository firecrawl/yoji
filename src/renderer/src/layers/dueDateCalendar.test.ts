// @vitest-environment jsdom
// The due date pickers' month calendar, driven by the keyboard: beside the options in the palette (arrow down from the
// last option or arrow right enters it, arrow left from its first column or arrow up from its first week leaves it) and
// under them in a property's card; months, week ends, Enter, the number keys and a typed date's preview.
import { act as flush, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Model } from '../../../shared/model';
import type { Task } from '../../../shared/types';

vi.mock('../data', () => ({ ...Object.fromEntries(['projectAct', 'pushUndo', 'pushUndoStep', 'run', 'undo', 'tagAct', 'getConn', 'useConn', 'getClient', 'subscribeModel', 'errorText', 'uploadImage', 'useAgentConn', 'getAgentConn'].map((k) => [k, vi.fn()])), act: vi.fn(), actMany: vi.fn(), actBatch: vi.fn(), getModel: vi.fn(), useModel: vi.fn() }));

const { act, getModel, useModel } = await import('../data');
const { pickMenu } = await import('../actions');
const { setUI } = await import('../store');
const { Menu } = await import('./Menu');
const { PropCard } = await import('./Submenu');
const { Calendar } = await import('../DatePicker');

const task = (id: string, f: Partial<Task> = {}): Task => ({ _id: id, _creationTime: 1, num: 1, title: id, notes: '', status: 'todo', priority: 0, tags: [], length: 30, link: '', checklist: [], createdAt: 1, updatedAt: 1, ...f });
const model = new Model({ tasks: [task('none'), task('dated', { day: '2026-12-18' })], sessions: [], tags: [], nextNum: 3 } as ConstructorParameters<typeof Model>[0]);

let host: HTMLDivElement, root: Root;
const box = () => document.querySelector<HTMLElement>('.pop.ck, [data-submenu]')!;
const input = () => box().querySelector('input')!;
const lit = () => box().querySelector<HTMLElement>('.opt.on .lab')?.textContent ?? null;
const day = () => box().querySelector<HTMLElement>('.mcal-day.on')?.dataset.day ?? null;
const picked = () => box().querySelector<HTMLElement>('.mcal-day.sel')?.dataset.day ?? null;
const month = () => box().querySelector('.mcal-head b')!.textContent;
const key = (k: string, mods: KeyboardEventInit = {}) => flush(() => void input().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods })));
const keys = async (...ks: string[]) => {
  for (const k of ks) await key(k);
};
const type = (text: string) =>
  flush(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), text);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
/** A pointer move onto `el`; `still` is the move the page sends when it changes under a pointer that did not move. */
const point = (el: Element, still = false) =>
  flush(() => {
    const e = new MouseEvent('mousemove', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'movementX', { value: still ? 0 : 3 });
    Object.defineProperty(e, 'movementY', { value: 0 });
    el.dispatchEvent(e);
  });
const cell = (k: string) => box().querySelector<HTMLElement>(`[data-day="${k}"]`)!;
const row = (label: string) => [...box().querySelectorAll<HTMLElement>('.opt')].find((o) => o.querySelector('.lab')?.textContent === label)!;
const lights = () => box().querySelectorAll('.opt.on, .mcal-day.on').length;
const scheduled = () => vi.mocked(act).mock.calls.map(([op]) => op);
const palette = (id: string) =>
  flush(() => {
    setUI({ sel: { kind: 'task', id }, picked: [] });
    root.render(createElement(Menu, { spec: pickMenu('when') as never }));
  });
const card = (id: string) =>
  flush(() => {
    setUI({ sel: { kind: 'task', id }, picked: [] });
    const pill = document.body.appendChild(document.createElement('button'));
    root.render(createElement(PropCard, { el: pill, picker: () => pickMenu('when'), keys: ['⇧', 'D'], onClose: () => undefined }));
  });

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Element.prototype.scrollIntoView = () => undefined;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 14, 10));
  vi.clearAllMocks();
  vi.mocked(getModel).mockReturnValue(model);
  vi.mocked(useModel).mockReturnValue(model);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  flush(() => root.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('the palette: options beside a larger month', () => {
  it('puts the options in a column beside the month, with the day set now picked and today marked', async () => {
    await palette('dated');
    expect(box().classList.contains('cal-split')).toBe(true);
    expect(box().querySelector('.ck-cal > .opts')).not.toBeNull();
    expect(box().querySelector('.ck-cal > .mcal.big')).not.toBeNull();
    expect(box().querySelectorAll('.mcal-day')).toHaveLength(42);
    expect(month()).toBe('December 2026');
    expect(picked()).toBe('2026-12-18');
    expect(box().querySelector<HTMLElement>('.mcal-day.today')!.dataset.day).toBe('2026-12-14');
  });

  it('enters the month on the arrow down from the last option, on the picked day, and lights no option meanwhile', async () => {
    await palette('dated');
    await keys('ArrowDown', 'ArrowDown', 'ArrowDown');
    expect(lit()).toBe('No due date');
    await key('ArrowDown');
    expect(day()).toBe('2026-12-18');
    expect(lit()).toBeNull();
  });

  it('enters on the arrow right from any option, and the arrow left from the first column goes back to that option', async () => {
    await palette('none');
    await key('ArrowDown');
    expect(lit()).toBe('Tomorrow');
    await key('ArrowRight');
    expect(day()).toBe('2026-12-14');
    await key('ArrowRight');
    expect(day()).toBe('2026-12-15');
    await key('ArrowLeft');
    expect(day()).toBe('2026-12-14');
    await key('ArrowLeft');
    expect(day()).toBeNull();
    expect(lit()).toBe('Tomorrow');
  });

  it('goes back to the options on the arrow up from the first week, and Tab goes in and out', async () => {
    await palette('none');
    await key('Tab');
    expect(day()).toBe('2026-12-14');
    await keys('End', 'ArrowUp', 'ArrowUp');
    expect(day()).toBe('2026-12-06');
    await key('ArrowUp');
    expect(day()).toBeNull();
    expect(lit()).toBe('Today');
    await key('Tab');
    await key('Tab');
    expect(day()).toBeNull();
  });

  it('moves by week ends and months, and Enter sets the lit day', async () => {
    await palette('none');
    await keys('ArrowRight', 'End');
    expect(day()).toBe('2026-12-20');
    await key('Home');
    expect(day()).toBe('2026-12-14');
    await key(']');
    expect([month(), day()]).toEqual(['January 2027', '2027-01-14']);
    await key('PageDown');
    expect([month(), day()]).toEqual(['February 2027', '2027-02-14']);
    await keys('[', 'PageUp');
    expect([month(), day()]).toEqual(['December 2026', '2026-12-14']);
    await keys(']', 'ArrowRight', 'Enter');
    expect(scheduled()).toEqual([{ kind: 'schedule', id: 'none', day: '2027-01-15', time: null }]);
  });

  it('changes the month shown with [ and ] from the options while nothing is typed, and types them once something is', async () => {
    await palette('none');
    await key(']');
    expect(month()).toBe('January 2027');
    await key('[');
    expect(month()).toBe('December 2026');
    await type('dec');
    const e = new KeyboardEvent('keydown', { key: ']', bubbles: true, cancelable: true });
    await flush(() => void input().dispatchEvent(e));
    expect(e.defaultPrevented).toBe(false);
  });

  it('keeps 1, 2 and 3 for the options, even from inside the month', async () => {
    await palette('none');
    await keys('ArrowRight', 'ArrowRight', '2');
    expect(scheduled()).toEqual([{ kind: 'schedule', id: 'none', day: '2026-12-15', time: null }]);
  });

  it('previews a typed date on the month, Enter sets it as before, and the arrow right lands on it', async () => {
    await palette('none');
    await type('feb 12');
    expect([month(), picked()]).toEqual(['February 2027', '2027-02-12']);
    await key('ArrowRight');
    expect(day()).toBe('2027-02-12');
    await type('dec 31');
    expect([month(), picked(), day()]).toEqual(['December 2026', '2026-12-31', null]);
    await key('Enter');
    expect(scheduled()).toEqual([{ kind: 'schedule', id: 'none', day: '2026-12-31', time: null }]);
  });

  it('still says when a typed date can not be read, and keeps the month', async () => {
    await palette('none');
    await type('zzz');
    expect(box().querySelector('.opts .empty')!.textContent).toContain('zzz');
    expect(month()).toBe('December 2026');
  });

  it('sets a clicked day', async () => {
    await palette('none');
    await flush(() => box().querySelector<HTMLElement>('[data-day="2026-12-23"]')!.click());
    expect(scheduled()).toEqual([{ kind: 'schedule', id: 'none', day: '2026-12-23', time: null }]);
  });
});

describe("a property's card: the compact month under the options", () => {
  it('stacks a compact month under the options, and the arrow left from the first column is the day before', async () => {
    await card('dated');
    expect(box().querySelector('.mcal')!.classList.contains('big')).toBe(false);
    expect(box().querySelector('.ck-cal')).toBeNull();
    expect(lit()).toBe('End of week');
    await key('ArrowDown');
    expect(lit()).toBe('No due date');
    await key('ArrowDown');
    expect(day()).toBe('2026-12-18');
    await keys('Home', 'ArrowLeft');
    expect(day()).toBe('2026-12-13');
    await key('ArrowRight');
    expect(day()).toBe('2026-12-14');
    await key('Enter');
    expect(scheduled()).toEqual([{ kind: 'schedule', id: 'dated', day: '2026-12-14', time: null }]);
  });
});

describe('one pane lit at a time', () => {
  it('lights the day under the pointer and no option, and moving back over an option lights only that option', async () => {
    await palette('dated');
    await point(row('No due date'));
    expect(lit()).toBe('No due date');
    await point(cell('2026-12-22'));
    expect([lit(), day(), lights()]).toEqual([null, '2026-12-22', 1]);
    await point(row('Tomorrow'));
    expect([lit(), day(), lights()]).toEqual(['Tomorrow', null, 1]);
    await key('Enter');
    expect(scheduled()).toEqual([{ kind: 'schedule', id: 'dated', day: '2026-12-15', time: null }]);
  });

  it('Enter sets the day under the pointer, not the option lit before', async () => {
    await palette('none');
    await point(row('End of week'));
    await point(cell('2026-12-29'));
    await key('Enter');
    expect(scheduled()).toEqual([{ kind: 'schedule', id: 'none', day: '2026-12-29', time: null }]);
  });

  it('over the month header lights nothing: Enter does nothing, an arrow lights a day, and 2 still picks Tomorrow', async () => {
    await palette('none');
    await point(cell('2026-12-22'));
    await point(box().querySelector('.mcal-head b')!);
    expect([lit(), day(), lights()]).toEqual([null, null, 0]);
    await key('Enter');
    expect(scheduled()).toEqual([]);
    await key('ArrowDown');
    expect([lit(), day()]).toEqual([null, '2026-12-14']);
    await point(box().querySelector('.mcal-head b')!);
    await key('2');
    expect(scheduled()).toEqual([{ kind: 'schedule', id: 'none', day: '2026-12-15', time: null }]);
  });

  it('keeps the lit day when the arrows change the month under the pointer, and the next month button lights nothing', async () => {
    await palette('none');
    await point(cell('2026-12-22'));
    await point(box().querySelector('.mcal-head b')!);
    await key(']');
    expect([month(), lit(), day()]).toEqual(['January 2027', null, null]);
    await point(cell('2027-01-12'));
    await keys('ArrowRight', ']');
    expect([month(), day(), lights()]).toEqual(['February 2027', '2027-02-13', 1]);
    await flush(() => box().querySelectorAll<HTMLElement>('.mcal-head .ib')[1]!.click());
    expect([month(), day(), lit()]).toEqual(['March 2027', null, null]);
  });

  it('a move the page sends under a pointer that did not move lights nothing, in either pane', async () => {
    await palette('none');
    await point(cell('2026-12-22'), true);
    expect([lit(), day()]).toEqual(['Today', null]);
    await key('ArrowRight');
    expect(day()).toBe('2026-12-14');
    await point(row('End of week'), true);
    expect([lit(), day(), lights()]).toEqual([null, '2026-12-14', 1]);
  });

  it('the keyboard takes the lit day over from the pointer, so only one day is ever lit', async () => {
    await palette('none');
    await point(cell('2026-12-22'));
    await keys('ArrowRight', 'ArrowDown');
    expect([day(), lights()]).toEqual(['2026-12-30', 1]);
    await keys('ArrowLeft', 'ArrowLeft', 'Home', 'ArrowLeft');
    expect([day(), lit(), lights()]).toEqual([null, 'Today', 1]);
  });

  it('typing hands the highlight back to the options', async () => {
    await palette('none');
    await point(cell('2026-12-22'));
    await type('fri');
    expect([day(), lights()]).toEqual([null, 1]);
    expect(lit()).not.toBeNull();
  });

  it('Shift+Tab goes between the panes like Tab, and never lets the keyboard leave the field', async () => {
    await palette('none');
    const e = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    await flush(() => void input().dispatchEvent(e));
    expect([e.defaultPrevented, day(), lit()]).toEqual([true, '2026-12-14', null]);
    await key('Tab', { shiftKey: true });
    expect([day(), lit()]).toEqual([null, 'Today']);
  });

  it("in a property's card, the pointer in the month puts the options out too", async () => {
    await card('dated');
    expect(lit()).toBe('End of week');
    await point(cell('2026-12-24'));
    expect([lit(), day(), lights()]).toEqual([null, '2026-12-24', 1]);
    await point(row('Today'));
    expect([lit(), day()]).toEqual(['Today', null]);
  });
});

describe("a session's date popover", () => {
  const pop = () => document.querySelector<HTMLElement>('.pop.dp')!;
  const open = (value: string) =>
    flush(() => {
      const anchor = document.body.appendChild(document.createElement('button'));
      root.render(createElement(Calendar, { anchor, value, onPick: vi.fn(), onClose: vi.fn(), required: true }));
    });
  const focused = () => (document.activeElement as HTMLElement | null)?.dataset.day ?? null;
  const press = (k: string) => flush(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));

  it('keeps the keyboard in the popover when the month buttons change the month', async () => {
    await open('2026-12-18');
    expect(focused()).toBe('2026-12-18');
    await flush(() => pop().querySelectorAll<HTMLElement>('.mcal-head .ib')[1]!.click());
    expect([pop().querySelector('.mcal-head b')!.textContent, focused()]).toEqual(['January 2027', '2027-01-01']);
    await press('ArrowRight');
    expect(focused()).toBe('2027-01-02');
  });

  it('lights one day: the pointer takes the cursor, and a still pointer does not', async () => {
    await open('2026-12-18');
    await point(pop().querySelector('[data-day="2026-12-23"]')!);
    expect([focused(), pop().querySelectorAll('.mcal-day.on').length]).toEqual(['2026-12-23', 1]);
    await point(pop().querySelector('[data-day="2026-12-10"]')!, true);
    expect(focused()).toBe('2026-12-23');
  });
});
