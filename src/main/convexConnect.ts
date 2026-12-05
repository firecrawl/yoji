// "Connect with Convex" on first run: one click from a fresh install to a Convex deployment yoji can set up, with nothing
// to copy. It signs in through the Convex CLI this build carries (resources/backend), in Convex's own browser login, then
// uses that sign-in with Convex's Management API to find or make a project called yoji and a short-lived deploy key for
// its development deployment. The window hands that key to setup (deploySetup.ts) as if it had been pasted.
//
// What stays on this computer: nothing new. The CLI runs with HOME set to an empty folder of its own, so it never reads or
// replaces a developer's own Convex login in ~/.convex, and with --dump-access-token it prints the login's access token
// instead of making a personal access token or saving a config. The folder is deleted when the connect ends. The token
// lives in this process's memory for the connect only. The deploy key expires an hour after it's made, and setup uses it
// once and never saves it.
import { utilityProcess, type UtilityProcess } from 'electron';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConnectAnswer, ConnectResult, ConnectStep } from '../shared/bridge';
import { redact } from '../shared/deploySetup';
import { t } from '../shared/i18n';
import { deploymentForKey, kitDir, plainEnv } from './deploySetup';

/** The project yoji makes, or finds from an earlier connect, in the chosen team. */
export const PROJECT = 'yoji';

/** How long the deploy key works: setup needs it for about a minute; Convex's floor is 30 minutes. */
export const KEY_TTL = 60 * 60_000;

/** How long the browser login may wait; Convex's own code expires sooner (about 5 minutes). */
const LOGIN_MS = 10 * 60_000;

type Hosts = { api: string; auth: string };
const CONVEX: Hosts = { api: 'https://api.convex.dev', auth: 'https://auth.convex.dev' };

/** The connect running now: its login process, what stops its requests, and the window's pending answer. */
let current: { child?: UtilityProcess; stop: AbortController; answer?: (a: ConnectAnswer | null) => void } | null = null;

/** Stops the connect: the browser login, any request in flight, and a question the window was asked. */
export function cancelConnect(): void {
  if (!current) return;
  current.stop.abort();
  current.child?.kill();
  current.answer?.(null);
}

/** The window's answer to the terms or team question. */
export function answerConnect(a: ConnectAnswer): void {
  current?.answer?.(a);
}

class Stopped extends Error {}

/** The CLI's arguments for a login that prints its token and saves nothing. */
export const LOGIN_ARGS = (device: string): string[] => ['login', '--no-open', '--force', '--login-flow', 'poll', '--dump-access-token', '--device-name', device];

/** The page and code the CLI asks the person to confirm, once it has printed both. */
export function loginPrompt(said: string): { url: string; code: string } | null {
  const url = /Visit (https:\/\/\S+) to finish logging in/.exec(said)?.[1];
  const code = /expires in [^:\n]+: ([A-Z0-9-]+)/.exec(said)?.[1];
  return url && code ? { url, code } : null;
}

/** The words for a login that ended without a token. */
export function loginFailure(said: string): string {
  if (/Access denied/i.test(said)) return t('shell.connect.err.denied');
  if (/expired/i.test(said)) return t('shell.connect.err.expired');
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|network|paste the token|non-interactive/i.test(said)) return t('shell.connect.err.network');
  const last = said.trim().split(/\r?\n/).map((l) => l.replace(/^[\s✖✘›>-]+/, '').trim()).filter(Boolean).pop();
  return t('shell.connect.err.other', { detail: (last ?? 'unknown').slice(0, 200) });
}

/** Runs the CLI's browser login in an empty HOME. Answers the access token, telling `prompt` the page and code first. */
function login(kit: string, home: string, prompt: (p: { url: string; code: string }) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(join(kit, 'node_modules', 'convex', 'bin', 'main.js'), LOGIN_ARGS(`yoji on ${hostname()}`), {
      cwd: home,
      env: { ...plainEnv(), HOME: home, USERPROFILE: home },
      stdio: 'pipe',
      serviceName: 'yoji Convex login',
    });
    if (current) current.child = child;
    let out = '';
    let said = '';
    let told = false;
    child.stdout?.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr?.on('data', (d: Buffer) => {
      said = (said + d.toString()).slice(-8000);
      const p = told ? null : loginPrompt(said);
      if (p) {
        told = true;
        prompt(p);
      }
    });
    const timer = setTimeout(() => child.kill(), LOGIN_MS);
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (current?.stop.signal.aborted) return reject(new Stopped());
      const token = out.trim().split(/\s+/).pop();
      if (code === 0 && token) return resolve(token);
      reject(new Error(loginFailure(said || `exit ${code}`)));
    });
  });
}

/**
 * Connects a Convex account: the browser login, Convex's terms when the account hasn't accepted them, the team when it
 * has several, then the yoji project's development deployment and a deploy key for it. Answers where setup goes on: the
 * URL and key, which set yoji up on a new deployment or sign this device in as the owner of one that already has yoji
 * (deploySetup.ts signInAsOwner), an error in words for the window (never with the token), or that it was cancelled.
 */
export async function connectConvex(tell: (s: ConnectStep) => void, open: (url: string) => void, hosts: Hosts = CONVEX): Promise<ConnectResult> {
  if (current) return { error: t('shell.connect.err.busy') };
  const kit = kitDir();
  if (!existsSync(join(kit, 'node_modules', 'convex', 'package.json'))) return { error: t('shell.setup.err.noKit') };
  const stop = new AbortController();
  current = { stop };
  const home = mkdtempSync(join(tmpdir(), 'yoji-convex-'));
  let token = '';
  const ask = (step: ConnectStep) =>
    new Promise<ConnectAnswer>((resolve, reject) => {
      current!.answer = (a) => {
        current!.answer = undefined;
        if (a) resolve(a);
        else reject(new Stopped());
      };
      tell(step);
    });
  const call = async <T>(path: string, body?: unknown): Promise<T> => {
    const r = await fetch(`${hosts.api}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.any([stop.signal, AbortSignal.timeout(30_000)]),
    });
    const text = await r.text();
    if (r.status === 401) throw new Error(t('shell.connect.err.signedOut'));
    if (!r.ok) throw new Error(t('shell.connect.err.other', { detail: `${r.status} ${redact(text, token).slice(0, 200)}` }));
    return (text ? JSON.parse(text) : null) as T;
  };
  try {
    try {
      await fetch(`${hosts.auth}/.well-known/openid-configuration`, { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(10_000)]) });
    } catch {
      if (stop.signal.aborted) throw new Stopped();
      return { error: t('shell.connect.err.network') };
    }
    token = await login(kit, home, (p) => {
      open(p.url);
      tell({ phase: 'browser', ...p });
    });

    const terms = await call<{ optInsToAccept: { optIn: unknown; message: string }[] }>('/api/check_opt_ins', {});
    if (terms.optInsToAccept.length) {
      const a = await ask({ phase: 'terms', terms: terms.optInsToAccept.map((o) => o.message) });
      if (!('accept' in a) || !a.accept) throw new Stopped();
      await call('/api/accept_opt_ins', { optInsAccepted: terms.optInsToAccept.map((o) => o.optIn) });
    }

    const teams = await call<{ id: number; slug: string; name: string }[]>('/api/teams');
    if (!teams.length) return { error: t('shell.connect.err.noTeam') };
    let team = teams[0];
    if (teams.length > 1) {
      const a = await ask({ phase: 'team', teams: teams.map(({ slug, name }) => ({ slug, name })) });
      const picked = 'team' in a ? teams.find((x) => x.slug === a.team) : undefined;
      if (!picked) throw new Stopped();
      team = picked;
    }

    tell({ phase: 'project', team: team.name });
    const found = await call<{ items: { name: string; devDeploymentName?: string | null }[] }>(`/v1/teams/${team.id}/projects?q=${PROJECT}`);
    const existing = found.items.find((p) => p.name === PROJECT && p.devDeploymentName)?.devDeploymentName ?? null;
    const name = existing ?? (await call<{ deploymentName?: string | null }>(`/v1/teams/${team.id}/create_project`, { projectName: PROJECT, deploymentType: 'dev' })).deploymentName;
    if (!name) return { error: t('shell.setup.err.unknown') };
    const { deployKey } = await call<{ deployKey: string }>(`/v1/deployments/${name}/create_deploy_key`, { name: 'yoji setup', expiresAt: Date.now() + KEY_TTL });
    const where = await deploymentForKey(deployKey, hosts.api);
    if ('error' in where) return where;
    return { url: where.url, key: deployKey };
  } catch (e) {
    if (e instanceof Stopped || stop.signal.aborted) return { cancelled: true };
    const said = e instanceof Error ? e.message : String(e);
    return { error: /^TypeError|fetch failed|network|timed? ?out|aborted/i.test(said) ? t('shell.connect.err.network') : redact(said, token) };
  } finally {
    current = null;
    token = '';
    rmSync(home, { recursive: true, force: true });
  }
}
