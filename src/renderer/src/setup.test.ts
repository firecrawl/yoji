import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ConfigState } from '../../shared/bridge';

vi.mock('./icons', () => ({ Logo: () => null }));
vi.mock('./config', () => ({ setConfig: () => undefined, useConfig: () => null }));
vi.mock('./data', () => ({ connect: () => undefined }));
vi.mock('./platform', () => ({ bridge: {} }));

const { ServerForm, setupCopy, UNREADABLE_SESSION } = await import('./Setup');

const cfg = (patch: Partial<ConfigState>): ConfigState => ({
  convexUrl: 'https://example.convex.cloud',
  shortcut: 'Control+Space',
  launchAtLogin: true,
  notifications: true,
  inboxNotifications: true,
  pausedUntil: 0,
  theme: 'system',
  shortcutError: null,
  account: null,
  sessionUnreadable: false,
  secretsInFile: false,
  accounts: { active: null, list: [] },
  switchedAt: 0,
  updateReady: false,
  ...patch,
});

describe('setup screen copy', () => {
  it('asks a computer that was signed in to sign in again, and shows Convex errors as before', () => {
    expect(setupCopy(null).intro).toBe('Sign in to yoji on this computer again.');
    expect(setupCopy(cfg({}), 'Network down').error).toBe('Network down');
  });

  it('asks a Mac to sign in again when the Keychain refused its sign-in', () => {
    expect(setupCopy(cfg({ sessionUnreadable: true }))).toEqual({ intro: 'Sign in again.', error: UNREADABLE_SESSION });
  });

  it('shows no error to a Mac that is only signed out', () => {
    expect(setupCopy(cfg({}), 'Sign in to yoji. This needs your yoji account.').error).toBeNull();
    expect(setupCopy(cfg({ account: 'me@example.com' }), 'Sign in to yoji. This needs your yoji account.').error).toMatch(/^Sign in to yoji/);
  });

  it('offers only the yoji account sign-in, with a code: no access key, email or password', () => {
    const html = renderToStaticMarkup(createElement(ServerForm, { head: null, intro: '', initial: { url: '' }, submit: async () => null }));
    expect(html).toMatch(/Code/);
    expect(html).toMatch(/Pair a device/);
    expect(html).not.toMatch(/access key|YOJI_ACCESS_KEY|Email|Password|type="password"/i);
  });
});
