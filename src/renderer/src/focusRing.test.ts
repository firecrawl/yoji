// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { commands, ui } = vi.hoisted(() => {
  const go = (label: string) => () => {
    document.querySelectorAll('.side .ni').forEach((b) => b.classList.toggle('on', b.textContent === label));
  };
  const names = ['openProject', 'addToBlock', 'delSel', 'goToday', 'moveSel', 'openCmdk', 'openQuick', 'openSel', 'pick', 'renameSel', 'renameSubtask', 'removeFromCalendar', 'shiftView', 'showKeys', 'toggleLayout', 'togglePick', 'extendPick', 'clearPicks', 'pickAll', 'copyId', 'boardStep', 'openFilters', 'setCalView', 'undo', 'pickSubtaskDate', 'pickSubtaskStatus', 'pickSubtaskOwner'];
  return {
    ui: { page: 'tasks', layers: [], sel: null, picked: [] as string[], peek: null },
    commands: { ...Object.fromEntries(names.map((n) => [n, vi.fn()])), openAgents: vi.fn(go('Agents')), goPage: vi.fn((p: string) => go(p === 'cal' ? 'Calendar' : 'Tasks')()) },
  };
});

vi.mock('./actions', () => commands);
vi.mock('./data', () => ({ getModel: () => ({ projects: [] }) }));
vi.mock('./Tabs', () => ({ goBack: vi.fn(), openTab: vi.fn() }));
vi.mock('./store', () => ({
  getUI: () => ui,
  setUI: vi.fn(),
  topLayer: () => null,
  layerOpen: () => false,
  closeTop: vi.fn(),
  openSettings: vi.fn(),
  pushLayer: vi.fn(),
  toggleFlight: vi.fn(),
  toggleSidebar: vi.fn(),
}));

import { installKeyboard } from './keyboard';

const root = document.documentElement;
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const nav = (label: string) => [...document.querySelectorAll<HTMLElement>('.side .ni')].find((b) => b.textContent === label)!;
const press = (key: string, at: Element = document.activeElement ?? document.body) =>
  at.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
const click = (el: HTMLElement) => {
  el.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  el.focus();
  el.click();
};
let off: () => void;

beforeEach(() => {
  document.body.innerHTML =
    '<aside class="side"><nav class="nav"><div class="ni-row"><button class="ni on">Tasks</button></div><button class="ni">Agents</button><button class="ni">Calendar</button></nav></aside>' +
    '<main><div class="ag-list"><button class="ag-row on">Chat one</button><button class="ag-row">Chat two</button></div><div class="ibx-reply"><textarea></textarea></div></main>';
  root.className = '';
  off = installKeyboard();
});

afterEach(async () => {
  off();
  await new Promise((r) => setTimeout(r));
});

describe('focus rings after a click', () => {
  it('leaves no ring on the clicked item when a hotkey switches section, and takes focus to the new one', async () => {
    click(nav('Tasks'));
    expect(root.classList.contains('pointer')).toBe(true);
    press('a');
    await frame();
    expect(commands.openAgents).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(nav('Agents'));
    expect(root.classList.contains('pointer')).toBe(true);
  });

  it('gates every focus ring in the renderer on keyboard use, so a hotkey after a click draws none', () => {
    const dirs = [join(process.cwd(), 'src/renderer/src'), join(process.cwd(), 'src/renderer/src/layers'), join(process.cwd(), 'src/renderer/src/cards')];
    const css = dirs.flatMap((d) => readdirSync(d).filter((f) => f.endsWith('.css')).map((f) => readFileSync(join(d, f), 'utf8'))).join('\n');
    const rings = [...css.matchAll(/([^{}]*:focus-visible[^{}]*)\{([^{}]*)\}/g)].filter(([, , decl]) => /var\(--focus-ring|outline:\s*2px/.test(decl));
    expect(rings.length).toBeGreaterThan(20);
    for (const [, sel] of rings)
      for (const part of sel.split(/,(?![^()]*\))/).filter((p) => p.includes(':focus-visible'))) expect(part, part).toMatch(/:root:not\(\.pointer\)/);
  });
});

describe('focus rings from the keyboard', () => {
  it('turns rings back on with Tab', () => {
    click(nav('Tasks'));
    press('Tab');
    expect(root.classList.contains('pointer')).toBe(false);
  });

  it('turns them on when a key moves focus, as J/K and the arrows do in a list, but not for a text field', () => {
    click(document.querySelector<HTMLElement>('.ag-row')!);
    press('a', document.body);
    document.querySelector('textarea')!.focus();
    expect(root.classList.contains('pointer')).toBe(true);
    press('j', document.body);
    document.querySelectorAll<HTMLElement>('.ag-row')[1].focus();
    expect(root.classList.contains('pointer')).toBe(false);
  });

  it('moves focus with the hotkey after Tab, so the ring follows to the new section', async () => {
    nav('Tasks').focus();
    press('Tab');
    press('c', nav('Tasks'));
    await frame();
    expect(document.activeElement).toBe(nav('Calendar'));
    expect(root.classList.contains('pointer')).toBe(false);
  });
});

describe('focus the hotkeys leave alone', () => {
  it('keeps focus in a composer (#470)', async () => {
    const box = document.querySelector('textarea')!;
    box.focus();
    press('a', box);
    await frame();
    expect(document.activeElement).toBe(box);
    expect(commands.openAgents).not.toHaveBeenCalled();
  });

  it('keeps focus on a list row for J/K (#461)', async () => {
    const row = document.querySelector<HTMLElement>('.ag-row')!;
    click(row);
    press('j', row);
    await frame();
    expect(commands.moveSel).toHaveBeenCalledWith(1);
    expect(document.activeElement).toBe(row);
  });

  it('only moves focus that sits on a nav item when the section actually changes', async () => {
    click(nav('Tasks'));
    press('j');
    await frame();
    expect(document.activeElement).toBe(nav('Tasks'));
  });

  it('blurs the old item when the new section has no nav item to take focus', async () => {
    click(nav('Tasks'));
    commands.openAgents.mockImplementationOnce(() => document.querySelectorAll('.side .ni').forEach((b) => b.classList.remove('on')));
    press('a');
    await frame();
    expect(document.activeElement).toBe(document.body);
  });
});
