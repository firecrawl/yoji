// The main process's side of a value request card: the value reaches the secret store and, as its SHA-256 only, the
// route token, and nothing else. It's never logged, never returned to the window, and scrubbed out of any error.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scrub, secureValues, type SecureValueDeps } from './secureValues';
import { sha256Hex, valueReply } from '../shared/valueRequest';
import type { ValueStore } from './valueStore';

const CANARY = 'canary-Zq7fVb2LmW9xKp4R-secret-value';

let logged: string[] = [];
beforeEach(() => {
  logged = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => void logged.push(a.map(String).join(' ')));
});
afterEach(() => vi.restoreAllMocks());

function setup(over: Partial<ValueStore> = {}, deps: Partial<SecureValueDeps> = {}) {
  const saved: { name: string; value: string; config: Record<string, string> }[] = [];
  const routes: { name: string; sha256: string }[] = [];
  let config: Record<string, string> = { project: 'acme', environment: 'prod' };
  let signedIn = true;
  const store: ValueStore = {
    name: 'Vault',
    fields: [{ key: 'project', label: 'Project' }, { key: 'environment', label: 'Environment' }],
    where: (c) => (c.project && c.environment ? `${c.project} · ${c.environment}` : ''),
    signedIn: async () => signedIn,
    signIn: async () => void (signedIn = true),
    save: async (name, value, c) => void saved.push({ name, value, config: c }),
    ...over,
  };
  const values = secureValues({
    store,
    setRouteToken: async (name, sha256) => void routes.push({ name, sha256 }),
    readConfig: () => config,
    writeConfig: (c) => void (config = c),
    ...deps,
  });
  return { values, saved, routes, config: () => config, signOut: () => void (signedIn = false) };
}

describe('secureValues.save', () => {
  it('saves the value in the store and sends the route only its SHA-256', async () => {
    const { values, saved, routes } = setup();
    const r = await values.save({ name: 'ORBIT_API_KEY', value: CANARY, store: true, route: 'orders-feed' });
    expect(r).toEqual({ placed: { store: 'Vault (acme · prod)', route: 'orders-feed' } });
    expect(saved).toEqual([{ name: 'ORBIT_API_KEY', value: CANARY, config: { project: 'acme', environment: 'prod' } }]);
    expect(routes).toEqual([{ name: 'orders-feed', sha256: await sha256Hex(CANARY) }]);
    expect(JSON.stringify(routes)).not.toContain(CANARY);
    expect(JSON.stringify(r)).not.toContain(CANARY);
    expect(valueReply({ ref: 'orbit-key', name: 'ORBIT_API_KEY' }, r.placed)).not.toContain(CANARY);
    expect(logged.join('\n')).not.toContain(CANARY);
  });

  it('generates a value in the main process and places the same one in both', async () => {
    const { values, saved, routes } = setup();
    const r = await values.save({ name: 'TOKEN', generate: true, store: true, route: 'orders-feed' });
    expect(r.error).toBeUndefined();
    expect(saved[0]!.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(routes[0]!.sha256).toBe(await sha256Hex(saved[0]!.value));
    expect(JSON.stringify(r)).not.toContain(saved[0]!.value);
  });

  it('signs in first when the store has no sign-in', async () => {
    const signIn = vi.fn(async () => undefined);
    const { values, saved } = setup({ signedIn: async () => false, signIn });
    expect((await values.save({ name: 'A', value: CANARY, store: true })).placed.store).toBeTruthy();
    expect(signIn).toHaveBeenCalledOnce();
    expect(saved).toHaveLength(1);
  });

  it('scrubs the value and its hash from a store or deployment error', async () => {
    const hash = await sha256Hex(CANARY);
    const a = setup({ save: async (_n, v) => { throw new Error(`refused ${v} as too weak`); } });
    const ra = await a.values.save({ name: 'A', value: CANARY, store: true, route: 'orders-feed' });
    expect(ra.error).toBe('refused ••• as too weak');
    expect(a.routes).toEqual([]);
    const b = setup({}, { setRouteToken: async (_n, h) => { throw new Error(`bad ${h}`); } });
    const rb = await b.values.save({ name: 'A', value: CANARY, store: true, route: 'orders-feed' });
    expect(rb).toEqual({ placed: { store: 'Vault (acme · prod)' }, error: 'bad •••' });
    expect(JSON.stringify([ra, rb])).not.toContain(CANARY);
    expect(JSON.stringify([ra, rb])).not.toContain(hash);
    expect(logged.join('\n')).not.toContain(CANARY);
  });

  it('refuses what it can\'t place, before the value goes anywhere', async () => {
    const { values, saved, routes } = setup();
    expect((await values.save({ name: '1X', value: CANARY, store: true })).error).toBeTruthy();
    expect((await values.save({ name: 'A', value: CANARY, store: false, route: 'Bad Route' })).error).toBeTruthy();
    expect((await values.save({ name: 'A', value: CANARY, store: false })).error).toBeTruthy();
    expect((await values.save({ name: 'A', value: '', store: true })).error).toBe('Enter a value first.');
    expect((await values.save({ name: 'A', value: 'x'.repeat(20000), store: true })).error).toBeTruthy();
    expect(saved).toEqual([]);
    expect(routes).toEqual([]);
  });

  it('asks where to save while the store isn\'t set up, and without a store only sets routes', async () => {
    const a = setup();
    await a.values.configure({ project: '' });
    expect((await a.values.save({ name: 'A', value: CANARY, store: true })).error).toBe('Choose where Vault saves first.');
    const none = secureValues({ store: null, setRouteToken: async () => undefined, readConfig: () => ({}), writeConfig: () => undefined });
    expect(await none.targets()).toEqual({ store: null, routes: true });
    expect((await none.save({ name: 'A', value: CANARY, store: true })).error).toBe('This build has no secret store.');
    expect((await none.save({ name: 'A', value: CANARY, store: false, route: 'orders-feed' })).placed).toEqual({ route: 'orders-feed' });
  });
});

describe('secureValues settings', () => {
  it('keeps only the store\'s own fields, trimmed', async () => {
    const { values, config } = setup();
    const t = await values.configure({ project: ' orbit ', other: 'x' } as Record<string, string>);
    expect(config()).toEqual({ project: 'orbit', environment: 'prod' });
    expect(t.store?.where).toBe('orbit · prod');
    expect(t.store?.fields.map((f) => [f.key, f.value])).toEqual([['project', 'orbit'], ['environment', 'prod']]);
  });
});

describe('scrub', () => {
  it('blanks every copy and keeps the message short', () => {
    expect(scrub(new Error('a SECRET b SECRET'), ['SECRET'])).toBe('a ••• b •••');
    expect(scrub('x'.repeat(400), []).length).toBe(300);
  });
});
