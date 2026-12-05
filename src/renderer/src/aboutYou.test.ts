// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '../../../convex/account';

// First run's About you step, after the device signs in: the owner's name and email, saved on the deployment
// through account.setDetails. The email is recommended, checked before it's sent, and Not now saves nothing. It names
// the account this computer is on with Use a different account, offers to switch when the email labels another account
// here, and says any failure in plain words.

const live = vi.hoisted(() => ({ me: undefined as Me | undefined, mutation: vi.fn(async (_ref: unknown, _args: unknown) => null) }));
vi.mock('./layers/SettingsDevices', async (original) => ({ ...(await original<typeof import('./layers/SettingsDevices')>()), useLive: () => ({ data: live.me }) }));
vi.mock('./data', async (original) => ({ ...(await original<typeof import('./data')>()), getClient: () => ({ mutation: live.mutation }) }));
const bridge = vi.hoisted(() => ({ saveConfig: vi.fn(async (patch: object) => patch), switchAccount: vi.fn(async (_id: string) => undefined) }));
vi.mock('./platform', async (original) => ({ ...(await original<typeof import('./platform')>()), bridge }));

const { AboutYou } = await import('./AboutYou');
const { setConfig } = await import('./config');

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const onNext = vi.fn();
const onOther = vi.fn();
const HERE = 'https://small-heron-769.ca-central-1.convex.cloud';
const WORK = 'https://calm-otter-512.convex.cloud';

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  live.me = { email: null, name: '', title: '', photo: '' };
  live.mutation.mockClear();
  onNext.mockClear();
  onOther.mockClear();
  bridge.switchAccount.mockClear();
  setConfig({ convexUrl: HERE, accounts: { active: 'a1', list: [{ id: 'a1', url: HERE, email: null, name: '', title: '', lastUsedAt: 2 }, { id: 'a2', url: WORK, email: 'mara@work.example', name: 'Mara', title: '', lastUsedAt: 1 }] } } as never);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = () => act(() => root.render(createElement(AboutYou, { onNext, onOther })));
const field = (type: string) => host.querySelector<HTMLInputElement>(type === 'email' ? 'input[type=email]' : 'input[autocomplete=name]')!;
const type = (input: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const press = (label: string) => act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === label)!.click());
const sent = () => live.mutation.mock.calls.map(([, args]) => args);

describe('first run › About you', () => {
  it('asks for a name and an email, the email recommended, with Continue and Not now', () => {
    render();
    expect(host.querySelector('h1')?.textContent).toBe('Your name and email');
    expect([...host.querySelectorAll('.fr-field > span')].map((s) => s.textContent)).toEqual(['Name', 'EmailRecommended']);
    expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Continue', 'Not now', 'Use a different account']);
    expect(host.querySelector('.fr-on')?.textContent).toBe('Signed in to small-heron-769.ca-central-1.Use a different account');
    expect(host.textContent).not.toMatch(/[–—]/);
  });

  it('fills in what the deployment already has, such as the name given when the claim code made the owner', () => {
    live.me = { email: null, name: 'Mara Quinn', title: '', photo: '' };
    render();
    expect([field('name').value, field('email').value]).toEqual(['Mara Quinn', '']);
  });

  it('a returning owner sees the name and email they already have, and Continue keeps them, even with that email labelling this account here', async () => {
    live.me = { email: 'mara.quinn@example.com', name: 'Mara Quinn', title: '', photo: '' };
    setConfig({ convexUrl: HERE, accounts: { active: 'a1', list: [{ id: 'a1', url: HERE, email: 'mara.quinn@example.com', name: 'Mara Quinn', title: '', lastUsedAt: 2 }] } } as never);
    render();
    expect([field('name').value, field('email').value]).toEqual(['Mara Quinn', 'mara.quinn@example.com']);
    expect(host.querySelector('.fr-elsewhere')).toBeNull();
    await press('Continue');
    expect(sent()).toEqual([{ name: 'Mara Quinn', email: 'mara.quinn@example.com' }]);
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role=alert]')).toBeNull();
  });

  it('refuses an email that isn’t one, inline, without saving or moving on', async () => {
    render();
    type(field('name'), 'Mara Quinn');
    for (const bad of ['https://bright-otter-214.convex.cloud', 'mara@', 'mara']) {
      type(field('email'), bad);
      await press('Continue');
      expect(host.querySelector('[role=alert]')?.textContent).toBe('That isn’t an email address');
      expect(field('email').getAttribute('aria-invalid')).toBe('true');
    }
    expect(sent()).toEqual([]);
    expect(onNext).not.toHaveBeenCalled();
    type(field('email'), 'mara@example.com');
    expect(host.querySelector('[role=alert]')).toBeNull();
  });

  it('saves the name and the email, trimmed and lowercased, then moves on', async () => {
    render();
    type(field('name'), '  Mara Quinn ');
    type(field('email'), ' Mara@Example.com ');
    await press('Continue');
    expect(sent()).toEqual([{ name: 'Mara Quinn', email: 'mara@example.com' }]);
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('takes a name without an email, since the email is only recommended', async () => {
    render();
    type(field('name'), 'Mara Quinn');
    await press('Continue');
    expect(sent()).toEqual([{ name: 'Mara Quinn' }]);
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('Not now moves on and saves nothing, even with something typed', async () => {
    render();
    type(field('name'), 'Mara Quinn');
    type(field('email'), 'not an email');
    await press('Not now');
    expect(sent()).toEqual([]);
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('keeps the step and says why when the deployment refuses', async () => {
    live.mutation.mockRejectedValueOnce(new Error('Uncaught ConvexError: This deployment has no owner yet.\n  at handler'));
    render();
    type(field('email'), 'mara@example.com');
    await press('Continue');
    expect(host.querySelector('[role=alert]')?.textContent).toBe('This deployment has no owner yet.');
    expect(onNext).not.toHaveBeenCalled();
  });

  it('says a raw server error in plain words, never the Convex text, and Not now still moves on', async () => {
    live.mutation.mockRejectedValueOnce(new Error("[CONVEX M(account:setDetails)] [Request ID: 12c9df6f71d15c98] Server Error\nCould not find public function for 'account:setDetails'. Did you forget to run `npx convex dev`?"));
    render();
    type(field('email'), 'mara@example.com');
    await press('Continue');
    expect(host.querySelector('[role=alert]')?.textContent).toBe('This server runs an older yoji than this app. Sign in with its deploy key and yoji updates it first.');
    expect(host.textContent).not.toMatch(/CONVEX|Server Error|Request ID/);
    live.mutation.mockRejectedValueOnce(new Error('[CONVEX M(account:setDetails)] [Request ID: 1] Server Error'));
    await press('Continue');
    expect(host.querySelector('[role=alert]')?.textContent).toBe('Something went wrong on the server. Try again in a moment.');
    await press('Not now');
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('offers to switch when the email already labels another account on this computer, instead of saving it here', async () => {
    render();
    type(field('email'), ' Mara@Work.example ');
    expect(host.querySelector('.fr-elsewhere')?.textContent).toBe('You already use yoji with mara@work.example on calm-otter-512.Switch to it');
    await press('Switch to it');
    expect(bridge.saveConfig).toHaveBeenCalledWith({ welcome: 'checklist' });
    expect(bridge.switchAccount).toHaveBeenCalledWith('a2');
    expect(sent()).toEqual([]);
    type(field('email'), 'mara@example.com');
    expect(host.querySelector('.fr-elsewhere')).toBeNull();
  });

  it('takes someone in the wrong account back to signing in with Use a different account', async () => {
    render();
    await press('Use a different account');
    expect(onOther).toHaveBeenCalledTimes(1);
    expect(onNext).not.toHaveBeenCalled();
  });
});
