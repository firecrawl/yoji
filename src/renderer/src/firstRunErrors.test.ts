// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigState, ConnectResult, ServerCheck } from '../../shared/bridge';
import { plainError, RAW_ERROR } from '../../shared/plainError';

// No raw Convex error reaches first run. Every place a first-run page shows a failure is fed the kind of text Convex and
// the main process really produce (the request id, "Server Error", a missing function, an uncaught error), and the page
// must say it in plain words with a next step instead. If any surface shows "[CONVEX" or "Server Error", this fails.

const MISSING = "[CONVEX M(account:setDetails)] [Request ID: 12c9df6f71d15c98] Server Error\nCould not find public function for 'account:setDetails'. Did you forget to run `npx convex dev`?";
const OPAQUE = '[CONVEX A(auth:signIn)] [Request ID: 9f3c2a1b] Server Error';
const UNCAUGHT = '[CONVEX Q(account:status)] [Request ID: 4d2e] Server Error\nUncaught Error: Unique query returned more than one result';
const SETUP = 'Setup stopped: [CONVEX M(claim:mint)] [Request ID: 77aa] Server Error';
const RAW = [MISSING, OPAQUE, UNCAUGHT, SETUP];

const URL_ = 'https://calm-otter-512.ca-central-1.convex.cloud';
const KEY = 'prod:calm-otter-512|eyJ2MiI6ImZpY3Rpb25hbCJ9';
let cfg: Partial<ConfigState> | null = null;
const bridge = {
  os: 'windows',
  onConnectStep: () => () => undefined,
  connectConvex: vi.fn(async (): Promise<ConnectResult> => ({ url: URL_, key: KEY })),
  answerConnect: vi.fn(async () => undefined),
  cancelConnect: vi.fn(async () => undefined),
  onSetupStep: () => () => undefined,
  saveConfig: vi.fn(async (patch: Partial<ConfigState>) => ({ ...cfg, ...patch })),
  getConfig: vi.fn(async () => cfg),
  deploymentForKey: vi.fn(async (_key: string): Promise<{ url: string } | { error: string }> => ({ url: URL_ })),
  checkServer: vi.fn(async (_url: string): Promise<ServerCheck> => ({ ok: true, url: URL_, hasOwner: true, claimNeedsCode: true, outdated: false })),
  setUpDeployment: vi.fn(async (_input: { url: string; key: string }): Promise<string | null> => null),
  signInAsOwner: vi.fn(async (_input: { url: string; key: string }): Promise<string | null> => null),
  signIn: vi.fn(async (_input: { url?: string; code: string }): Promise<string | null> => null),
  switchAccount: vi.fn(async () => undefined),
};
const live = vi.hoisted(() => ({ mutation: vi.fn(async (_ref: unknown, _args: unknown): Promise<null> => null), connect: vi.fn(async (_p: string): Promise<void> => undefined) }));
vi.mock('./config', () => ({ setConfig: () => undefined, useConfig: () => cfg }));
vi.mock('./platform', () => ({ bridge, inElectron: true }));
vi.mock('./assets/app-icon.png', () => ({ default: 'app-icon.png' }));
vi.mock('./actions', () => ({ goPage: () => undefined, openQuick: () => undefined }));
vi.mock('./data', () => ({ useModel: () => ({ tasks: [], sessions: [] }), getClient: () => ({ mutation: live.mutation }), errorText: String }));
vi.mock('./layers/SettingsDevices', () => ({ useLive: () => ({ data: { email: null, name: '', title: '', photo: '' } }) }));
vi.mock('./integrationsData', () => ({
  integrationError: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  useAgentConnections: () => [],
  useIntegrations: () => ({ providers: [{ provider: 'google', configured: true }], connections: [], ready: true, source: { startConnect: live.connect } }),
  useIntegrationsSource: () => null,
}));
vi.mock('./layers/SettingsAgents', () => ({ CapyKeyHelp: () => null }));
vi.mock('./ProviderMark', () => ({ ProviderMark: () => null }));
vi.mock('./store', () => ({ openSettings: () => undefined, toast: () => undefined }));
vi.mock('./Tabs', () => ({ openTab: () => undefined }));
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
const click = async (el: HTMLElement, label: string) => {
  const b = [...el.querySelectorAll('button')].find((x) => x.textContent === label);
  if (!b) throw new Error(`no ${label} button on: ${el.textContent}`);
  await act(async () => b.click());
};
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const inputs = (el: HTMLElement) => [...el.querySelectorAll<HTMLInputElement>('.fr-form input.set-in')];
const submit = async (el: HTMLElement) => act(async () => el.querySelector<HTMLFormElement>('.fr-form')!.requestSubmit());
/** The page says something went wrong, in words, and nothing Convex wrote. */
function plain(el: HTMLElement): string {
  const alert = el.querySelector('[role=alert]')?.textContent ?? '';
  expect(alert).not.toBe('');
  expect(el.textContent).not.toMatch(RAW_ERROR);
  expect(el.textContent).not.toMatch(/\[CONVEX|Server Error/);
  return alert;
}
const otherWays = async (el: HTMLElement) => {
  await click(el, 'I already use yoji');
  await click(el, 'Other ways to sign in');
};

describe('plainError', () => {
  it('never answers with raw Convex text, and gives a missing function its own next step', () => {
    for (const raw of RAW) {
      for (const e of [raw, new Error(raw), { data: raw }]) expect(plainError(e)).not.toMatch(RAW_ERROR);
    }
    expect(plainError(new Error(MISSING))).toBe('This server runs an older yoji than this app. Sign in with its deploy key and yoji updates it first.');
    expect(plainError(new Error(OPAQUE))).toBe('Something went wrong on the server. Try again in a moment.');
    expect(plainError(new Error('[CONVEX M(x)] [Request ID: 1] Server Error\nUncaught ConvexError: That isn’t an email address.'))).toBe('That isn’t an email address.');
    expect(plainError({ data: 'Sign in to yoji. This needs your yoji account.' })).toBe('This computer isn’t signed in to that server any more. Sign in again.');
    expect(plainError(new TypeError('fetch failed'))).toBe('yoji couldn’t reach the server. Check your connection, then try again.');
    expect(plainError('That code didn’t work. Codes last 10 minutes and work once.')).toBe('That code didn’t work. Codes last 10 minutes and work once.');
    expect(plainError('')).toBe('Something went wrong on the server. Try again in a moment.');
  });
});

describe('no first-run page shows a raw Convex error', () => {
  it.each(RAW)('checking a server: %s', async (raw) => {
    bridge.checkServer.mockResolvedValueOnce({ ok: false, error: raw });
    const el = await open({ convexUrl: '' });
    await otherWays(el);
    await type(inputs(el)[0], URL_);
    await submit(el);
    plain(el);
  });

  it.each(RAW)('finding the deployment for a deploy key: %s', async (raw) => {
    bridge.deploymentForKey.mockResolvedValueOnce({ error: raw });
    const el = await open({ convexUrl: '' });
    await otherWays(el);
    await type(inputs(el)[0], KEY);
    await submit(el);
    plain(el);
  });

  it.each(RAW)('Connect with Convex: %s', async (raw) => {
    bridge.connectConvex.mockResolvedValueOnce({ error: raw });
    const el = await open({ convexUrl: '' });
    await click(el, 'Get started');
    await click(el, 'Connect with Convex');
    plain(el);
  });

  it.each(RAW)('signing in as the owner with a key, updating an older server on the way: %s', async (raw) => {
    bridge.signInAsOwner.mockResolvedValueOnce(raw);
    const el = await open({ convexUrl: '' });
    await click(el, 'Get started');
    await click(el, 'Connect with Convex');
    plain(el);
  });

  it.each(RAW)('pairing with a code: %s', async (raw) => {
    bridge.signIn.mockResolvedValueOnce(raw);
    const el = await open({ convexUrl: '' });
    await click(el, 'I already use yoji');
    const [server, code] = inputs(el);
    await type(server, 'calm-otter-512.ca-central-1');
    await type(code, 'K7QM-4XRP');
    await submit(el);
    plain(el);
  });

  it.each(RAW)('pairing with a server that won’t answer: %s', async (raw) => {
    bridge.checkServer.mockResolvedValueOnce({ ok: false, error: raw });
    const el = await open({ convexUrl: '' });
    await click(el, 'I already use yoji');
    const [server, code] = inputs(el);
    await type(server, 'calm-otter-512.ca-central-1');
    await type(code, 'K7QM-4XRP');
    await submit(el);
    plain(el);
  });

  it.each(RAW)('the account step, by code and by deploy key: %s', async (raw) => {
    const el = await open({ convexUrl: '' });
    await otherWays(el);
    await type(inputs(el)[0], URL_);
    await submit(el);
    await click(el, 'Continue');
    bridge.signIn.mockResolvedValueOnce(raw);
    await type(inputs(el).at(-1)!, 'K7QM-4XRP');
    await submit(el);
    plain(el);
    await click(el, 'Deploy key');
    bridge.signInAsOwner.mockResolvedValueOnce(raw);
    await type(inputs(el).at(-1)!, KEY);
    await submit(el);
    plain(el);
  });

  it.each(RAW)('setting yoji up on a deployment without it: %s', async (raw) => {
    bridge.checkServer.mockResolvedValueOnce({ ok: false, error: 'That’s a Convex deployment, but yoji isn’t on it yet.', noYoji: true });
    bridge.setUpDeployment.mockResolvedValueOnce(raw);
    const el = await open({ convexUrl: '' });
    await otherWays(el);
    await type(inputs(el)[0], 'https://bright-otter-214.convex.cloud');
    await submit(el);
    await type(el.querySelector<HTMLInputElement>('.fr-setup input')!, 'dev:bright-otter-214|eyJ2');
    await click(el, 'Set up yoji');
    plain(el);
  });

  it.each(RAW)('saving your name and email: %s', async (raw) => {
    live.mutation.mockRejectedValueOnce(new Error(raw));
    sessionStorage.setItem('yoji.firstRun.inFlow', '1');
    const el = await open({ convexUrl: URL_, welcome: 'flow', account: 'calm-otter-512', accounts: { active: 'a1', list: [] } });
    await type(el.querySelector<HTMLInputElement>('input[type=email]')!, 'mara@example.com');
    await submit(el);
    plain(el);
  });

  it.each(RAW)('connecting the tools of your day: %s', async (raw) => {
    live.connect.mockRejectedValueOnce(new Error(raw));
    sessionStorage.setItem('yoji.firstRun.inFlow', '1');
    const el = await open({ convexUrl: URL_, welcome: 'flow', account: 'calm-otter-512', accounts: { active: 'a1', list: [] } });
    await click(el, 'Not now');
    await click(el, 'Connect');
    plain(el);
  });
});
