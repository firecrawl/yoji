import { EventEmitter } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectAnswer, ConnectStep } from '../shared/bridge';

const TOKEN = 'eyJhbGciOiJSUzI1NiJ9.device-token-for-tests';
const KEY = 'dev:happy-capybara-123|eyJ2MiI6ImZpY3Rpb25hbCJ9';
const URL_ = 'https://happy-capybara-123.convex.cloud';

const forks: { args: string[]; env: Record<string, string>; cwd: string; child: EventEmitter & { kill: () => void } }[] = [];
let login = { code: 0, said: 'Visit https://auth.convex.dev/device?user_code=GLTX-LJKT to finish logging in.\nYou should see the following code which expires in 299 seconds: GLTX-LJKT\n', out: `${TOKEN}\n` };
let hold = false;
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd() },
  utilityProcess: {
    fork: (_path: string, args: string[], opts: { env: Record<string, string>; cwd: string }) => {
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn(() => setTimeout(() => child.emit('exit', 1), 0)) });
      forks.push({ args, env: opts.env, cwd: opts.cwd, child });
      setTimeout(() => {
        child.stderr.emit('data', Buffer.from(login.said));
        if (hold) return;
        child.stdout.emit('data', Buffer.from(login.out));
        child.emit('exit', login.code);
      }, 0);
      return child;
    },
  },
}));
const checkServer = vi.fn(async (_url: string) => ({ ok: false, error: 'no yoji', noYoji: true }) as { ok: boolean; hasOwner?: boolean; error?: string; noYoji?: boolean });
vi.mock('./session', () => ({ checkServer: (url: string) => checkServer(url), signIn: vi.fn() }));
vi.mock('node:fs', async (real) => {
  const fs = await real<typeof import('node:fs')>();
  return { ...fs, existsSync: (p: string) => (String(p).endsWith('package.json') ? true : fs.existsSync(p)) };
});

const { connectConvex, cancelConnect, answerConnect, loginPrompt, LOGIN_ARGS } = await import('./convexConnect');

type Route = { status?: number; body: unknown };
let routes: Record<string, Route> = {};
let calls: { path: string; method: string; auth: string; body: unknown }[] = [];
let offline = false;
beforeEach(() => {
  forks.length = 0;
  calls = [];
  offline = false;
  hold = false;
  login = { ...login, code: 0, out: `${TOKEN}\n` };
  checkServer.mockClear();
  routes = {
    'POST /api/check_opt_ins': { body: { optInsToAccept: [] } },
    'GET /api/teams': { body: [{ id: 7, slug: 'fictional-team', name: 'Fictional Team' }] },
    'GET /v1/teams/7/projects?q=yoji': { body: { items: [] } },
    'POST /v1/teams/7/create_project': { body: { id: 1, projectId: 1, slug: 'yoji', deploymentName: 'happy-capybara-123', deploymentUrl: URL_ } },
    'POST /v1/deployments/happy-capybara-123/create_deploy_key': { body: { deployKey: KEY } },
    'POST /api/deployment/url_for_key': { body: URL_ },
  };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const u = new URL(String(url));
    if (u.host === 'auth.example') {
      if (offline) throw new TypeError('fetch failed');
      return new Response('{}');
    }
    const method = init.method ?? 'GET';
    const path = u.pathname + u.search;
    calls.push({ path, method, auth: String((init.headers as Record<string, string> | undefined)?.Authorization ?? ''), body: init.body ? JSON.parse(String(init.body)) : undefined });
    const r = routes[`${method} ${path}`];
    if (!r) return new Response('not found', { status: 404 });
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  });
});

const HOSTS = { api: 'https://api.example', auth: 'https://auth.example' };
const run = (answers: ConnectAnswer[] = []) => {
  const steps: ConnectStep[] = [];
  const opened: string[] = [];
  const done = connectConvex(
    (s) => {
      steps.push(s);
      if (s.phase === 'terms' || s.phase === 'team') {
        const a = answers.shift();
        setTimeout(() => (a ? answerConnect(a) : cancelConnect()), 0);
      }
    },
    (u) => opened.push(u),
    HOSTS,
  );
  return { done, steps, opened };
};

describe('reading the CLI login', () => {
  it('relies only on what the Convex CLI this build carries still does', () => {
    const cli = readFileSync(join(import.meta.dirname, '../../node_modules/convex/dist/cli.bundle.cjs'), 'utf8');
    expect(cli).toContain('"--dump-access-token"');
    expect(cli).toContain('"--device-name <name>"');
    expect(cli).toContain('to finish logging in.');
    expect(cli).toMatch(/You should see the following code which expires in \$\{/);
    expect(cli).toMatch(/function rootDirectory\(\) \{\s+return import_path\d+\.default\.join\(import_os\d+\.default\.homedir\(\)/);
  });

  it('asks for a login that prints its token and saves nothing, and reads the page and code Convex shows', () => {
    expect(LOGIN_ARGS('yoji on Mac')).toEqual(['login', '--no-open', '--force', '--login-flow', 'poll', '--dump-access-token', '--device-name', 'yoji on Mac']);
    expect(loginPrompt(login.said)).toEqual({ url: 'https://auth.convex.dev/device?user_code=GLTX-LJKT', code: 'GLTX-LJKT' });
    expect(loginPrompt('Visit https://auth.convex.dev/device?user_code=X to finish logging in.')).toBeNull();
  });
});

describe('Connect with Convex', () => {
  it('logs in from an empty HOME of its own, makes the yoji project and a short-lived key, and leaves nothing behind', async () => {
    const { done, steps, opened } = run();
    const r = await done;
    expect(r).toEqual({ url: URL_, key: KEY });
    expect(opened).toEqual(['https://auth.convex.dev/device?user_code=GLTX-LJKT']);
    expect(steps).toEqual([{ phase: 'browser', url: opened[0], code: 'GLTX-LJKT' }, { phase: 'project', team: 'Fictional Team' }]);
    const { env, cwd } = forks[0];
    expect(env.HOME).toBe(cwd);
    expect(env.USERPROFILE).toBe(cwd);
    expect(Object.keys(env).some((k) => k.startsWith('CONVEX_'))).toBe(false);
    expect(existsSync(cwd)).toBe(false);
    expect(calls.filter((c) => !c.path.includes('url_for_key')).every((c) => c.auth === `Bearer ${TOKEN}`)).toBe(true);
    expect(calls.find((c) => c.path.endsWith('create_project'))!.body).toEqual({ projectName: 'yoji', deploymentType: 'dev' });
    const key = calls.find((c) => c.path.endsWith('create_deploy_key'))!.body as { name: string; expiresAt: number };
    expect(key.name).toBe('yoji setup');
    expect(key.expiresAt - Date.now()).toBeGreaterThan(55 * 60_000);
    expect(key.expiresAt - Date.now()).toBeLessThanOrEqual(60 * 60_000);
  });

  it('asks for Convex’s terms when the account hasn’t accepted them, and stops when they are turned down', async () => {
    routes['POST /api/check_opt_ins'] = { body: { optInsToAccept: [{ optIn: { tos: 'v3' }, message: 'Do you agree to the Convex Terms of Service?' }] } };
    routes['POST /api/accept_opt_ins'] = { body: null };
    const ok = run([{ accept: true }]);
    expect(await ok.done).toMatchObject({ url: URL_ });
    expect(ok.steps[1]).toEqual({ phase: 'terms', terms: ['Do you agree to the Convex Terms of Service?'] });
    expect(calls.find((c) => c.path === '/api/accept_opt_ins')!.body).toEqual({ optInsAccepted: [{ tos: 'v3' }] });
    calls = [];
    expect(await run([{ accept: false }]).done).toEqual({ cancelled: true });
    expect(calls.some((c) => c.path.includes('create_project'))).toBe(false);
  });

  it('asks which team when there are several, and uses the one picked', async () => {
    routes['GET /api/teams'] = { body: [{ id: 7, slug: 'fictional-team', name: 'Fictional Team' }, { id: 9, slug: 'side-team', name: 'Side Team' }] };
    routes['GET /v1/teams/9/projects?q=yoji'] = { body: { items: [] } };
    routes['POST /v1/teams/9/create_project'] = routes['POST /v1/teams/7/create_project'];
    const { done, steps } = run([{ team: 'side-team' }]);
    expect(await done).toMatchObject({ url: URL_, key: KEY });
    expect(steps[1]).toEqual({ phase: 'team', teams: [{ slug: 'fictional-team', name: 'Fictional Team' }, { slug: 'side-team', name: 'Side Team' }] });
    expect(calls.some((c) => c.path === '/v1/teams/9/create_project')).toBe(true);
    expect(calls.some((c) => c.path.startsWith('/v1/teams/7/'))).toBe(false);
  });

  it('reuses a yoji project from an earlier try, and keeps its key when that yoji already has its owner, so the window signs in as the owner', async () => {
    routes['GET /v1/teams/7/projects?q=yoji'] = { body: { items: [{ name: 'yoji old', devDeploymentName: 'quiet-fox-9' }, { name: 'yoji', devDeploymentName: 'happy-capybara-123' }] } };
    expect(await run().done).toEqual({ url: URL_, key: KEY });
    expect(calls.some((c) => c.path.endsWith('create_project'))).toBe(false);
    checkServer.mockResolvedValueOnce({ ok: true, hasOwner: true });
    expect(await run().done).toEqual({ url: URL_, key: KEY });
  });

  it('cancels cleanly mid-login, and when the window closes, with nothing left on disk', async () => {
    hold = true;
    const { done } = run();
    await vi.waitFor(() => expect(forks).toHaveLength(1));
    cancelConnect();
    expect(await done).toEqual({ cancelled: true });
    expect(forks[0].child.kill).toHaveBeenCalled();
    expect(existsSync(forks[0].cwd)).toBe(false);
  });

  it('says so, never quoting the token, when there’s no network, the browser login is refused, or Convex refuses the token', async () => {
    offline = true;
    expect(await run().done).toEqual({ error: expect.stringMatching(/Couldn’t reach Convex/) });
    expect(forks).toHaveLength(0);
    offline = false;
    login = { ...login, code: 1, out: '', said: login.said + 'Access denied.\n' };
    expect(await run().done).toEqual({ error: expect.stringMatching(/cancelled in the browser/) });
    login = { ...login, code: 0, out: `${TOKEN}\n` };
    routes['GET /api/teams'] = { status: 401, body: { message: `bad token ${TOKEN}` } };
    const r = await run().done;
    expect(r).toEqual({ error: expect.stringMatching(/ended the sign-in/) });
    routes['GET /api/teams'] = { status: 500, body: { message: `boom ${TOKEN}` } };
    const r2 = await run().done;
    expect(JSON.stringify(r2)).toMatch(/Connecting stopped/);
    expect(JSON.stringify(r2)).not.toContain('device-token');
    routes['GET /api/teams'] = { body: [] };
    expect(await run().done).toEqual({ error: expect.stringMatching(/no team yet/) });
  });
});
