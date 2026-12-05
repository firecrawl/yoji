import { describe, expect, it } from 'vitest';
import type { ConfigState } from './bridge';
import { needsSetup, showsFirstRun } from './setupGate';

const URL_ = 'https://quiet-heron-512.ca-central-1.convex.cloud';
const cfg = (patch: Partial<ConfigState>): ConfigState => ({ convexUrl: '', account: null, sessionUnreadable: false, ...patch }) as ConfigState;

describe('showsFirstRun', () => {
  it('opens first run on any computer that is not signed in, even one that kept a server from an earlier install', () => {
    expect(showsFirstRun(cfg({}))).toBe(true);
    expect(showsFirstRun(cfg({ convexUrl: URL_ }))).toBe(true);
    expect(showsFirstRun(cfg({ convexUrl: URL_, welcome: 'done' }))).toBe(true);
    expect(showsFirstRun(cfg({ convexUrl: URL_, welcome: 'checklist' }))).toBe(true);
  });

  it('leaves a signed-in computer in the app, and one whose Keychain kept its sign-in on the sign-in-again screen', () => {
    expect(showsFirstRun(cfg({ convexUrl: URL_, account: 'owner@example.com' }))).toBe(false);
    expect(showsFirstRun(cfg({ convexUrl: URL_, account: 'owner@example.com', welcome: 'done' }))).toBe(false);
    const unreadable = cfg({ convexUrl: URL_, sessionUnreadable: true });
    expect([showsFirstRun(unreadable), needsSetup(unreadable, { ready: false, error: null })]).toEqual([false, true]);
  });

  it('stays on first run until it is finished, signed in or not', () => {
    expect(showsFirstRun(cfg({ convexUrl: URL_, account: 'owner@example.com', welcome: 'flow' }))).toBe(true);
  });
});
