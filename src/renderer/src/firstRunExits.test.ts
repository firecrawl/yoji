// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigState, ConnectResult, ConnectStep, ServerCheck } from '../../shared/bridge';

// No first-run page may trap anyone, and no way out hides in a corner. Every page before sign-in has Back (Welcome
// excepted: its two buttons are the two ways in) and its other way in as a button on the page itself. Every page after
// sign-in says which account this computer is on, with Use a different account. A server reached by its URL that
// already has an owner signs in with a pairing code or with the deployment's deploy key.
const URL_ = 'https://calm-otter-512.ca-central-1.convex.cloud';
const KEY = 'prod:calm-otter-512|eyJ2MiI6ImZpY3Rpb25hbCJ9';
const OWNED: ServerCheck = { ok: true, url: URL_, hasOwner: true, claimNeedsCode: true, outdated: false };
let cfg: Partial<ConfigState> | null = null;
let connectStep: ((s: ConnectStep) => void) | null = null;
const bridge = {
  os: 'windows',
  onConnectStep: (cb: (s: ConnectStep) => void) => ((connectStep = cb), () => undefined),
  connectConvex: vi.fn((): Promise<ConnectResult> => new Promise(() => undefined)),
  answerConnect: vi.fn(async (_a: unknown) => undefined),
  cancelConnect: vi.fn(async () => undefined),
  onSetupStep: () => () => undefined,
  saveConfig: vi.fn(async (patch: Partial<ConfigState>) => ({ ...cfg, ...patch })),
  getConfig: vi.fn(async () => cfg),
  deploymentForKey: vi.fn(async (_key: string): Promise<{ url: string } | { error: string }> => ({ url: URL_ })),
  checkServer: vi.fn(async (_url: string): Promise<ServerCheck> => OWNED),
  setUpDeployment: vi.fn(() => new Promise<string | null>(() => undefined)),
  signInAsOwner: vi.fn(async (_input: { url: string; key: string }): Promise<string | null> => null),
  signIn: vi.fn(async (_input: { url?: string; code: string }): Promise<string | null> => null),
  startConnect: vi.fn(),
};
const store = vi.hoisted(() => ({ openSettings: vi.fn(), toast: () => undefined }));
vi.mock('./config', () => ({ setConfig: () => undefined, useConfig: () => cfg }));
vi.mock('./platform', () => ({ bridge, inElectron: true }));
vi.mock('./assets/app-icon.png', () => ({ default: 'app-icon.png' }));
vi.mock('./actions', () => ({ goPage: () => undefined, openQuick: () => undefined }));
vi.mock('./data', () => ({ useModel: () => ({ tasks: [], sessions: [] }) }));
vi.mock('./integrationsData', () => ({ integrationError: String, useAgentConnections: () => [], useIntegrations: () => ({ providers: [], connections: [], ready: true, source: null }), useIntegrationsSource: () => null }));
vi.mock('./layers/SettingsAgents', () => ({ CapyKeyHelp: () => null }));
vi.mock('./ProviderMark', () => ({ ProviderMark: () => null }));
vi.mock('./store', () => store);
vi.mock('./Tabs', () => ({ openTab: () => undefined }));
vi.mock('./AboutYou', () => ({
  AboutYou: ({ onNext, onOther }: { onNext: () => void; onOther: () => void }) =>
    createElement('div', null, createElement('button', { type: 'button', onClick: onNext }, 'About you'), createElement('button', { type: 'button', className: 'fr-inline', onClick: onOther }, 'Use a different account')),
}));
vi.mock('./ClaimWait', () => ({ ClaimWaiting: () => null, useSignIn: () => ({ wait: null, run: async (fn: () => Promise<string | null>) => fn() }) }));

const { FirstRun } = await import('./FirstRun');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  sessionStorage.clear();
  vi.clearAllMocks();
});

async function open(config: Partial<ConfigState>): Promise<HTMLElement> {
  cfg = config;
  const el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
  await act(async () => root!.render(createElement(FirstRun)));
  return el;
}
const say = (el: HTMLElement) => (el.textContent ?? '').replace(/\s+/g, ' ');
const button = (el: HTMLElement, label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === label);
const click = async (el: HTMLElement, label: string) => {
  const b = button(el, label) ?? [...el.querySelectorAll<HTMLButtonElement>('.fr-sheet-item')].find((i) => i.querySelector('b')?.textContent === label);
  if (!b) throw new Error(`no ${label} button on: ${say(el)}`);
  await act(async () => b.click());
};
async function type(el: HTMLElement, value: string, selector = '.fr-form input.set-in') {
  const input = [...el.querySelectorAll<HTMLInputElement>(selector)].at(-1)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const submit = async (el: HTMLElement) => act(async () => el.querySelector<HTMLFormElement>('.fr-form')!.requestSubmit());
const key = async (k: string) => act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));
const page = (el: HTMLElement) => el.querySelector('.fr-steps')?.getAttribute('aria-label');

/** The ways out of the page on screen: Back (or Cancel) in the footer, and every other button that leaves the page's main action. */
function exits(el: HTMLElement) {
  const main = el.querySelector('.fr-actions .btn.pri, .fr-setup-go .btn.pri')?.textContent ?? null;
  return {
    back: el.querySelector('.fr-bar .fr-back .fr-backbtn')?.textContent ?? null,
    ways: [...el.querySelectorAll<HTMLButtonElement>('.fr-col button.btn:not(.pri), .fr-col button.fr-inline, .fr-col .seg button')].map((b) => b.textContent ?? '').filter((label) => label && label !== main),
    corner: !!el.querySelector('.fr-more, [aria-haspopup=dialog]'),
  };
}

describe('every first-run page has a way out', () => {
  it('walks every page before sign-in: each has Back (Welcome excepted) and its other way in on the page, never a corner link', async () => {
    const seen: Record<string, ReturnType<typeof exits>> = {};
    const visit = (name: string, el: HTMLElement) => (seen[name] = exits(el));
    const el = await open({ convexUrl: '' });
    visit('welcome', el);
    await click(el, 'Get started');
    visit('make your own', el);
    await click(el, 'I already use yoji');
    visit('sign in with a code', el);
    await click(el, 'Other ways to sign in');
    visit('use your own server', el);
    await click(el, 'How do I get one?');
    visit('use your own server, guide open', el);
    await type(el, URL_);
    await submit(el);
    expect(say(el)).toContain('It already has an owner, so you’ll sign in.');
    visit('own server, owned', el);
    await click(el, 'Continue');
    expect(page(el)).toBe('Step 3 of 5');
    visit('sign in to an owned server, pairing code', el);
    await click(el, 'Deploy key');
    visit('sign in to an owned server, deploy key', el);
    await click(el, 'Back');
    bridge.checkServer.mockResolvedValueOnce({ ok: true, url: URL_, hasOwner: false, claimNeedsCode: true, outdated: false });
    await type(el, 'https://quiet-otter-123.convex.cloud');
    await submit(el);
    await click(el, 'Continue');
    visit('create the owner account', el);
    await click(el, 'Back');
    bridge.checkServer.mockResolvedValueOnce({ ok: true, url: URL_, hasOwner: true, claimNeedsCode: true, outdated: true });
    await type(el, 'https://small-heron-769.convex.cloud');
    await submit(el);
    await click(el, 'Continue');
    visit('update an older server', el);
    await click(el, 'Back');
    bridge.checkServer.mockResolvedValueOnce({ ok: false, error: 'That’s a Convex deployment, but yoji isn’t on it yet.', noYoji: true });
    await type(el, 'https://bright-otter-214.convex.cloud');
    await submit(el);
    visit('let yoji set it up', el);
    await click(el, 'Back');
    expect(say(el)).toContain('Make your own yoji');
    await click(el, 'Connect with Convex');
    await act(async () => connectStep!({ phase: 'browser', url: 'https://auth.convex.dev/activate', code: 'ABCD-EFGH' }));
    visit('Connect with Convex, in the browser', el);

    expect(seen.welcome).toEqual({ back: null, ways: ['I already use yoji'], corner: false });
    expect(seen['make your own'].ways).toEqual(['I already use yoji']);
    expect(seen['sign in with a code'].ways).toEqual(['Other ways to sign in']);
    expect(seen['use your own server'].ways).toEqual(['Connect with Convex']);
    expect(seen['Connect with Convex, in the browser'].back).toBe('Cancel');
    for (const [name, at] of Object.entries(seen).filter(([n]) => n !== 'welcome')) {
      expect({ name, back: !!at.back, corner: at.corner }).toEqual({ name, back: true, corner: false });
    }
  });

  it('walks every page after sign-in: each names the account, with Use a different account, and Your day has Back', async () => {
    sessionStorage.setItem('yoji.firstRun.setUp', '1');
    sessionStorage.setItem('yoji.firstRun.inFlow', '1');
    const el = await open({ convexUrl: URL_, welcome: 'flow', account: 'a1' });
    expect(say(el)).toContain('yoji is set up');
    expect(exits(el).ways).toEqual(['Use a different account']);
    await click(el, 'Continue');
    expect(page(el)).toBe('Step 4 of 5');
    expect(exits(el).ways).toEqual(['Use a different account']);
    await click(el, 'About you');
    expect(page(el)).toBe('Step 5 of 5');
    expect(exits(el)).toMatchObject({ back: 'Back', corner: false });
  });

  it('opens Welcome back after a relaunch signed in, and Use a different account goes to pairing', async () => {
    const el = await open({ convexUrl: URL_, welcome: 'flow', account: 'mara@example.com' });
    expect(say(el)).toContain('This computer is signed in to mara@example.com.');
    expect(exits(el)).toEqual({ back: null, ways: ['Use a different account'], corner: false });
    await click(el, 'Use a different account');
    expect(page(el)).toBe('Step 2 of 5');
    expect(say(el)).toContain('Sign in with a code');
    await click(el, 'Back');
    expect(say(el)).toContain('Welcome back');
  });

  it('takes someone with no other device from pairing to a deploy key or Connect with Convex, and back to the start', async () => {
    const el = await open({ convexUrl: URL_, welcome: 'flow', account: null });
    await click(el, 'I already use yoji');
    expect(say(el)).toContain('Sign in with a code');
    await click(el, 'Other ways to sign in');
    expect(say(el)).toContain('Use your own server');
    await click(el, 'Back');
    await click(el, 'Back');
    expect(page(el)).toBe('Step 1 of 5');
    expect(say(el)).toContain('Welcome to yoji');
  });
});

describe('signing in to a server reached by its URL that already has an owner', () => {
  const owned = async () => {
    const el = await open({ convexUrl: '' });
    await click(el, 'I already use yoji');
    await click(el, 'Other ways to sign in');
    await type(el, URL_);
    await submit(el);
    await click(el, 'Continue');
    return el;
  };

  it('says where to find a pairing code, and offers the deploy key for no other device', async () => {
    const el = await owned();
    expect(say(el)).toContain('calm-otter-512 already has an owner. Sign in with a pairing code from a device that’s signed in to it, or with its deploy key.');
    expect(say(el)).toContain('On a computer or phone that’s signed in to calm-otter-512, open Settings → Devices → Pair a device. It shows the code.');
    await type(el, 'K7QM-4XRP');
    await submit(el);
    expect(bridge.signIn).toHaveBeenCalledWith({ url: URL_, code: 'K7QM-4XRP' });
    expect(bridge.signInAsOwner).not.toHaveBeenCalled();
    expect(page(el)).toBe('Step 4 of 5');
  });

  it('signs in as the owner with the deployment’s deploy key, pointing at that deployment in the Convex dashboard', async () => {
    const el = await owned();
    await click(el, 'Use a deploy key instead');
    expect(el.querySelector('[role=radio][aria-checked=true]')?.textContent).toBe('Deploy key');
    expect(el.querySelector('.fr-help a')?.getAttribute('href')).toBe('https://dashboard.convex.dev/d/calm-otter-512/settings');
    expect(say(el)).toContain('Under Settings → URL & Deploy Key, click Create Deploy Key.');
    await type(el, KEY);
    expect([...el.querySelectorAll<HTMLInputElement>('.fr-form input.set-in')].at(-1)!.type).toBe('password');
    await submit(el);
    expect(bridge.signInAsOwner).toHaveBeenCalledWith({ url: URL_, key: KEY });
    expect(bridge.signIn).not.toHaveBeenCalled();
    expect(page(el)).toBe('Step 4 of 5');
  });

  it('takes a deploy key pasted where the pairing code goes', async () => {
    const el = await owned();
    await type(el, KEY);
    await submit(el);
    expect(bridge.signInAsOwner).toHaveBeenCalledWith({ url: URL_, key: KEY });
  });

  it('keeps the reason on screen when the key doesn’t sign in, with Back still there', async () => {
    bridge.signInAsOwner.mockResolvedValueOnce('That key is for another-otter-1, not this deployment.');
    const el = await owned();
    await click(el, 'Deploy key');
    await type(el, 'prod:another-otter-1|eyJ2MiI6');
    await submit(el);
    expect(el.querySelector('[role=alert]')?.textContent).toBe('That key is for another-otter-1, not this deployment.');
    expect(page(el)).toBe('Step 3 of 5');
    expect(exits(el)).toMatchObject({ back: 'Back', corner: false });
  });
});
