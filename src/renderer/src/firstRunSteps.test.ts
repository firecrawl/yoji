// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ConfigState } from '../../shared/bridge';

// First run no longer asks for Capy: after your name and email comes Your day, the last of five steps. Capy waits for
// the first time you go to use a Captain (CapyConnect in the starter Captain's pane). When yoji sets the server up and
// signs in itself, the account step says so instead of being skipped, and Your day offers launch at login, off.

const URL_ = 'https://quiet-otter-123.convex.cloud';
const bridge = vi.hoisted(() => ({
  saveConfig: vi.fn(async (patch: object) => patch),
  checkServer: vi.fn(async (_url: string): Promise<unknown> => ({ ok: false, error: 'Couldn’t reach quiet-otter-123.convex.cloud.' })),
  getConfig: vi.fn(async () => ({ welcome: 'flow', convexUrl: 'https://quiet-otter-123.convex.cloud', account: { id: 'a1' } })),
}));
vi.mock('./platform', () => ({ bridge, inElectron: true }));
vi.mock('./ConvexConnect', () => ({
  ConvexConnect: ({ idle }: { idle?: (start: () => void) => unknown }) => createElement('div', null, createElement('button', { type: 'button', className: 'convex-connect' }, 'Connect with Convex'), idle?.(() => undefined)),
}));
vi.mock('./DeploySetup', () => ({
  DeploySetup: ({ onStart, onSignedIn }: { onStart: () => void; onSignedIn: () => void }) =>
    createElement('button', { type: 'button', className: 'setup-done', onClick: () => (onStart(), onSignedIn()) }, 'Set up yoji'),
}));
vi.mock('./AboutYou', () => ({ AboutYou: ({ onNext }: { onNext: () => void }) => createElement('button', { type: 'button', className: 'about', onClick: onNext }, 'About you') }));
vi.mock('./integrationsData', async (original) => ({
  ...(await original<typeof import('./integrationsData')>()),
  useIntegrations: () => ({ providers: [], connections: [], ready: true, source: null }),
  useAgentConnections: () => [],
}));

const { setConfig } = await import('./config');
const { FirstRun } = await import('./FirstRun');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  sessionStorage.clear();
});

describe('first run', () => {
  it('goes from your name and email to Your day, five steps with no Capy key', () => {
    sessionStorage.setItem('yoji.firstRun.inFlow', '1');
    setConfig({ welcome: 'flow', convexUrl: URL_, account: { id: 'a1' } } as unknown as ConfigState);
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(() => root!.render(createElement(FirstRun)));
    expect(host.querySelector('.fr-steps')?.getAttribute('aria-label')).toBe('Step 4 of 5');
    expect(host.querySelectorAll('.fr-steps i')).toHaveLength(5);
    act(() => host.querySelector<HTMLButtonElement>('.about')!.click());
    expect(host.querySelector('.fr-steps')?.getAttribute('aria-label')).toBe('Step 5 of 5');
    expect(host.querySelector('h1')?.textContent).toBe('Bring in your day');
    expect(host.textContent).not.toMatch(/Capy|API key/);
  });

  it('offers launch at login on Your day, off until you turn it on', async () => {
    sessionStorage.setItem('yoji.firstRun.inFlow', '1');
    setConfig({ welcome: 'flow', convexUrl: URL_, account: { id: 'a1' }, launchAtLogin: false } as unknown as ConfigState);
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(() => root!.render(createElement(FirstRun)));
    act(() => host.querySelector<HTMLButtonElement>('.about')!.click());
    const toggle = host.querySelector<HTMLButtonElement>('.fr-login [role="switch"]')!;
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(host.querySelector('.fr-login')?.textContent).toContain('Launch at login');
    await act(async () => toggle.click());
    expect(bridge.saveConfig).toHaveBeenCalledWith({ launchAtLogin: true });
  });

  it('comes back to Welcome and its two ways in after a relaunch on the sign-in step, never to a half-filled form', () => {
    setConfig({ welcome: 'flow', convexUrl: '' } as unknown as ConfigState);
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(() => root!.render(createElement(FirstRun)));
    expect(host.querySelector('.fr-steps')?.getAttribute('aria-label')).toBe('Step 1 of 5');
    expect([...host.querySelectorAll('.fr-actions button')].map((b) => b.textContent)).toEqual(['Get started', 'I already use yoji']);
  });

  it('confirms that yoji set the server up and signed in, then goes on to step 4, one step at a time', async () => {
    setConfig({ welcome: 'flow', convexUrl: URL_ } as unknown as ConfigState);
    bridge.checkServer.mockResolvedValueOnce({ ok: false, noYoji: true, error: 'no yoji' }).mockResolvedValueOnce({ ok: true, url: URL_, hasOwner: true });
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(() => root!.render(createElement(FirstRun)));
    expect(host.querySelector('.fr-steps')?.getAttribute('aria-label')).toBe('Step 1 of 5');
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'I already use yoji')!.click());
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Other ways to sign in')!.click());
    await act(async () => {
      const input = host.querySelector<HTMLInputElement>('.fr-form input.set-in')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, URL_);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => host.querySelector<HTMLFormElement>('form')!.requestSubmit());
    await act(async () => host.querySelector<HTMLButtonElement>('.setup-done')!.click());
    expect(host.querySelector('.fr-steps')?.getAttribute('aria-label')).toBe('Step 3 of 5');
    expect(host.querySelector('h1')?.textContent).toBe('yoji is set up');
    expect(host.textContent).toContain('yoji is running on quiet-otter-123.');
    expect(host.textContent).not.toContain('Back');
    await act(async () => host.querySelector<HTMLFormElement>('form')!.requestSubmit());
    expect(host.querySelector('.fr-steps')?.getAttribute('aria-label')).toBe('Step 4 of 5');
    expect(sessionStorage.getItem('yoji.firstRun.setUp')).toBeNull();
  });

  it('still confirms the setup when signing in reloaded the page, and after a relaunch says Welcome back instead', () => {
    setConfig({ welcome: 'flow', convexUrl: URL_, account: { id: 'a1' } } as unknown as ConfigState);
    sessionStorage.setItem('yoji.firstRun.setUp', '1');
    sessionStorage.setItem('yoji.firstRun.inFlow', '1');
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(() => root!.render(createElement(FirstRun)));
    expect(host.querySelector('.fr-steps')?.getAttribute('aria-label')).toBe('Step 3 of 5');
    expect(host.querySelector('h1')?.textContent).toBe('yoji is set up');
    act(() => root!.unmount());
    sessionStorage.clear();
    root = createRoot(host);
    act(() => root!.render(createElement(FirstRun)));
    expect(host.querySelector('.fr-steps')?.getAttribute('aria-label')).toBe('Step 1 of 5');
    expect(host.querySelector('h1')?.textContent).toBe('Welcome back');
  });
});
