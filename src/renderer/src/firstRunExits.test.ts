// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigState, ConnectResult, ConnectStep, ServerCheck } from '../../shared/bridge';

// No first-run page may trap anyone. Every page has Server and sign-in in the footer's corner (each way to sign in,
// starting over, or Settings once signed in), and every page before the sign-in lands has Back. A server reached by
// its URL that already has an owner signs in with a pairing code or with the deployment's deploy key.

const URL_ = 'https://calm-otter-512.ca-central-1.convex.cloud';
const KEY = 'prod:calm-otter-512|eyJ2MiI6ImZpY3Rpb25hbCJ9';
const OWNED: ServerCheck = { ok: true, url: URL_, hasOwner: true, claimNeedsCode: true };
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
vi.mock('./AboutYou', () => ({ AboutYou: ({ onNext }: { onNext: () => void }) => createElement('button', { type: 'button', onClick: onNext }, 'About you') }));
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

/** The ways out of the page on screen: Back (or Cancel) in the footer's left corner, and Server and sign-in on the right. */
function exits(el: HTMLElement) {
  return {
    back: el.querySelector('.fr-bar .fr-back:not(.fr-more) .fr-backbtn')?.textContent ?? null,
    sheet: !!el.querySelector('.fr-bar .fr-more button[aria-haspopup="dialog"]'),
  };
}

/** Opens Server and sign-in and answers the items it offers, then closes it with Esc. */
async function sheetItems(el: HTMLElement): Promise<string[]> {
  await act(async () => el.querySelector<HTMLButtonElement>('.fr-more button')!.click());
  const dialog = el.querySelector('[role=dialog]');
  expect(dialog?.getAttribute('aria-label')).toBe('Server and sign-in');
  const items = [...dialog!.querySelectorAll('.fr-sheet-item b')].map((b) => b.textContent ?? '');
  await key('Escape');
  expect(el.querySelector('[role=dialog]')).toBeNull();
  return items;
}

const SIGNED_OUT = ['Pair with a code', 'Use a server you already have', 'Connect with Convex', 'Start over'];

describe('every first-run page has a way out', () => {
  it('walks every page before sign-in: each has Back (Welcome excepted) and Server and sign-in, which a running setup keeps too', async () => {
    const seen: Record<string, { back: string | null; sheet: boolean; items: string[] }> = {};
    const visit = async (name: string, el: HTMLElement) => {
      const now = exits(el);
      seen[name] = { ...now, items: await sheetItems(el) };
    };
    const el = await open({ convexUrl: '' });
    await visit('welcome', el);
    await click(el, 'Get started');
    await visit('sign in', el);
    await click(el, 'Pair');
    await visit('pair', el);
    await click(el, 'Back');
    await click(el, 'Use a server you already have');
    await visit('own server', el);
    await type(el, URL_);
    await submit(el);
    expect(say(el)).toContain('It already has an owner, so you’ll sign in.');
    await visit('own server, owned', el);
    await click(el, 'Continue');
    expect(page(el)).toBe('Step 3 of 5');
    await visit('sign in to an owned server, pairing code', el);
    await click(el, 'Deploy key');
    await visit('sign in to an owned server, deploy key', el);
    await click(el, 'Back');
    bridge.checkServer.mockResolvedValueOnce({ ok: true, url: URL_, hasOwner: false, claimNeedsCode: true });
    await type(el, 'https://quiet-otter-123.convex.cloud');
    await submit(el);
    await click(el, 'Continue');
    await visit('create the owner account', el);
    await click(el, 'Back');
    bridge.checkServer.mockResolvedValueOnce({ ok: false, error: 'That’s a Convex deployment, but yoji isn’t on it yet.', noYoji: true });
    await type(el, KEY);
    await submit(el);
    expect(exits(el)).toEqual({ back: null, sheet: true });
    expect(await sheetItems(el)).toEqual(SIGNED_OUT);
    await act(async () => el.querySelector<HTMLButtonElement>('.fr-more button')!.click());
    await click(el, 'Connect with Convex');
    expect(el.querySelector('[role=dialog]')).toBeNull();
    await click(el, 'Connect with Convex');
    await act(async () => connectStep!({ phase: 'browser', url: 'https://auth.convex.dev/activate', code: 'ABCD-EFGH' }));
    await visit('Connect with Convex, in the browser', el);

    expect(seen.welcome).toEqual({ back: null, sheet: true, items: SIGNED_OUT });
    for (const [name, at] of Object.entries(seen).filter(([n]) => n !== 'welcome')) {
      expect({ name, back: !!at.back, sheet: at.sheet }).toEqual({ name, back: true, sheet: true });
      expect(at.items).toEqual(SIGNED_OUT);
    }
    expect(seen['Connect with Convex, in the browser'].back).toBe('Cancel');
  });

  it('walks every page after sign-in: each has Server and sign-in, which opens Settings', async () => {
    sessionStorage.setItem('yoji.firstRun.setUp', '1');
    const el = await open({ convexUrl: URL_, welcome: 'flow', account: 'a1' });
    expect(say(el)).toContain('yoji is set up');
    expect(exits(el).sheet).toBe(true);
    expect(await sheetItems(el)).toEqual(['Open Settings']);
    await click(el, 'Continue');
    expect(page(el)).toBe('Step 4 of 5');
    expect(exits(el).sheet).toBe(true);
    expect(await sheetItems(el)).toEqual(['Open Settings']);
    await click(el, 'About you');
    expect(page(el)).toBe('Step 5 of 5');
    expect(exits(el)).toEqual({ back: 'Back', sheet: true });
    expect(await sheetItems(el)).toEqual(['Open Settings']);
  });

  it('opens Settings from Server and sign-in once signed in, finishing first run', async () => {
    const el = await open({ convexUrl: URL_, welcome: 'flow', account: 'a1' });
    await act(async () => el.querySelector<HTMLButtonElement>('.fr-more button')!.click());
    await click(el, 'Open Settings');
    expect(bridge.saveConfig).toHaveBeenCalledWith({ welcome: 'checklist' });
    expect(store.openSettings).toHaveBeenCalledWith('devices');
  });

  it('takes someone stuck on an owned server to pairing, or back to the start, from Server and sign-in', async () => {
    const el = await open({ convexUrl: URL_, welcome: 'flow', account: null });
    await click(el, 'Use a server you already have');
    await submit(el);
    await act(async () => el.querySelector<HTMLButtonElement>('.fr-more button')!.click());
    expect([...el.querySelectorAll('.fr-sheet-facts dd')].map((d) => d.textContent)).toEqual(['calm-otter-512.ca-central-1', 'Not signed in']);
    await click(el, 'Pair with a code');
    expect(say(el)).toContain('Pair with your other device');
    await act(async () => el.querySelector<HTMLButtonElement>('.fr-more button')!.click());
    await click(el, 'Start over');
    expect(page(el)).toBe('Step 1 of 5');
    expect(say(el)).toContain('Welcome to yoji');
  });
});

describe('signing in to a server reached by its URL that already has an owner', () => {
  const owned = async () => {
    const el = await open({ convexUrl: '' });
    await click(el, 'Get started');
    await click(el, 'Use a server you already have');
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
    expect(exits(el)).toEqual({ back: 'Back', sheet: true });
  });
});
