// The Mac's yoji sign-in across relaunches. Every case ends where it matters: whether the window opens on the app or on
// a Setup (sign-in) screen. A Mac from before yoji accounts that kept the shared access key deletes it on its first
// launch, so the only way in is a sign-in Devices can sign out.
import { getFunctionName } from 'convex/server';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfigState } from '../shared/bridge';
import { DECLINED, GONE, TIMED_OUT, type RequestState } from '../shared/claim';

let userData = '';
let resources = '';
let encryption = { available: true, fails: false, backend: 'gnome_libsecret' };
const platform = process.platform;
const runOn = (os: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value: os, configurable: true });

vi.mock('electron', () => ({
  app: { isPackaged: true, getPath: () => userData },
  safeStorage: {
    isEncryptionAvailable: () => encryption.available,
    getSelectedStorageBackend: () => encryption.backend,
    encryptString: (value: string) => {
      if (encryption.fails) throw new Error('Keychain denied');
      return Buffer.from(`sealed:${value}`);
    },
    decryptString: (buf: Buffer) => {
      const text = buf.toString();
      if (encryption.fails || !text.startsWith('sealed:')) throw new Error('Keychain denied');
      return text.slice('sealed:'.length);
    },
  },
}));

vi.mock('node:child_process', () => ({ execFileSync: () => 'Test Mac\n' }));

/** The deployment, as the main process's HTTP client sees it. */
const server = {
  hasOwner: true,
  calls: [] as { fn: string; args: Record<string, unknown>; auth: string | null }[],
  /** What auth:signIn does with a refresh token: rotate it, end the session (no tokens), or fail to arrive. */
  refresh: 'rotate' as 'rotate' | 'ended' | 'offline',
  /** Which yoji the deployment runs, for the first-run server check: today's, one from before account:status, none, or it can't be reached. */
  yoji: 'current' as 'current' | 'older' | 'none' | 'offline',
  /** The backend version account:status reports (shared/backend.ts), or undefined for one from before it reported one. */
  version: 1 as number | undefined,
  /** Whether a backend from before versions has account:setDetails, the newest function first run calls. */
  setDetails: true,
  /** What claim:request answers, one read each; the last one stays. */
  answers: ['waiting'] as RequestState[],
  n: 0,
  /** What pairing:start does: hand out a code, refuse with a reason, or (an older yoji) refuse the refresh token argument. */
  pairing: 'code' as 'code' | 'refused' | 'older',
};

let tokenExp = 0;
const jwt = (n: number) => `h.${Buffer.from(JSON.stringify({ exp: tokenExp, n })).toString('base64url')}.s`;

vi.mock('convex/browser', () => ({
  ConvexHttpClient: class {
    auth: string | null = null;
    setAuth(t: string) {
      this.auth = t;
    }
    async query(ref: never, args: Record<string, unknown>) {
      const fn = getFunctionName(ref);
      server.calls.push({ fn, args, auth: this.auth });
      if (server.yoji === 'offline') throw new Error('fetch failed');
      if (server.yoji === 'none' || (server.yoji === 'older' && fn === 'account:status')) throw new Error(`[Request ID: 1] Server Error\nCould not find public function for '${fn}'. Did you forget to run \`npx convex dev\`?`);
      if (fn === 'data:snapshot') throw new Error(SIGN_IN);
      if (fn === 'claim:request') return server.answers.length > 1 ? server.answers.shift() : server.answers[0];
      return { hasOwner: server.hasOwner, signedIn: false, claimNeedsCode: false, ...(server.version === undefined ? {} : { version: server.version }) };
    }
    async mutation(ref: never, args: Record<string, unknown>) {
      const fn = getFunctionName(ref);
      server.calls.push({ fn, args, auth: this.auth });
      if (fn === 'account:setDetails' && !server.setDetails) throw new Error(`[CONVEX M(${fn})] [Request ID: 3] Server Error\nCould not find public function for '${fn}'. Did you forget to run \`npx convex dev\`?`);
      if (fn === 'account:setDetails' && 'versionCheck' in args) throw new Error('[Request ID: 4] Server Error\nArgumentValidationError: Object contains extra field `versionCheck` that is not in the validator.');
      if (fn !== 'pairing:start') return null;
      if (server.pairing === 'refused') throw Object.assign(new Error('[CONVEX M(pairing:start)] Uncaught ConvexError'), { data: PAIR_REFUSED });
      if (server.pairing === 'older' && 'refreshToken' in args) throw new Error('[Request ID: 2] Server Error\nArgumentValidationError: Object contains extra field `refreshToken` that is not in the validator.');
      return { code: CODE, expiresAt: 1_700_000_600_000, by: 'session-1' };
    }
    async action(ref: never, args: Record<string, unknown>) {
      server.calls.push({ fn: getFunctionName(ref), args, auth: this.auth });
      if (getFunctionName(ref) === 'auth:signOut') return null;
      const params = args.params as { code?: string; request?: string } | undefined;
      if (params?.code === 'WRNG-CODE') throw Object.assign(new Error('[CONVEX A(auth:signIn)] Uncaught ConvexError'), { data: WRONG });
      if (params?.code === CLAIM && params.request !== REQUEST) throw Object.assign(new Error('[CONVEX A(auth:signIn)] Uncaught ConvexError'), { data: { kind: 'confirm', request: REQUEST, check: '4821', until: Date.now() + 180_000 } });
      if (params?.code === CLAIM && server.answers[0] !== 'approved') throw Object.assign(new Error('[CONVEX A(auth:signIn)] Uncaught ConvexError'), { data: DECLINED });
      if (args.refreshToken) {
        if (server.refresh === 'offline') throw new Error('fetch failed');
        if (server.refresh === 'ended') return { tokens: null };
      }
      server.n++;
      return { tokens: { token: jwt(server.n), refreshToken: `refresh-${server.n}` } };
    }
  },
}));

const SIGN_IN = 'Sign in to yoji. This needs your yoji account.';
const URL_ = 'https://example.convex.cloud';
const CODE = 'K7QM-4XRP';
/** A claim code minted to wait for the owner's yes, and the request secret the deployment answers it with. */
const CLAIM = 'brisk-otter-lantern';
const REQUEST = 'req-5f2c9a';
/** What every code sign-in says about the device, for setup and the other devices' notice. */
const FROM = { device: 'Test Mac', platform: 'darwin' };
const WRONG = 'That code didn’t work. Codes last 10 minutes and work once.';
const PAIR_REFUSED = 'yoji couldn’t confirm this device’s sign-in, so it can’t pair a new device. Sign out and sign in again, then try again.';
const keyFile = () => join(userData, 'access-key');
const settingsFile = () => join(userData, 'settings.json');
const sessionFile = () => join(userData, 'session.json');
const plainSession = () => join(userData, 'session');

/** Quits and reopens the app: fresh modules, settings and session loaded as index.ts does. */
async function relaunch(signed = true) {
  if (signed) writeFileSync(join(resources, 'keychain'), '');
  else rmSync(join(resources, 'keychain'), { force: true });
  vi.resetModules();
  const config = await import('./config');
  const session = await import('./session');
  const { needsSetup, showsChecklist, showsFirstRun } = await import('../shared/setupGate');
  const accounts = await import('./accounts');
  config.loadSettings();
  session.loadSession();
  accounts.loadAccounts();
  const changes = { n: 0 };
  session.onSessionChange(() => changes.n++);
  const state = (): ConfigState => ({ ...config.settings(), shortcutError: null, account: session.account(), sessionUnreadable: session.sessionUnreadable(), secretsInFile: config.secretsInFile(), accounts: accounts.accountsState(), switchedAt: 0, updateReady: false });
  /** Whether the main window would open on Setup, before anything has loaded and with no error from Convex. */
  const onSetup = (error: string | null = null) => needsSetup(state(), { ready: false, error });
  /** Whether the main window opens on the first-run flow, and whether Tasks shows the getting-started checklist. */
  const firstRun = () => showsFirstRun(state());
  const checklist = () => showsChecklist(state());
  return { config, session, accounts, state, onSetup, firstRun, checklist, changes };
}

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'yoji-session-'));
  resources = mkdtempSync(join(tmpdir(), 'yoji-resources-'));
  Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true });
  encryption = { available: true, fails: false, backend: 'gnome_libsecret' };
  runOn('darwin');
  Object.assign(server, { hasOwner: true, calls: [], refresh: 'rotate', yoji: 'current', version: 1, setDetails: true, answers: ['waiting'], n: 0, pairing: 'code' });
  tokenExp = Math.floor(Date.now() / 1000) + 3600;
  writeFileSync(settingsFile(), JSON.stringify({ convexUrl: URL_ }));
});

/** A sign-in this Mac made before, sealed in session.json. */
const signedInBefore = (email = 'owner@example.com', refresh = 'refresh-9') => writeFileSync(sessionFile(), JSON.stringify({ url: URL_, email, enc: Buffer.from(`sealed:${refresh}`).toString('base64') }));

afterEach(() => {
  runOn(platform);
  rmSync(userData, { recursive: true, force: true });
  rmSync(resources, { recursive: true, force: true });
});

describe('upgrading a Mac that kept the shared access key', () => {
  beforeEach(() => {
    writeFileSync(settingsFile(), JSON.stringify({ convexUrl: URL_, theme: 'dark', accessKeyEnc: Buffer.from('sealed:k-123').toString('base64') }));
    writeFileSync(keyFile(), 'k-123', { mode: 0o600 });
  });

  it('deletes the key on its first launch and opens on first run when it never signed in, sending nothing', async () => {
    const app = await relaunch();
    expect(existsSync(keyFile())).toBe(false);
    expect(JSON.parse(readFileSync(settingsFile(), 'utf8'))).not.toHaveProperty('accessKeyEnc');
    expect(JSON.stringify(app.state())).not.toContain('k-123');
    expect(app.state()).toMatchObject({ convexUrl: URL_, theme: 'dark', account: null, sessionUnreadable: false });
    expect(app.firstRun()).toBe(true);
    expect(app.onSetup(SIGN_IN)).toBe(true);
    expect(await app.session.authToken()).toBeNull();
    expect(server.calls).toEqual([]);
  });

  it('keeps a sign-in it already had and opens on the app, its key gone', async () => {
    signedInBefore();
    const app = await relaunch();
    expect(existsSync(keyFile())).toBe(false);
    expect(app.state().account).toBe('owner@example.com');
    expect(app.onSetup()).toBe(false);
    expect(await app.session.authToken()).toBe(jwt(1));
    expect(server.calls).toEqual([{ fn: 'auth:signIn', args: { refreshToken: 'refresh-9' }, auth: null }]);
    expect(app.changes.n).toBe(0);
  });

  it('deletes the key on an unsigned build and when the Keychain refuses, since the cleanup decrypts nothing', async () => {
    encryption.fails = true;
    const app = await relaunch(false);
    expect(existsSync(keyFile())).toBe(false);
    expect(readFileSync(settingsFile(), 'utf8')).not.toContain('accessKey');
    expect(app.onSetup(SIGN_IN)).toBe(true);
  });
});

describe('relaunching a signed-in Mac', () => {
  it('opens on the app signed in after signing in, with the refresh token sealed and never in the window config', async () => {
    let app = await relaunch();
    expect(await app.session.signIn({ code: ' K7QM-4XRP ' })).toBeNull();
    expect(app.changes.n).toBe(1);
    expect(server.calls.map((c) => c.fn)).toEqual(['account:status', 'auth:signIn', 'account:nameDevice']);
    expect(server.calls[1].args).toEqual({ provider: 'code', params: { code: CODE, ...FROM } });
    expect(server.calls[2].args).toEqual({ name: 'Test Mac' });

    app = await relaunch();
    expect(app.state().account).toBe('example');
    expect(JSON.parse(readFileSync(sessionFile(), 'utf8'))).toEqual({ url: URL_, email: '', enc: Buffer.from('sealed:refresh-1').toString('base64') });
    expect(existsSync(plainSession())).toBe(false);
    expect(JSON.stringify(app.state())).not.toContain('refresh-');
    expect(app.onSetup()).toBe(false);

    const token = await app.session.authToken();
    expect(token).toBe(jwt(2));
    expect(server.calls.at(-1)).toMatchObject({ fn: 'auth:signIn', args: { refreshToken: 'refresh-1' } });
    expect(await app.session.authToken()).toBe(token);
    expect(server.calls.filter((c) => c.args.refreshToken)).toHaveLength(1);
  });

  it('asks to sign in again when the Keychain refuses the sign-in on relaunch, and keeps it sealed for a later launch', async () => {
    await (await relaunch()).session.signIn({ code: CODE });
    const sealed = readFileSync(sessionFile(), 'utf8');
    encryption.available = false;
    let app = await relaunch();
    expect(app.state()).toMatchObject({ account: null, sessionUnreadable: true });
    expect(app.onSetup()).toBe(true);
    expect(app.firstRun()).toBe(false);
    expect(readFileSync(sessionFile(), 'utf8')).toBe(sealed);

    encryption.available = true;
    app = await relaunch();
    expect(app.state()).toMatchObject({ account: 'example', sessionUnreadable: false });
  });

  it('is cut off when Devices signs it out: the deployment ends the session and it lands on sign-in', async () => {
    await (await relaunch()).session.signIn({ code: CODE });
    server.refresh = 'ended';
    const app = await relaunch();
    expect(app.onSetup()).toBe(false);
    expect(await app.session.authToken()).toBeNull();
    expect(app.changes.n).toBe(1);
    expect(app.state().account).toBeNull();
    expect(existsSync(sessionFile())).toBe(false);
    expect(app.onSetup(SIGN_IN)).toBe(true);
  });

  it('keeps the session when a refresh can’t reach the deployment, and shares one refresh between callers', async () => {
    await (await relaunch()).session.signIn({ code: CODE });
    server.refresh = 'offline';
    let app = await relaunch();
    expect(await Promise.all([app.session.authToken(), app.session.authToken(true)])).toEqual([null, null]);
    expect(server.calls.filter((c) => c.args.refreshToken)).toHaveLength(1);
    expect(app.state().account).toBe('example');
    expect(app.changes.n).toBe(0);
    server.refresh = 'rotate';
    app = await relaunch();
    expect(await app.session.authToken()).toBe(jwt(2));
  });

  it('creates the owner account with the claim code it’s given', async () => {
    server.hasOwner = false;
    const app = await relaunch();
    expect(await app.session.signIn({ code: ' c-456 ' })).toBeNull();
    expect(server.calls[1].args).toEqual({ provider: 'code', params: { code: 'c-456', ...FROM } });
    expect(app.state().account).toBe('example');
  });

  it('signs out for good: the deployment ends the session and the Mac lands on sign-in', async () => {
    const app = await relaunch();
    await app.session.signIn({ code: CODE });
    await app.session.signOut();
    expect(server.calls.at(-1)).toMatchObject({ fn: 'auth:signOut', auth: jwt(1) });
    expect(app.state().account).toBeNull();
    expect(existsSync(sessionFile())).toBe(false);
    expect((await relaunch()).onSetup(SIGN_IN)).toBe(true);
  });
});

describe('a Mac signing in and out', () => {
  it('opens on the app while signed in, and on Setup once its sign-in ended', async () => {
    let app = await relaunch(false);
    await app.session.signIn({ code: CODE });
    expect(readFileSync(plainSession(), 'utf8')).toBe('refresh-1');
    app = await relaunch(false);
    expect(app.onSetup()).toBe(false);
    server.refresh = 'ended';
    await app.session.authToken();
    expect(app.state().account).toBeNull();
    expect(app.onSetup(SIGN_IN)).toBe(true);
  });

  it('asks to sign in again when the Keychain won’t give its sign-in back', async () => {
    writeFileSync(sessionFile(), JSON.stringify({ url: URL_, email: 'owner@example.com', enc: Buffer.from('sealed:refresh-9').toString('base64') }));
    encryption.fails = true;
    const app = await relaunch();
    expect(app.state()).toMatchObject({ sessionUnreadable: true, account: null });
    expect(app.onSetup()).toBe(true);
  });

  it('stays on first-run Setup with the error after a wrong code, and saves the URL only once signed in', async () => {
    writeFileSync(join(userData, 'settings.json'), JSON.stringify({}));
    let app = await relaunch(false);
    expect(app.onSetup()).toBe(true);
    expect(await app.session.signIn({ url: URL_, code: 'WRNG-CODE' })).toBe(WRONG);
    expect(app.state()).toMatchObject({ convexUrl: '', account: null });
    expect(app.changes.n).toBe(0);
    expect(app.onSetup()).toBe(true);
    expect(await app.session.signIn({ url: ' ' + URL_ + ' ', code: CODE })).toBeNull();
    expect(app.state()).toMatchObject({ convexUrl: URL_, account: 'example' });
    expect(app.onSetup()).toBe(false);
    app = await relaunch(false);
    expect(app.state()).toMatchObject({ convexUrl: URL_, account: 'example' });
    expect(app.onSetup()).toBe(false);
  });

  it('forgets a sign-in made against another deployment', async () => {
    writeFileSync(sessionFile(), JSON.stringify({ url: 'https://other.convex.cloud', email: 'owner@example.com', enc: Buffer.from('sealed:refresh-9').toString('base64') }));
    const app = await relaunch();
    expect(app.state()).toMatchObject({ account: null, sessionUnreadable: false });
  });
});

describe('pairing a new device from this Mac', () => {
  it('starts pairing from the main process with the access token and this session’s refresh token, and answers only the code', async () => {
    signedInBefore();
    const app = await relaunch();
    expect(await app.session.pairingCode()).toEqual({ code: CODE, expiresAt: 1_700_000_600_000 });
    expect(server.calls.map(({ fn, args, auth }) => ({ fn, args, auth }))).toEqual([
      { fn: 'auth:signIn', args: { refreshToken: 'refresh-9' }, auth: null },
      { fn: 'pairing:start', args: { refreshToken: 'refresh-1' }, auth: jwt(1) },
    ]);
  });

  it('says why when the deployment refuses, and asks an older yoji again without the refresh token', async () => {
    signedInBefore();
    const app = await relaunch();
    server.pairing = 'refused';
    expect(await app.session.pairingCode()).toBe(PAIR_REFUSED);
    server.pairing = 'older';
    server.calls = [];
    expect(await app.session.pairingCode()).toEqual({ code: CODE, expiresAt: 1_700_000_600_000 });
    expect(server.calls.map((c) => c.args)).toEqual([{ refreshToken: 'refresh-1' }, {}]);
  });

  it('asks nothing of the deployment while signed out', async () => {
    const app = await relaunch();
    expect(await app.session.pairingCode()).toBe('Sign in again.');
    expect(server.calls).toEqual([]);
  });
});

describe('a claim code that waits for the owner’s yes in the setup terminal', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const signIns = () => server.calls.filter((c) => c.fn === 'auth:signIn');

  it('waits, signs in once the owner says yes, and never hands the window the request or a token', async () => {
    server.hasOwner = false;
    server.answers = ['waiting', 'approved'];
    const app = await relaunch();
    const waiting = await app.session.signIn({ code: CLAIM, name: 'Ada Lovelace' });
    expect(waiting).toEqual({ wait: { check: '4821', until: expect.any(Number), device: 'Test Mac' } });
    expect(JSON.stringify(waiting)).not.toContain(REQUEST);
    expect(app.state().account).toBeNull();
    const done = app.session.finishSignIn();
    await vi.advanceTimersByTimeAsync(2000);
    expect(await done).toBeNull();
    expect(server.calls.filter((c) => c.fn === 'claim:request').map((c) => c.args)).toEqual([{ request: REQUEST }, { request: REQUEST }]);
    expect(signIns().map((c) => c.args)).toEqual([
      { provider: 'code', params: { code: CLAIM, name: 'Ada Lovelace', ...FROM } },
      { provider: 'code', params: { code: CLAIM, name: 'Ada Lovelace', request: REQUEST, ...FROM } },
    ]);
    expect(app.state().account).toBe('example');
    expect(app.changes.n).toBe(1);
    expect(JSON.stringify(app.state())).not.toMatch(/req-|refresh-/);
    expect((await relaunch()).onSetup()).toBe(false);
  });

  it('goes back to the form with the reason when the owner declines, nobody answers in time, or the code was replaced', async () => {
    const app = await relaunch();
    for (const [answer, why] of [['declined', DECLINED], ['expired', TIMED_OUT], ['gone', GONE]] as const) {
      server.answers = [answer];
      expect(await app.session.signIn({ url: URL_, code: CLAIM })).toMatchObject({ wait: { check: '4821' } });
      expect(await app.session.finishSignIn()).toBe(why);
      expect(app.state().account).toBeNull();
    }
    expect(signIns()).toHaveLength(3);
    expect(existsSync(sessionFile())).toBe(false);
    expect(app.changes.n).toBe(0);
  });

  it('stops waiting on Cancel, takes the request back, and signs nothing in', async () => {
    const app = await relaunch();
    await app.session.signIn({ code: CLAIM });
    const done = app.session.finishSignIn();
    await vi.advanceTimersByTimeAsync(2000);
    await app.session.cancelSignIn();
    expect(await done).toBe('');
    expect(server.calls.filter((c) => c.fn === 'claim:withdraw').map((c) => c.args)).toEqual([{ request: REQUEST }]);
    server.answers = ['approved'];
    await vi.advanceTimersByTimeAsync(4000);
    expect(signIns()).toHaveLength(1);
    expect(app.state().account).toBeNull();
    expect(await app.session.finishSignIn()).toMatch(/isn’t waiting any more/);
  });

  it('adds an account only once the owner says yes, leaving the active one as it was meanwhile', async () => {
    signedInBefore();
    server.answers = ['approved'];
    const app = await relaunch();
    expect(await app.accounts.addAccount({ url: HOME, code: CLAIM })).toMatchObject({ wait: { check: '4821', device: 'Test Mac' } });
    expect(app.state()).toMatchObject({ convexUrl: URL_, account: 'owner@example.com' });
    expect(app.state().accounts.list).toHaveLength(1);
    expect(await app.accounts.finishAddAccount()).toBeNull();
    expect(app.state()).toMatchObject({ convexUrl: HOME, account: 'home' });
    expect(app.state().accounts.list.map((a) => a.url)).toEqual([URL_, HOME]);
  });
});

describe('first run and the getting-started checklist', () => {
  /** settings.json as a Mac set up before first run existed leaves it: the owner's daily Mac, a Developer ID build that sealed the old access key. */
  const existing = {
    convexUrl: URL_,
    accessKeyEnc: Buffer.from('sealed:k-123').toString('base64'),
    shortcut: 'Control+Space',
    launchAtLogin: true,
    notifications: true,
    inboxNotifications: true,
    pausedUntil: 0,
    theme: 'dark',
    bounds: { x: 120, y: 80, width: 1440, height: 900 },
  };

  it('signs an existing install in through first run, then never shows first run or the checklist, on any launch or after any change', async () => {
    writeFileSync(join(userData, 'settings.json'), JSON.stringify(existing));
    let app = await relaunch();
    expect(app.state()).toMatchObject({ convexUrl: URL_, theme: 'dark', account: null });
    expect(app.state().welcome).toBeUndefined();
    expect([app.firstRun(), app.checklist(), app.onSetup(SIGN_IN)]).toEqual([true, false, true]);

    app.config.saveSettings({ theme: 'light', notifications: false });
    expect(await app.session.signIn({ code: CODE })).toBeNull();
    app = await relaunch();
    expect(JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8'))).not.toHaveProperty('welcome');
    expect([app.firstRun(), app.checklist(), app.onSetup()]).toEqual([false, false, false]);

    // The unsigned dev build's copy of the same install: its key in the key file, no Keychain.
    writeFileSync(join(userData, 'settings.json'), JSON.stringify({ ...existing, accessKeyEnc: undefined }));
    writeFileSync(keyFile(), 'k-123', { mode: 0o600 });
    rmSync(sessionFile());
    app = await relaunch(false);
    expect(existsSync(keyFile())).toBe(false);
    expect([app.firstRun(), app.checklist(), app.onSetup(SIGN_IN)]).toEqual([true, false, true]);
  });

  it('takes a Mac whose Keychain refused its old key through first run to sign in, not the bare sign-in screen', async () => {
    writeFileSync(join(userData, 'settings.json'), JSON.stringify(existing));
    encryption.fails = true;
    const app = await relaunch();
    expect(JSON.parse(readFileSync(settingsFile(), 'utf8'))).not.toHaveProperty('accessKeyEnc');
    expect([app.firstRun(), app.checklist(), app.onSetup(SIGN_IN)]).toEqual([true, false, true]);
  });

  it('takes a computer whose sign-in the server ended, and a reinstall that kept its server, back through first run', async () => {
    writeFileSync(join(userData, 'settings.json'), JSON.stringify({ convexUrl: URL_, welcome: 'done' }));
    let app = await relaunch(false);
    expect([app.firstRun(), app.checklist()]).toEqual([true, false]);
    signedInBefore();
    app = await relaunch();
    expect([app.firstRun(), app.onSetup()]).toEqual([false, false]);
    server.refresh = 'ended';
    expect(await app.session.authToken()).toBeNull();
    expect(app.state().account).toBeNull();
    expect(app.firstRun()).toBe(true);
  });

  it('takes a fresh Mac through first run, keeps it there once signed in, then shows the checklist until it is done', async () => {
    rmSync(join(userData, 'settings.json'));
    let app = await relaunch(false);
    expect(app.firstRun()).toBe(true);

    app.config.saveSettings({ welcome: 'flow' });
    server.hasOwner = false;
    expect(await app.session.checkServer(` ${URL_}/ `)).toEqual({ ok: true, url: URL_, hasOwner: false, claimNeedsCode: false, outdated: false });
    expect(await app.session.signIn({ url: URL_, code: 'c-setup', name: ' Ada Lovelace ' })).toBeNull();
    expect(server.calls.find((c) => c.fn === 'auth:signIn')?.args).toEqual({ provider: 'code', params: { code: 'c-setup', name: 'Ada Lovelace', ...FROM } });
    expect(server.calls.at(-1)).toMatchObject({ fn: 'prefs:set', args: { name: 'profileName', value: 'Ada Lovelace' }, auth: jwt(1) });
    expect(app.state()).toMatchObject({ convexUrl: URL_, account: 'example' });

    app = await relaunch(false);
    expect([app.firstRun(), app.checklist(), app.onSetup()]).toEqual([true, false, false]);
    app.config.saveSettings({ welcome: 'checklist' });
    app = await relaunch(false);
    expect([app.firstRun(), app.checklist(), app.onSetup()]).toEqual([false, true, false]);
    app.config.saveSettings({ welcome: 'done' });
    app = await relaunch(false);
    expect([app.firstRun(), app.checklist(), app.onSetup()]).toEqual([false, false, false]);
  });

  it('signs in on a server that has an owner without sending a name, and stays put after a wrong code', async () => {
    writeFileSync(join(userData, 'settings.json'), JSON.stringify({ welcome: 'flow' }));
    const app = await relaunch(false);
    expect(await app.session.signIn({ url: URL_, code: 'WRNG-CODE', name: 'Ada' })).toBe(WRONG);
    expect(app.state()).toMatchObject({ convexUrl: '', account: null });
    expect(app.firstRun()).toBe(true);
    expect(await app.session.signIn({ url: URL_, code: CODE, name: 'Ada' })).toBeNull();
    expect(server.calls.filter((c) => c.fn === 'auth:signIn').at(-1)?.args).toEqual({ provider: 'code', params: { code: CODE, ...FROM } });
    expect(server.calls.some((c) => c.fn === 'prefs:set')).toBe(false);
    expect(app.firstRun()).toBe(true);
  });

  it('tells apart an unreachable server, a Convex deployment without yoji and an older yoji', async () => {
    const { checkServer } = (await relaunch()).session;
    expect(await checkServer('yourdeployment')).toMatchObject({ ok: false, error: expect.stringMatching(/full URL/) });
    expect(await checkServer(' Happy-Otter-123 ')).toEqual({ ok: true, url: 'https://happy-otter-123.convex.cloud', hasOwner: true, claimNeedsCode: false, outdated: false });
    expect(await checkServer('https://quiet-otter-512.convex.site')).toMatchObject({ ok: false, error: expect.stringMatching(/ends in \.convex\.cloud/) });
    expect(await checkServer('ftp://example.com')).toMatchObject({ ok: false, error: expect.stringMatching(/full URL/) });
    server.yoji = 'offline';
    expect(await checkServer(URL_)).toEqual({ ok: false, error: 'Couldn’t reach example.convex.cloud. Check the URL and your connection, then try again.' });
    server.yoji = 'none';
    expect(await checkServer(URL_)).toEqual({ ok: false, error: 'That’s a Convex deployment, but yoji isn’t on it yet.', noYoji: true });
    server.yoji = 'older';
    expect(await checkServer(URL_)).toMatchObject({ ok: false, error: expect.stringMatching(/older yoji/) });
    server.yoji = 'current';
    expect(await checkServer(URL_)).toEqual({ ok: true, url: URL_, hasOwner: true, claimNeedsCode: false, outdated: false });
    expect(server.calls.every((c) => c.auth === null)).toBe(true);
  });

  it('tells a backend older than this app by its version, or by the newest first-run function on one from before versions, writing nothing', async () => {
    const { checkServer } = (await relaunch()).session;
    server.version = 0;
    expect(await checkServer(URL_)).toMatchObject({ ok: true, outdated: true });
    server.version = undefined;
    server.setDetails = false;
    expect(await checkServer(URL_)).toMatchObject({ ok: true, outdated: true });
    server.setDetails = true;
    expect(await checkServer(URL_)).toMatchObject({ ok: true, outdated: false });
    const probes = server.calls.filter((c) => c.fn === 'account:setDetails');
    expect(probes).toHaveLength(2);
    expect(probes.every((c) => JSON.stringify(c.args) === '{"versionCheck":true}' && c.auth === null)).toBe(true);
    server.version = 1;
    server.calls = [];
    expect(await checkServer(URL_)).toMatchObject({ ok: true, outdated: false });
    expect(server.calls.map((c) => c.fn)).toEqual(['account:status']);
  });

  it('asks for https before it talks to a backend on another computer', async () => {
    const app = await relaunch();
    const https = 'Use https:// for a backend on another computer. Only a backend on this computer can use http://.';
    expect(await app.session.checkServer('http://my-server:3210')).toEqual({ ok: false, error: https });
    expect(await app.session.signIn({ url: 'http://192.168.1.20:3210', code: CODE })).toBe(https);
    expect(await app.accounts.addAccount({ url: 'http://yoji.example.com', code: CODE })).toBe(https);
    expect(server.calls).toEqual([]);
    expect(await app.session.checkServer('http://127.0.0.1:3210')).toMatchObject({ ok: true, url: 'http://127.0.0.1:3210' });
  });
});

const HOME = 'https://home.convex.cloud';
const accountsFile = () => JSON.parse(readFileSync(join(userData, 'accounts.json'), 'utf8')) as { active: string; list: { id: string; url: string; email: string | null }[]; partitions: Record<string, string>; parked: Record<string, string> };
const sealedJson = (v: unknown) => Buffer.from('sealed:' + JSON.stringify(v)).toString('base64');

describe('accounts on this Mac', () => {
  beforeEach(() => signedInBefore());

  it('turns a Mac from before accounts into its one account, on the session it already had, and stays off Setup', async () => {
    let app = await relaunch();
    const [only] = app.state().accounts.list;
    expect(only).toMatchObject({ url: URL_, email: 'owner@example.com' });
    expect(only).not.toHaveProperty('keyed');
    expect(app.state().accounts.active).toBe(only.id);
    expect(app.accounts.activePartition()).toBe('');
    expect(app.onSetup()).toBe(false);
    app = await relaunch();
    expect(app.state().accounts.list.map((a) => a.id)).toEqual([only.id]);
    expect(server.calls).toEqual([]);
  });

  it('adds a second account with a code and parks the first one’s sign-in sealed', async () => {
    let app = await relaunch();
    const first = app.state().accounts.active!;
    expect(await app.accounts.addAccount({ url: HOME + '/', code: CODE })).toBeNull();
    expect(server.calls.find((c) => c.fn === 'auth:signIn')?.args).toEqual({ provider: 'code', params: { code: CODE, ...FROM } });
    const stored = accountsFile();
    const second = stored.active;
    expect(second).not.toBe(first);
    expect(stored.partitions).toEqual({ [first]: '', [second]: `persist:acct-${second}` });
    expect(stored.parked[first]).toBe(sealedJson({ refresh: 'refresh-9', email: 'owner@example.com' }));
    expect(JSON.stringify(app.state())).not.toContain('refresh-');

    app = await relaunch();
    expect(app.state()).toMatchObject({ convexUrl: HOME, account: 'home' });
    expect(app.accounts.activePartition()).toBe(`persist:acct-${second}`);
    expect(app.onSetup()).toBe(false);
  });

  it('switches back and forth, each account getting its own sign-in back', async () => {
    let app = await relaunch();
    const first = app.state().accounts.active!;
    await app.accounts.addAccount({ url: HOME, code: CODE });
    const second = app.state().accounts.active!;
    expect(app.accounts.switchAccount(first)).toBe(true);
    expect(app.state()).toMatchObject({ convexUrl: URL_, account: 'owner@example.com' });
    expect(app.accounts.activePartition()).toBe('');

    app = await relaunch();
    expect(app.state().accounts.active).toBe(first);
    expect(app.onSetup()).toBe(false);
    expect(app.accounts.switchAccount(second)).toBe(true);
    expect(app.state()).toMatchObject({ convexUrl: HOME, account: 'home' });
    expect(await app.session.authToken()).toBe(jwt(2));
    expect(server.calls.at(-1)).toMatchObject({ fn: 'auth:signIn', args: { refreshToken: 'refresh-1' } });
    expect(app.accounts.switchAccount(second)).toBe(false);
  });

  it('opens a new Convex URL from Settings as an account of its own, on its own storage, keeping the one left', async () => {
    const app = await relaunch();
    const first = app.state().accounts.active!;
    app.accounts.connectTo(HOME + '/');
    const second = app.state().accounts.active!;
    expect(second).not.toBe(first);
    expect(app.state()).toMatchObject({ convexUrl: HOME, account: null });
    expect(app.accounts.activePartition()).toBe(`persist:acct-${second}`);
    expect(app.state().accounts.list.map((a) => a.url)).toEqual([URL_, HOME]);
    app.accounts.connectTo(URL_);
    expect(app.state()).toMatchObject({ convexUrl: URL_, account: 'owner@example.com' });
    expect(app.accounts.activePartition()).toBe('');
  });

  it('adds an account only with a code that works, and signs a known deployment in again without a second entry', async () => {
    const app = await relaunch();
    expect(await app.accounts.addAccount({ url: HOME, code: 'WRNG-CODE' })).toBe(WRONG);
    expect(app.state()).toMatchObject({ convexUrl: URL_, account: 'owner@example.com' });
    expect(app.state().accounts.list).toHaveLength(1);
    expect(await app.accounts.addAccount({ url: URL_, code: CODE })).toBeNull();
    expect(app.state().accounts.list).toHaveLength(1);
    expect(app.state()).toMatchObject({ convexUrl: URL_, account: 'example' });
  });

  it('signs out of a parked account on its deployment and forgets it here', async () => {
    const app = await relaunch();
    const first = app.state().accounts.active!;
    await app.accounts.addAccount({ url: HOME, code: CODE });
    const second = app.state().accounts.active!;
    app.accounts.switchAccount(first);
    server.calls = [];
    expect(await app.accounts.signOutAccount(second)).toEqual({ partition: `persist:acct-${second}`, switched: false });
    expect(server.calls.map((c) => [c.fn, c.auth])).toEqual([['auth:signIn', null], ['auth:signOut', jwt(2)]]);
    expect(accountsFile()).toMatchObject({ active: first, parked: {} });
    expect(app.state().accounts.list.map((a) => a.id)).toEqual([first]);
    expect(app.state()).toMatchObject({ convexUrl: URL_, account: 'owner@example.com' });
  });

  it('signing out of the active account moves to the next one, and the last one leaves the Mac on Setup', async () => {
    let app = await relaunch();
    const first = app.state().accounts.active!;
    await app.accounts.addAccount({ url: HOME, code: CODE });
    expect(await app.accounts.signOutAccount(app.state().accounts.active!)).toMatchObject({ switched: true });
    expect(app.state()).toMatchObject({ convexUrl: URL_, account: 'owner@example.com', accounts: { active: first } });
    expect(server.calls.some((c) => c.fn === 'auth:signOut')).toBe(true);
    app = await relaunch();
    expect(app.onSetup()).toBe(false);
    expect(await app.accounts.signOutAccount(first)).toMatchObject({ partition: '', switched: true });
    expect(app.state()).toMatchObject({ convexUrl: '', account: null, accounts: { active: null, list: [] } });
    app = await relaunch();
    expect(app.onSetup()).toBe(true);
  });

  it('asks only for the parked account the Keychain won’t give back, and keeps the others', async () => {
    const app = await relaunch();
    const first = app.state().accounts.active!;
    await app.accounts.addAccount({ url: HOME, code: CODE });
    encryption.fails = true;
    expect(app.accounts.switchAccount(first)).toBe(true);
    expect(app.state()).toMatchObject({ convexUrl: URL_, account: null });
    expect(app.onSetup(SIGN_IN)).toBe(true);
    expect(app.state().accounts.list).toHaveLength(2);
  });

  it('deletes the access key parked accounts kept from before, on the first launch', async () => {
    const THIRD = 'https://third.convex.cloud';
    rmSync(sessionFile());
    const entry = (id: string, url: string, email: string | null, keyed: boolean) => ({ id, url, email, name: '', title: '', keyed, lastUsedAt: 0 });
    writeFileSync(join(userData, 'accounts.json'), JSON.stringify({
      active: 'a1',
      list: [entry('a1', URL_, null, true), entry('a2', HOME, 'mara@example.com', true), entry('a3', THIRD, null, true)],
      partitions: { a1: '', a2: 'persist:acct-a2', a3: 'persist:acct-a3' },
      parked: { a2: sealedJson({ key: 'home-key', refresh: 'refresh-7', email: 'mara@example.com' }) },
    }));
    mkdirSync(join(userData, 'accounts'), { recursive: true });
    writeFileSync(join(userData, 'accounts', 'a3.secret'), JSON.stringify({ key: 'third-key', refresh: '', email: null }));
    const app = await relaunch();
    const raw = readFileSync(join(userData, 'accounts.json'), 'utf8');
    expect(raw).not.toMatch(/keyed/);
    expect(accountsFile().parked).toEqual({ a2: sealedJson({ refresh: 'refresh-7', email: 'mara@example.com' }) });
    expect(existsSync(join(userData, 'accounts', 'a3.secret'))).toBe(false);
    expect(app.state().accounts.list.map((a) => a.id)).toEqual(['a1', 'a2', 'a3']);
    expect(server.calls).toEqual([]);

    expect(app.accounts.switchAccount('a2')).toBe(true);
    expect(app.state()).toMatchObject({ convexUrl: HOME, account: 'mara@example.com' });
    expect(await app.session.authToken()).toBe(jwt(1));
    expect(server.calls.at(-1)).toMatchObject({ fn: 'auth:signIn', args: { refreshToken: 'refresh-7' } });
    expect(app.accounts.switchAccount('a3')).toBe(true);
    expect(app.state()).toMatchObject({ convexUrl: THIRD, account: null });
    expect(app.onSetup(SIGN_IN)).toBe(true);
  });
});

describe('sign-ins on Windows and Linux', () => {
  const secretFiles = () => (existsSync(join(userData, 'accounts')) ? readdirSync(join(userData, 'accounts')) : []);

  const saveLocalState = () => writeFileSync(join(userData, 'Local State'), JSON.stringify({ os_crypt: { encrypted_key: 'RFBBUEk=' } }));

  it('keeps a Windows sign-in sealed with DPAPI across a restart, and drops the plain file once Local State holds the key', async () => {
    runOn('win32');
    await (await relaunch(false)).session.signIn({ code: CODE });
    expect(JSON.parse(readFileSync(sessionFile(), 'utf8')).enc).toBe(Buffer.from('sealed:refresh-1').toString('base64'));
    expect(readFileSync(plainSession(), 'utf8')).toBe('refresh-1');
    saveLocalState();
    const app = await relaunch(false);
    expect(app.state()).toMatchObject({ account: 'example', sessionUnreadable: false, secretsInFile: false });
    expect(existsSync(plainSession())).toBe(false);
    expect(app.onSetup()).toBe(false);
  });

  it('stays signed in on Windows when yoji was killed before Local State saved the key', async () => {
    runOn('win32');
    await (await relaunch(false)).session.signIn({ code: CODE });
    const saved = JSON.parse(readFileSync(sessionFile(), 'utf8'));
    writeFileSync(sessionFile(), JSON.stringify({ ...saved, enc: Buffer.from('lost-key').toString('base64') }));
    const app = await relaunch(false);
    expect(app.state()).toMatchObject({ account: 'example', sessionUnreadable: false });
    expect(JSON.parse(readFileSync(sessionFile(), 'utf8')).enc).toBe(Buffer.from('sealed:refresh-1').toString('base64'));
  });

  it('keeps the sign-in through an upgrade or a reinstall that kept app data, on Windows, Mac and Linux, and never opens first run again', async () => {
    for (const os of ['win32', 'darwin', 'linux'] as const) {
      runOn(os);
      rmSync(sessionFile(), { force: true });
      rmSync(plainSession(), { force: true });
      const first = await relaunch(os === 'darwin');
      expect(await first.session.signIn({ url: URL_, code: CODE })).toBeNull();
      first.config.saveSettings({ welcome: 'checklist' });
      if (os === 'win32') saveLocalState();
      const after = await relaunch(os === 'darwin');
      expect({ os, ...after.state() }).toMatchObject({ os, convexUrl: URL_, account: 'example', sessionUnreadable: false });
      expect({ os, firstRun: after.firstRun(), setup: after.onSetup() }).toEqual({ os, firstRun: false, setup: false });
    }
  });

  it('writes settings and the sign-in whole, so an installer killing yoji mid-write leaves the last good copy', async () => {
    const app = await relaunch();
    await app.session.signIn({ url: URL_, code: CODE });
    app.config.saveSettings({ welcome: 'checklist' });
    expect(readdirSync(userData).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    writeFileSync(`${sessionFile()}.999.tmp`, '{"url":"htt');
    writeFileSync(`${settingsFile()}.999.tmp`, '');
    const again = await relaunch();
    expect(again.state()).toMatchObject({ convexUrl: URL_, account: 'example', welcome: 'checklist' });
    expect(again.firstRun()).toBe(false);
  });

  it('keeps a parked account’s file on Windows until Local State holds the key and a launch reads the sealed copy', async () => {
    runOn('win32');
    const app = await relaunch(false);
    const first = app.state().accounts.active!;
    await app.accounts.addAccount({ url: HOME, code: CODE });
    expect(accountsFile().parked[first]).toBeTruthy();
    expect(secretFiles()).toEqual([`${first}.secret`]);
    saveLocalState();
    await relaunch(false);
    expect(secretFiles()).toEqual([]);
    expect(Buffer.from(accountsFile().parked[first], 'base64').toString()).toBe('sealed:' + JSON.stringify({ refresh: '', email: null }));
  });

  it('seals a sign-in and parked accounts left in plain files on the first launch with a keyring', async () => {
    runOn('linux');
    encryption.backend = 'basic_text';
    let app = await relaunch(false);
    expect(app.state().secretsInFile).toBe(true);
    await app.accounts.addAccount({ url: HOME, code: CODE });
    const [first] = app.state().accounts.list;
    expect(readFileSync(plainSession(), 'utf8')).toBe('refresh-1');
    if (platform !== 'win32') expect(statSync(plainSession()).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(sessionFile(), 'utf8')).enc).toBeUndefined();
    expect(secretFiles()).toEqual([`${first.id}.secret`]);
    expect(accountsFile().parked).toEqual({});

    encryption.backend = 'kwallet6';
    app = await relaunch(false);
    expect(app.state()).toMatchObject({ account: 'home', secretsInFile: false });
    expect(JSON.parse(readFileSync(sessionFile(), 'utf8')).enc).toBe(Buffer.from('sealed:refresh-1').toString('base64'));
    expect(existsSync(plainSession())).toBe(false);
    expect(secretFiles()).toEqual([]);
    expect(Buffer.from(accountsFile().parked[first.id], 'base64').toString()).toBe('sealed:' + JSON.stringify({ refresh: '', email: null }));

    app = await relaunch(false);
    expect(app.state().account).toBe('home');
    expect(app.accounts.switchAccount(first.id)).toBe(true);
    expect(app.state()).toMatchObject({ convexUrl: URL_, account: null });
  });

  it('keeps sign-ins in 0600 files across a restart on Linux with no keyring', async () => {
    runOn('linux');
    encryption.backend = 'basic_text';
    await (await relaunch(false)).session.signIn({ code: CODE });
    const app = await relaunch(false);
    expect(app.state()).toMatchObject({ account: 'example', secretsInFile: true });
    expect(readFileSync(plainSession(), 'utf8')).toBe('refresh-1');
  });
});

