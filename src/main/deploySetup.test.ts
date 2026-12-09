import { EventEmitter } from 'node:events';
import { createHash, createPublicKey } from 'node:crypto';
import { mkdirSync, readdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'dev:bright-otter-214|eyJ2MiI6IjQ1ZTQ0ZjNkMjQ4YjQ0NjRhZTk2ZTc0MjZiYjQxNWNiIn0=';
const URL_ = 'https://bright-otter-214.convex.cloud';

const forks: { path: string; args: string[]; env: Record<string, string>; cwd: string }[] = [];
let exitWith = { code: 0, said: '' };
/** Where the app runs from (its out/backend is the kit) and keeps its data. */
let appPath = process.cwd();
let userData = tmpdir();
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => appPath, getPath: () => userData },
  utilityProcess: {
    fork: (path: string, args: string[], opts: { env: Record<string, string>; cwd: string }) => {
      forks.push({ path, args, env: opts.env, cwd: opts.cwd });
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn() });
      setTimeout(() => {
        if (exitWith.said) child.stderr.emit('data', Buffer.from(exitWith.said));
        child.emit('exit', exitWith.code);
      }, 0);
      return child;
    },
  },
}));
const signIn = vi.fn(async (_: { url: string; code: string }) => null as string | null);
/** What the first-run server check says about the deployment's backend: this app's, or an older one. */
let backend: 'current' | 'older' = 'current';
const checkServer = vi.fn(async (url: string) => ({ ok: true, url, hasOwner: true, claimNeedsCode: true, outdated: backend === 'older' }));
vi.mock('./session', () => ({ signIn: (input: { url: string; code: string }) => signIn(input), checkServer: (url: string) => checkServer(url) }));
vi.mock('node:fs', async (real) => ({ ...(await real<typeof import('node:fs')>()), existsSync: () => true }));

const { agentKit, authKeys, cliEnv, deploymentForKey, failure, SECRETS, setUpDeployment, signInAsOwner, storedCanvas } = await import('./deploySetup');

type Call = { url: string; auth: string; body: { path?: string; args?: unknown[]; changes?: { name: string; value: string | null }[] } };
let calls: Call[] = [];
let envNames: string[] = [];
/** The tables the deployment's current schema has. */
let tables: string[] = [];
beforeEach(() => {
  forks.length = 0;
  calls = [];
  envNames = [];
  tables = [];
  appPath = process.cwd();
  exitWith = { code: 0, said: '' };
  backend = 'current';
  signIn.mockClear();
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    const call = { url: String(url), auth: String((init.headers as Record<string, string>).Authorization), body: JSON.parse(String(init.body)) };
    calls.push(call);
    const path = call.body.path;
    const value =
      path === '_system/cli/queryEnvironmentVariables'
        ? envNames.map((name) => ({ name, value: 'x' }))
        : path === 'claim:mint'
          ? { id: 'c1' }
          : path === '_system/frontend/getSchemas'
            ? { active: tables.length ? JSON.stringify({ tables: tables.map((tableName) => ({ tableName, indexes: [] })) }) : null, inProgress: null }
            : null;
    return new Response(JSON.stringify({ status: 'success', value }), { status: 200 });
  });
});

describe('setting a deployment up from a deploy key', () => {
  it('pushes with the key in the CLI’s environment only, then sets secrets and signing keys, mints a claim and signs in with it', async () => {
    const steps: string[] = [];
    expect(await setUpDeployment({ url: `${URL_}/`, key: ` ${KEY} ` }, (s) => steps.push(s))).toBeNull();
    expect(steps).toEqual(['push', 'secrets', 'keys', 'claim', 'signIn']);
    expect(forks).toHaveLength(1);
    expect(forks[0].args).toEqual(['deploy', '--yes', '--typecheck', 'disable', '--codegen', 'disable']);
    expect(forks[0].args.join(' ')).not.toContain('eyJ2');
    expect(forks[0].env.CONVEX_DEPLOY_KEY).toBe(KEY);
    expect(calls.every((c) => c.url.startsWith(`${URL_}/api/`) && c.auth === `Convex ${KEY}`)).toBe(true);
    const set = calls.flatMap((c) => c.body.changes ?? []).map((c) => c.name);
    expect(set).toEqual(['YOJI_ENCRYPTION_KEY', 'FILE_PROXY_SECRET', 'JWT_PRIVATE_KEY', 'JWKS']);
    const mint = calls.find((c) => c.body.path === 'claim:mint')!.body.args![0] as { hash: string; confirm: boolean };
    const { url, code } = signIn.mock.calls[0][0];
    expect(url).toBe(URL_);
    expect(mint).toEqual({ hash: createHash('sha256').update(code.trim().toLowerCase()).digest('hex'), confirm: false });
    expect(JSON.stringify(calls)).not.toContain(code);
  });

  it('keeps every secret and signing key the deployment already has, and drops a plain claim code', async () => {
    envNames = ['YOJI_ENCRYPTION_KEY', 'FILE_PROXY_SECRET', 'JWT_PRIVATE_KEY', 'JWKS', 'YOJI_CLAIM_CODE'];
    expect(await setUpDeployment({ url: URL_, key: KEY }, () => undefined)).toBeNull();
    expect(calls.flatMap((c) => c.body.changes ?? [])).toEqual([{ name: 'YOJI_CLAIM_CODE', value: null }]);
  });

  it('checks the key against the URL before anything runs', async () => {
    expect(await setUpDeployment({ url: URL_, key: 'dev:quiet-fox-9|abc' }, () => undefined)).toMatch(/quiet-fox-9/);
    expect(await setUpDeployment({ url: URL_, key: 'nonsense' }, () => undefined)).toMatch(/doesn’t look like a deploy key/);
    expect(forks).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it('says why a push failed, with the key taken out, and runs nothing after it', async () => {
    exitWith = { code: 1, said: `✖ Error fetching POST https://api.convex.dev/api/deployment/url_for_key 401 Unauthorized: InvalidDeployKey ${KEY}` };
    const why = await setUpDeployment({ url: URL_, key: KEY }, () => undefined);
    expect(why).toMatch(/didn’t accept that key/);
    expect(why).not.toContain('eyJ2');
    expect(calls.map((c) => c.body.path)).toEqual(['_system/frontend/getSchemas']);
    expect(signIn).not.toHaveBeenCalled();
  });

  it('tells a network failure from a refused key and anything else, never quoting a key', () => {
    expect(failure('TypeError: fetch failed (ENOTFOUND api.convex.dev)')).toMatch(/Couldn’t reach Convex/);
    expect(failure('403 Forbidden: this key does not have permission to set environment variables')).toMatch(/isn’t allowed/);
    expect(failure('✖ Schema validation failed.\nDocument with ID "k57" in table "connections" does not match the schema: Path: .provider Validator: v.union(v.literal("google"))')).toMatch(/^This server holds data this version of yoji can’t update yet, so nothing on it was changed/);
    expect(failure('✖ Unexpected token in convex/tasks.ts\n  Document in table tasks')).toBe('Setup stopped: Document in table tasks');
  });
});

describe('signing in as the owner of a deployment yoji is already on', () => {
  it('mints a claim with the key and spends it at once, pushing and setting nothing', async () => {
    const steps: string[] = [];
    expect(await signInAsOwner({ url: `${URL_}/`, key: ` ${KEY} ` }, (s) => steps.push(s))).toBeNull();
    expect(steps).toEqual(['claim', 'signIn']);
    expect(forks).toHaveLength(0);
    expect(calls.map((c) => c.body.path)).toEqual(['claim:mint']);
    expect(calls[0].auth).toBe(`Convex ${KEY}`);
    const { url, code } = signIn.mock.calls[0][0];
    expect(url).toBe(URL_);
    expect(calls[0].body.args![0]).toEqual({ hash: createHash('sha256').update(code.trim().toLowerCase()).digest('hex'), confirm: false });
    expect(JSON.stringify(calls)).not.toContain(code);
  });

  it('updates a deployment on an older backend to this app’s first, keeping its secrets and keys, then signs in', async () => {
    backend = 'older';
    envNames = ['YOJI_ENCRYPTION_KEY', 'FILE_PROXY_SECRET', 'JWT_PRIVATE_KEY', 'JWKS'];
    const steps: string[] = [];
    expect(await signInAsOwner({ url: URL_, key: KEY }, (s) => steps.push(s))).toBeNull();
    expect(steps).toEqual(['push', 'secrets', 'keys', 'claim', 'signIn']);
    expect(forks).toHaveLength(1);
    expect(forks[0].env.CONVEX_DEPLOY_KEY).toBe(KEY);
    expect(calls.flatMap((c) => c.body.changes ?? [])).toEqual([]);
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it('updates a deployment whose rows are stored under another canvas agent with a kit that carries that id', async () => {
    backend = 'older';
    appPath = fakeApp();
    userData = mkdtempSync(join(tmpdir(), 'yoji-data-'));
    tables = ['tasks', 'connections', 'agentOutbox', 'heronOutbox', 'heronLanded', 'heronPeaks'];
    expect(await signInAsOwner({ url: URL_, key: KEY }, () => undefined)).toBeNull();
    expect(forks).toHaveLength(1);
    const kit = join(userData, 'backend-kit');
    expect(forks[0].cwd).toBe(kit);
    expect(readFileSync(join(kit, 'extensions', 'agent.ts'), 'utf8')).toBe('export default {"id":"heron","name":"Heron"} as const;\n');
    expect(readdirSync(join(appPath, 'out', 'backend'))).not.toContain('extensions');
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it('pushes the kit as it is when the deployment stores the neutral id, or has no schema yet', async () => {
    backend = 'older';
    for (const now of [['mcpOutbox', 'mcpLanded'], []]) {
      forks.length = 0;
      tables = now;
      expect(await signInAsOwner({ url: URL_, key: KEY }, () => undefined)).toBeNull();
      expect(forks[0].cwd).toBe(join(process.cwd(), 'out', 'backend'));
    }
  });

  it('stops before signing in when the update’s push fails, saying why without the key', async () => {
    backend = 'older';
    exitWith = { code: 1, said: `✖ 401 Unauthorized: InvalidDeployKey ${KEY}` };
    const why = await signInAsOwner({ url: URL_, key: KEY }, () => undefined);
    expect(why).toMatch(/didn’t accept that key/);
    expect(why).not.toContain('eyJ2');
    expect(signIn).not.toHaveBeenCalled();
  });

  it('checks the key against the URL first, and says why the deployment refused it without quoting the key', async () => {
    expect(await signInAsOwner({ url: URL_, key: 'dev:quiet-fox-9|abc' }, () => undefined)).toMatch(/quiet-fox-9/);
    expect(calls).toHaveLength(0);
    vi.stubGlobal('fetch', async () => new Response(`401 BadDeployKey ${KEY}`, { status: 401 }));
    const why = await signInAsOwner({ url: URL_, key: KEY }, () => undefined);
    expect(why).toMatch(/didn’t accept that key/);
    expect(why).not.toContain('eyJ2');
    expect(signIn).not.toHaveBeenCalled();
  });
});

describe('finding the deployment a deploy key is for', () => {
  const answer = (status: number, body: unknown) => {
    const seen: { url: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      seen.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify(body), { status });
    });
    return seen;
  };

  it('asks Convex’s API, as the CLI does, and answers the Cloud URL', async () => {
    const seen = answer(200, URL_);
    expect(await deploymentForKey(` ${KEY} `)).toEqual({ url: URL_ });
    expect(seen).toEqual([{ url: 'https://api.convex.dev/api/deployment/url_for_key', body: { deployKey: KEY } }]);
  });

  it('says Convex didn’t accept a key it refuses, never quoting it', async () => {
    answer(401, { code: 'AuthenticationFailed', message: 'Invalid Convex deploy key' });
    const r = await deploymentForKey(KEY);
    expect(r).toEqual({ error: expect.stringMatching(/didn’t accept that key/) });
    expect(JSON.stringify(r)).not.toContain('eyJ2');
  });

  it('tells a network failure apart, and turns down an answer that isn’t a Convex Cloud URL', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND api.convex.dev') });
    });
    expect(await deploymentForKey(KEY)).toEqual({ error: expect.stringMatching(/Couldn’t reach Convex/) });
    answer(200, 'http://example.com');
    expect(await deploymentForKey(KEY)).toEqual({ error: expect.stringMatching(/stopped before it finished/) });
  });
});

describe('the CLI environment', () => {
  it('drops the app’s own Convex and Node settings and names only the target deployment', () => {
    const base = { PATH: '/bin', CONVEX_DEPLOYMENT: 'prod:other', CONVEX_DEPLOY_KEY: 'prod:other|zzz', NODE_OPTIONS: '--inspect', ELECTRON_RUN_AS_NODE: '1' };
    expect(cliEnv({ kind: 'cloud', url: URL_, name: 'bright-otter-214', key: KEY }, base)).toEqual({ PATH: '/bin', CONVEX_DEPLOY_KEY: KEY });
    expect(cliEnv({ kind: 'selfHosted', url: 'http://127.0.0.1:3210', key: 'n|k' }, base)).toEqual({ PATH: '/bin', CONVEX_SELF_HOSTED_URL: 'http://127.0.0.1:3210', CONVEX_SELF_HOSTED_ADMIN_KEY: 'n|k' });
  });
});

describe('what setup creates', () => {
  it('makes the same secrets as pnpm run setup', () => {
    const setup = readFileSync(join(import.meta.dirname, '../../scripts/setup.mjs'), 'utf8');
    expect(SECRETS.map((s) => s.name)).toEqual([...setup.matchAll(/\{ name: '(\w+)', make:/g)].map((m) => m[1]));
    expect(Buffer.from(SECRETS[0].make(), 'base64')).toHaveLength(32);
    expect(SECRETS[1].make()).toMatch(/^[0-9a-f]{64}$/);
  });

  it('makes Convex Auth signing keys the way pnpm auth:keys does: a one-line PEM and its public JWKS', () => {
    const { JWT_PRIVATE_KEY, JWKS } = authKeys();
    expect(JWT_PRIVATE_KEY).toMatch(/^-----BEGIN PRIVATE KEY----- \S+( \S+)* -----END PRIVATE KEY-----$/);
    const jwk = JSON.parse(JWKS).keys[0];
    expect(jwk).toMatchObject({ use: 'sig', alg: 'RS256', kty: 'RSA' });
    const pub = createPublicKey(JWT_PRIVATE_KEY.replace(/ (?!PRIVATE|KEY)/g, '\n').replace('-----BEGIN\nPRIVATE', '-----BEGIN PRIVATE')).export({ format: 'jwk' });
    expect(pub.n).toBe(jwk.n);
  });
});

/** An app folder with a minimal backend kit in out/backend, as scripts/backendKit.mjs lays it out. */
function fakeApp(): string {
  const root = mkdtempSync(join(tmpdir(), 'yoji-app-'));
  const kit = join(root, 'out', 'backend');
  const put = (file: string, text: string) => {
    mkdirSync(join(kit, file, '..'), { recursive: true });
    writeFileSync(join(kit, file), text);
  };
  put('package.json', '{"name":"yoji-backend","private":true}\n');
  put('tsconfig.json', JSON.stringify({ compilerOptions: { paths: { '@extensions/*': ['./src/shared/noExtensions.ts'] } } }));
  put('convex/tsconfig.json', JSON.stringify({ compilerOptions: { strict: true, paths: { '@extensions/*': ['../src/shared/noExtensions.ts'] } }, include: ['./**/*'] }));
  put('convex/schema.ts', 'export default {};\n');
  put('src/shared/noExtensions.ts', 'export default {};\n');
  put('src/shared/canvasAgent.ts', "import stored from '@extensions/agent';\nexport const CANVAS = stored.id ?? 'mcp';\n");
  put('node_modules/convex/package.json', '{"name":"convex","version":"1.0.0"}\n');
  return root;
}

describe('the canvas agent a deployment stores its rows under', () => {
  it('is the prefix of its outbox and landed tables', () => {
    expect(storedCanvas(['tasks', 'agentOutbox', 'heronOutbox', 'heronLanded', 'heronPeaks'])).toBe('heron');
    expect(storedCanvas(['mcpOutbox', 'mcpLanded', 'mcpPeaks'])).toBe('mcp');
    expect(storedCanvas(['tasks', 'agentOutbox'])).toBeNull();
    expect(storedCanvas(['heronOutbox'])).toBeNull();
    expect(storedCanvas(['../xOutbox', '../xLanded', 'A b Outbox', 'A b Landed'])).toBeNull();
    expect(storedCanvas([])).toBeNull();
  });

  it('gets a kit copy that resolves @extensions/agent to that id and every other extensions to nothing, leaving the kit alone', () => {
    const kit = join(fakeApp(), 'out', 'backend');
    const before = readFileSync(join(kit, 'convex', 'tsconfig.json'), 'utf8');
    const out = agentKit(kit, 'heron', join(mkdtempSync(join(tmpdir(), 'yoji-kit-')), 'k'));
    expect(readFileSync(join(out, 'extensions', 'agent.ts'), 'utf8')).toBe('export default {"id":"heron","name":"Heron"} as const;\n');
    const convexConfig = JSON.parse(readFileSync(join(out, 'convex', 'tsconfig.json'), 'utf8'));
    expect(convexConfig.compilerOptions).toEqual({ strict: true, paths: { '@extensions/agent': ['../extensions/agent.ts'], '@extensions/*': ['../src/shared/noExtensions.ts'] } });
    expect(convexConfig.include).toEqual(['./**/*']);
    expect(JSON.parse(readFileSync(join(out, 'tsconfig.json'), 'utf8')).compilerOptions.paths).toEqual({ '@extensions/agent': ['./extensions/agent.ts'], '@extensions/*': ['./src/shared/noExtensions.ts'] });
    expect(realpathSync(join(out, 'node_modules'))).toBe(realpathSync(join(kit, 'node_modules')));
    expect(readFileSync(join(out, 'src', 'shared', 'canvasAgent.ts'), 'utf8')).toContain("'@extensions/agent'");
    expect(readFileSync(join(kit, 'convex', 'tsconfig.json'), 'utf8')).toBe(before);
    expect(readdirSync(kit)).not.toContain('extensions');
    expect(agentKit(kit, 'otter', out)).toBe(out);
    expect(readFileSync(join(out, 'extensions', 'agent.ts'), 'utf8')).toContain('"otter"');
  });
});
