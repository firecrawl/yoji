// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account } from '../../shared/accounts';
import type { ConfigState } from '../../shared/bridge';

const switchAccount = vi.fn(async (_id: string) => undefined);
vi.mock('./integrationsData', async (original) => ({ ...(await original<typeof import('./integrationsData')>()), useCaptains: () => ({ captains: [] }) }));
vi.mock('./platform', async (original) => {
  const real = await original<typeof import('./platform')>();
  return { ...real, inElectron: true, bridge: { ...real.bridge, switchAccount } };
});

const { AccountMenu } = await import('./layers/AccountMenu');
const accountsModule = await import('./accounts');
const { AccountLayer, accountLine, askSignOut, signOutCopy, switchTo } = accountsModule;
const { setConfig } = await import('./config');
const { setUI } = await import('./store');

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;

const account = (id: string, title: string, email: string, lastUsedAt: number): Account => ({ id, url: `https://${id}.convex.cloud`, email, name: 'Mara Quinn', title, lastUsedAt });
const work = account('bright-otter-214', 'Studio Lumen', 'studio@example.com', 30);
const home = account('quiet-heron-88', 'Personal', 'mara@example.com', 20);
const orbit = account('swift-lynx-5', '', 'orbit@example.com', 10);
const accounts = { active: work.id, list: [work, home, orbit] };

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  setUI({ layers: [] });
  setConfig({ accounts } as unknown as ConfigState);
  switchAccount.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (el: Parameters<typeof createElement>[0], props: object = {}) => act(() => root.render(createElement(el, props)));
const rows = () => [...host.querySelectorAll('button')].map((b) => b.textContent?.replace(/\s+/g, ' ').trim());
const press = (label: string) => act(() => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label))!.click());
const key = (k: string) => act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));

describe('the account switcher', () => {
  it('offers Settings, the keyboard shortcuts and Switch account, with no Sign out or Send feedback at the top level', () => {
    render(AccountMenu, { left: 0, bottom: 0, width: 240 });
    expect(rows()).toEqual(['Settings⌘,', 'Keyboard shortcuts?', 'Switch account']);
  });

  it('Switch account lists each account by name, else email, the active one checked, then Add account and Sign out', () => {
    render(AccountMenu, { left: 0, bottom: 0, width: 240 });
    press('Switch account');
    expect(host.querySelector('[role="menu"]')?.getAttribute('aria-label')).toBe('Switch account');
    expect(rows()).toEqual(['Switch account', 'SLStudio Lumenstudio@example.com⌃1', 'PPersonalmara@example.com⌃2', 'Oorbit@example.com⌃3', 'Add account…', 'Sign out of Studio Lumen…']);
    expect(host.querySelector('[aria-checked="true"]')?.textContent).toContain('Studio Lumen');
    expect(host.querySelectorAll('.acct-row .ctx-check')).toHaveLength(3);
    press('Switch account');
    expect(rows()).toEqual(['Settings⌘,', 'Keyboard shortcuts?', 'Switch account']);
  });

  it('keeps every row end alike, the check in its own slot on the account in use and the shortcuts in one column', () => {
    render(AccountMenu, { left: 0, bottom: 0, width: 240 });
    press('Switch account');
    const all = [...host.querySelectorAll('[role="menu"] .opt')];
    const ends = all.map((r) => [...r.querySelector(':scope > .row-end')!.children].map((c) => [...c.classList].filter((k) => k !== 'ctx-check').sort().join('.')));
    for (const e of ends) expect(e).toEqual(ends[0]);
    expect([...host.querySelectorAll('.acct-row')].map((r) => !!r.querySelector('.row-check svg'))).toEqual([true, false, false]);
  });

  it('opens Switch account from the keyboard on the account in use, and goes back with ←', () => {
    render(AccountMenu, { left: 0, bottom: 0, width: 240 });
    key('ArrowUp');
    expect(host.querySelector('.opt.on')?.textContent).toBe('Switch account');
    key('ArrowRight');
    expect(host.querySelector('.opt.on')?.textContent).toContain('Studio Lumen');
    key('ArrowDown');
    expect(host.querySelector('.opt.on')?.textContent).toContain('Personal');
    key('ArrowLeft');
    expect(host.querySelector('.opt.on')?.textContent).toBe('Switch account');
    key('Enter');
    expect(host.querySelector('.opt.on')?.textContent).toContain('Studio Lumen');
  });

  it('names the deployment only when an email can’t tell accounts apart', () => {
    const twin = account('amber-fox-31', 'Lumen staging', 'studio@example.com', 5);
    const keyed = { ...account('calm-wren-7', 'Archive', '', 1), email: null };
    const list = [work, home, twin, keyed];
    expect(accountLine(home, list)).toBe('mara@example.com');
    expect(accountLine(work, list)).toBe('studio@example.com · bright-otter-214');
    expect(accountLine(twin, list)).toBe('studio@example.com · amber-fox-31');
    expect(accountLine(keyed, list)).toBe('calm-wren-7');
    expect(accountLine(orbit, [orbit])).toBe('');
  });

  it('switches when another account is picked, and not to the one in use', async () => {
    await act(() => switchTo(work.id));
    expect(switchAccount).not.toHaveBeenCalled();
    await act(() => switchTo(home.id));
    expect(switchAccount).toHaveBeenCalledWith(home.id);
  });

  it('takes ⌃1–⌃9 for accounts once there are two, and leaves them to the tabs with one', () => {
    const { accountAt } = accountsModule;
    expect(accountAt(2)?.id).toBe(home.id);
    expect(accountAt(4)).toBeUndefined();
    setConfig({ accounts: { active: work.id, list: [work] } } as unknown as ConfigState);
    expect(accountAt(1)).toBeUndefined();
  });

  it('says where signing out leaves you', () => {
    expect(signOutCopy(accounts, work.id)).toMatch(/yoji switches to Personal\.$/);
    expect(signOutCopy(accounts, home.id)).toMatch(/open tabs and drafts\.$/);
    expect(signOutCopy({ active: work.id, list: [work] }, work.id)).toMatch(/goes back to the sign-in screen\.$/);
  });

  it('confirms before signing out', () => {
    render(AccountLayer);
    act(() => askSignOut(home.id));
    expect(host.querySelector('[role="alertdialog"] h2')?.textContent).toBe('Sign out of Personal?');
  });
});
