// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigState, ConnectResult, ConnectStep, ServerCheck } from '../../shared/bridge';

const KEY = 'dev:happy-capybara-123|eyJ2MiI6ImZpY3Rpb25hbCJ9';
let cfg: Partial<ConfigState> | null = null;
let connectStep: ((s: ConnectStep) => void) | null = null;
const bridge = {
  os: 'mac',
  onConnectStep: (cb: (s: ConnectStep) => void) => ((connectStep = cb), () => undefined),
  connectConvex: vi.fn(async (): Promise<ConnectResult> => ({ url: 'https://happy-capybara-123.convex.cloud', key: KEY })),
  answerConnect: vi.fn(async (_a: unknown) => undefined),
  cancelConnect: vi.fn(async () => undefined),
  onSetupStep: () => () => undefined,
  saveConfig: vi.fn(async (patch: Partial<ConfigState>) => ({ ...cfg, ...patch })),
  getConfig: vi.fn(async () => cfg),
  deploymentForKey: vi.fn(async (_key: string): Promise<{ url: string } | { error: string }> => ({ url: 'https://happy-capybara-123.convex.cloud' })),
  checkServer: vi.fn(async (_url: string): Promise<ServerCheck> => ({ ok: false, error: 'That’s a Convex deployment, but yoji isn’t on it yet.', noYoji: true })),
  setUpDeployment: vi.fn(() => new Promise<string | null>(() => undefined)),
  signInAsOwner: vi.fn(async (_input: { url: string; key: string }): Promise<string | null> => null),
  signIn: vi.fn(async (_input: { url?: string; code: string }): Promise<string | null> => null),
};
vi.mock('./config', () => ({ setConfig: () => undefined, useConfig: () => cfg }));
vi.mock('./platform', () => ({ bridge }));
vi.mock('./assets/app-icon.png', () => ({ default: 'app-icon.png' }));
vi.mock('./actions', () => ({ goPage: () => undefined, openQuick: () => undefined }));
vi.mock('./data', () => ({ useModel: () => ({ tasks: [], sessions: [] }) }));
vi.mock('./integrationsData', () => ({ integrationError: String, useAgentConnections: () => [], useIntegrations: () => ({ providers: [], connections: [], ready: false, source: null }), useIntegrationsSource: () => null }));
vi.mock('./layers/SettingsIntegrations', () => ({ PROVIDERS: [], ProviderGlyph: () => null }));
vi.mock('./layers/SettingsAgents', () => ({ CapyKeyHelp: () => null }));
vi.mock('./ProviderMark', () => ({ ProviderMark: () => null }));
vi.mock('./store', () => ({ openSettings: () => undefined, toast: () => undefined }));
vi.mock('./Tabs', () => ({ openTab: () => undefined }));
vi.mock('./AboutYou', () => ({ AboutYou: () => null }));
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
const click = async (b: Element | null | undefined) => act(async () => (b as HTMLElement).click());
const button = (el: HTMLElement, label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === label);
async function paste(el: HTMLElement, value: string) {
  const input = el.querySelector<HTMLInputElement>('.fr-form input.set-in')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return input;
}
const advanced = async (el: HTMLElement) => {
  await click(button(el, 'I already use yoji'));
  await click(button(el, 'Other ways to sign in'));
};
const connect = async (el: HTMLElement) => act(async () => el.querySelector<HTMLFormElement>('.fr-form')!.requestSubmit());

describe('first run’s progress', () => {
  it('names every step with its number, from the welcome screen on', async () => {
    const el = await open({ convexUrl: '' });
    expect(say(el)).toContain('Step 1 of 5 · Welcome');
    await click(button(el, 'Get started'));
    expect(say(el)).toContain('Step 2 of 5 · Sign in');
  });

  it('goes on at About you when the window reopens after setup signed it in, not back to the server form', async () => {
    sessionStorage.setItem('yoji.firstRun.inFlow', '1');
    const el = await open({ convexUrl: 'https://happy-capybara-123.convex.cloud', welcome: 'flow', account: 'owner' });
    expect(say(el)).toContain('Step 4 of 5 · About you');
    expect(say(el)).not.toContain('Connect your yoji server');
  });

  it('opens a computer that relaunched signed in mid-flow on Welcome back, naming the account, with Continue or a different account', async () => {
    bridge.checkServer.mockResolvedValueOnce({ ok: true, url: 'https://happy-capybara-123.convex.cloud', hasOwner: true, claimNeedsCode: true, outdated: false });
    const el = await open({ convexUrl: 'https://happy-capybara-123.convex.cloud', welcome: 'flow', account: 'owner@example.com' });
    expect(say(el)).toContain('Welcome back');
    expect(say(el)).toContain('This computer is signed in to owner@example.com.');
    expect(button(el, 'Use a different account')).toBeTruthy();
    await click(button(el, 'Continue'));
    expect(say(el)).toContain('Step 4 of 5 · About you');
  });

  it('sends Welcome back on a server older than this app to Update, never to About you, and a different account to pairing', async () => {
    const OLD = 'https://small-heron-769.ca-central-1.convex.cloud';
    bridge.checkServer.mockResolvedValueOnce({ ok: true, url: OLD, hasOwner: true, claimNeedsCode: true, outdated: true });
    const el = await open({ convexUrl: OLD, welcome: 'flow', account: 'small-heron-769' });
    expect(say(el)).toContain('small-heron-769 runs an older yoji than this app.');
    expect(button(el, 'Continue')).toBeUndefined();
    await click(button(el, 'Update server'));
    expect(say(el)).toContain('Update your server');
    expect(el.querySelector<HTMLInputElement>('.fr-form input[type=password]')).toBeTruthy();
    await click(button(el, 'Back'));
    expect(say(el)).toContain('Welcome back');
    await click(button(el, 'Use a different account'));
    expect(say(el)).toContain('Sign in with a code');
  });
});

describe('Connect with Convex', () => {
  it('is the first thing a new Mac sees on the server step, with the paste field folded away', async () => {
    const el = await open({ convexUrl: '' });
    await click(button(el, 'Get started'));
    expect(button(el, 'Connect with Convex')).toBeTruthy();
    expect(el.querySelector('.fr-form input.set-in')).toBeNull();
  });

  it('shows the code to check in the browser and the team question, then sets yoji up with what it found', async () => {
    let finish: (r: ConnectResult) => void = () => undefined;
    bridge.connectConvex.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const el = await open({ convexUrl: '' });
    await click(button(el, 'Get started'));
    await click(button(el, 'Connect with Convex'));
    await act(async () => connectStep!({ phase: 'browser', url: 'https://auth.convex.dev/device?user_code=GLTX-LJKT', code: 'GLTX-LJKT' }));
    expect(say(el)).toContain('Finish in your browser');
    expect(el.querySelector('.fr-code b')?.textContent).toBe('GLTX-LJKT');
    await act(async () => connectStep!({ phase: 'team', teams: [{ slug: 'fictional-team', name: 'Fictional Team' }, { slug: 'side-team', name: 'Side Team' }] }));
    await click(el.querySelectorAll<HTMLInputElement>('input[type=radio]')[1]);
    await click(button(el, 'Continue'));
    expect(bridge.answerConnect).toHaveBeenCalledWith({ team: 'side-team' });
    await act(async () => finish({ url: 'https://happy-capybara-123.convex.cloud', key: KEY }));
    expect(bridge.setUpDeployment).toHaveBeenCalledWith({ url: 'https://happy-capybara-123.convex.cloud', key: KEY });
    expect(say(el)).toContain('Found happy-capybara-123. Setting yoji up on it.');
    expect(el.querySelector('.fr-setup input')).toBeNull();
    expect(say(el)).not.toContain('Other ways to sign in');
  });

  it('cancels from the browser step and comes back to the button', async () => {
    let finish: (r: ConnectResult) => void = () => undefined;
    bridge.connectConvex.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    bridge.cancelConnect.mockImplementationOnce(async () => finish({ cancelled: true }));
    const el = await open({ convexUrl: '' });
    await click(button(el, 'Get started'));
    await click(button(el, 'Connect with Convex'));
    await click(button(el, 'Cancel'));
    expect(button(el, 'Connect with Convex')).toBeTruthy();
    expect(el.querySelector('[role=alert]')).toBeNull();
  });

  it('falls back to pasting a key when connecting fails, keeping the reason on screen', async () => {
    bridge.connectConvex.mockResolvedValueOnce({ error: 'Couldn’t reach Convex. Check your connection and try again, or paste a deploy key instead.' });
    const el = await open({ convexUrl: '' });
    await click(button(el, 'Get started'));
    await click(button(el, 'Connect with Convex'));
    expect(el.querySelector('[role=alert]')?.textContent).toMatch(/Couldn’t reach Convex/);
    expect(el.querySelector('.fr-form input.set-in')).toBeTruthy();
    expect(button(el, 'Try again')).toBeTruthy();
  });
});

describe('signing in on a computer with no other device, or one that kept a server', () => {
  const KEPT = 'https://quiet-heron-512.ca-central-1.convex.cloud';

  it('opens a reinstall that kept its server on Welcome and two plain ways in, with no server field or claim code', async () => {
    const el = await open({ convexUrl: KEPT, account: null });
    expect(say(el)).toContain('Welcome to yoji');
    expect(button(el, 'Get started')).toBeTruthy();
    expect(button(el, 'I already use yoji')).toBeTruthy();
    await click(button(el, 'Get started'));
    expect(say(el)).toContain('Make your own yoji');
    expect(button(el, 'Connect with Convex')).toBeTruthy();
    expect(button(el, 'I already use yoji')).toBeTruthy();
    expect(el.querySelector('input')).toBeNull();
    expect(say(el)).not.toMatch(/claim|deployment\b|convex\.cloud|XXXX/i);
  });

  it('says in one sentence where the code is, never fills in the server this computer kept, checks it, and pairs straight to About you', async () => {
    const HOME = 'https://calm-otter-512.convex.cloud';
    bridge.checkServer.mockResolvedValueOnce({ ok: true, url: HOME, hasOwner: true, claimNeedsCode: true, outdated: false });
    const el = await open({ convexUrl: KEPT, account: null });
    await click(button(el, 'I already use yoji'));
    expect(say(el)).toContain('On a computer or phone where you use yoji, open Settings → Devices → Pair a device. It shows the server and the code.');
    const [server, code] = el.querySelectorAll<HTMLInputElement>('.fr-form input.set-in');
    expect(server.value).toBe('');
    for (const [input, value] of [[server, 'calm-otter-512'], [code, 'K7QM-4XRP']] as const) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    await connect(el);
    expect(bridge.checkServer).toHaveBeenCalledWith(HOME);
    expect(bridge.signIn).toHaveBeenCalledWith({ url: HOME, code: 'K7QM-4XRP' });
    expect(say(el)).toContain('Step 4 of 5 · About you');
  });

  it('stops pairing with a server older than this app before signing in, and takes its deploy key instead', async () => {
    const OLD = 'https://small-heron-769.ca-central-1.convex.cloud';
    bridge.checkServer.mockResolvedValueOnce({ ok: true, url: OLD, hasOwner: true, claimNeedsCode: true, outdated: true });
    const el = await open({ convexUrl: '' });
    await click(button(el, 'I already use yoji'));
    const [server, code] = el.querySelectorAll<HTMLInputElement>('.fr-form input.set-in');
    for (const [input, value] of [[server, 'small-heron-769.ca-central-1'], [code, 'K7QM-4XRP']] as const) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    await connect(el);
    expect(bridge.signIn).not.toHaveBeenCalled();
    expect(el.querySelector('[role=alert]')?.textContent).toBe('This server runs an older yoji than this app. Sign in with its deploy key and yoji updates it first.');
    await click(button(el, 'Use its deploy key'));
    expect(say(el)).toContain('Update your server');
    expect(say(el)).toContain('small-heron-769 runs an older yoji than this app.');
    expect(button(el, 'Pairing code')).toBeUndefined();
  });

  it('sends someone with no other device on to Connect with Convex from Other ways to sign in', async () => {
    const el = await open({ convexUrl: '' });
    await advanced(el);
    expect(say(el)).toContain('Use your own server');
    await click(button(el, 'Connect with Convex'));
    expect(say(el)).toContain('Make your own yoji');
    expect(button(el, 'Connect with Convex')).toBeTruthy();
  });

  it('takes a deploy key from Other ways to sign in, and its Back returns to pairing', async () => {
    const el = await open({ convexUrl: '' });
    await advanced(el);
    expect(el.querySelector('.fr-form input.set-in')).toBeTruthy();
    await click(button(el, 'Back'));
    expect(say(el)).toContain('Sign in with a code');
  });

  it('signs in as the owner when Connect with Convex finds a yoji that already has one, with no code to type', async () => {
    bridge.checkServer.mockResolvedValueOnce({ ok: true, url: 'https://happy-capybara-123.convex.cloud', hasOwner: true, claimNeedsCode: true, outdated: false });
    const el = await open({ convexUrl: '' });
    await click(button(el, 'Get started'));
    await click(button(el, 'Connect with Convex'));
    expect(bridge.signInAsOwner).toHaveBeenCalledWith({ url: 'https://happy-capybara-123.convex.cloud', key: KEY });
    expect(bridge.setUpDeployment).not.toHaveBeenCalled();
    expect(say(el)).toContain('yoji is set up');
    expect(say(el)).not.toContain('XXXX-XXXX');
  });

  it('keeps the reason on screen when signing in as the owner fails', async () => {
    bridge.checkServer.mockResolvedValueOnce({ ok: true, url: 'https://happy-capybara-123.convex.cloud', hasOwner: true, claimNeedsCode: true, outdated: false });
    bridge.signInAsOwner.mockResolvedValueOnce('Convex didn’t accept that key.');
    const el = await open({ convexUrl: '' });
    await click(button(el, 'Get started'));
    await click(button(el, 'Connect with Convex'));
    expect(el.querySelector('[role=alert]')?.textContent).toBe('Convex didn’t accept that key.');
    expect(sessionStorage.getItem('yoji.firstRun.setUp')).toBeNull();
  });
});

describe('the server step', () => {
  it('folds the click-by-click guide under How do I get one?, linking to the dashboard’s deployment settings', async () => {
    const el = await open({ convexUrl: '' });
    await advanced(el);
    expect(el.querySelector('.fr-help')).toBeNull();
    await click(button(el, 'How do I get one?'));
    expect(say(el)).toContain('Under Deploy Keys, click Create Deploy Key. Name it yoji, click Select all, then Create.');
    expect(el.querySelector('.fr-help a')?.getAttribute('href')).toBe('https://dashboard.convex.dev/deployment/settings');
  });

  it('keeps the guide folded for a Mac that already has a URL', async () => {
    const el = await open({ convexUrl: 'https://happy-capybara-123.convex.cloud', welcome: 'flow', account: null });
    expect(el.querySelector('.fr-help')).toBeNull();
  });

  it('takes the deploy key alone: hides it, finds its deployment, and starts setup with it at once', async () => {
    const el = await open({ convexUrl: '' });
    await advanced(el);
    const input = await paste(el, KEY);
    expect(input.type).toBe('password');
    await connect(el);
    expect(bridge.deploymentForKey).toHaveBeenCalledWith(KEY);
    expect(bridge.checkServer).toHaveBeenCalledWith('https://happy-capybara-123.convex.cloud');
    expect(bridge.setUpDeployment).toHaveBeenCalledWith({ url: 'https://happy-capybara-123.convex.cloud', key: KEY });
    expect(input.value).toBe('https://happy-capybara-123.convex.cloud');
    expect(say(el)).toContain('Found happy-capybara-123. Setting yoji up on it.');
    expect(say(el)).not.toContain('Open this deployment’s settings');
    expect(say(el)).toContain('This takes about a minute.');
  });

  it('shows Convex’s answer for a key it refuses, and sends nothing for a preview key', async () => {
    const el = await open({ convexUrl: '' });
    await advanced(el);
    bridge.deploymentForKey.mockResolvedValueOnce({ error: 'Convex didn’t accept that key.' });
    await paste(el, KEY);
    await connect(el);
    expect(el.querySelector('[role=alert]')?.textContent).toBe('Convex didn’t accept that key.');
    expect(bridge.checkServer).not.toHaveBeenCalled();
    await paste(el, 'preview:fictional-team:yoji|eyJ2MiI6');
    await connect(el);
    expect(el.querySelector('[role=alert]')?.textContent).toMatch(/preview or project key/);
    expect(bridge.deploymentForKey).toHaveBeenCalledTimes(1);
  });

  it('turns the HTTP actions URL into the Cloud URL, and points at the Cloud URL when a worked-out one misses', async () => {
    const el = await open({ convexUrl: '' });
    await advanced(el);
    bridge.checkServer.mockResolvedValueOnce({ ok: false, error: 'Couldn’t reach happy-capybara-123.convex.cloud.' });
    const input = await paste(el, 'https://happy-capybara-123.convex.site');
    await connect(el);
    expect(bridge.checkServer).toHaveBeenCalledWith('https://happy-capybara-123.convex.cloud');
    expect(input.value).toBe('https://happy-capybara-123.convex.cloud');
    expect(el.querySelector('[role=alert]')?.textContent).toMatch(/yoji worked out https:\/\/happy-capybara-123\.convex\.cloud from what you pasted/);
  });
});
